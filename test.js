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
