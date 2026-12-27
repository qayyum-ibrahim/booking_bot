// Connects the bot to WhatsApp through Meta's official Cloud API.
const crypto = require("crypto");
const DAY = 24 * 60 * 60 * 1000;

function makeWhatsApp({ token, phoneId, appSecret, verifyToken, version = "v26.0", onMessage }) {
  const done = new Set();
  async function send(body) {
    const r = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, { method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ messaging_product: "whatsapp", ...body }) });
    if (!r.ok) { const e = (await r.json().catch(() => ({}))).error || {}; throw new Error(`WhatsApp returned ${r.status}, code ${e.code || "none"}: ${e.message || "no details"}`); }
  }
  // A customer who hides their number has only a WhatsApp user id.
  const to = a => a.phone ? { recipient_type: "individual", to: a.phone } : { recipient_type: "individual", recipient: a.user };
  const cut = (t, n) => t.length > n ? t.slice(0, n - 1) + "…" : t;

  // WhatsApp allows 3 buttons, or a list of 10. Longer texts go without buttons.
  function format(r) {
    const b = [...new Set(r.buttons || [])].slice(0, 10), text = cut(r.text, 4000);
    if (!b.length || text.length > 1024) return { type: "text", text: { body: text } };
    if (b.length <= 3 && b.every(x => x.length <= 20)) return { type: "interactive", interactive: { type: "button", body: { text }, action: { buttons: b.map((x, i) => ({ type: "reply", reply: { id: "b" + i, title: x } })) } } };
    return { type: "interactive", interactive: { type: "list", body: { text }, action: { button: "Choose", sections: [{ title: "Options", rows: b.map((x, i) => ({ id: "b" + i, title: cut(x, 24) })) }] } } };
  }
  const reply = (address, r) => send({ ...to(address), ...format(r) });
  const typing = id => send({ status: "read", message_id: id, typing_indicator: { type: "text" } });
  const template = (address, name, language, values) => send({ ...to(address), type: "template", template: { name, language: { code: language }, components: [{ type: "body", parameters: values.map(text => ({ type: "text", text })) }] } });

  const equal = (a, b) => { a = Buffer.from(String(a || "")); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  // Meta calls this once, when you save the webhook address.
  const verify = q => q.get("hub.mode") === "subscribe" && equal(q.get("hub.verify_token"), verifyToken) ? q.get("hub.challenge") || "" : null;
  const signed = (raw, header) => equal(header, "sha256=" + crypto.createHmac("sha256", appSecret).update(raw).digest("hex"));

  function read(m) {
    if (m.type === "text") return m.text.body;
    if (m.type === "interactive") return (m.interactive.button_reply || m.interactive.list_reply || {}).title || "";
    if (m.type === "button") return m.button.text;
    return "";
  }
  async function receive(data) {
    const jobs = [];
    for (const e of data.entry || []) for (const c of e.changes || []) {
      const v = c.value || {};
      if (c.field !== "messages" || !v.metadata || v.metadata.phone_number_id !== phoneId) continue;
      for (const m of v.messages || []) {
        // Meta can send the same message twice. Reactions and system notes need no reply.
        if (!m.id || done.has(m.id) || ["reaction", "system", "unsupported"].includes(m.type) || Date.now() - m.timestamp * 1000 > DAY) continue;
        done.add(m.id); if (done.size > 5000) done.delete(done.values().next().value);
        const address = { phone: m.from, user: m.from_user_id };
        if (!address.phone && !address.user) continue;
        jobs.push(Promise.resolve(onMessage({ chat: "wa:" + (m.from_user_id || m.from), id: m.id, address, text: read(m) })).catch(err => console.error("WhatsApp message failed:", err.message)));
      }
    }
    await Promise.all(jobs);
  }
  return { reply, typing, template, verify, signed, receive, format };
}
module.exports = { makeWhatsApp, DAY };
