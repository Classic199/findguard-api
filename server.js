const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

// CORS lazima iwe juu kabla ya routes ili kuruhusu maombi kutoka kivinjari

app.use(express.json());
app.use(cors({ origin: "*", methods: ["GET","POST","PATCH","PUT","DELETE","OPTIONS"], allowedHeaders: ["Content-Type","Authorization"] }));
app.options("/{*splat}", cors());
app.use((req, res, next) => { res.header("Access-Control-Allow-Origin", "*"); next(); });


// Watumiaji wa mfano (Admin & User)
const users = [
  {
    id: 1,
    email: "admin@findguard.local",
    password: "AdminStrongPassword123!",
    role: "ADMIN",
    account_status: "ACTIVE",
    can_issue_commands: true
  },
  {
    id: 2,
    email: "khalid@example.com",
    password: "UserPass123!",
    role: "USER",
    account_status: "ACTIVE",
    can_issue_commands: true
  }
];

// Vifaa vya mfano
const devices = [
  {
    id: 1,
    owner_id: 2,
    device_name: "Pixel 8 Pro",
    device_uuid: "fg-dev-001-pixel8",
    is_active: true,
    is_locked: false,
    ringing: false,
    lost_message: null,
    location: {
      latitude: -6.7924,
      longitude: 39.2083,
      battery_level: 84,
      recorded_at: new Date().toISOString()
    }
  },
  {
    id: 2,
    owner_id: 2,
    device_name: "Galaxy S24",
    device_uuid: "fg-dev-002-s24",
    is_active: true,
    is_locked: false,
    ringing: false,
    lost_message: null,
    location: {
      latitude: -6.8235,
      longitude: 37.6536,
      battery_level: 62,
      recorded_at: new Date().toISOString()
    }
  }
];

const auditLogs = [
  {
    id: 1,
    user_id: 1,
    device_id: null,
    action: "SYSTEM_BOOT",
    risk_level: "LOW",
    ip_address: "127.0.0.1",
    risk_reason: "Service initialized"
  }
];

function addAuditLog({ user_id = null, device_id = null, action, risk_level = "LOW", ip_address = null, risk_reason = null }) {
  const nextId = auditLogs.length ? auditLogs[auditLogs.length - 1].id + 1 : 1;
  auditLogs.unshift({
    id: nextId,
    user_id,
    device_id,
    action,
    risk_level,
    ip_address: ip_address || "0.0.0.0",
    risk_reason
  });
  if (auditLogs.length > 100) auditLogs.pop();
}

function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return res.status(401).json({ error: "Token inahitajika." });
  }

  try {
    const decoded = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
    const user = users.find((u) => u.id === decoded.id && u.email === decoded.email);
    if (!user) {
      return res.status(401).json({ error: "Token si sahihi." });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: "Imeshindwa kusoma token." });
  }
}

function requireAdmin(req, res, next) {
  if (req.user.role !== "ADMIN") {
    return res.status(403).json({ error: "Huna ruhusa ya Admin." });
  }
  next();
}

// Health check
app.get("/", (req, res) => {
  res.json({ status: "OK", service: "FindGuard API" });
});

// Login
app.post("/api/v1/auth/login", (req, res) => {
  const { email, password } = req.body || {};
  const user = users.find(
    (u) => u.email.toLowerCase() === String(email || "").trim().toLowerCase() && u.password === password
  );

  if (!user) {
    addAuditLog({
      action: "LOGIN_FAILED",
      risk_level: "MEDIUM",
      ip_address: req.ip,
      risk_reason: `Invalid login attempt for ${email || "unknown"}`
    });
    return res.status(401).json({ error: "Email au password si sahihi." });
  }

  if (user.account_status === "SUSPENDED") {
    return res.status(403).json({ error: "Akaunti imesimamishwa (SUSPENDED)." });
  }

  const tokenPayload = { id: user.id, email: user.email, role: user.role };
  const token = Buffer.from(JSON.stringify(tokenPayload)).toString("base64");

  addAuditLog({
    user_id: user.id,
    action: "LOGIN_SUCCESS",
    risk_level: "LOW",
    ip_address: req.ip,
    risk_reason: "Authenticated session started"
  });

  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      account_status: user.account_status,
      can_issue_commands: user.can_issue_commands
    }
  });
});

// List devices
app.get("/api/v1/devices", authenticate, (req, res) => {
  const list = req.user.role === "ADMIN"
    ? devices
    : devices.filter((d) => d.owner_id === req.user.id);
  res.json({ devices: list });
});

// Device location
app.get("/api/v1/devices/:id/location", authenticate, (req, res) => {
  const deviceId = Number(req.params.id);
  const device = devices.find((d) => d.id === deviceId);
  if (!device) {
    return res.status(404).json({ error: "Kifaa hakijapatikana." });
  }
  if (req.user.role !== "ADMIN" && device.owner_id !== req.user.id) {
    return res.status(403).json({ error: "Huna ruhusa ya kuona kifaa hiki." });
  }
  res.json({ location: device.location });
});

// Send command (LOCK, RING, UNLOCK, SHOW_MESSAGE)
app.post("/api/v1/devices/:id/commands", authenticate, (req, res) => {
  if (!req.user.can_issue_commands) {
    return res.status(403).json({ error: "Mamlaka ya kutuma amri yameondolewa kwenye akaunti yako." });
  }

  const deviceId = Number(req.params.id);
  const device = devices.find((d) => d.id === deviceId);
  if (!device) {
    return res.status(404).json({ error: "Kifaa hakijapatikana." });
  }
  if (req.user.role !== "ADMIN" && device.owner_id !== req.user.id) {
    return res.status(403).json({ error: "Huna ruhusa ya kudhibiti kifaa hiki." });
  }

  const { type, payload } = req.body || {};
  if (type === "LOCK") {
    device.is_locked = true;
    if (payload) device.lost_message = payload;
  } else if (type === "UNLOCK") {
    device.is_locked = false;
  } else if (type === "RING") {
    device.ringing = true;
  } else if (type === "SHOW_MESSAGE") {
    device.lost_message = payload || "Ujumbe wa dharura kutoka FindGuard";
  } else {
    return res.status(400).json({ error: "Aina ya amri haitambuliki." });
  }

  addAuditLog({
    user_id: req.user.id,
    device_id: device.id,
    action: `CMD_${type}`,
    risk_level: type === "LOCK" ? "HIGH" : "MEDIUM",
    ip_address: req.ip,
    risk_reason: payload || `Executed ${type}`
  });

  res.json({
    command: {
      device_id: device.id,
      type,
      status: "DELIVERED"
    }
  });
});

// Admin: update user enforcement
app.patch("/api/v1/admin/users/:id/enforcement", authenticate, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  const targetUser = users.find((u) => u.id === userId);
  if (!targetUser) {
    return res.status(404).json({ error: "Mtumiaji hajapatikana." });
  }

  const { account_status, can_issue_commands, reason } = req.body || {};
  if (account_status) targetUser.account_status = account_status;
  if (typeof can_issue_commands === "boolean") targetUser.can_issue_commands = can_issue_commands;

  addAuditLog({
    user_id: req.user.id,
    device_id: null,
    action: "ADMIN_ENFORCEMENT_UPDATE",
    risk_level: "HIGH",
    ip_address: req.ip,
    risk_reason: reason || `Updated user #${targetUser.id} status=${targetUser.account_status}`
  });

  res.json({
    message: "Mamlaka ya mtumiaji yamesasishwa.",
    user_id: targetUser.id,
    account_status: targetUser.account_status,
    can_issue_commands: targetUser.can_issue_commands
  });
});

// Admin: audit logs
app.get("/api/v1/admin/audit-logs", authenticate, requireAdmin, (req, res) => {
  res.json({ logs: auditLogs.slice(0, 100) });
});

app.listen(PORT, () => {
  console.log(`FindGuard API running on port ${PORT}`);
});

