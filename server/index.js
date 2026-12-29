import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.ALLOWED_ORIGIN || true }));
app.use(express.json({ limit: "30kb" }));
app.use("/api/auth/", rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false }));

const demoMode = !process.env.MSG91_AUTH_KEY || !process.env.MSG91_TEMPLATE_ID;
const jwtSecret = process.env.APP_JWT_SECRET;
if (!jwtSecret && process.env.NODE_ENV === "production") {
  console.error("APP_JWT_SECRET is required in production.");
  process.exit(1);
}
const signingSecret = jwtSecret || "local-development-only-change-this-secret";
if (process.env.NODE_ENV === "production" && !process.env.ADMIN_PHONE) {
  console.error("ADMIN_PHONE is required in production.");
  process.exit(1);
}
const adminPhone = String(process.env.ADMIN_PHONE || "9999999999").replace(/\D/g, "").slice(-10);

const initial = {
  users: [],
  bookings: [],
  workers: [
    { id: "w1", name: "Demo Electrician", phone: "9999999991", skill: "Electrician", village: "Begumganj", active: true },
    { id: "w2", name: "Demo Plumber", phone: "9999999992", skill: "Plumber", village: "Begumganj", active: true }
  ],
  villages: ["Begumganj", "Sultan Ganj", "Silwani", "Gairatganj"],
  services: [
    { id:"e1", category:"Electrician", name:"Fan Installation & Repair", price:250, description:"Fan fitting, repair aur balancing." },
    { id:"e2", category:"Electrician", name:"Light & Switch Repair", price:150, description:"Light, switch aur socket ki service." },
    { id:"e3", category:"Electrician", name:"Wiring & Fault Finding", price:350, description:"Wiring check aur electrical fault." },
    { id:"e4", category:"Electrician", name:"MCB & Fuse Repair", price:200, description:"MCB, fuse aur power issue." },
    { id:"p1", category:"Plumber", name:"Tap & Leakage Repair", price:180, description:"Tap, pipe leakage aur fitting." },
    { id:"p2", category:"Plumber", name:"Bathroom Fitting", price:400, description:"Bathroom fittings aur replacement." },
    { id:"p3", category:"Plumber", name:"Water Motor Repair", price:350, description:"Water motor aur pump service." },
    { id:"p4", category:"Plumber", name:"Drainage Blockage", price:250, description:"Drain aur pipe blockage." }
  ]
};

const dataDir = path.join(__dirname, "data");
const dbFile = path.join(dataDir, "db.json");
fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(dbFile)) fs.writeFileSync(dbFile, JSON.stringify(initial, null, 2));

let pool = null;
if (process.env.DATABASE_URL) {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === "disable" ? false : { rejectUnauthorized: false }
  });
}
async function initStore() {
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS home_expert_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query("INSERT INTO home_expert_state (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING", [JSON.stringify(initial)]);
}
async function read() {
  if (pool) {
    const result = await pool.query("SELECT data FROM home_expert_state WHERE id=1");
    return result.rows[0]?.data || structuredClone(initial);
  }
  return JSON.parse(fs.readFileSync(dbFile, "utf8"));
}
async function write(data) {
  if (pool) await pool.query("UPDATE home_expert_state SET data=$1::jsonb, updated_at=NOW() WHERE id=1", [JSON.stringify(data)]);
  else fs.writeFileSync(dbFile, JSON.stringify(data, null, 2));
}
const makeId = () => "HE" + Date.now().toString().slice(-7) + Math.floor(Math.random() * 90 + 10);
const cleanPhone = value => String(value || "").replace(/\D/g, "").slice(-10);
const phoneValid = phone => /^\d{10}$/.test(phone);

async function sendMsg91Otp(phone) {
  const url = new URL("https://control.msg91.com/api/v5/otp");
  url.searchParams.set("template_id", process.env.MSG91_TEMPLATE_ID);
  url.searchParams.set("mobile", `91${phone}`);
  url.searchParams.set("otp_length", "6");
  url.searchParams.set("otp_expiry", "5");
  const response = await fetch(url, {
    method: "POST",
    headers: { authkey: process.env.MSG91_AUTH_KEY, "content-type": "application/json" },
    body: JSON.stringify({})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.type !== "success") throw new Error(result.message || "SMS provider OTP send failed.");
}
async function verifyMsg91Otp(phone, otp) {
  const url = new URL("https://control.msg91.com/api/v5/otp/verify");
  url.searchParams.set("mobile", `91${phone}`);
  url.searchParams.set("otp", otp);
  const response = await fetch(url, { headers: { authkey: process.env.MSG91_AUTH_KEY, accept: "application/json" } });
  const result = await response.json().catch(() => ({}));
  return response.ok && result.type === "success";
}
function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    const payload = jwt.verify(token, signingSecret);
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ error: "Session expire ho gaya. Dobara login karein." });
  }
}
function admin(req, res, next) {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Admin access required." });
  next();
}
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get("/api/health", (_, res) => res.json({ ok: true, app: "HOME EXPERT", otpMode: demoMode ? "demo" : "msg91", database: pool ? "postgresql" : "local-json" }));
app.get("/api/public", asyncRoute(async (_, res) => {
  const d = await read();
  res.json({ services: d.services, villages: d.villages });
}));

app.post("/api/auth/send-otp", asyncRoute(async (req, res) => {
  const phone = cleanPhone(req.body.phone);
  if (!phoneValid(phone)) return res.status(400).json({ error: "10 digit mobile number enter karein." });
  if (demoMode) {
    if (process.env.NODE_ENV === "production") return res.status(503).json({ error: "SMS OTP abhi configure nahi hai. Admin se sampark karein." });
    console.log(`HOME EXPERT DEVELOPMENT OTP for ${phone}: 123456`);
    return res.json({ ok: true, message: "Development demo OTP ready.", demoOtp: "123456", mode: "demo" });
  }
  await sendMsg91Otp(phone);
  res.json({ ok: true, message: "OTP SMS se bhej diya gaya.", mode: "sms" });
}));
app.post("/api/auth/verify-otp", asyncRoute(async (req, res) => {
  const phone = cleanPhone(req.body.phone);
  const otp = String(req.body.otp || "").trim();
  if (!phoneValid(phone) || !/^\d{6}$/.test(otp)) return res.status(400).json({ error: "Mobile number aur 6 digit OTP check karein." });
  let verified = false;
  if (demoMode) {
    if (process.env.NODE_ENV === "production") return res.status(503).json({ error: "SMS OTP abhi configure nahi hai." });
    verified = otp === "123456";
  } else {
    verified = await verifyMsg91Otp(phone, otp);
  }
  if (!verified) return res.status(401).json({ error: "OTP galat ya expire ho gaya hai." });

  const d = await read();
  let user = d.users.find(u => u.phone === phone);
  if (!user) {
    user = { id: crypto.randomUUID(), phone, name: "Customer", role: "customer" };
    d.users.push(user);
  }
  if (phone === adminPhone) user.role = "admin";
  const worker = d.workers.find(w => w.phone === phone);
  if (worker) user = { ...user, role: "worker", name: worker.name, workerId: worker.id };
  await write(d);
  const token = jwt.sign({ id: user.id, phone: user.phone, name: user.name, role: user.role, workerId: user.workerId || null }, signingSecret, { expiresIn: "7d" });
  res.json({ token, user });
}));

app.post("/api/bookings", auth, asyncRoute(async (req, res) => {
  const { serviceId, village, address, date, time, problem, name } = req.body;
  const d = await read();
  const service = d.services.find(s => s.id === serviceId);
  if (!service || !village || !address || !date || !time) return res.status(400).json({ error: "Booking ki sabhi zaroori details bharein." });
  if (!d.villages.includes(village)) return res.status(400).json({ error: "Is area mein abhi service available nahi hai." });
  const booking = {
    id: makeId(), customerId: req.user.id, customerPhone: req.user.phone,
    customerName: String(name || req.user.name || "Customer").slice(0, 80),
    category: service.category, serviceId, serviceName: service.name, price: service.price,
    village, address: String(address).slice(0, 400), date, time,
    problem: String(problem || "").slice(0, 1000), status: "Pending",
    workerId: null, createdAt: new Date().toISOString()
  };
  d.bookings.unshift(booking);
  await write(d);
  res.json({ booking });
}));
app.get("/api/bookings", auth, asyncRoute(async (req, res) => {
  const d = await read();
  const rows = req.user.role === "admin" ? d.bookings :
    req.user.role === "worker" ? d.bookings.filter(b => b.workerId === req.user.workerId) :
    d.bookings.filter(b => b.customerId === req.user.id);
  res.json({ bookings: rows });
}));
app.patch("/api/bookings/:id", auth, asyncRoute(async (req, res) => {
  const d = await read();
  const b = d.bookings.find(x => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: "Booking nahi mili." });
  if (req.user.role !== "admin" && !(req.user.role === "worker" && b.workerId === req.user.workerId)) return res.status(403).json({ error: "Permission nahi hai." });
  const allowed = ["Pending", "Accepted", "Assigned", "On The Way", "Completed", "Cancelled"];
  if (req.body.status && allowed.includes(req.body.status)) b.status = req.body.status;
  if (req.body.workerId !== undefined && req.user.role === "admin") {
    const worker = d.workers.find(w => w.id === req.body.workerId && w.skill === b.category);
    if (req.body.workerId && !worker) return res.status(400).json({ error: "Is service ke liye valid worker select karein." });
    b.workerId = worker?.id || null;
    if (worker) b.status = "Assigned";
  }
  await write(d);
  res.json({ booking: b });
}));
app.get("/api/admin/overview", auth, admin, asyncRoute(async (_, res) => {
  const d = await read();
  res.json({
    bookings: d.bookings, workers: d.workers, services: d.services, villages: d.villages,
    stats: { total: d.bookings.length, pending: d.bookings.filter(b => b.status === "Pending").length, completed: d.bookings.filter(b => b.status === "Completed").length }
  });
}));
app.post("/api/admin/workers", auth, admin, asyncRoute(async (req, res) => {
  const d = await read();
  const { name, phone: rawPhone, skill, village } = req.body;
  const phone = cleanPhone(rawPhone);
  if (!name || !phoneValid(phone) || !["Electrician", "Plumber"].includes(skill)) return res.status(400).json({ error: "Worker ka naam, valid mobile aur skill bharein." });
  if (d.workers.some(w => w.phone === phone)) return res.status(409).json({ error: "Ye mobile number worker list mein pehle se hai." });
  const worker = { id: crypto.randomUUID(), name: String(name).slice(0, 80), phone, skill, village: village || "Begumganj", active: true };
  d.workers.push(worker);
  await write(d);
  res.json({ worker });
}));
app.patch("/api/admin/services/:id", auth, admin, asyncRoute(async (req, res) => {
  const d = await read();
  const s = d.services.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: "Service nahi mili." });
  if (req.body.price !== undefined) s.price = Math.max(0, Math.min(100000, Number(req.body.price) || 0));
  if (req.body.name) s.name = String(req.body.name).slice(0, 100);
  await write(d);
  res.json({ service: s });
}));
app.post("/api/admin/villages", auth, admin, asyncRoute(async (req, res) => {
  const d = await read();
  const village = String(req.body.village || "").trim().slice(0, 80);
  if (!village) return res.status(400).json({ error: "Village name enter karein." });
  if (!d.villages.includes(village)) d.villages.push(village);
  await write(d);
  res.json({ villages: d.villages });
}));

const dist = path.join(__dirname, "..", "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get("*", (req, res) => res.sendFile(path.join(dist, "index.html")));
}
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Server mein dikkat aayi. Kripya dobara koshish karein." });
});

const port = process.env.PORT || 3001;
initStore().then(() => app.listen(port, "0.0.0.0", () => {
  console.log(`HOME EXPERT server running on ${port}; OTP=${demoMode ? "DEMO" : "MSG91"}; DB=${pool ? "PostgreSQL" : "local JSON"}`);
})).catch(err => { console.error("Database initialization failed:", err); process.exit(1); });
