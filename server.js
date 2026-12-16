import express from "express";
import session from "express-session";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const CLIENT_ID = process.env.DERIV_CLIENT_ID || "35cmXz3IspWDOwm68JMud";
const REDIRECT_URI = process.env.DERIV_REDIRECT_URI || "https://deriv-bot-dashboard-3.onrender.com/oauth/callback";
const API = "https://api.derivws.com";

app.set("trust proxy", 1);
app.use(express.json({ limit: "32kb" }));
app.use(session({
  name: "deriv.sid",
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

const b64url = value => Buffer.from(value).toString("base64").replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const random = n => crypto.randomBytes(n).toString("hex");

app.get("/health", (_req,res) => res.json({ ok:true, configured: Boolean(CLIENT_ID && REDIRECT_URI) }));

app.get("/oauth/login", async (req,res) => {
  if (!CLIENT_ID || !REDIRECT_URI) return res.status(503).send("Deriv OAuth is not configured. Add DERIV_CLIENT_ID and DERIV_REDIRECT_URI in Render Environment.");
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = random(24);
  req.session.oauth = { verifier, state };
  const url = new URL("https://auth.deriv.com/oauth2/auth");
  url.search = new URLSearchParams({
    response_type:"code", client_id:CLIENT_ID, redirect_uri:REDIRECT_URI,
    scope:"trade account_manage", state, code_challenge:challenge, code_challenge_method:"S256"
  }).toString();
  res.redirect(url.toString());
});

app.get("/oauth/callback", async (req,res) => {
  try {
    const pending = req.session.oauth;
    const { code, state, error } = req.query;
    if (error) throw new Error(String(error));
    if (!pending || !code || state !== pending.state) throw new Error("OAuth state check failed. Please connect again.");
    const body = new URLSearchParams({
      grant_type:"authorization_code", client_id:CLIENT_ID, code:String(code),
      code_verifier:pending.verifier, redirect_uri:REDIRECT_URI
    });
    delete req.session.oauth;
    const response = await fetch("https://auth.deriv.com/oauth2/token", {
      method:"POST", headers:{ "Content-Type":"application/x-www-form-urlencoded" }, body
    });
    const data = await response.json();
    if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || "Token exchange failed");
    req.session.accessToken = data.access_token;
    req.session.expiresAt = Date.now() + Number(data.expires_in || 0) * 1000;
    res.redirect("/");
  } catch (e) {
    res.status(400).send(`<h2>Deriv connection failed</h2><p>${String(e.message).replace(/[<>&"]/g,"")}</p><a href="/">Return to dashboard</a>`);
  }
});

function requireAuth(req,res,next) {
  if (!req.session.accessToken || (req.session.expiresAt && Date.now() >= req.session.expiresAt)) {
    req.session.accessToken = null;
    return res.status(401).json({ error:"Deriv session expired. Connect again." });
  }
  next();
}

app.get("/api/session", (req,res) => res.json({ connected:Boolean(req.session.accessToken), expiresAt:req.session.expiresAt || null }));
app.get("/api/accounts", requireAuth, async (req,res) => {
  try {
    const r = await fetch(API + "/trading/v1/options/accounts", { headers:{ Authorization:`Bearer ${req.session.accessToken}` } });
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({ error:data.errors?.[0]?.message || "Could not load accounts" });
    res.json(data);
  } catch { res.status(502).json({ error:"Could not reach Deriv account service." }); }
});
app.post("/api/accounts/demo", requireAuth, async (req,res) => {
  try {
    const listResponse = await fetch(API + "/trading/v1/options/accounts", {
      headers:{ Authorization:`Bearer ${req.session.accessToken}` }
    });
    const listData = await listResponse.json();
    if (!listResponse.ok) return res.status(listResponse.status).json({ error:listData.errors?.[0]?.message || "Could not load Options accounts" });
    const payload = listData?.data ?? listData;
    const accounts = Array.isArray(payload) ? payload : (Array.isArray(payload?.accounts) ? payload.accounts : (payload?.account_id ? [payload] : []));
    const existing = accounts.find(a => String(a.account_type || "").toLowerCase() === "demo");
    if (existing) return res.json({ data: existing, existing:true });
    const createResponse = await fetch(API + "/trading/v1/options/accounts", {
      method:"POST",
      headers:{ Authorization:`Bearer ${req.session.accessToken}`, "Content-Type":"application/json" },
      body:JSON.stringify({ currency:"USD", group:"row", account_type:"demo" })
    });
    const created = await createResponse.json();
    if (!createResponse.ok) return res.status(createResponse.status).json({ error:created.errors?.[0]?.message || "Could not create demo Options account. Reconnect and approve account management access." });
    const result = created?.data ?? created;
    const account = Array.isArray(result) ? result[0] : result;
    if (!account?.account_id) return res.status(502).json({ error:"Deriv did not return the new demo account ID." });
    res.status(201).json({ data:account, created:true });
  } catch {
    res.status(502).json({ error:"Could not create demo Options account." });
  }
});

app.post("/api/account/otp", requireAuth, async (req,res) => {
  const accountId = String(req.body?.accountId || "");
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(accountId)) return res.status(400).json({ error:"Invalid account ID" });
  try {
    // Enforce demo-only access on the server, not just in the browser UI.
    const listResponse = await fetch(API + "/trading/v1/options/accounts", {
      headers:{ Authorization:`Bearer ${req.session.accessToken}` }
    });
    const listData = await listResponse.json();
    if (!listResponse.ok) return res.status(listResponse.status).json({ error:listData.errors?.[0]?.message || "Could not verify account type" });
    const payload = listData?.data ?? listData;
    const accounts = Array.isArray(payload) ? payload : (Array.isArray(payload?.accounts) ? payload.accounts : (Array.isArray(listData?.accounts) ? listData.accounts : []));
    const account = accounts.find(a => String(a.account_id || a.id) === accountId);
    const accountType = String(account?.account_type || account?.type || "").toLowerCase();
    const isDemo = accountType.includes("demo") || accountType.includes("virtual") || account?.is_virtual === true || accountId.toUpperCase().startsWith("VRTC");
    if (!account || !isDemo) return res.status(403).json({ error:"Demo accounts only. Real-account trading is disabled in this dashboard." });
    const r = await fetch(`${API}/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`, {
      method:"POST", headers:{ Authorization:`Bearer ${req.session.accessToken}`, "Content-Type":"application/json" }, body:"{}"
    });
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({ error:data.errors?.[0]?.message || "Could not connect demo account" });
    const wsUrl = data?.data?.url || data?.url;
    if (!wsUrl || !String(wsUrl).includes("/ws/demo")) return res.status(502).json({ error:"Deriv did not return a demo WebSocket URL. Trading remains locked." });
    res.json(data);
  } catch { res.status(502).json({ error:"Could not reach Deriv account service." }); }
});
app.post("/oauth/logout", (req,res) => req.session.destroy(() => res.json({ ok:true })));

app.use(express.static(__dirname, { extensions:["html"] }));
app.get("*", (_req,res) => res.sendFile(path.join(__dirname,"index.html")));

app.listen(PORT, () => console.log(`Deriv Command Center listening on ${PORT}`));