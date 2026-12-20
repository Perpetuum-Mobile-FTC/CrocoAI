// People write „Croco” / „fii atent” / „ce ai trimis?” as separate messages: wait until they stop and answer them once.
// One queue per person and chat; a burst that arrives while the previous answer is being written waits for it.
const WAIT_MS = () => (process.env.WA_BURST_MS === undefined ? 4000 : Number(process.env.WA_BURST_MS) || 0);
const MAX_MS = 15000; // never keep someone who writes without pause waiting longer than this

const open = new Map(); // key -> { items, timer, since, handler }
const busy = new Map(); // key -> promise of the answer in progress

function flush(key) {
  const b = open.get(key);
  if (!b) return null;
  clearTimeout(b.timer);
  open.delete(key);
  const run = (busy.get(key) || Promise.resolve()).then(() => b.handler(b.items)).catch((err) => console.error("[WA-BURST]", err.message));
  busy.set(key, run);
  run.then(() => { if (busy.get(key) === run) busy.delete(key); });
  return run;
}

// handler(items) runs once, with everything the person wrote in the burst. now = answer without waiting (a „DA”).
function add(key, item, handler, { now = false } = {}) {
  const b = open.get(key) || { items: [], since: Date.now() };
  b.items.push(item);
  b.handler = handler;
  clearTimeout(b.timer);
  open.set(key, b);
  const wait = now ? 0 : Math.min(WAIT_MS(), b.since + MAX_MS - Date.now());
  if (wait <= 0) return flush(key);
  b.timer = setTimeout(() => flush(key), wait);
  return null;
}

// Is this person in the middle of writing to the bot? (in a group the rest of the burst has no tag)
const isOpen = (key) => open.has(key);

module.exports = { add, isOpen };
