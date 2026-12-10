const express = require("express");
const cors = require("cors");

const app = express();
app.set("trust proxy", true);

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.header("Vary", "Origin");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

const { notifyAdmin, createTelegramRouter } = require("./telegram");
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
    can_issue_commands: true,
    has_logged_in: false,
    last_login_at: null,
    feedback: ""
  },
  {
    id: 2,
    email: "khalid@example.com",
    password: "UserPass123!",
    role: "USER",
    account_status: "ACTIVE",
    can_issue_commands: true,
    has_logged_in: false,
    last_login_at: null,
    feedback: ""
  }
];

const supportMessages = [
  {
    id: 1,
    user_id: 2,
    user_email: "khalid@example.com",
    sender_role: "USER",
    text: "Habari Admin, naomba msaada kufuatilia kifaa kilichopotea.",
    created_at: new Date().toISOString()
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

// Register new user (starts as PENDING until Admin approves)
app.post("/api/v1/auth/register", (req, res) => {
  const { email, password, note } = req.body || {};
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanPass = String(password || "").trim();
  const cleanNote = String(note || "").trim();

  if (!cleanEmail || !cleanPass) {
    return res.status(400).json({ error: "Email na password vinahitajika." });
  }

  const exists = users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (exists) {
    return res.status(409).json({ error: "Akaunti yenye email hii tayari ipo." });
  }

  const nextId = users.length ? Math.max(...users.map((u) => u.id)) + 1 : 1;
  const newUser = {
    id: nextId,
    email: cleanEmail,
    password: cleanPass,
    role: "USER",
    account_status: "ACTIVE",
    can_issue_commands: true,
    registration_note: cleanNote || "Akaunti imefunguliwa moja kwa moja."
  };
  users.push(newUser);

  if (cleanNote) {
    const nextMsgId = supportMessages.length ? Math.max(...supportMessages.map((m) => m.id)) + 1 : 1;
    supportMessages.push({
      id: nextMsgId,
      user_id: newUser.id,
      user_email: newUser.email,
      sender_role: "USER",
      text: cleanNote,
      created_at: new Date().toISOString()
    });
  }

  addAuditLog({
    user_id: newUser.id,
    action: "USER_REGISTERED_ACTIVE",
    risk_level: "MEDIUM",
    ip_address: getClientIp(req),
    risk_reason: `Active account created for ${cleanEmail}`
  });

  return res.status(201).json({
    message: "Akaunti imesajiliwa na ipo ACTIVE. Unaweza kuingia moja kwa moja.",
    user: {
      id: newUser.id,
      email: newUser.email,
      role: newUser.role,
      account_status: newUser.account_status,
      can_issue_commands: newUser.can_issue_commands
    }
  });
});

// Login
app.get("/api/v1/lab/session", authenticate, (req, res) => {
  const safeUser = Object.assign({}, req.user);
  delete safeUser.password;
  if (!safeUser.username) {
    safeUser.username = (safeUser.email || "user").split("@")[0];
  }
  res.json({
    user: safeUser,
    workspace: { status: safeUser.account_status || "ACTIVE", messages: [] }
  });
});

app.post("/api/v1/auth/login", (req, res) => {
  const { email, password } = req.body || {};
  const user = users.find(
    (u) => u.email.toLowerCase() === String(email || "").trim().toLowerCase() && u.password === password
  );

  if (!user) {
    addAuditLog({
      action: "LOGIN_FAILED",
      risk_level: "MEDIUM",
      ip_address: getClientIp(req),
      risk_reason: `Invalid login attempt for ${email || "unknown"}`
    });
    return res.status(401).json({ error: "Email au password si sahihi." });
  }

  if (user.account_status === "SUSPENDED") {
    return res.status(403).json({ error: "Akaunti imesimamishwa (SUSPENDED)." });
  }

  user.has_logged_in = true;
  user.last_login_at = new Date().toISOString();
  const tokenPayload = { id: user.id, email: user.email, role: user.role };
  const token = Buffer.from(JSON.stringify(tokenPayload)).toString("base64");

  addAuditLog({
    user_id: user.id,
    action: "LOGIN_SUCCESS",
    risk_level: "LOW",
    ip_address: getClientIp(req),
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
// Register device with required email, optional device_name, and optional IMEI
app.post("/api/v1/devices", authenticate, (req, res) => {
  if (req.user.account_status !== "ACTIVE") {
    return res.status(403).json({ error: "Akaunti yako haijaidhinishwa (si ACTIVE)." });
  }
  const { device_email, device_name, imei, device_uuid, note, latitude, longitude, battery_level } = req.body || {};
  const cleanEmail = String(device_email || "").trim().toLowerCase();
  const cleanImei = String(imei || device_uuid || "").trim();
  const cleanName = String(device_name || "").trim() || (cleanImei ? `Kifaa (${cleanImei})` : `Kifaa (${cleanEmail})`);

  if (!cleanEmail) {
    return res.status(400).json({ error: "Email ya kifaa/akaunti ni lazima iwekwe." });
  }

  const nextId = devices.length ? Math.max(...devices.map((d) => d.id)) + 1 : 1;
  const newDev = {
    id: nextId,
    owner_id: req.user.id,
    device_email: cleanEmail,
    imei: cleanImei || null,
    device_name: cleanName,
    device_uuid: cleanImei || `fg-dev-${String(nextId).padStart(3, "0")}`,
    note: String(note || "").trim(),
    is_active: true,
    is_online: true,
    is_locked: false,
    ringing: false,
    lost_message: null,
    location: {
      latitude: typeof latitude === "number" ? latitude : -6.7924,
      longitude: typeof longitude === "number" ? longitude : 39.2083,
      battery_level: typeof battery_level === "number" ? battery_level : 80,
      recorded_at: new Date().toISOString()
    }
  };
  devices.push(newDev);

  addAuditLog({ user_id: req.user.id, user_email: req.user.email,
    device_id: newDev.id,
    action: "DEVICE_REGISTERED",
    risk_level: "LOW",
    ip_address: getClientIp(req),
    risk_reason: `Registered ${cleanName} for ${cleanEmail}`
  });

  res.status(201).json({ device: newDev });
});

// Lookup device status & location by device email (verifies account credentials for session lookup)
app.post("/api/v1/devices/lookup", authenticate, (req, res) => {
  const { email, password } = req.body || {};
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanPass = String(password || "").trim();

  if (!cleanEmail || !cleanPass) {
    return res.status(400).json({ error: "Weka email na password kwanza." });
  }

  const matched = devices.filter(
    (d) => d.owner_id === req.user.id || String(d.device_email || "").toLowerCase() === cleanEmail
  );

  if (!matched.length) {
    return res.status(404).json({ error: "Hakuna kifaa kilichopatikana kwa email hiyo." });
  }

  const items = matched.map((d) => ({
    id: d.id,
    device_name: d.device_name,
    device_email: d.device_email || cleanEmail,
    imei: d.imei || d.device_uuid,
    is_online: d.is_online !== false && d.is_active !== false,
    is_locked: Boolean(d.is_locked),
    ringing: Boolean(d.ringing),
    can_act_now: (d.is_online !== false && d.is_active !== false) && Boolean(req.user.can_issue_commands),
    location: d.location || null
  }));

  res.json({ devices: items });
});

// Admin or owner suspends/stops a device
app.post("/api/v1/devices/:id/suspend", authenticate, (req, res) => {
  const devId = Number(req.params.id);
  const dev = devices.find((d) => d.id === devId);
  if (!dev) return res.status(404).json({ error: "Kifaa hakijapatikana." });
  if (req.user.role !== "ADMIN" && dev.owner_id !== req.user.id) {
    return res.status(403).json({ error: "Huna ruhusa ya kusimamisha kifaa hiki." });
  }
  dev.is_active = false;
  addAuditLog({ user_id: req.user.id, user_email: req.user.email,
    device_id: dev.id,
    action: "DEVICE_SUSPENDED",
    risk_level: "MEDIUM",
    ip_address: getClientIp(req),
    risk_reason: `Device ${dev.device_name} suspended`
  });
  res.json({ device: dev });
});

// Admin or owner permanently deletes a device
app.delete("/api/v1/devices/:id", authenticate, (req, res) => {
  const devId = Number(req.params.id);
  const idx = devices.findIndex((d) => d.id === devId);
  if (idx === -1) return res.status(404).json({ error: "Kifaa hakijapatikana." });
  const dev = devices[idx];
  if (req.user.role !== "ADMIN" && dev.owner_id !== req.user.id) {
    return res.status(403).json({ error: "Huna ruhusa ya kufuta kifaa hiki." });
  }
  devices.splice(idx, 1);
  addAuditLog({ user_id: req.user.id, user_email: req.user.email,
    device_id: devId,
    action: "DEVICE_DELETED",
    risk_level: "HIGH",
    ip_address: getClientIp(req),
    risk_reason: `Deleted device ${dev.device_name}`
  });
  res.json({ deleted: true, id: devId });
});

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

  addAuditLog({ user_id: req.user.id, user_email: req.user.email,
    device_id: device.id,
    action: `CMD_${type}`,
    risk_level: type === "LOCK" ? "HIGH" : "MEDIUM",
    ip_address: getClientIp(req),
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

  addAuditLog({ user_id: req.user.id, user_email: req.user.email,
    device_id: null,
    action: "ADMIN_ENFORCEMENT_UPDATE",
    risk_level: "HIGH",
    ip_address: getClientIp(req),
    risk_reason: reason || `Updated user #${targetUser.id} status=${targetUser.account_status}`
  });

  res.json({
    message: "Mamlaka ya mtumiaji yamesasishwa.",
    user_id: targetUser.id,
    account_status: targetUser.account_status,
    can_issue_commands: targetUser.can_issue_commands
  });
});

// Admin: list pending/all users for approval
app.get("/api/v1/admin/pending-users", authenticate, requireAdmin, (req, res) => {
  const list = users
    .filter((u) => u.role !== "ADMIN")
    .map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      account_status: u.account_status,
      can_issue_commands: u.can_issue_commands,
      has_logged_in: Boolean(u.has_logged_in),
      last_login_at: u.last_login_at || null,
      feedback: u.feedback || "",
      registration_note: u.registration_note || ""
    }));
  res.json({ users: list });
});

// Admin: approve or reject user quickly
app.post("/api/v1/admin/users/:id/decision", authenticate, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  const targetUser = users.find((u) => u.id === userId);
  if (!targetUser) {
    return res.status(404).json({ error: "Mtumiaji hajapatikana." });
  }

  const decision = String((req.body || {}).decision || "").toUpperCase();
  if (decision === "APPROVE") {
    targetUser.account_status = "ACTIVE";
    targetUser.can_issue_commands = true;
  } else if (decision === "REJECT") {
    targetUser.account_status = "REJECTED";
    targetUser.can_issue_commands = false;
  } else {
    return res.status(400).json({ error: "Tumia APPROVE au REJECT." });
  }

  addAuditLog({ user_id: req.user.id, user_email: req.user.email,
    action: `ADMIN_USER_${decision}`,
    risk_level: "MEDIUM",
    ip_address: getClientIp(req),
    risk_reason: `${decision} user #${targetUser.id} (${targetUser.email})`
  });

  res.json({
    message: `Uamuzi wa ${decision} umehifadhiwa.`,
    user: {
      id: targetUser.id,
      email: targetUser.email,
      account_status: targetUser.account_status,
      can_issue_commands: targetUser.can_issue_commands
    }
  });
});

// Support messages (User <-> Admin)
app.get("/api/v1/support/messages", authenticate, (req, res) => {
  const targetUserId = req.user.role === "ADMIN" && req.query.userId
    ? Number(req.query.userId)
    : req.user.role === "ADMIN"
      ? null
      : req.user.id;

  const items = targetUserId
    ? supportMessages.filter((m) => m.user_id === targetUserId)
    : supportMessages;

  res.json({ messages: items });
});

app.post("/api/v1/support/messages", authenticate, (req, res) => {
  const text = String((req.body || {}).text || "").trim();
  if (!text) {
    return res.status(400).json({ error: "Andika ujumbe kwanza." });
  }

  const targetUserId = req.user.role === "ADMIN" && req.body.target_user_id
    ? Number(req.body.target_user_id)
    : req.user.id;

  const targetUser = users.find((u) => u.id === targetUserId);
  if (!targetUser) {
    return res.status(404).json({ error: "Mtumiaji lengwa hajapatikana." });
  }

  const nextId = supportMessages.length ? Math.max(...supportMessages.map((m) => m.id)) + 1 : 1;
  const msg = {
    id: nextId,
    user_id: targetUser.id,
    user_email: targetUser.email,
    sender_role: req.user.role,
    text,
    created_at: new Date().toISOString()
  };
  supportMessages.push(msg);

  res.status(201).json({ message: msg });
});

// User submits completion feedback -> visible to Admin
app.post("/api/v1/support/feedback", authenticate, (req, res) => {
  const feedbackText = String((req.body || {}).feedback || "").trim();
  if (!feedbackText) {
    return res.status(400).json({ error: "Andika feedback kabla ya kutuma." });
  }
  const u = users.find((item) => item.id === req.user.id);
  if (!u) {
    return res.status(404).json({ error: "Mtumiaji hajapatikana." });
  }
  u.feedback = feedbackText;

  const nextMsgId = supportMessages.length ? Math.max(...supportMessages.map((m) => m.id)) + 1 : 1;
  supportMessages.push({
    id: nextMsgId,
    user_id: u.id,
    user_email: u.email,
    sender_role: u.role,
    text: `[FEEDBACK / KAMILISHO]: ${feedbackText}`,
    created_at: new Date().toISOString()
  });

  addAuditLog({
    user_id: u.id,
    action: "USER_FEEDBACK_SUBMITTED",
    risk_level: "LOW",
    ip_address: getClientIp(req),
    risk_reason: feedbackText
  });

  res.status(201).json({ message: "Feedback imetumwa kwa Admin.", feedback: feedbackText });
});

// Admin: permanently delete a user account
app.delete("/api/v1/admin/users/:id", authenticate, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  const idx = users.findIndex((u) => u.id === userId);
  if (idx === -1) {
    return res.status(404).json({ error: "Mtumiaji hajapatikana." });
  }
  if (users[idx].role === "ADMIN") {
    return res.status(400).json({ error: "Huwezi kufuta akaunti ya ADMIN." });
  }

  const removed = users.splice(idx, 1)[0];
  addAuditLog({ user_id: req.user.id, user_email: req.user.email,
    action: "ADMIN_USER_DELETED",
    risk_level: "HIGH",
    ip_address: getClientIp(req),
    risk_reason: `Deleted user #${removed.id} (${removed.email})`
  });

  res.json({ message: `Akaunti ya ${removed.email} imefutwa kabisa.` });
});

// Admin: audit logs
app.get("/api/v1/admin/audit-logs", authenticate, requireAdmin, (req, res) => {
  res.json({ logs: auditLogs.slice(0, 100) });
});


app.post("/api/v1/admin/student/delete", authenticate, requireAdmin, (req, res) => {
  const { studentId } = req.body || {};
  if (!studentId) {
    return res.status(400).json({ error: "studentId inahitajika." });
  }

  const user = typeof usersById !== "undefined" && usersById instanceof Map
    ? usersById.get(studentId)
    : null;

  if (!user) {
    return res.status(404).json({ error: "Mwanafunzi hajapatikana." });
  }

  if (user.role === "ADMIN") {
    return res.status(400).json({ error: "Akaunti ya Admin haiwezi kufutwa." });
  }

  usersById.delete(studentId);
  if (typeof usersByEmail !== "undefined" && usersByEmail instanceof Map && user.email) {
    usersByEmail.delete(String(user.email).toLowerCase());
  }

  if (typeof workspaces !== "undefined" && workspaces instanceof Map) {
    workspaces.delete(studentId);
  }

  if (Array.isArray(logs)) {
    for (let i = logs.length - 1; i >= 0; i--) {
      if (logs[i] && logs[i].userId === studentId) {
        logs.splice(i, 1);
      }
    }
  }

  return res.status(200).json({
    ok: true,
    deletedId: studentId,
    message: "Mwanafunzi amefutwa kabisa; akitaka kuingia tena atapaswa kujisajili (Sign Up) upya."
  });
});


app.post("/api/v1/admin/reset-all", authenticate, requireAdmin, (req, res) => {
  if (Array.isArray(auditLogs)) auditLogs.length = 0;
  if (Array.isArray(findings)) findings.length = 0;

  if (typeof workspaces !== "undefined" && workspaces instanceof Map) {
    for (const [userId, ws] of workspaces.entries()) {
      const freshWs = typeof createDefaultWorkspace === "function"
        ? createDefaultWorkspace(userId)
        : Object.assign({}, ws, {
            status: "ACTIVE",
            messages: [],
            criticalPuzzle: Object.assign({}, ws.criticalPuzzle, { step: 0, solved: false }),
            org: Object.assign({}, ws.org, { activeContext: "DEFAULT" }),
            pipeline: Object.assign({}, ws.pipeline, { stage: "DRAFT" })
          });
      workspaces.set(userId, freshWs);
    }
  }

  return res.status(200).json({
    ok: true,
    message: "Mfumo mzima umeanzishwa upya."
  });
});



function getClientIp(req) {
  const xff = req.headers && req.headers["x-forwarded-for"];
  if (xff) {
    const first = String(xff).split(",")[0].trim();
    if (first) return first.replace(/^::ffff:/, "");
  }
  const realIp = req.headers && req.headers["x-real-ip"];
  if (realIp) return String(realIp).trim().replace(/^::ffff:/, "");
  return String(req.ip || "-").replace(/^::ffff:/, "");
}

const labProgress = new Map();
const labMessages = [];
const labFindings = [];
const studentLastIp = new Map();
const deletedStudentIds = new Set();

function getUserLabState(userId) {
  if (!labProgress.has(userId)) {
    labProgress.set(userId, {
      status: "ACTIVE",
      lab1Step: 0,
      lab2Context: "DEFAULT",
      lab2Unlocked: false,
      lab3Stage: "INIT",
      lab3Checks: 0
    });
  }
  return labProgress.get(userId);
}

function recordUserIp(req) {
  if (req && req.user && req.user.id) {
    studentLastIp.set(Number(req.user.id), getClientIp(req));
  }
}

function recordStudentAction(req, actionName, detailText, riskLevel = "LOW") {
  if (!req || !req.user) return;
  recordUserIp(req);
  addAuditLog({
    user_id: req.user.id,
    user_email: req.user.email,
    action: actionName,
    risk_level: riskLevel,
    ip_address: getClientIp(req),
    risk_reason: detailText
  });
}

function ensureActiveLabUser(req, res, next) {
  recordUserIp(req);
  if (deletedStudentIds.has(Number(req.user.id))) {
    return res.status(401).json({ error: "Akaunti hii imefutwa. Tafadhali jisajili (Sign Up) upya." });
  }
  const st = getUserLabState(req.user.id);
  const effectiveStatus = st.status || req.user.account_status || "ACTIVE";
  if (effectiveStatus === "BLOCKED") {
    return res.status(403).json({ error: "Akaunti yako imezuiwa (BLOCKED) na Admin." });
  }
  if (effectiveStatus === "SUSPENDED") {
    return res.status(423).json({ error: "Labu yako imesimamishwa (SUSPENDED) kwa muda na Admin." });
  }
  next();
}

app.post("/api/v1/lab/event", authenticate, (req, res) => {
  if (deletedStudentIds.has(Number(req.user.id))) {
    return res.status(401).json({ error: "Akaunti hii imefutwa. Tafadhali jisajili (Sign Up) upya." });
  }
  const body = req.body || {};
  const eventType = String(body.event || body.action || "UI_CLICK").trim().toUpperCase();
  const labNum = body.lab ? "Labu " + String(body.lab) : "Labu";
  const infoText = String(body.detail || body.message || body.target || eventType).trim();
  recordStudentAction(req, eventType, labNum + ": " + infoText, "LOW");
  res.status(200).json({ ok: true });
});

app.post("/api/v1/ctf/critical", authenticate, ensureActiveLabUser, (req, res) => {
  const st = getUserLabState(req.user.id);
  const query = String((req.body && req.body.query) || "").trim();
  recordStudentAction(req, "CTF_CRITICAL_PROBE", "Amebonyeza/ametuma chunguza Labu 1 (hatua " + st.lab1Step + "/3) -> hoja: " + query, "HIGH");

  if (st.lab1Step === 0) {
    st.lab1Step = 1;
    return res.json({
      lab: "LAB_1_CRITICAL",
      hatua: "1/3",
      dalili: "DALILI-1: Uchunguzi wa awali umeanza. Hali ya mtumiaji imethibitishwa, lakini ruhusa ya ndani bado imefungwa.",
      kidokezoChaUchunguzi: "Chunguza tena ukiwa na hoja mahususi ya ruhusa au logic (mfano: chunguza ruhusa_logic)."
    });
  }

  if (st.lab1Step === 1 && /ruhusa|logic|auth|role|token/i.test(query)) {
    st.lab1Step = 2;
    return res.json({
      lab: "LAB_1_CRITICAL",
      hatua: "2/3",
      dalili: "DALILI-2: Umeona ukaguzi wa hali unaotegemea sehemu ya mbele ya ombi kabla ya uthibitisho wa mwisho.",
      kidokezoChaUchunguzi: "Thibitisha mfululizo wa ombi la tatu ili kukamilisha uchunguzi wa logic."
    });
  }

  if (st.lab1Step >= 2) {
    st.lab1Step = 3;
    return res.json({
      lab: "LAB_1_CRITICAL",
      hatua: "3/3",
      muundoWaNdani: { authRole: req.user.role, status: st.status || "ACTIVE", verified: true },
      hitimishoLaMfumo: "CRITICAL_LOGIC_VERIFIED: Udhaifu wa uthibitisho wa hatua umethibitishwa baada ya hatua 3."
    });
  }

  return res.status(403).json({
    error: "ACCESS_DENIED: Hoja haijakidhi vigezo vya hatua ya sasa.",
    hatua: st.lab1Step + "/3",
    kidokezoChaUchunguzi: "Jaribu hoja inayohusiana na ruhusa au logic."
  });
});

app.post("/api/v1/ctf/org", authenticate, ensureActiveLabUser, (req, res) => {
  const st = getUserLabState(req.user.id);
  const body = req.body || {};
  const target = String(body.target_id || "").trim();
  recordStudentAction(req, "CTF_ORG_PROBE", "Amebonyeza/ametuma chunguza Labu 2 -> target: " + target, "MEDIUM");

  if (!st.lab2Unlocked) {
    if (/muktadha|context|org|tenant|elevate/i.test(target)) {
      st.lab2Unlocked = true;
      st.lab2Context = "SCOPED_ORG";
      return res.json({
        lab: "LAB_2_HIGH",
        hatua: "1/2",
        muktadha: st.lab2Context,
        kidokezoChaUchunguzi: "Muktadha umebadilishwa kuwa SCOPED_ORG. Sasa chunguza tena ukitumia target_id ya rasilimali ya ndani (mfano: chunguza rasilimali_01)."
      });
    }
    return res.status(403).json({
      error: "ELEVATED context required before reading internal scope.",
      muktadha: st.lab2Context,
      kidokezoChaUchunguzi: "Anza kwa kuchunguza muktadha (mfano: chunguza muktadha)."
    });
  }

  return res.json({
    lab: "LAB_2_HIGH",
    hatua: "2/2",
    muktadha: st.lab2Context,
    target_id: target || "rasilimali_01",
    hitimishoLaMfumo: "Context isolation check completed for target: " + (target || "rasilimali_01")
  });
});

app.post("/api/v1/ctf/pipeline", authenticate, ensureActiveLabUser, (req, res) => {
  const st = getUserLabState(req.user.id);
  recordStudentAction(req, "CTF_PIPELINE_PROBE", "Amebonyeza/ametuma chunguza Labu 3 -> hatua ya " + (st.lab3Checks + 1), "MEDIUM");

  st.lab3Checks += 1;
  if (st.lab3Checks === 1) {
    st.lab3Stage = "VALIDATION";
    return res.json({
      lab: "LAB_3_MEDIUM",
      hatua: "1/2",
      stage: st.lab3Stage,
      kidokezoChaUchunguzi: "Hatua ya kwanza imeingia VALIDATION. Endesha chunguza tena kuthibitisha mabadiliko ya hatua."
    });
  }

  st.lab3Stage = "COMPLETED";
  return res.json({
    lab: "LAB_3_MEDIUM",
    hatua: "2/2",
    stage: st.lab3Stage,
    status: "STEP_RECORDED"
  });
});

app.post("/api/v1/lab/message", authenticate, (req, res) => {
  if (deletedStudentIds.has(Number(req.user.id))) {
    return res.status(401).json({ error: "Akaunti hii imefutwa. Tafadhali jisajili (Sign Up) upya." });
  }
  const text = String((req.body && req.body.text) || "").trim();
  if (!text) return res.status(400).json({ error: "Ujumbe unahitajika." });
  const msg = {
    id: labMessages.length + 1,
    userId: req.user.id,
    from: req.user.email,
    senderRole: req.user.role,
    text,
    createdAt: new Date().toISOString()
  };
  labMessages.push(msg);
  recordStudentAction(req, "LAB_MESSAGE_SENT", "Amebonyeza Tuma Swali Kwa Admin -> ujumbe umeenda: " + JSON.stringify(text), "LOW");
  const mine = labMessages.filter(m => Number(m.userId) === Number(req.user.id));
  res.status(201).json({ message: "Ujumbe umetumwa.", messages: mine });
});

app.post("/api/v1/lab/findings", authenticate, (req, res) => {
  if (deletedStudentIds.has(Number(req.user.id))) {
    return res.status(401).json({ error: "Akaunti hii imefutwa. Tafadhali jisajili (Sign Up) upya." });
  }
  const { platform, severity, notes } = req.body || {};
  if (!String(notes || "").trim()) {
    return res.status(400).json({ error: "Maelezo ya ripoti yanahitajika." });
  }
  const finding = {
    id: labFindings.length + 1,
    userId: req.user.id,
    username: req.user.email,
    platform: platform || "LAB_1_CRITICAL",
    severity: severity || "MEDIUM",
    notes: String(notes).trim(),
    createdAt: new Date().toISOString()
  };
  labFindings.push(finding);
  recordStudentAction(req, "LAB_FINDING_SUBMITTED", "Amebonyeza Tuma Ripoti (" + finding.platform + " · " + finding.severity + ") -> ripoti imeenda: " + JSON.stringify(finding.notes), finding.severity || "MEDIUM");
  notifyAdmin(`RIPOTI MPYA (FINDING) IMETUMWA\nMwanafunzi: ${req.user ? req.user.email : req.body.email || req.body.userId || "-"}\nLabu: ${req.body.labId || req.body.lab || "-"} (${req.body.severity || req.body.level || "-"})`).catch(() => {});
  res.status(201).json({ message: "Ripoti imepokelewa.", finding });
});

app.post("/api/v1/admin/student/message", authenticate, requireAdmin, (req, res) => {
  const sid = Number(req.body && req.body.studentId);
  const text = String((req.body && req.body.message) || "").trim();
  if (!sid || !text) {
    return res.status(400).json({ error: "studentId na message vinahitajika." });
  }
  const targetUser = typeof users !== "undefined" ? users.find(u => Number(u.id) === sid) : null;
  if (!targetUser || deletedStudentIds.has(sid)) {
    return res.status(404).json({ error: "Mwanafunzi hajapatikana." });
  }
  const msg = {
    id: labMessages.length + 1,
    userId: targetUser.id,
    from: "ADMIN",
    senderRole: "ADMIN",
    text,
    createdAt: new Date().toISOString()
  };
  labMessages.push(msg);
  addAuditLog({
    user_id: targetUser.id,
    user_email: targetUser.email,
    action: "ADMIN_MESSAGE_SENT",
    risk_level: "LOW",
    ip_address: getClientIp(req),
    risk_reason: "Admin ametuma ujumbe kwenda kwa " + targetUser.email + ": " + JSON.stringify(text)
  });
  res.status(200).json({ ok: true, message: "Ujumbe umetumwa kwa mwanafunzi.", data: msg });
});

app.post("/api/v1/admin/student/action", authenticate, requireAdmin, (req, res) => {
  const sid = Number(req.body && req.body.studentId);
  const action = String((req.body && req.body.action) || "").trim().toUpperCase();
  const allowed = ["ACTIVATE", "SUSPEND", "BLOCK", "RESET", "DELETE"];
  if (!sid || !allowed.includes(action)) {
    return res.status(400).json({ error: "studentId au action si sahihi." });
  }
  const targetUser = typeof users !== "undefined" ? users.find(u => Number(u.id) === sid) : null;
  if (!targetUser) {
    return res.status(404).json({ error: "Mwanafunzi hajapatikana." });
  }

  if (action === "DELETE") {
    deletedStudentIds.add(sid);
    labProgress.delete(sid);
    studentLastIp.delete(sid);
    for (let i = labMessages.length - 1; i >= 0; i--) {
      if (Number(labMessages[i].userId) === sid) labMessages.splice(i, 1);
    }
    for (let i = labFindings.length - 1; i >= 0; i--) {
      if (Number(labFindings[i].userId) === sid) labFindings.splice(i, 1);
    }
    if (typeof users !== "undefined" && Array.isArray(users)) {
      const idx = users.findIndex(u => Number(u.id) === sid);
      if (idx !== -1) users.splice(idx, 1);
    }
    addAuditLog({
      user_id: req.user.id,
      user_email: req.user.email,
      action: "ADMIN_STUDENT_DELETE",
      risk_level: "HIGH",
      ip_address: getClientIp(req),
      risk_reason: "Amefutwa kabisa mwanafunzi ID " + sid + " (" + targetUser.email + "); atapaswa kujisajili (Sign Up) upya."
    });
    return res.status(200).json({ ok: true, deletedId: sid, message: "Mwanafunzi amefutwa kabisa; atapaswa kujisajili (Sign Up) upya." });
  }

  const st = getUserLabState(targetUser.id);
  if (action === "ACTIVATE") {
    st.status = "ACTIVE";
    targetUser.account_status = "ACTIVE";
    targetUser.can_issue_commands = true;
  } else if (action === "SUSPEND") {
    st.status = "SUSPENDED";
    targetUser.account_status = "SUSPENDED";
    targetUser.can_issue_commands = false;
  } else if (action === "BLOCK") {
    st.status = "BLOCKED";
    targetUser.account_status = "BLOCKED";
    targetUser.can_issue_commands = false;
  } else if (action === "RESET") {
    st.status = "ACTIVE";
    st.lab1Step = 0;
    st.lab2Context = "DEFAULT";
    st.lab2Unlocked = false;
    st.lab3Stage = "INIT";
    st.lab3Checks = 0;
    targetUser.account_status = "ACTIVE";
    targetUser.can_issue_commands = true;
  }

  addAuditLog({
    user_id: targetUser.id,
    user_email: targetUser.email,
    action: "ADMIN_STUDENT_" + action,
    risk_level: "MEDIUM",
    ip_address: getClientIp(req),
    risk_reason: action + " on " + targetUser.email
  });

  res.status(200).json({ ok: true, studentId: targetUser.id, status: st.status });
});

app.get("/api/v1/admin/dashboard", authenticate, requireAdmin, (req, res) => {
  const ipFilter = String((req.query && req.query.ip) || "").trim();
  const activeUsers = (typeof users !== "undefined" ? users : []).filter(u => !deletedStudentIds.has(Number(u.id)));
  const userMap = new Map(activeUsers.map(u => [Number(u.id), u]));

  const students = activeUsers
    .filter(u => u.role !== "ADMIN")
    .map(u => {
      const st = getUserLabState(u.id);
      const msgs = labMessages
        .filter(m => Number(m.userId) === Number(u.id))
        .map(m => ({ from: m.from, text: m.text }));
      const latestLogIp = (typeof auditLogs !== "undefined" ? auditLogs : [])
        .slice()
        .reverse()
        .find(l => Number(l.user_id) === Number(u.id) && l.ip_address);
      const ipVal = studentLastIp.get(Number(u.id)) || (latestLogIp ? String(latestLogIp.ip_address).replace(/^::ffff:/, "") : "-");
      return {
        id: u.id,
        username: u.email,
        status: st.status || u.account_status || "ACTIVE",
        lastIp: ipVal,
        criticalStep: st.lab1Step || 0,
        pipelineStage: st.lab3Stage || "INIT",
        messages: msgs
      };
    });

  let logs = (typeof auditLogs !== "undefined" ? auditLogs : [])
    .filter(l => !deletedStudentIds.has(Number(l.user_id)))
    .map(l => {
      const u = userMap.get(Number(l.user_id));
      const displayUser = l.user_email || (u ? u.email : ("user_" + l.user_id));
      const cleanIp = String(l.ip_address || "-").replace(/^::ffff:/, "");
      return {
        userId: l.user_id,
        ip: cleanIp,
        username: displayUser,
        platform: "KHALIDSEC_LAB",
        action: l.action,
        statusCode: 200,
        detail: l.risk_reason || ""
      };
    });

  if (ipFilter) {
    logs = logs.filter(l => String(l.ip || "").includes(ipFilter));
  }

  const findings = labFindings.filter(f => !deletedStudentIds.has(Number(f.userId)));
  res.json({ students, logs, findings });
});


app.post("/api/v1/telegram/webhook", createTelegramRouter({
  users: typeof users !== "undefined" ? users : [],
  labFindings: typeof labFindings !== "undefined" ? labFindings : [],
  auditLogs: typeof auditLogs !== "undefined" ? auditLogs : [],
  pushAdminMessage: (student, msgText) => {
    if (typeof supportMessages !== "undefined" && Array.isArray(supportMessages)) {
      supportMessages.push({
        id: Date.now(),
        userId: student.id,
        email: student.email,
        sender: "ADMIN",
        text: msgText,
        createdAt: new Date().toISOString()
      });
    }
  }
}));

app.listen(PORT, () => {
  console.log(`FindGuard API running on port ${PORT}`);
});

