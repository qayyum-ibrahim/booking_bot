const test = require("node:test"), assert = require("node:assert");
const business = require("./business.json"), { makeBot } = require("./bot"), { makeUnderstand, clean, rules } = require("./understand");
let time; const alerts = [];
const fresh = u => { time = new Date("2027-01-05T10:00:00Z"); alerts.length = 0; return makeBot({ business, understand: u || makeUnderstand(), clock: () => time, alertOwner: t => alerts.push(t) }); };
const run = async (b, id, ...m) => { let r; for (const x of m) r = await b.handle(id, x); return r; };

test("books from one message, then saves", async () => {
  const b = fresh(); let r = await run(b, "a", "Can I get a haircut on Friday at 2:30pm?");
  assert.match(r.text, /2:30 PM on Fri 8 Jan is free/); r = await run(b, "a", "Amara"); assert.match(r.text, /Haircut, \$35/);
  assert.equal(b.list().length, 0, "nothing saved before yes"); r = await run(b, "a", "Yes, book it"); assert.match(r.text, /Booked!/);
  assert.equal(b.list()[0].name, "Amara"); assert.match(alerts[0], /New booking: Amara/);
});
test("refuses a taken time and offers close ones", async () => {
  const b = fresh(); b.add("Tola", "braids", "2027-01-08", "14:00"); const r = await run(b, "a", "haircut friday 2:30pm");
  assert.match(r.text, /2:30 PM is not free/); assert.ok(r.buttons.length); for (const t of ["1:30 PM", "2:00 PM", "3:30 PM"]) assert.ok(!r.buttons.includes(t), t);
});
test("two people cannot take the same time", async () => {
  const b = fresh(); await run(b, "a", "haircut friday 2:30pm", "Amara"); await run(b, "b", "haircut friday 2:30pm", "Bayo");
  assert.match((await run(b, "a", "yes")).text, /Booked/); assert.match((await run(b, "b", "yes")).text, /not free/); assert.equal(b.list().length, 1);
});
test("step by step with buttons", async () => {
  const b = fresh(); let r = await run(b, "a", "Book a visit"); assert.deepEqual(r.buttons, ["Haircut", "Braids", "Facial"]);
  r = await run(b, "a", "Facial"); r = await run(b, "a", r.buttons[0]); r = await run(b, "a", r.buttons[0]); assert.match(r.text, /What name/);
  assert.match((await run(b, "a", "Zoë O'Neil", "yes")).text, /Booked/);
});
test("closed day, answers, prices, hours", async () => {
  const b = fresh(); assert.match((await run(b, "a", "facial on monday")).text, /closed on Mon 11 Jan/);
  assert.match((await run(b, "b", "Is there parking?")).text, /free parking/); assert.match((await run(b, "b", "how much is braids?")).text, /\$90/); assert.match((await run(b, "b", "when are you open?")).text, /Sun: closed/);
});
test("a question in the middle does not lose the booking", async () => {
  const b = fresh(); const r = await run(b, "a", "haircut on friday", "do you take card?"); assert.match(r.text, /card or cash/); assert.match(r.text, /Which time/);
});
test("cancel frees the time", async () => {
  const b = fresh(); await run(b, "a", "haircut friday 2:30pm", "Amara", "yes"); const n = b.free("2027-01-08", "haircut").length;
  const r = await run(b, "a", "cancel my booking", "Yes, cancel it"); assert.match(r.text, /cancelled/); assert.ok(b.free("2027-01-08", "haircut").length > n);
  assert.match((await run(b, "z", "cancel my booking")).text, /cannot find/);
});
test("unknown question goes to the team, not made up", async () => {
  const b = fresh(); const r = await run(b, "a", "Do you do tattoos?"); assert.match(r.text, /passed your question/); assert.match(alerts[0], /tattoos/);
});
test("no past times, reminder sent once", async () => {
  const b = fresh(); time = new Date("2027-01-05T14:10:00Z"); assert.equal(b.free("2027-01-05", "haircut")[0], "15:30"); assert.equal(b.free("2027-01-04", "haircut").length, 0);
  await run(b, "a", "haircut tomorrow 1pm", "Amara", "yes"); assert.equal(b.dueReminders().length, 1); assert.equal(b.dueReminders().length, 0);
});
test("AI reply is checked, and backup rules work when AI is down", async () => {
  assert.deepEqual(clean({ intent: "book", service: "massage", time: "25:00", date: "soon" }, business), { intent: "book" });
  const f = global.fetch; let sent;
  global.fetch = async (u, o) => { sent = { u, o }; return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"intent":"book","service":"haircut","date":"2027-01-08","time":"14:30"}' }] } }] }) }; };
  assert.match((await run(fresh(makeUnderstand({ key: "k" })), "a", "need my hair sorted end of the week, half two")).text, /2:30 PM on Fri 8 Jan/); assert.ok(!sent.u.includes("k="));
  global.fetch = async () => ({ ok: false, status: 500 }); const e = console.error; console.error = () => {};
  assert.match((await run(fresh(makeUnderstand({ key: "k" })), "a", "haircut friday 2:30pm")).text, /2:30 PM on Fri/); console.error = e; global.fetch = f;
});
test("asking for a person collects a phone number", async () => {
  const b = fresh(); assert.match((await run(b, "a", "Can I speak to a person?")).text, /phone number/); assert.match((await run(b, "a", "0800 555 0101")).text, /will call you/); assert.match(alerts[1], /0800 555 0101/);
});
const crypto = require("crypto"), { spawn } = require("child_process"), { makeWhatsApp } = require("./whatsapp");
const waMake = on => makeWhatsApp({ token: "T", phoneId: "111", appSecret: "S", verifyToken: "V", onMessage: on || (() => {}) });
const hook = (m, phone = "111") => ({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phone }, messages: [{ id: "w1", timestamp: String(Math.floor(Date.now() / 1000)), from: "2348000000000", from_user_id: "NG.1", type: "text", text: { body: "hi" }, ...m }] } }] }] });
test("a tapped button does not use the AI", async () => {
  const f = global.fetch; let calls = 0; global.fetch = async () => { calls++; return { ok: false, status: 500, json: async () => ({}) }; };
  const e = console.error; console.error = () => {}; const u = makeUnderstand({ key: "k" }), b = fresh(u);
  try { const r = await run(b, "a", "hello", "Book a visit", "Haircut"); assert.match(r.text, /Which day/); assert.equal(calls, 0); await run(b, "a", "umm"); assert.equal(calls, 2, "tries a second model"); assert.match(u.status(), /failing.*500/); }
  finally { global.fetch = f; console.error = e; }
});
test("backup rules read half two, noon and a name given early", async () => {
  assert.match((await run(fresh(), "a", "haircut friday around half two")).text, /2:30 PM on Fri/); assert.match((await run(fresh(), "a", "haircut friday noon")).text, /12:00 PM on Fri/);
  assert.match((await run(fresh(), "a", "haircut friday", "my name is Test Customer", "2:30pm")).text, /Name: Test Customer/);
});
test("WhatsApp checks the webhook and the signature", () => {
  const w = waMake(), q = t => new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": t, "hub.challenge": "42" });
  assert.equal(w.verify(q("V")), "42"); assert.equal(w.verify(q("bad")), null); const raw = Buffer.from('{"a":"é"}');
  assert.ok(w.signed(raw, "sha256=" + crypto.createHmac("sha256", "S").update(raw).digest("hex"))); assert.ok(!w.signed(raw, "sha256=00")); assert.ok(!w.signed(raw));
});
test("WhatsApp buttons, lists and long texts", () => {
  const w = waMake(), many = Array.from({ length: 6 }, (_, i) => "Time " + i);
  assert.equal(w.format({ text: "a", buttons: ["Yes", "No"] }).interactive.type, "button"); assert.equal(w.format({ text: "a", buttons: many }).interactive.action.sections[0].rows.length, 6);
  assert.equal(w.format({ text: "a" }).type, "text"); assert.equal(w.format({ text: "x".repeat(2000), buttons: ["Yes"] }).type, "text");
});
test("WhatsApp messages: once each, buttons read, wrong number and reactions ignored", async () => {
  const got = [], w = waMake(m => got.push(m)); await w.receive(hook({})); await w.receive(hook({})); await w.receive(hook({ id: "w2" }, "999")); await w.receive(hook({ id: "w3", type: "reaction" }));
  await w.receive(hook({ id: "w4", type: "interactive", interactive: { list_reply: { title: "2:30 PM" } } })); await w.receive(hook({ id: "w5", from: undefined, type: "image" })); await w.receive({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, statuses: [{}] } }] }] });
  assert.deepEqual(got.map(m => m.text), ["hi", "2:30 PM", ""]); assert.equal(got[0].chat, "wa:NG.1"); assert.equal(got[2].address.phone, undefined);
});
test("a whole booking on WhatsApp through the real server", async () => {
  // A fake Meta server stands in for WhatsApp.
  const sent = [], dir = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "bot-")), pre = dir + "/fake.js";
  require("fs").writeFileSync(pre, `const real=global.fetch;global.fetch=async(u,o)=>{if(!String(u).includes("graph.facebook.com"))return real(u,o);process.stdout.write("SENT "+JSON.stringify({u,auth:o.headers.Authorization,b:JSON.parse(o.body)})+"\\n");return{ok:true,json:async()=>({})}};`);
  const p = spawn(process.execPath, ["-r", pre, "server.js"], { cwd: __dirname, env: { PATH: process.env.PATH, PORT: "34571", DB_PATH: dir + "/b.db", DEMO_NOW: "2027-01-05T10:00:00Z", WHATSAPP_TOKEN: "T", WHATSAPP_PHONE_ID: "111", WHATSAPP_APP_SECRET: "S", WHATSAPP_VERIFY_TOKEN: "V", OWNER_KEY: "o" } });
  let buf = ""; const url = "http://localhost:34571"; p.stdout.on("data", d => { buf += d; const l = buf.split("\n"); buf = l.pop(); for (const x of l) if (x.startsWith("SENT ")) sent.push(JSON.parse(x.slice(5))); });
  const until = async f => { for (let i = 0; i < 100; i++) { try { if (await f()) return; } catch {} await new Promise(r => setTimeout(r, 50)); } throw new Error("took too long"); };
  try {
    await until(async () => (await fetch(url + "/health")).ok); assert.equal((await (await fetch(url + "/health")).json()).whatsapp, "on");
    assert.equal(await (await fetch(url + "/whatsapp?hub.mode=subscribe&hub.verify_token=V&hub.challenge=77")).text(), "77");
    const post = (o, good = true) => { const b = JSON.stringify(o); return fetch(url + "/whatsapp", { method: "POST", body: b, headers: { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", good ? "S" : "no").update(b).digest("hex") } }); };
    assert.equal((await post(hook({}), false)).status, 403); let n = 0;
    for (const t of ["haircut friday 2:30pm", "Amara", "Yes, book it"]) { assert.equal((await post(hook({ id: "m" + ++n, text: { body: t } }))).status, 200); await until(() => sent.length === n * 2); }
    const typing = sent.filter(x => x.b.typing_indicator), replies = sent.filter(x => !x.b.typing_indicator); assert.equal(typing.length, 3); assert.equal(typing[0].b.message_id, "m1");
    assert.equal(replies[0].b.to, "2348000000000"); assert.equal(replies[0].auth, "Bearer T"); assert.match(replies[0].b.text.body, /2:30 PM on Fri 8 Jan is free/); assert.equal(replies[1].b.interactive.action.buttons.length, 3); assert.match(JSON.stringify(replies[2].b), /Booked!/);
    assert.equal((await (await fetch(url + "/api/owner", { headers: { "x-owner-key": "o" } })).json()).bookings[0].name, "Amara");
  } finally { p.kill(); }
});
test("a day or time the AI leaves out is still used, and removing a booking cancels it", async () => {
  const f = global.fetch; global.fetch = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"intent":"book","service":"haircut","date":null,"time":null,"name":null,"answer":null}' }] } }] }) });
  try { assert.match((await run(fresh(makeUnderstand({ key: "k" })), "a", "abeg I wan trim am friday 2:30pm")).text, /2:30 PM on Fri 8 Jan/); } finally { global.fetch = f; }
  for (const t of ["please remove my booking", "sorry I can't make it", "cancel my booking"]) assert.equal(rules(t, { business, today: "2027-01-05" }).intent, "cancel");
});
