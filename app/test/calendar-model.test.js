// Calendar list model (public/js/calendar-model.js): grouping by day, the azi / mâine labels, competition days, start view.
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "public", "js", "calendar-model.js")).href);
const local = (y, m, d, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).toISOString();

const DATA = {
  events: [
    { id: 2, title: "Etapa regională", type: "competitie", competition_level: "regional", start_time: local(2026, 12, 22, 9, 0), location: "Cluj" },
    { id: 1, title: "Ședință", type: "sedinta", start_time: local(2026, 12, 20, 16, 30), meeting_id: 5 },
    { id: 3, title: "Seară de jocuri", type: "eveniment", start_time: local(2026, 12, 22, 18, 0) },
  ],
  deadlines: [{ id: 1, title: "Înscriere FIRST", date: "2026-12-22", countdown: "Mai sunt 2 zile" }],
  assignments: [{ id: 7, title: "Temă CAD", due_at: local(2026, 12, 21, 20, 0), target_label: "Tehnic" }],
  tasks: [{ id: 9, title: "Cumpără șuruburi", due_date: "2026-12-21" }],
};

test("agendaItems + groupByDay: sorted by day, timed items by hour first, day-only items after them", async () => {
  const M = await load();
  const days = M.groupByDay(M.agendaItems(DATA));
  assert.deepEqual(days.map((d) => d.day), ["2026-12-20", "2026-12-21", "2026-12-22"]);
  assert.deepEqual(days[1].items.map((i) => [i.kind, i.time]), [["assignment", "20:00"], ["task", ""]]);
  assert.deepEqual(days[2].items.map((i) => i.title), ["Etapa regională", "Seară de jocuri", "Înscriere FIRST"]);
  assert.equal(days[2].items[0].time, "09:00");
});

test("competition days come from the event type, not from dates", async () => {
  const M = await load();
  const items = M.agendaItems(DATA);
  assert.deepEqual(items.filter(M.isCompetition).map((i) => [i.title, i.level]), [["Etapa regională", "regional"]]);
  assert.equal(M.isCompetition({ kind: "deadline", type: "competitie" }), false);
  // League meets are plain events, recognised by name; a Google Meet call is not one.
  assert.equal(M.isCompetition({ kind: "event", type: "eveniment", title: "FTC League Meet — Orașul X" }), true);
  assert.equal(M.isCompetition({ kind: "event", type: "eveniment", title: "Interviu pe Google Meet" }), false);
  assert.equal(M.isCompetition({ kind: "event", type: "sedinta", title: "Pregătire FTC Meet" }), false);
});

test("dayLabel: Azi / Mâine / weekday, date with the year only when it is not this year", async () => {
  const M = await load();
  assert.deepEqual(M.dayLabel("2026-12-20", "2026-12-20"), { lead: "Azi", weekday: "duminică", date: "20 decembrie" });
  assert.equal(M.dayLabel("2026-12-21", "2026-12-20").lead, "Mâine");
  assert.deepEqual(M.dayLabel("2026-12-24", "2026-12-20"), { lead: "Joi", weekday: "joi", date: "24 decembrie" });
  assert.equal(M.dayLabel("2027-01-03", "2026-12-20").date, "3 ianuarie 2027");
  assert.equal(M.addDays("2026-12-31", 1), "2027-01-01");
});

test("startView: the saved choice wins; otherwise list on a phone, month on desktop", async () => {
  const M = await load();
  assert.equal(M.startView(null, 390), "lista");
  assert.equal(M.startView(null, 1280), "luna");
  assert.equal(M.startView("luna", 390), "luna");
  assert.equal(M.startView("lista", 1280), "lista");
  assert.equal(M.startView("altceva", 390), "lista");
});
