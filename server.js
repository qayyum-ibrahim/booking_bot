const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const business = require("./business.json"), { makeBot } = require("./bot"), { makeUnderstand } = require("./understand");
const E = process.env, PORT = E.PORT || 3000, TOKEN = E.TELEGRAM_BOT_TOKEN, OWNER_KEY = E.OWNER_KEY, OWNER_CHAT = E.OWNER_CHAT_ID;
const log = [];
const api = (method, body) => fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(40000) }).then(r => r.json());
const tell = (chat, r) => api("sendMessage", { chat_id: chat, text: r.text, reply_markup: r.buttons && r.buttons.length ? { keyboard: r.buttons.map(b => [{ text: b }]), one_time_keyboard: true, resize_keyboard: true } : { remove_keyboard: true } });
const bot = makeBot({
  business, dbPath: E.DB_PATH || "bookings.db",
  understand: makeUnderstand({ key: E.GEMINI_API_KEY, model: E.GEMINI_MODEL || undefined, dailyLimit: +(E.AI_DAILY_LIMIT || 500) }),
  clock: E.DEMO_NOW ? () => new Date(E.DEMO_NOW) : undefined,
  alertOwner: t => { log.unshift(t); log.length = Math.min(log.length, 20); if (TOKEN && OWNER_CHAT) tell(OWNER_CHAT, { text: t }).catch(e => console.error("Owner alert failed:", e.message)); }
});
if (E.DEMO_SEED) for (const x of JSON.parse(E.DEMO_SEED)) bot.add(...x);

// At most 20 messages a minute from one chat.
const hits = new Map(); setInterval(() => hits.clear(), 60000).unref();
const tooMany = id => { const n = (hits.get(id) || 0) + 1; hits.set(id, n); return n > 20; };

async function onUpdate(u) {
  const m = u.message; if (!m || !m.chat || m.chat.type !== "private") return;
  const id = "tg:" + m.chat.id; if (tooMany(id)) return;
  if (m.text === "/id") return tell(m.chat.id, { text: "This chat's id is " + m.chat.id });
  try { await tell(m.chat.id, await bot.handle(id, m.text || "")); } catch (e) { console.error("Message failed:", e.message); }
}
async function poll() {
  let offset = 0; await api("deleteWebhook", {}).catch(() => {});
  for (;;) try { const r = await api("getUpdates", { offset, timeout: 25 }); if (!r.ok) throw new Error(r.description); for (const u of r.result) { offset = u.update_id + 1; await onUpdate(u); } }
    catch (e) { console.error("Telegram problem:", e.message); await new Promise(r => setTimeout(r, 5000)); }
}
const secret = TOKEN && crypto.createHash("sha256").update("hook" + TOKEN).digest("hex");
const same = (a, b) => { const h = x => crypto.createHash("sha256").update(String(x || "")).digest(); return crypto.timingSafeEqual(h(a), h(b)); };
const json = (res, c, o) => { res.writeHead(c, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(o)); };
const body = req => new Promise((ok, no) => { let s = ""; req.on("data", d => { s += d; if (s.length > 1e5) { no(new Error("too big")); req.destroy(); } }).on("end", () => { try { ok(JSON.parse(s || "{}")); } catch (e) { no(e); } }).on("error", no); });
const page = (res, f) => { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); fs.createReadStream(path.join(__dirname, f)).pipe(res); };

http.createServer(async (req, res) => { try {
  const url = req.url.split("?")[0];
  if (url === "/telegram" && req.method === "POST") {
    if (!TOKEN || !same(req.headers["x-telegram-bot-api-secret-token"], secret)) return json(res, 403, {});
    const u = await body(req); json(res, 200, {}); return onUpdate(u);
  }
  if (url === "/api/chat" && req.method === "POST") {
    const b = await body(req); if (!/^[a-f0-9-]{36}$/.test(b.chat || "")) return json(res, 400, { error: "Bad chat id." });
    if (tooMany("web:" + b.chat) || tooMany("ip:" + (req.headers["x-forwarded-for"] || req.socket.remoteAddress))) return json(res, 429, { error: "Please wait a minute and try again." });
    return json(res, 200, await bot.handle("web:" + b.chat, b.text));
  }
  if (url === "/api/owner") return OWNER_KEY && same(req.headers["x-owner-key"], OWNER_KEY) ? json(res, 200, { bookings: bot.list(), alerts: log }) : json(res, 401, { error: "Wrong key." });
  if (url === "/owner") return page(res, "owner.html");
  if (url === "/") return page(res, "chat.html");
  json(res, 404, { error: "Not found." });
} catch (e) { console.error(e.message); if (!res.headersSent) json(res, 400, { error: "Bad request." }); } }).listen(PORT, async () => {
  console.log("Running on port " + PORT + (E.GEMINI_API_KEY ? " with AI" : " in test mode (no AI key)"));
  if (!TOKEN) return console.log("No Telegram token yet. The web chat still works.");
  const site = E.PUBLIC_URL || E.RENDER_EXTERNAL_URL;
  if (site) console.log("Telegram webhook:", (await api("setWebhook", { url: site + "/telegram", secret_token: secret, allowed_updates: ["message"] })).description); else poll();
});
if (TOKEN) setInterval(() => { for (const r of bot.dueReminders()) if (r.chat.startsWith("tg:")) tell(r.chat.slice(3), r).catch(e => console.error("Reminder failed:", e.message)); }, 60000).unref();
