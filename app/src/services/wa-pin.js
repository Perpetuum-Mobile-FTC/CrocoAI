// „lucid, dă pin la mesaj”: pins / unpins a WhatsApp message on request, with no AI call. Any member the bot answers may ask
// (decideOwnership already filtered strangers and ex-members). Target, in order: the message the request replies to,
// „mesajul cu <words>”, otherwise the message right before the request.
const waGateway = require("./wa-gateway"); // namespace import so tests can mock pinMessage

const plain = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// „pin” is also a wire on the Control Hub, so what follows the word must read like a request about a message.
const TAIL = "(?:ul)?(?= ?(?:$|[.,!?;)]|@?lucid|te rog|va rog|(?:de la|la|pe) (?:mesaj|ast|acest|acel|ultim|ce )|mesaj|aici|sus|si |permanent|forever|mereu|o (?:zi|luna|saptamana)|\\d+ (?:de )?(?:zile|ore|h)|(?:pentru|pt|pe) (?:o |\\d|totdeauna|veci)))";
const UNPIN = new RegExp(`\\b(?:scoate(?:ti)?|scoti|sterge|anuleaza|da(?:-l)? jos)(?: si)?(?: de la)? pin-?${TAIL}|\\bunpin\\b|\\bscoate (?:mesajul )?(?:fixat|fixarea)`);
const PIN = new RegExp(`\\b(?:da|dai|dati|dea|pune|pui|puneti|puna|fa|faci)(?:-(?:i|l|le))?(?: (?:si|un|tu|te rog))* pin-?${TAIL}|` +
  "\\bpin-?ui(?:este|esti|este-l|ti|m)?\\b|\\bfix(?:eaza|ezi|ati|eze)(?:-l)? (?:si )?(?:mesaj|acest mesaj|ast|sus)|(?:^|lucid[,:]? )pin(?: (?:mesaj|asta|te rog).*)?[.!]?$");

// „permanent” | „o zi” | „7 zile” | „o lună” -> days (0 = no expiry) | null when the text names no period WhatsApp has.
function parseDays(text) {
  const t = plain(text);
  if (/\b(?:permanent|(?:pentru |pt )?totdeauna|forever|mereu|nelimitat|fara (?:limita|expirare)|pe veci|always)\b/.test(t)) return 0;
  if (/\b(?:o zi|1 zi|24 ?(?:h|de ore|ore)|pana maine)\b/.test(t)) return 1;
  if (/\b(?:o luna|1 luna|30 (?:de )?zile|30)\b/.test(t)) return 30;
  if (/\b(?:o saptamana|1 saptamana|(?:7|sapte) zile|7)\b/.test(t)) return 7;
  return null;
}

// -> null (not a pin request) | { unpin, days (null = ask), query }
function parse(text) {
  const t = plain(text);
  const unpin = UNPIN.test(t);
  if (!unpin && (!PIN.test(t) || /\bnu (?:mai )?(?:da|dai|dea|pune|pui|puna|fixa|fixeaza|fixezi|pinui)/.test(t))) return null;
  const about = t.match(/\bmesaj\w* (?:ala |acela )?(?:cu|despre) (.+?)(?: (?:pentru|pe) (?:o|\d+|totdeauna|veci)\b.*| (?:permanent|forever|mereu)\b.*| te rog.*)?[.!?]*$/);
  return { unpin, days: unpin ? null : parseDays(t), query: about ? about[1] : "" };
}

const PERIOD = { 0: "permanent", 1: "pentru o zi", 7: "pentru 7 zile", 30: "pentru 30 de zile" };
const ASK_DAYS = "Cât timp să rămână fixat? Scrie: *o zi*, *7 zile*, *30 de zile* sau *permanent*.";

// The open „cât timp?” questions: who asked, in which chat -> the request. In memory: after a restart you just ask again.
const ASK_TTL_MS = 10 * 60 * 1000;
const asked = new Map();
const key = (chatId, from) => `${chatId}|${from}`;

// The next message of the same person, if it is a period, completes the request (no tag or „lucid” needed). Anything else
// leaves the question open until it expires, and is treated as a normal message.
function takeAnswer(chatId, from, text, now = Date.now()) {
  const open = asked.get(key(chatId, from));
  if (!open) return null;
  if (now > open.until) { asked.delete(key(chatId, from)); return null; }
  const days = String(text || "").length <= 40 ? parseDays(text) : null;
  if (days === null) return null;
  asked.delete(key(chatId, from));
  return { ...open.params, request: { ...open.params.request, days } };
}

// -> the reply to send
async function run({ chatId, from, request, msgId, quotedMsgId }, now = Date.now()) {
  if (!request.unpin && request.days === null) {
    asked.set(key(chatId, from), { params: { chatId, from, request, msgId, quotedMsgId }, until: now + ASK_TTL_MS });
    return ASK_DAYS;
  }
  const target = quotedMsgId ? { msgId: quotedMsgId } : { query: request.query, beforeId: msgId };
  const r = await waGateway.pinMessage({ to: chatId, ...target, ...(request.unpin ? { unpin: true } : { days: request.days }) });
  if (r.ok) {
    const quote = `„${String(r.body || "").replace(/\s+/g, " ").trim().slice(0, 80)}”`;
    return request.unpin ? `Am scos pinul: ${quote}` : `Am fixat ${PERIOD[request.days]}: ${quote}`;
  }
  if (r.status === 404) return `Nu am găsit mesajul. Răspunde la el cu „lucid, ${request.unpin ? "scoate pinul" : "dă pin"}”.`;
  if (r.status === 422) return "WhatsApp nu permite încă pin permanent de pe numărul meu. Cel mai mult pot *30 de zile*: spune-mi și îl pun așa.";
  if (r.status === 409) return "WhatsApp nu m-a lăsat. Dacă în grup doar adminii pot fixa mesaje, trebuie să fiu admin.";
  return "Nu am reușit acum. Încearcă din nou în câteva minute.";
}

module.exports = { parse, parseDays, takeAnswer, run, ASK_DAYS };
