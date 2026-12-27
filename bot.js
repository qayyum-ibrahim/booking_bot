// Booking logic. Prices, free times and answers always come from business.json and the database.
const { DatabaseSync } = require("node:sqlite");
const { addDays } = require("./understand");
const mins = t => +t.slice(0, 2) * 60 + +t.slice(3);
const hhmm = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const nice = t => { const h = +t.slice(0, 2); return `${h % 12 || 12}:${t.slice(3)} ${h < 12 ? "AM" : "PM"}`; };
const part = (d, o) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const wd = d => part(d, { weekday: "short" });
const niceDate = d => `${wd(d)} ${+d.slice(8)} ${part(d, { month: "short" })}`;

function makeBot({ business: b, understand, dbPath = ":memory:", clock = () => new Date(), alertOwner = () => {} }) {
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY, chat TEXT NOT NULL, name TEXT NOT NULL, service TEXT NOT NULL,
    date TEXT NOT NULL, start INTEGER NOT NULL, finish INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'booked', reminded INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS chats(chat TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS seen(chat TEXT PRIMARY KEY, at INTEGER NOT NULL, address TEXT NOT NULL);`);
  const local = () => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: b.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(clock()).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute }; };
  const service = id => b.services.find(s => s.id === id);
  const clash = (date, start, finish) => !!db.prepare("SELECT 1 FROM bookings WHERE status='booked' AND date=? AND start<? AND finish>?").get(date, finish, start);
  function free(date, sid) {
    const h = b.hours[wd(date)], now = local(), out = [];
    if (!h || date < now.date || date > addDays(now.date, 60)) return out;
    const len = service(sid).minutes;
    for (let m = mins(h[0]); m + len <= mins(h[1]); m += 30)
      if (!(date === now.date && m < now.min + 60) && !clash(date, m, m + len)) out.push(hhmm(m));
    return out;
  }
  const nextDays = (sid, from, n = 4) => { const out = []; for (let i = 0; i < 30 && out.length < n; i++) { const d = addDays(from, i); if (free(d, sid).length) out.push(d); } return out; };
  const near = (list, t) => t ? [...list].sort((x, y) => Math.abs(mins(x) - mins(t)) - Math.abs(mins(y) - mins(t))).slice(0, 4).sort() : list.filter((_, i) => i % Math.ceil(list.length / 6) === 0).slice(0, 6);
  const money = s => b.currency + s.price;
  const hoursText = () => Object.entries(b.hours).map(([d, h]) => `${d}: ${h ? nice(h[0]) + " to " + nice(h[1]) : "closed"}`).join("\n");
  const say = (text, buttons) => ({ text, buttons: buttons || [] });

  // Asks for the next missing detail.
  function next(st) {
    const d = st.draft;
    if (!d.service) { st.waiting = "service"; return say("What would you like to book?", b.services.map(s => s.name)); }
    const s = service(d.service), today = local().date;
    if (d.date && !free(d.date, d.service).length) {
      const why = !b.hours[wd(d.date)] ? "We are closed on " : "We have no free time on ", bad = niceDate(d.date);
      d.date = null; st.waiting = "date";
      return say(`${why}${bad}. These days are open:`, nextDays(d.service, today).map(niceDate));
    }
    if (!d.date) { st.waiting = "date"; return say(`${s.name} is ${money(s)} and takes ${s.minutes} minutes. Which day?`, nextDays(d.service, today).map(niceDate)); }
    const list = free(d.date, d.service);
    if (!d.time || !list.includes(d.time)) {
      const asked = d.time; d.time = null; st.waiting = "time";
      return say(asked ? `Sorry, ${nice(asked)} is not free on ${niceDate(d.date)}. The nearest free times are:` : `${niceDate(d.date)} is open. Which time for your ${s.name.toLowerCase()}?`, near(list, asked).map(nice));
    }
    if (!d.name) { st.waiting = "name"; return say(`${nice(d.time)} on ${niceDate(d.date)} is free. What name should I use?`); }
    st.waiting = "confirm";
    return say(`Please check:\n${s.name}, ${money(s)}\n${niceDate(d.date)} at ${nice(d.time)}\nName: ${d.name}\n\nShall I book it?`, ["Yes, book it", "Change the time", "No"]);
  }

  function save(chat, st) {
    const d = st.draft, s = service(d.service), start = mins(d.time);
    db.exec("BEGIN IMMEDIATE");
    let id = null;
    try { if (!clash(d.date, start, start + s.minutes)) id = Number(db.prepare("INSERT INTO bookings(chat,name,service,date,start,finish) VALUES(?,?,?,?,?,?)").run(chat, d.name, s.id, d.date, start, start + s.minutes).lastInsertRowid); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
    if (!id) return next(st);
    alertOwner(`New booking: ${d.name}, ${s.name}, ${niceDate(d.date)} at ${nice(d.time)}`);
    const r = say(`Booked! ${s.name} on ${niceDate(d.date)} at ${nice(d.time)}.\nYour number is ${id}. To cancel, just say "cancel my booking".`);
    st.draft = {}; st.waiting = null;
    return r;
  }
  const mine = chat => { const n = local(); return db.prepare("SELECT * FROM bookings WHERE chat=? AND status='booked' AND (date>? OR (date=? AND start>?)) ORDER BY date,start LIMIT 1").get(chat, n.date, n.date, n.min); };

  // Messages from one chat are answered one at a time, in order.
  const queue = new Map();
  function handle(chat, text) {
    const job = (queue.get(chat) || Promise.resolve()).catch(() => {}).then(() => answer(chat, text));
    queue.set(chat, job); const done = () => { if (queue.get(chat) === job) queue.delete(chat); }; job.then(done, done);
    return job;
  }
  async function answer(chat, text) {
    text = String(text || "").trim().slice(0, 500);
    if (!text) return say("Please send me a text message.");
    const row = db.prepare("SELECT state FROM chats WHERE chat=?").get(chat);
    const st = row ? JSON.parse(row.state) : { draft: {}, waiting: null };
    const u = await understand(text, { business: b, today: local().date, draft: st.draft, waiting: st.waiting, tapped: (st.buttons || []).includes(text) });
    const r = reply(chat, st, u, text);
    st.buttons = r.buttons;
    db.prepare("INSERT INTO chats(chat,state) VALUES(?,?) ON CONFLICT(chat) DO UPDATE SET state=excluded.state").run(chat, JSON.stringify(st));
    return r;
  }
  function reply(chat, st, u, text) {
    const busy = Object.keys(st.draft).length > 0;
    const then = t => { if (!busy) return say(t, ["Book a visit"]); const n = next(st); return say(t + "\n\n" + n.text, n.buttons); };
    if (st.waiting === "cancel") {
      const k = mine(chat); st.waiting = null;
      if (u.intent === "yes" && k) {
        db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(k.id);
        alertOwner(`Cancelled: ${k.name}, ${service(k.service).name}, ${niceDate(k.date)} at ${nice(hhmm(k.start))}`);
        return say("Your booking is cancelled. You can book again any time.", ["Book a visit"]);
      }
      if (u.intent === "no") return say("No problem. Your booking is still there.");
    }
    if (st.waiting === "phone") {
      st.waiting = null;
      if (text.replace(/\D/g, "").length >= 7) { alertOwner(`Please call this customer: ${text}`); return say("Thank you. The team will call you."); }
    }
    switch (u.intent) {
      case "hello": return say(`Hello! This is ${b.name}. I can answer questions and book your visit.`, ["Book a visit", "Prices", "Opening hours"]);
      case "prices": return then(u.service ? `${service(u.service).name}: ${money(service(u.service))}. It takes ${service(u.service).minutes} minutes.` : b.services.map(s => `${s.name}: ${money(s)}`).join("\n"));
      case "hours": return then(hoursText());
      case "answer": return then(b.answers.find(a => a.id === u.answer).text);
      case "human": alertOwner(`A customer asked for a person: "${text}"`); st.waiting = "phone"; return say("I have told the team. Please send your phone number so they can call you.");
      case "cancel": {
        if (busy) { st.draft = {}; st.waiting = null; return say("Okay, I stopped this booking."); }
        const k = mine(chat); if (!k) return say("I cannot find a booking in this chat.", ["Book a visit"]);
        st.waiting = "cancel"; return say(`Cancel your ${service(k.service).name.toLowerCase()} on ${niceDate(k.date)} at ${nice(hhmm(k.start))}?`, ["Yes, cancel it", "No, keep it"]);
      }
      case "no": if (busy) { st.draft = {}; st.waiting = null; return say("Okay, nothing is booked. Send me a message any time."); } return say("Okay. How else can I help?");
      case "yes": if (st.waiting === "confirm") return save(chat, st); if (busy) return next(st); break;
      case "change": if (busy) { delete st.draft.time; if (/day/i.test(text)) delete st.draft.date; return next(st); } break;
      case "book": for (const k of ["service", "date", "time", "name"]) if (u[k]) st.draft[k] = u[k]; return next(st);
    }
    if (busy) { const n = next(st); return say("Sorry, I did not get that. " + n.text, n.buttons); }
    alertOwner(`I could not answer: "${text}"`);
    return say("I am not sure about that, so I have passed your question to the team. I can help with prices, opening hours and bookings.", ["Book a visit", "Prices", "Opening hours"]);
  }
  const list = () => db.prepare("SELECT id,name,service,date,start,status FROM bookings WHERE date>=? ORDER BY date,start").all(local().date).map(k => ({ id: k.id, name: k.name, service: service(k.service).name, day: niceDate(k.date), time: nice(hhmm(k.start)), status: k.status }));
  // Bookings that start in the next 24 hours and have not had a reminder.
  function dueReminders() {
    const n = local(), t = addDays(n.date, 1);
    const due = db.prepare("SELECT * FROM bookings WHERE status='booked' AND reminded=0 AND ((date=? AND start>?) OR (date=? AND start<=?))").all(n.date, n.min, t, n.min);
    return due.map(k => { db.prepare("UPDATE bookings SET reminded=1 WHERE id=?").run(k.id); return { chat: k.chat, name: k.name, service: service(k.service).name, when: `${niceDate(k.date)} at ${nice(hhmm(k.start))}`, text: `Reminder: ${service(k.service).name} at ${b.name} on ${niceDate(k.date)} at ${nice(hhmm(k.start))}. Say "cancel my booking" if you cannot come.` }; });
  }
  const add = (name, sid, date, time) => db.prepare("INSERT INTO bookings(chat,name,service,date,start,finish) VALUES('staff',?,?,?,?,?)").run(name, sid, date, mins(time), mins(time) + service(sid).minutes);
  // When a customer last wrote, and where to reply.
  const seen = (chat, address) => db.prepare("INSERT INTO seen(chat,at,address) VALUES(?,?,?) ON CONFLICT(chat) DO UPDATE SET at=excluded.at,address=excluded.address").run(chat, Date.now(), JSON.stringify(address));
  const lastSeen = chat => { const k = db.prepare("SELECT at,address FROM seen WHERE chat=?").get(chat); return k && { at: k.at, address: JSON.parse(k.address) }; };
  return { handle, list, dueReminders, add, free, seen, lastSeen };
}
module.exports = { makeBot };
