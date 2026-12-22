require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === "production";
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "gabungwa.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE COLLATE NOCASE,
 password_hash TEXT NOT NULL,
 referral_code TEXT NOT NULL UNIQUE,
 referred_by INTEGER REFERENCES users(id),
 balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS withdrawals (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id),
 amount INTEGER NOT NULL,
 fee INTEGER NOT NULL DEFAULT 1000,
 destination TEXT NOT NULL,
 account_name TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS contacts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id),
 phone TEXT NOT NULL,
 label TEXT DEFAULT '',
 status TEXT NOT NULL DEFAULT 'disconnected',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(user_id, phone)
);
CREATE TABLE IF NOT EXISTS ledger (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL,
 amount INTEGER NOT NULL,
 note TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

const adminUsername = process.env.ADMIN_USERNAME || "admin";
const adminPassword = process.env.ADMIN_PASSWORD || "change-this-admin-password";
if (!db.prepare("SELECT id FROM users WHERE username=?").get(adminUsername)) {
  const hash = bcrypt.hashSync(adminPassword, 12);
  const code = "GW" + crypto.randomBytes(3).toString("hex").toUpperCase();
  db.prepare("INSERT INTO users(username,password_hash,referral_code) VALUES(?,?,?)")
    .run(adminUsername, hash, code);
}
const admin = db.prepare("SELECT id FROM users WHERE username=?").get(adminUsername);
db.prepare("CREATE TABLE IF NOT EXISTS admins (user_id INTEGER PRIMARY KEY REFERENCES users(id))").run();
db.prepare("INSERT OR IGNORE INTO admins(user_id) VALUES(?)").run(admin.id);

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: dataDir, table: "sessions" }),
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: isProd, maxAge: 1000 * 60 * 60 * 24 * 7 }
}));
app.use("/api", rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, message: { error: "Terlalu banyak percobaan. Coba lagi nanti." } });

function userFromSession(req) {
  if (!req.session.userId) return null;
  return db.prepare("SELECT id, username, referral_code, balance, created_at FROM users WHERE id=?").get(req.session.userId);
}
function requireAuth(req,res,next) {
  const user = userFromSession(req);
  if (!user) return res.status(401).json({error:"Silakan login terlebih dahulu."});
  req.user = user; next();
}
function requireAdmin(req,res,next) {
  if (!db.prepare("SELECT user_id FROM admins WHERE user_id=?").get(req.user.id))
    return res.status(403).json({error:"Akses admin ditolak."});
  next();
}
function cleanText(v, max=100) { return String(v ?? "").trim().slice(0,max); }

app.get("/api/me", (req,res) => {
  const user = userFromSession(req);
  if (!user) return res.json({ user: null });
  const isAdmin = !!db.prepare("SELECT user_id FROM admins WHERE user_id=?").get(user.id);
  res.json({ user, isAdmin });
});
app.post("/api/register", authLimiter, async (req,res) => {
  const username = cleanText(req.body.username, 24);
  const password = String(req.body.password || "");
  const referral = cleanText(req.body.referral, 24).toUpperCase();
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return res.status(400).json({error:"Username 3–24 karakter, gunakan huruf, angka, atau underscore."});
  if (password.length < 8 || password.length > 72) return res.status(400).json({error:"Password harus 8–72 karakter."});
  const refUser = referral ? db.prepare("SELECT id FROM users WHERE referral_code=?").get(referral) : null;
  if (referral && !refUser) return res.status(400).json({error:"Kode referral tidak ditemukan."});
  try {
    const hash = await bcrypt.hash(password, 12);
    const code = "GW" + crypto.randomBytes(3).toString("hex").toUpperCase();
    const result = db.prepare("INSERT INTO users(username,password_hash,referral_code,referred_by) VALUES(?,?,?,?)")
      .run(username, hash, code, refUser?.id || null);
    req.session.userId = Number(result.lastInsertRowid);
    res.json({ok:true});
  } catch(e) { res.status(409).json({error:"Username sudah digunakan."}); }
});
app.post("/api/login", authLimiter, async (req,res) => {
  const username = cleanText(req.body.username,24);
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE username=?").get(username);
  if (!user || !(await bcrypt.compare(password, user.password_hash)))
    return res.status(401).json({error:"Username atau password salah."});
  req.session.regenerate(err => {
    if (err) return res.status(500).json({error:"Gagal membuat sesi."});
    req.session.userId = user.id;
    res.json({ok:true});
  });
});
app.post("/api/logout", (req,res) => req.session.destroy(() => res.json({ok:true})));

app.get("/api/dashboard", requireAuth, (req,res) => {
  const totalContacts = db.prepare("SELECT COUNT(*) n FROM contacts WHERE user_id=?").get(req.user.id).n;
  const referralCount = db.prepare("SELECT COUNT(*) n FROM users WHERE referred_by=?").get(req.user.id).n;
  const withdrawals = db.prepare("SELECT * FROM withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 8").all(req.user.id);
  const ledger = db.prepare("SELECT * FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 8").all(req.user.id);
  res.json({user:req.user,totalContacts,referralCount,withdrawals,ledger});
});
app.get("/api/contacts", requireAuth, (req,res) => {
  res.json({contacts:db.prepare("SELECT id,phone,label,status,created_at FROM contacts WHERE user_id=? ORDER BY id DESC").all(req.user.id)});
});
app.post("/api/contacts", requireAuth, (req,res) => {
  const phone = cleanText(req.body.phone,20).replace(/[^\d+]/g,"");
  const label = cleanText(req.body.label,40);
  if (!/^\+?[1-9]\d{7,14}$/.test(phone)) return res.status(400).json({error:"Format nomor tidak valid. Gunakan kode negara."});
  try {
    db.prepare("INSERT INTO contacts(user_id,phone,label) VALUES(?,?,?)").run(req.user.id,phone,label);
    res.json({ok:true});
  } catch(e) { res.status(409).json({error:"Nomor sudah terdaftar."}); }
});
app.delete("/api/contacts/:id", requireAuth, (req,res) => {
  db.prepare("DELETE FROM contacts WHERE id=? AND user_id=?").run(Number(req.params.id),req.user.id);
  res.json({ok:true});
});
app.get("/api/referral", requireAuth, (req,res) => {
  const members = db.prepare("SELECT username,created_at FROM users WHERE referred_by=? ORDER BY id DESC").all(req.user.id);
  res.json({code:req.user.referral_code,count:members.length,members});
});
app.post("/api/withdraw", requireAuth, (req,res) => {
  const amount = Number(req.body.amount);
  const destination = cleanText(req.body.destination,40);
  const accountName = cleanText(req.body.accountName,60);
  const fee = 1000;
  if (!Number.isInteger(amount) || amount < 10000 || amount > 500000 || amount % 10000 !== 0)
    return res.status(400).json({error:"Nominal harus Rp10.000–Rp500.000 dengan kelipatan Rp10.000."});
  if (!destination || !accountName) return res.status(400).json({error:"Lengkapi tujuan dan nama pemilik."});
  const tx = db.transaction(() => {
    const fresh = db.prepare("SELECT balance FROM users WHERE id=?").get(req.user.id);
    if (fresh.balance < amount + fee) throw new Error("Saldo tidak mencukupi termasuk biaya admin Rp1.000.");
    db.prepare("UPDATE users SET balance=balance-? WHERE id=?").run(amount+fee,req.user.id);
    const result = db.prepare("INSERT INTO withdrawals(user_id,amount,fee,destination,account_name) VALUES(?,?,?,?,?)")
      .run(req.user.id,amount,fee,destination,accountName);
    db.prepare("INSERT INTO ledger(user_id,kind,amount,note) VALUES(?,?,?,?)")
      .run(req.user.id,"withdraw",-amount-fee,"Pengajuan withdraw #" + result.lastInsertRowid);
    return result.lastInsertRowid;
  });
  try { const id=tx(); res.json({ok:true,id}); }
  catch(e) { res.status(400).json({error:e.message}); }
});
app.get("/api/admin", requireAuth, requireAdmin, (req,res) => {
  const users = db.prepare(`SELECT u.id,u.username,u.balance,u.created_at,
    (SELECT COUNT(*) FROM contacts c WHERE c.user_id=u.id) contacts
    FROM users u ORDER BY u.id DESC LIMIT 100`).all();
  const withdrawals = db.prepare(`SELECT w.*,u.username FROM withdrawals w JOIN users u ON u.id=w.user_id
    ORDER BY w.id DESC LIMIT 100`).all();
  res.json({users,withdrawals});
});
app.post("/api/admin/withdraw/:id", requireAuth, requireAdmin, (req,res) => {
  const id=Number(req.params.id), action=req.body.action;
  if (!["approved","rejected"].includes(action)) return res.status(400).json({error:"Aksi tidak valid."});
  const tx=db.transaction(()=>{
    const w=db.prepare("SELECT * FROM withdrawals WHERE id=?").get(id);
    if (!w || w.status!=="pending") throw new Error("Permintaan tidak ditemukan atau sudah diproses.");
    db.prepare("UPDATE withdrawals SET status=? WHERE id=?").run(action,id);
    if (action==="rejected") {
      db.prepare("UPDATE users SET balance=balance+? WHERE id=?").run(w.amount+w.fee,w.user_id);
      db.prepare("INSERT INTO ledger(user_id,kind,amount,note) VALUES(?,?,?,?)")
        .run(w.user_id,"refund",w.amount+w.fee,"Pengembalian withdraw #" + id);
    }
  });
  try { tx(); res.json({ok:true}); } catch(e) { res.status(400).json({error:e.message}); }
});
app.post("/api/admin/balance", requireAuth, requireAdmin, (req,res) => {
  const id=Number(req.body.userId), amount=Number(req.body.amount), note=cleanText(req.body.note,100);
  if (!Number.isInteger(id) || !Number.isInteger(amount) || amount===0 || Math.abs(amount)>10000000)
    return res.status(400).json({error:"Data saldo tidak valid."});
  const tx=db.transaction(()=>{
    const u=db.prepare("SELECT id,balance FROM users WHERE id=?").get(id);
    if(!u) throw new Error("Pengguna tidak ditemukan.");
    if(u.balance+amount<0) throw new Error("Saldo tidak boleh negatif.");
    db.prepare("UPDATE users SET balance=balance+? WHERE id=?").run(amount,id);
    db.prepare("INSERT INTO ledger(user_id,kind,amount,note) VALUES(?,?,?,?)").run(id,"admin",amount,note||"Penyesuaian admin");
  });
  try {tx();res.json({ok:true});}catch(e){res.status(400).json({error:e.message});}
});

app.use(express.static(path.join(__dirname,"public")));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`GabungWa berjalan di http://localhost:${PORT}`));
