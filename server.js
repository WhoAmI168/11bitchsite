const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const PASSWORD = process.env.ADMIN_PASSWORD;
if (!PASSWORD) { console.error("Set ADMIN_PASSWORD first. See README.txt"); process.exit(1); }

const DB = path.join(__dirname, "database.json"), UP = path.join(__dirname, "uploads"), PUB = path.join(__dirname, "public");
fs.mkdirSync(UP, { recursive: true });
let db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : [];
const save = () => fs.writeFileSync(DB, JSON.stringify(db, null, 2));
const sessions = new Set();
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".pdf": "application/pdf",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp4": "video/mp4", ".txt": "text/plain; charset=utf-8",
  ".docx": "application/octet-stream", ".pptx": "application/octet-stream", ".xlsx": "application/octet-stream", ".zip": "application/zip" };
const hash = s => crypto.createHash("sha256").update(s).digest();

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
      return json(res, db.filter(e => e.subject === url.searchParams.get("subject")).reverse());
    if (p === "/api/login" && req.method === "POST") {
      const given = (await body(req, 1000)).toString();
      if (!crypto.timingSafeEqual(hash(given), hash(PASSWORD))) return send(res, 401, "Wrong password");
      const sid = crypto.randomBytes(32).toString("hex");
      sessions.add(sid);
      return json(res, {}, { "Set-Cookie": `sid=${sid}; HttpOnly; SameSite=Strict; Path=/` });
    }
    if (p.startsWith("/api/")) {
      // Everything below changes data: admin only
      if (!admin) return send(res, 403, "Admin only");
      if (p === "/api/logout") { sessions.delete(token); return json(res, {}); }
      if (p === "/api/upload" && req.method === "POST") {
        const name = path.basename(url.searchParams.get("name") || "");
        const ext = path.extname(name).toLowerCase();
        if (!TYPES[ext] || [".html", ".js", ".css"].includes(ext)) return send(res, 400, "File type not allowed");
        const id = crypto.randomUUID() + ext;
        fs.writeFileSync(path.join(UP, id), await body(req, 32 * 1024 * 1024));
        return json(res, { id, name });
      }
      if (p === "/api/entries" && req.method === "POST") {
        const d = JSON.parse(await body(req, 100000));
        const old = db.find(e => e.id === d.id);
        const entry = { subject: String(d.subject), type: String(d.type), title: String(d.title), body: String(d.body),
          id: old ? old.id : crypto.randomUUID(), date: old ? old.date : new Date().toISOString().slice(0, 10),
          files: [...(old ? old.files : []), ...d.files] };
        if (old) db[db.indexOf(old)] = entry; else db.push(entry);
        save();
        return json(res, entry);
      }
      if (p === "/api/entries" && req.method === "DELETE") {
        const old = db.find(e => e.id === url.searchParams.get("id"));
        for (const f of old ? old.files : []) fs.rmSync(path.join(UP, path.basename(f.id)), { force: true });
        db = db.filter(e => e !== old);
        save();
        return json(res, {});
      }
      return send(res, 404, "Not found");
    }
    const dir = p.startsWith("/uploads/") ? UP : PUB;
    const file = path.join(dir, path.basename(p) || "index.html");
    if (!fs.existsSync(file)) return send(res, 404, "Not found");
    send(res, 200, fs.readFileSync(file), { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  } catch (err) {
    if (!res.headersSent) send(res, 400, err.message);
  }
}).listen(process.env.PORT || 3000, process.env.HOST || "127.0.0.1", () => console.log("Open http://localhost:3000"));
