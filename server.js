const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { ADMIN_PASSWORD: PASSWORD, SUPABASE_SECRET_KEY: KEY } = process.env;
const BASE = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
if (!PASSWORD || !BASE || !KEY) { console.error("Set ADMIN_PASSWORD, SUPABASE_URL and SUPABASE_SECRET_KEY"); process.exit(1); }

const PUB = path.join(__dirname, "public"), sessions = new Set();
let fails = 0, lockUntil = 0;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".pdf": "application/pdf",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp4": "video/mp4", ".txt": "text/plain; charset=utf-8",
  ".docx": "application/octet-stream", ".pptx": "application/octet-stream", ".xlsx": "application/octet-stream", ".zip": "application/zip" };
const hash = s => crypto.createHash("sha256").update(s).digest();

// All requests to Supabase go through here
async function supabase(url, options = {}) {
  const res = await fetch(BASE + url, { ...options, headers: { apikey: KEY, ...options.headers } });
  const text = await res.text();
  if (!res.ok) { console.error(res.status, text); throw new Error("Supabase error " + res.status + ". See the Render logs."); }
  return text ? JSON.parse(text) : null;
}
const table = (query, options) => supabase("/rest/v1/entries" + query, options);
const one = async id => (/^[0-9a-f-]{36}$/.test(id) ? (await table("?id=eq." + id))[0] : undefined);

function body(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("File is larger than 32 MB")); req.destroy(); } else parts.push(c); });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}
function send(res, code, data, headers = {}) {
  res.writeHead(code, { "X-Content-Type-Options": "nosniff", ...headers });
  res.end(data);
}
const json = (res, data, headers) => send(res, 200, JSON.stringify(data), { "Content-Type": "application/json", ...headers });

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x"), p = url.pathname;
    const token = (req.headers.cookie || "").match(/sid=([a-f0-9]+)/)?.[1];
    const admin = sessions.has(token);

    if (p === "/api/me") return json(res, { admin });
    if (p === "/api/entries" && req.method === "GET")
      return json(res, await table("?order=created_at.desc&subject=eq." + encodeURIComponent(url.searchParams.get("subject"))));
    if (p === "/api/login" && req.method === "POST") {
      const given = (await body(req, 1000)).toString();
      if (Date.now() < lockUntil) return send(res, 429, "Too many tries. Wait 15 minutes.");
      if (!crypto.timingSafeEqual(hash(given), hash(PASSWORD))) {
        if (++fails >= 5) { fails = 0; lockUntil = Date.now() + 15 * 60 * 1000; }
        return send(res, 401, "Wrong password");
      }
      fails = 0;
      const sid = crypto.randomBytes(32).toString("hex");
      sessions.add(sid);
      return json(res, {}, { "Set-Cookie": `sid=${sid}; HttpOnly; SameSite=Strict; Path=/` });
    }
    if (p.startsWith("/api/")) {
      if (!admin) return send(res, 403, "Admin only");
      if (p === "/api/logout") { sessions.delete(token); return json(res, {}); }
      if (p === "/api/upload" && req.method === "POST") {
        const name = path.basename(url.searchParams.get("name") || "");
        const ext = path.extname(name).toLowerCase();
        if (!TYPES[ext] || [".html", ".js", ".css"].includes(ext)) return send(res, 400, "File type not allowed");
        const id = crypto.randomUUID() + ext;
        await supabase("/storage/v1/object/files/" + id,
          { method: "POST", headers: { "Content-Type": TYPES[ext] }, body: await body(req, 32 * 1024 * 1024) });
        return json(res, { id, name });
      }
      if (p === "/api/entries" && req.method === "POST") {
        const d = JSON.parse(await body(req, 100000));
        const old = d.id ? await one(d.id) : undefined;
        const entry = { subject: String(d.subject), type: String(d.type), title: String(d.title), body: String(d.body),
          date: old ? old.date : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Phnom_Penh" }),
          files: [...(old ? old.files : []), ...d.files] };
        await table(old ? "?id=eq." + old.id : "", { method: old ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry) });
        return json(res, {});
      }
      if (p === "/api/entries" && req.method === "DELETE") {
        const old = await one(url.searchParams.get("id"));
        if (old) {
          for (const f of old.files) await supabase("/storage/v1/object/files/" + path.basename(f.id), { method: "DELETE" }).catch(() => {});
          await table("?id=eq." + old.id, { method: "DELETE" });
        }
        return json(res, {});
      }
      return send(res, 404, "Not found");
    }
    if (p.startsWith("/uploads/"))
      return send(res, 302, "", { Location: BASE + "/storage/v1/object/public/files/" + encodeURIComponent(path.basename(p)) });
    const file = path.join(PUB, path.basename(p) || "index.html");
    if (!fs.existsSync(file)) return send(res, 404, "Not found");
    send(res, 200, fs.readFileSync(file), { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 400, err.message);
  }
}).listen(process.env.PORT || 3000, process.env.HOST || "127.0.0.1", () => console.log("Server is running"));
