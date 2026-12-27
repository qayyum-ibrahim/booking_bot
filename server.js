const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const business = require("./business.json"), { makeBot } = require("./bot"), { makeUnderstand } = require("./understand"), { makeWhatsApp, DAY } = require("./whatsapp");
const E = process.env, PORT = E.PORT || 3000, TOKEN = E.TELEGRAM_BOT_TOKEN, OWNER_KEY = E.OWNER_KEY, OWNER_CHAT = E.OWNER_CHAT_ID;
const log = [];
const api = (method, body) => fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(40000) }).then(r => r.json());
const tell = (chat, r) => api("sendMessage", { chat_id: chat, text: r.text, reply_markup: r.buttons && r.buttons.length ? { keyboard: r.buttons.map(b => [{ text: b }]), one_time_keyboard: true, resize_keyboard: true } : { remove_keyboard: true } });
function alertOwner(t) { log.unshift(t); log.length = Math.min(log.length, 20); if (TOKEN && OWNER_CHAT) tell(OWNER_CHAT, { text: t }).catch(e => console.error("Owner alert failed:", e.message)); }
const understand = makeUnderstand({ key: E.GEMINI_API_KEY, model: E.GEMINI_MODEL || undefined, dailyLimit: +(E.AI_DAILY_LIMIT || 500) });
const bot = makeBot({
  business, dbPath: E.DB_PATH || "bookings.db", understand,
  clock: E.DEMO_NOW ? () => new Date(E.DEMO_NOW) : undefined,
  alertOwner
});
if (E.DEMO_SEED) for (const x of JSON.parse(E.DEMO_SEED)) bot.add(...x);

// At most 20 messages a minute from one chat.
const hits = new Map(); setInterval(() => hits.clear(), 60000).unref();
const tooMany = id => { const n = (hits.get(id) || 0) + 1; hits.set(id, n); return n > 20; };

async function onUpdate(u) {
  const m = u.message; if (!m || !m.chat || m.chat.type !== "private") return;
  const id = "tg:" + m.chat.id; if (tooMany(id)) return;
  if (m.text === "/id") return tell(m.chat.id, { text: "This chat's id is " + m.chat.id });
  // Telegram hides "typing" after 5 seconds, so repeat it until the reply is ready.
  const typing = () => api("sendChatAction", { chat_id: m.chat.id, action: "typing" }).catch(() => {});
  typing(); const timer = setInterval(typing, 4000);
  try { const r = await bot.handle(id, m.text || ""); clearInterval(timer); await tell(m.chat.id, r); } catch (e) { console.error("Message failed:", e.message); } finally { clearInterval(timer); }
}

const WA = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"], waMissing = WA.filter(k => !E[k]);
const wa = waMissing.length ? null : makeWhatsApp({ token: E.WHATSAPP_TOKEN, phoneId: E.WHATSAPP_PHONE_ID, appSecret: E.WHATSAPP_APP_SECRET, verifyToken: E.WHATSAPP_VERIFY_TOKEN, version: E.WHATSAPP_API_VERSION || undefined,
  onMessage: async m => {
    if (tooMany(m.chat)) return;
    bot.seen(m.chat, m.address);
    wa.typing(m.id).catch(e => console.error("WhatsApp typing failed:", e.message));
    await wa.reply(m.address, await bot.handle(m.chat, m.text));
  } });
async function poll() {
  let offset = 0; await api("deleteWebhook", {}).catch(() => {});
  for (;;) try { const r = await api("getUpdates", { offset, timeout: 25 }); if (!r.ok) throw new Error(r.description); for (const u of r.result) { offset = u.update_id + 1; await onUpdate(u); } }
    catch (e) { console.error("Telegram problem:", e.message); await new Promise(r => setTimeout(r, 5000)); }
}
const secret = TOKEN && crypto.createHash("sha256").update("hook" + TOKEN).digest("hex");
const same = (a, b) => { const h = x => crypto.createHash("sha256").update(String(x || "")).digest(); return crypto.timingSafeEqual(h(a), h(b)); };
const json = (res, c, o) => { res.writeHead(c, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(o)); };
const raw = (req, max = 1e5) => new Promise((ok, no) => { const l = []; let n = 0; req.on("data", d => { l.push(d); n += d.length; if (n > max) { no(new Error("too big")); req.destroy(); } }).on("end", () => ok(Buffer.concat(l))).on("error", no); });
const body = async req => JSON.parse((await raw(req)).toString() || "{}");
const page = (res, f) => { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); fs.createReadStream(path.join(__dirname, f)).pipe(res); };

http.createServer(async (req, res) => { try {
  const url = req.url.split("?")[0];
  if (url === "/telegram" && req.method === "POST") {
    if (!TOKEN || !same(req.headers["x-telegram-bot-api-secret-token"], secret)) return json(res, 403, {});
    const u = await body(req); json(res, 200, {}); return onUpdate(u);
  }
  if (url === "/whatsapp" && wa && req.method === "GET") {
    const answer = wa.verify(new URL(req.url, "http://x").searchParams);
    res.writeHead(answer === null ? 403 : 200, { "Content-Type": "text/plain" }); return res.end(answer || "");
  }
  if (url === "/whatsapp" && wa && req.method === "POST") {
    const b = await raw(req, 3e6); if (!wa.signed(b, req.headers["x-hub-signature-256"])) return json(res, 403, {});
    json(res, 200, {}); return await wa.receive(JSON.parse(b.toString()));
  }
  if (url === "/health") return json(res, 200, { ai: understand.status(), telegram: TOKEN ? "on" : "off", whatsapp: wa ? "on" : waMissing.length === WA.length ? "off" : "missing " + waMissing.join(", ") });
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
  understand.test().then(s => console.log("AI check:", s));
  console.log(wa ? "WhatsApp is on. Webhook path: /whatsapp" : "WhatsApp is off. Missing: " + waMissing.join(", "));
  console.log("Running on port " + PORT + (E.GEMINI_API_KEY ? " with AI" : " in test mode (no AI key)"));
  if (!TOKEN) return console.log("No Telegram token yet. The web chat still works.");
  const site = E.PUBLIC_URL || E.RENDER_EXTERNAL_URL;
  if (site) console.log("Telegram webhook:", (await api("setWebhook", { url: site + "/telegram", secret_token: secret, allowed_updates: ["message"] })).description); else poll();
});
async function remind(r) {
  if (r.chat.startsWith("tg:") && TOKEN) return tell(r.chat.slice(3), r);
  if (!r.chat.startsWith("wa:") || !wa) return;
  const last = bot.lastSeen(r.chat); if (!last) return;
  // WhatsApp allows a normal message only within 24 hours of the customer's last one.
  if (Date.now() - last.at < DAY - 60000) return wa.reply(last.address, r);
  if (E.WHATSAPP_REMINDER_TEMPLATE) return wa.template(last.address, E.WHATSAPP_REMINDER_TEMPLATE, E.WHATSAPP_TEMPLATE_LANGUAGE || "en", [r.service, business.name, r.when]);
  alertOwner(`Please remind this customer yourself: ${r.name}, ${r.service}, ${r.when}`);
}
setInterval(() => { for (const r of bot.dueReminders()) remind(r).catch(e => { console.error("Reminder failed:", e.message); alertOwner(`A reminder could not be sent: ${r.name}, ${r.service}, ${r.when}`); }); }, 60000).unref();
