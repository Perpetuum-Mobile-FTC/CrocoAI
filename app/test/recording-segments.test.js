// Native recorder segments mode (mobile apps Task 5): any-order upload of .m4a segments, duplicates
// are no-ops, stop concatenates in numeric order via ffmpeg (runner injected), gaps reported as `missing`.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { initEnv, makeMembers, login } = require("./_assign-env");

const env = initEnv("rec_segments");
const AUDIO_DIR = path.join(__dirname, "._rec_segments_audio");
fs.rmSync(AUDIO_DIR, { recursive: true, force: true });
process.env.MEETINGS_AUDIO_DIR = AUDIO_DIR;

const { server } = require("../server");
const db = require("../src/db");
const meetingsSvc = require("../src/services/meetings");
const recordings = require("../src/services/meeting-recordings");
const transcription = require("../src/services/transcription");

let M, BASE, C, restoreRunner;
const originalTranscribe = transcription.transcribeInBackground;
const transcribed = [];
const ffmpegCalls = []; // { args, list: [file contents in concat order] }
let failCopy = false;

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [{ key: "tl", role: "team_leader" }, { key: "a", role: "member" }]);
  C = {};
  for (const k of ["tl", "a"]) C[k] = await login(BASE, M[k].phone);
  transcription.transcribeInBackground = (meetingId, file) => transcribed.push({ meetingId, file });
  restoreRunner = recordings.setFfmpegRunner((args) => {
    const list = fs.readFileSync(args[args.indexOf("-i") + 1], "utf8").trim().split("\n")
      .map((l) => fs.readFileSync(/^file '(.*)'$/.exec(l)[1].replace(/'\\''/g, "'")));
    ffmpegCalls.push({ args, list });
    if (failCopy && args.includes("copy")) throw new Error("copy failed");
    fs.writeFileSync(args[args.length - 1], Buffer.concat(list));
  });
});

after(async () => {
  transcription.transcribeInBackground = originalTranscribe;
  recordings.setFfmpegRunner(restoreRunner);
  await new Promise((r) => server.close(r));
  db.close();
  env.cleanup();
  fs.rmSync(AUDIO_DIR, { recursive: true, force: true });
  delete process.env.MEETINGS_AUDIO_DIR;
});

const req = (cookie, method, url, body, headers) => fetch(BASE + url, {
  method,
  headers: { ...(body && !Buffer.isBuffer(body) ? { "Content-Type": "application/json" } : {}), ...(headers || {}), Cookie: cookie },
  body: body == null ? undefined : (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
});
const seg = (c, mid, rid, seq, bytes) => req(c, "POST", `/api/meetings/${mid}/recording/${rid}/segment/${seq}`, Buffer.from(bytes), { "Content-Type": "audio/mp4" });
async function start(date) {
  const m = await meetingsSvc.schedule(M.tl, { title: "Ședință", type: "sedinta", date, time: "18:30", duration: 90, mode: "fizic", location: "S03", agenda: ["x"] });
  const r = await req(C.tl, "POST", `/api/meetings/${m.id}/recording/start`, { mode: "segments", mime: "audio/mp4" });
  assert.equal(r.status, 200);
  return { m, rid: (await r.json()).recording_id };
}

test("segments 2,0,1 -> stop concatenates in numeric order 0,1,2 and starts transcription", async () => {
  const { m, rid } = await start("2027-10-05");
  assert.equal(db.prepare("SELECT mode FROM meeting_recordings WHERE id = ?").get(rid).mode, "segments");
  for (const [n, b] of [[2, [6]], [0, [1, 2]], [1, [3, 4, 5]]]) {
    const r = await seg(C.tl, m.id, rid, n, b);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).duplicate, false);
  }
  ffmpegCalls.length = 0; transcribed.length = 0;
  const stop = await req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
  assert.equal(stop.status, 200);
  const body = await stop.json();
  assert.equal(body.audio_status, "processing");
  assert.deepEqual(body.missing, []);
  assert.equal(ffmpegCalls.length, 1);
  const { args, list } = ffmpegCalls[0];
  assert.deepEqual(args.slice(0, 6), ["-y", "-f", "concat", "-safe", "0", "-i"]);
  assert.ok(args.includes("copy"));
  assert.deepEqual(list.map((b) => [...b]), [[1, 2], [3, 4, 5], [6]]);
  assert.equal(transcribed.length, 1);
  assert.match(transcribed[0].file, /\.m4a$/);
  assert.deepEqual([...fs.readFileSync(transcribed[0].file)], [1, 2, 3, 4, 5, 6]);
  assert.equal(db.prepare("SELECT status FROM meeting_recordings WHERE id = ?").get(rid).status, "finalized");
});

test("duplicate seq -> 200 duplicate:true and the file is unchanged", async () => {
  const { m, rid } = await start("2027-10-12");
  await seg(C.tl, m.id, rid, 0, [1, 2, 3]);
  const r = await seg(C.tl, m.id, rid, 0, [9, 9]);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).duplicate, true);
  const file = path.join(AUDIO_DIR, String(m.id), `rec-${rid}`, "0.m4a");
  assert.deepEqual([...fs.readFileSync(file)], [1, 2, 3]);
  const st = await (await req(C.tl, "GET", `/api/meetings/${m.id}/recording`)).json();
  assert.equal(st.chunks, 1);
  assert.equal(st.bytes, 3);
});

test("seqs 0,2 -> stop succeeds with missing:[1]; only present segments are concatenated", async () => {
  const { m, rid } = await start("2027-10-19");
  await seg(C.tl, m.id, rid, 0, [1]);
  await seg(C.tl, m.id, rid, 2, [3]);
  ffmpegCalls.length = 0;
  const stop = await req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
  assert.equal(stop.status, 200);
  assert.deepEqual((await stop.json()).missing, [1]);
  assert.deepEqual(ffmpegCalls[0].list.map((b) => [...b]), [[1], [3]]);
});

test("re-encodes only when -c copy fails", async () => {
  const { m, rid } = await start("2027-10-26");
  await seg(C.tl, m.id, rid, 0, [1]);
  ffmpegCalls.length = 0; failCopy = true;
  try {
    const stop = await req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
    assert.equal(stop.status, 200);
  } finally { failCopy = false; }
  assert.equal(ffmpegCalls.length, 2);
  assert.ok(ffmpegCalls[0].args.includes("copy"));
  assert.ok(!ffmpegCalls[1].args.includes("copy"));
  assert.ok(ffmpegCalls[1].args.includes("aac"));
});

test("a member without recording rights gets 403; chunk endpoint refuses a segments recording", async () => {
  const { m, rid } = await start("2027-11-02");
  assert.equal((await seg(C.a, m.id, rid, 0, [1])).status, 403);
  const r = await req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/chunk?seq=0`, Buffer.from([1]), { "Content-Type": "audio/mp4" });
  assert.equal(r.status, 400);
  assert.equal(db.prepare("SELECT chunks FROM meeting_recordings WHERE id = ?").get(rid).chunks, 0);
});

test("invalid mode is refused; stop with no segment is refused", async () => {
  const m = await meetingsSvc.schedule(M.tl, { title: "Ședință", type: "sedinta", date: "2027-11-09", time: "18:30", duration: 90, mode: "fizic", location: "S03", agenda: ["x"] });
  assert.equal((await req(C.tl, "POST", `/api/meetings/${m.id}/recording/start`, { mode: "bogus" })).status, 400);
  const { rid } = await start("2027-11-16");
  const mid = db.prepare("SELECT meeting_id FROM meeting_recordings WHERE id = ?").get(rid).meeting_id;
  assert.equal((await req(C.tl, "POST", `/api/meetings/${mid}/recording/${rid}/stop`)).status, 400);
});

test("seq must be plain digits and <= 100000 (400 otherwise); 100000 is accepted", async () => {
  const { m, rid } = await start("2027-11-23");
  for (const bad of ["1e21", "0x10", "-1", "abc", "1.5", "100001", "4000000000"]) {
    assert.equal((await seg(C.tl, m.id, rid, bad, [1])).status, 400, bad);
  }
  assert.equal((await seg(C.tl, m.id, rid, "100000", [1])).status, 200);
  assert.equal(db.prepare("SELECT chunks FROM meeting_recordings WHERE id = ?").get(rid).chunks, 1);
});

test("stop runs ffmpeg asynchronously: other requests are served meanwhile; a concurrent stop shares the same run", async () => {
  const { m, rid } = await start("2027-11-30");
  await seg(C.tl, m.id, rid, 0, [7]);
  let release;
  const gate = new Promise((r) => { release = r; });
  const calls = [];
  const prev = recordings.setFfmpegRunner(async (args) => {
    calls.push(args);
    await gate;
    fs.writeFileSync(args[args.length - 1], Buffer.from([7]));
  });
  try {
    const s1 = req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
    const s2 = req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
    await new Promise((r) => setTimeout(r, 50));
    const st = await req(C.tl, "GET", `/api/meetings/${m.id}/recording`);
    assert.equal(st.status, 200, "the server answers while ffmpeg runs");
    assert.equal((await st.json()).recording_id, rid);
    release();
    const [r1, r2] = await Promise.all([s1, s2]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(calls.length, 1, "one concat for two stop requests");
    assert.equal(db.prepare("SELECT status FROM meeting_recordings WHERE id = ?").get(rid).status, "finalized");
  } finally { recordings.setFfmpegRunner(prev); }
});

test("a segment for a finalized recording -> 400 with reason not_active (the app keeps the file)", async () => {
  const { m, rid } = await start("2027-12-07");
  await seg(C.tl, m.id, rid, 0, [1]);
  assert.equal((await req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`)).status, 200);
  const late = await seg(C.tl, m.id, rid, 1, [2]);
  assert.equal(late.status, 400);
  assert.equal((await late.json()).reason, "not_active");
  const st = await (await req(C.tl, "GET", `/api/meetings/${m.id}/recording`)).json();
  assert.equal(st.recording_id, null);
  // the unfinished-recording view tells the page which recorder made it
  const { m: m2, rid: rid2 } = await start("2027-12-14");
  assert.equal((await (await req(C.tl, "GET", `/api/meetings/${m2.id}/recording`)).json()).mode, "segments");
  await req(C.tl, "POST", `/api/meetings/${m2.id}/recording/${rid2}/abandon`);
});

test("a segment arriving while stop concatenates is refused (not_active) and the final file is exactly what was concatenated", async () => {
  const { m, rid } = await start("2027-12-21");
  await seg(C.tl, m.id, rid, 0, [1]);
  await seg(C.tl, m.id, rid, 1, [2]);
  let release;
  const gate = new Promise((r) => { release = r; });
  const lists = [];
  const prev = recordings.setFfmpegRunner(async (args) => {
    const list = fs.readFileSync(args[args.indexOf("-i") + 1], "utf8").trim().split("\n")
      .map((l) => fs.readFileSync(/^file '(.*)'$/.exec(l)[1].replace(/'\\''/g, "'")));
    lists.push(list);
    await gate;
    fs.writeFileSync(args[args.length - 1], Buffer.concat(list));
  });
  transcribed.length = 0;
  try {
    const stop = req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
    await new Promise((r) => setTimeout(r, 50));
    const late = await seg(C.tl, m.id, rid, 2, [3]);
    assert.equal(late.status, 400);
    assert.equal((await late.json()).reason, "not_active", "the phone keeps the segment");
    release();
    assert.equal((await stop).status, 200);
  } finally { release(); recordings.setFfmpegRunner(prev); }
  assert.equal(lists.length, 1);
  assert.deepEqual([...fs.readFileSync(transcribed[0].file)], [1, 2]);
  assert.deepEqual(lists[0].map((b) => [...b]), [[1], [2]]);
});

test("a PV approved while the concat runs keeps its audio: stop is refused, the segments stay on disk", async () => {
  const { m, rid } = await start("2027-12-28");
  await seg(C.tl, m.id, rid, 0, [1]);
  db.prepare("UPDATE meetings SET audio_path = 'old/a.m4a', audio_status = 'done' WHERE id = ?").run(m.id);
  let release;
  const gate = new Promise((r) => { release = r; });
  const prev = recordings.setFfmpegRunner(async (args) => { await gate; fs.writeFileSync(args[args.length - 1], Buffer.from([1])); });
  transcribed.length = 0;
  try {
    const stop = req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
    await new Promise((r) => setTimeout(r, 50));
    db.prepare("UPDATE meetings SET status = 'approved' WHERE id = ?").run(m.id);
    release();
    const r = await stop;
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /aprobat/);
  } finally { release(); recordings.setFfmpegRunner(prev); }
  const row = db.prepare("SELECT audio_path, audio_status FROM meetings WHERE id = ?").get(m.id);
  assert.deepEqual({ ...row }, { audio_path: "old/a.m4a", audio_status: "done" });
  assert.equal(transcribed.length, 0);
  assert.ok(fs.existsSync(path.join(AUDIO_DIR, String(m.id), `rec-${rid}`, "0.m4a")), "segments kept");
  const outs = fs.readdirSync(path.join(AUDIO_DIR, String(m.id))).filter((f) => f.endsWith(".m4a"));
  assert.deepEqual(outs, [], "no orphan concat output");
});

test("if the segment folder changed during the concat anyway, nothing is finalized (409) and every segment stays", async () => {
  const { m, rid } = await start("2028-01-04");
  await seg(C.tl, m.id, rid, 0, [1]);
  const dir = path.join(AUDIO_DIR, String(m.id), `rec-${rid}`);
  const prev = recordings.setFfmpegRunner((args) => {
    fs.writeFileSync(path.join(dir, "1.m4a"), Buffer.from([2])); // a write that slipped past the guard
    fs.writeFileSync(args[args.length - 1], Buffer.from([1]));
  });
  try {
    const r = await req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`);
    assert.equal(r.status, 409);
  } finally { recordings.setFfmpegRunner(prev); }
  assert.equal(db.prepare("SELECT status FROM meeting_recordings WHERE id = ?").get(rid).status, "recording");
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".m4a")).sort(), ["0.m4a", "1.m4a"]);
  assert.equal((await req(C.tl, "POST", `/api/meetings/${m.id}/recording/${rid}/stop`)).status, 200, "a retry finalizes");
});
