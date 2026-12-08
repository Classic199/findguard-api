const express = require("express");
const crypto = require("crypto");
const { pool, initDatabase } = require("./db");

const app = express();
app.use(express.json());
app.set("trust proxy", true);

const sessions = new Map();

async function seedInitialData() {
  const { rows } = await pool.query("SELECT COUNT(*)::int AS total FROM users");
  if (rows[0].total > 0) return;

  await pool.query(
    "INSERT INTO users (email, password_hash, role, account_status, can_issue_commands) VALUES ($1, $2, 'ADMIN', 'ACTIVE', TRUE)",
    ["admin@findguard.local", "AdminStrongPassword123!"]
  );

  const userRes = await pool.query(
    "INSERT INTO users (email, password_hash, role, account_status, can_issue_commands) VALUES ($1, $2, 'USER', 'ACTIVE', TRUE) RETURNING id",
    ["khalid@example.com", "UserPass123!"]
  );

  const devRes = await pool.query(
    "INSERT INTO devices (user_id, device_name, device_uuid, is_active) VALUES ($1, 'Pixel 8 Pro', 'uuid-pixel-001', TRUE) RETURNING id",
    [userRes.rows[0].id]
  );

  await pool.query(
    "INSERT INTO locations (device_id, latitude, longitude, battery_level) VALUES ($1, -6.7924, 39.2083, 82)",
    [devRes.rows[0].id]
  );
}

async function addAuditLog({ userId = null, deviceId = null, action, ip, riskLevel = "LOW", riskReason = null }) {
  await pool.query(
    "INSERT INTO audit_logs (user_id, device_id, action, ip_address, risk_level, risk_reason) VALUES ($1, $2, $3, $4, $5, $6)",
    [userId, deviceId, action, ip, riskLevel, riskReason]
  );
}

async function requireAuth(req, res, next) {
  try {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    const userId = token ? sessions.get(token) : null;

    if (!userId) return res.status(401).json({ error: "Hajaingia kwenye mfumo." });

    const { rows } = await pool.query("SELECT * FROM users WHERE id = $1", [userId]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: "Akaunti haipatikani." });

    if (user.account_status === "SUSPENDED" && user.role !== "ADMIN") {
      await addAuditLog({
        userId: user.id,
        action: "BLOCKED_SUSPENDED_REQUEST",
        ip: req.ip,
        riskLevel: "HIGH",
        riskReason: `Akaunti iliyofungiwa ilijaribu: ${req.originalUrl}`,
      });
      return res.status(403).json({
        error: "Akaunti yako imesimamishwa na Admin.",
        reason: user.suspension_reason || "Ukaguzi wa usalama",
      });
    }

    req.user = user;
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Hitilafu ya ndani ya seva." });
  }
}

async function requireAdmin(req, res, next) {
  if (req.user.role !== "ADMIN") {
    await addAuditLog({
      userId: req.user.id,
      action: "UNAUTHORIZED_ADMIN_ATTEMPT",
      ip: req.ip,
      riskLevel: "HIGH",
      riskReason: "Jaribio la kuingia sehemu ya Admin bila ruhusa",
    });
    return res.status(403).json({ error: "Huna mamlaka ya Admin." });
  }
  next();
}

// Health check ya Railway
app.get("/", (req, res) => {
  res.json({ status: "OK", service: "FindGuard API" });
});

// 1. Login
app.post("/api/v1/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const { rows } = await pool.query(
      "SELECT * FROM users WHERE email = $1 AND password_hash = $2",
      [email || "", password || ""]
    );
    const user = rows[0];

    if (!user) {
      await addAuditLog({
        action: "LOGIN_FAILED",
        ip: req.ip,
        riskLevel: "MEDIUM",
        riskReason: `Login imefeli kwa email: ${email || "unknown"}`,
      });
      return res.status(401).json({ error: "Email au password si sahihi." });
    }

    if (user.account_status === "SUSPENDED") {
      return res.status(403).json({ error: "Akaunti yako imefungiwa.", reason: user.suspension_reason });
    }

    const token = crypto.randomBytes(24).toString("hex");
    sessions.set(token, user.id);
    await addAuditLog({ userId: user.id, action: "LOGIN_SUCCESS", ip: req.ip });

    return res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        account_status: user.account_status,
        can_issue_commands: user.can_issue_commands,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Hitilafu ya seva." });
  }
});

// 2. Orodha ya vifaa
app.get("/api/v1/devices", requireAuth, async (req, res) => {
  const { rows } = req.user.role === "ADMIN"
    ? await pool.query("SELECT * FROM devices ORDER BY id ASC")
    : await pool.query("SELECT * FROM devices WHERE user_id = $1 ORDER BY id ASC", [req.user.id]);
  return res.json({ devices: rows });
});

// 3. Eneo la kifaa (ulinzi wa BOLA/IDOR)
app.get("/api/v1/devices/:deviceId/location", requireAuth, async (req, res) => {
  const deviceId = Number(req.params.deviceId);
  const { rows } = await pool.query("SELECT * FROM devices WHERE id = $1", [deviceId]);
  const device = rows[0];
  if (!device) return res.status(404).json({ error: "Kifaa hakikupatikana." });

  if (req.user.role !== "ADMIN" && device.user_id !== req.user.id) {
    await addAuditLog({
      userId: req.user.id,
      deviceId: device.id,
      action: "IDOR_LOCATION_BLOCKED",
      ip: req.ip,
      riskLevel: "HIGH",
      riskReason: `Amejaribu kuona kifaa #${device.id} kisicho chake`,
    });
    return res.status(403).json({ error: "Huruhusiwi kuona kifaa hiki." });
  }

  const locRes = await pool.query(
    "SELECT latitude, longitude, battery_level, recorded_at FROM locations WHERE device_id = $1 ORDER BY id DESC LIMIT 1",
    [device.id]
  );

  await addAuditLog({ userId: req.user.id, deviceId: device.id, action: "LOCATION_VIEWED", ip: req.ip });
  return res.json({ device, location: locRes.rows[0] || null });
});

// 4. Kutuma Amri (LOCK, SHOW_MESSAGE, RING, UNLOCK)
app.post("/api/v1/devices/:deviceId/commands", requireAuth, async (req, res) => {
  const deviceId = Number(req.params.deviceId);
  const { type, payload } = req.body || {};
  const allowed = ["LOCK", "SHOW_MESSAGE", "RING", "UNLOCK"];

  if (!allowed.includes(type)) return res.status(400).json({ error: "Aina ya amri hairuhusiwi." });

  if (!req.user.can_issue_commands && req.user.role !== "ADMIN") {
    await addAuditLog({
      userId: req.user.id,
      deviceId,
      action: "COMMAND_REVOKED_BLOCKED",
      ip: req.ip,
      riskLevel: "HIGH",
      riskReason: `Amejaribu kutuma '${type}' wakati mamlaka yamezuiliwa`,
    });
    return res.status(403).json({ error: "Mamlaka yako ya kutuma amri yamezuiliwa na Admin." });
  }

  const { rows } = await pool.query("SELECT * FROM devices WHERE id = $1", [deviceId]);
  const device = rows[0];
  if (!device) return res.status(404).json({ error: "Kifaa hakikupatikana." });

  if (req.user.role !== "ADMIN" && device.user_id !== req.user.id) {
    await addAuditLog({
      userId: req.user.id,
      deviceId: device.id,
      action: "IDOR_COMMAND_BLOCKED",
      ip: req.ip,
      riskLevel: "HIGH",
      riskReason: `Amejaribu kudhibiti kifaa #${device.id} kisicho chake`,
    });
    return res.status(403).json({ error: "Huna ruhusa ya kudhibiti kifaa hiki." });
  }

  const status = device.is_active ? "EXECUTED" : "PENDING";
  const cmdRes = await pool.query(
    "INSERT INTO commands (device_id, issued_by_user_id, command_type, payload, status) VALUES ($1, $2, $3, $4, $5) RETURNING *",
    [device.id, req.user.id, type, payload || null, status]
  );

  if (device.is_active) {
    if (type === "LOCK" || type === "SHOW_MESSAGE") {
      const msg = payload || device.lost_message || "Simu hii imepotea. Tafadhali wasiliana na mmiliki.";
      await pool.query("UPDATE devices SET is_locked = TRUE, lost_message = $1 WHERE id = $2", [msg, device.id]);
    } else if (type === "RING") {
      await pool.query("UPDATE devices SET ringing = TRUE WHERE id = $1", [device.id]);
    } else if (type === "UNLOCK") {
      await pool.query("UPDATE devices SET is_locked = FALSE, ringing = FALSE WHERE id = $1", [device.id]);
    }
  }

  await addAuditLog({
    userId: req.user.id,
    deviceId: device.id,
    action: `COMMAND_${type}`,
    ip: req.ip,
    riskLevel: type === "LOCK" || type === "SHOW_MESSAGE" ? "MEDIUM" : "LOW",
  });

  return res.status(201).json({ command: cmdRes.rows[0] });
});

// 5. Admin: Kuona Audit Logs
app.get("/api/v1/admin/audit-logs", requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100");
  return res.json({ logs: rows });
});

// 6. Admin: Kumfungia / kumpokonya mamlaka mtumiaji
app.patch("/api/v1/admin/users/:userId/enforcement", requireAuth, requireAdmin, async (req, res) => {
  const targetId = Number(req.params.userId);
  const { account_status, can_issue_commands, reason } = req.body || {};

  const { rows } = await pool.query("SELECT * FROM users WHERE id = $1", [targetId]);
  const target = rows[0];
  if (!target) return res.status(404).json({ error: "Mtumiaji hakupatikana." });

  const nextStatus = ["ACTIVE", "FLAGGED", "SUSPENDED"].includes(account_status) ? account_status : target.account_status;
  const nextCanCmd = typeof can_issue_commands === "boolean" ? can_issue_commands : target.can_issue_commands;
  const nextReason = reason !== undefined ? reason : target.suspension_reason;

  await pool.query(
    "UPDATE users SET account_status = $1, can_issue_commands = $2, suspension_reason = $3 WHERE id = $4",
    [nextStatus, nextCanCmd, nextReason, targetId]
  );

  await addAuditLog({
    userId: req.user.id,
    action: "ADMIN_ENFORCEMENT_UPDATED",
    ip: req.ip,
    riskLevel: "MEDIUM",
    riskReason: `User #${targetId} -> status=${nextStatus}, can_issue_commands=${nextCanCmd}`,
  });

  return res.json({ message: "Mamlaka yamesasishwa.", user_id: targetId, account_status: nextStatus, can_issue_commands: nextCanCmd });
});

const PORT = process.env.PORT || 3000;

initDatabase()
  .then(() => seedInitialData())
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`FindGuard API + PostgreSQL inafanya kazi kwenye port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Imeshindwa kuunganisha na database:", err);
    process.exit(1);
  });

