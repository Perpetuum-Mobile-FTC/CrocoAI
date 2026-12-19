// A201 checker (services/portfolio-check.js, docs/design-portofoliu.md §3): the pure analysis on synthetic pages,
// the bbox font parser, and one real extraction through poppler when it is installed.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { analyze, fontsFromBbox, extract } = require("../src/services/portfolio-check");
const { makePdf, A4, LETTER } = require("./_pdf");

const page = (number, text, extra = {}) => ({ number, width: A4.w, height: A4.h, text, min_font_pt: 11, ...extra });
const good = () => [page(1, "Team 17870 Perpetuum Mobile"), page(2, "Echipa 17870. Ana P. a condus outreach-ul."),
  page(3, "17870 Portfolio created by Team 17870 and ChatGPT")];
const members = [
  { full_name: "Ana Popescu", first_name: "Ana", last_name: "Popescu" },
  { full_name: "Mihai Ionuț Dobre", first_name: "Mihai Ionuț", last_name: "Dobre" },
  { full_name: "Bogdan Stan", first_name: null, last_name: null }, // parts not set: whole full_name only
  { full_name: "Cristi", first_name: null, last_name: null }, // one word: never matched
];
const run = (pages, o = {}) => analyze({ fileSize: 2e6, pages, font_available: true, members, teamNumber: "17870", ...o });
const byKey = (r, k) => r.checks.find((c) => c.key === k);

test("a clean portfolio passes every check", () => {
  const r = run(good());
  assert.equal(r.status, "pass", JSON.stringify(r.checks.filter((c) => c.status !== "pass")));
  assert.equal(r.page_count, 3);
  assert.deepEqual(r.checks.map((c) => c.key), ["pages", "size", "page_size", "urls", "full_names", "ai_credit", "team_number", "font"]);
});

test("A201.B: more than cover + 15 pages fails and names the unread pages", () => {
  const pages = Array.from({ length: 18 }, (_, i) => page(i + 1, "17870 ChatGPT"));
  const c = byKey(run(pages), "pages");
  assert.equal(c.status, "fail");
  assert.deepEqual(c.pages, [17, 18]);
  assert.equal(byKey(run(pages.slice(0, 16)), "pages").status, "pass");
  assert.equal(byKey(run(pages.slice(0, 1)), "pages").status, "warn");
});

test("A201.D: size under 15 MB (decimal), warn close to it", () => {
  assert.equal(byKey(run(good(), { fileSize: 15e6 }), "size").status, "fail");
  assert.equal(byKey(run(good(), { fileSize: 14.5e6 }), "size").status, "warn");
  assert.equal(byKey(run(good(), { fileSize: 3e6 }), "size").status, "pass");
});

test("A201.C: A4 or US Letter in either orientation; other sizes fail with page numbers", () => {
  const pages = good();
  pages[1] = { ...pages[1], width: LETTER.h, height: LETTER.w }; // landscape Letter: allowed
  const mixed = byKey(run(pages), "page_size");
  assert.equal(mixed.status, "warn"); // A4 + Letter mixed
  pages[2] = { ...pages[2], width: 500, height: 500 };
  const c = byKey(run(pages), "page_size");
  assert.equal(c.status, "fail");
  assert.deepEqual(c.pages, [3]);
});

test("links: urls and bare domains warn, e-mail addresses alone do not", () => {
  const pages = good();
  pages[1].text += " Vezi https://youtu.be/abc și perpetuummobile.tech";
  const c = byKey(run(pages), "urls");
  assert.equal(c.status, "warn");
  assert.deepEqual(c.pages, [2]);
  const mail = good();
  mail[1].text += " contact: echipa@gmail.com";
  assert.equal(byKey(run(mail), "urls").status, "pass");
});

test("privacy: full names of members fail (either order, any case, across line breaks); first name + initial passes", () => {
  const pages = good();
  pages[1].text = "17870 POPESCU\n  ana a condus; Mihai Ionut Dobre a scris codul; Bogdan Stan; Cristi";
  const c = byKey(run(pages), "full_names");
  assert.equal(c.status, "fail");
  assert.match(c.detail, /Ana Popescu \(p\. 2\)/);
  assert.match(c.detail, /Mihai Ionuț Dobre/);
  assert.match(c.detail, /Bogdan Stan/);
  assert.doesNotMatch(c.detail, /Cristi/);
  const ok = good();
  ok[1].text = "17870 Ana P., Mihai D. și Bogdan S. au lucrat la Popescu-ul robotului";
  assert.equal(byKey(run(ok), "full_names").status, "pass");
});

test("AI credit: missing -> warn with the example from A201", () => {
  const pages = good();
  pages[2].text = "17870 lecții";
  const c = byKey(run(pages), "ai_credit");
  assert.equal(c.status, "warn");
  assert.match(c.detail, /Team 17870 and ChatGPT/);
  pages[2].text = "17870 Realizat cu ajutorul inteligenței artificiale (Claude).";
  assert.equal(byKey(run(pages), "ai_credit").status, "pass");
});

test("team number: missing from the cover fails, missing from content pages warns per page", () => {
  const pages = good();
  pages[1].text = "Fără număr 178701"; // a longer number does not count
  const w = byKey(run(pages), "team_number");
  assert.equal(w.status, "warn");
  assert.deepEqual(w.pages, [2]);
  pages[0].text = "Perpetuum Mobile";
  assert.equal(byKey(run(pages), "team_number").status, "fail");
});

test("font: under ~9.5 pt warns with pages; not extractable -> skip (and never fails the file)", () => {
  const pages = good();
  pages[2].min_font_pt = 8.2;
  const c = byKey(run(pages), "font");
  assert.equal(c.status, "warn");
  assert.deepEqual(c.pages, [3]);
  pages[2].min_font_pt = 9.7;
  assert.equal(byKey(run(pages), "font").status, "pass");
  const skip = run(good(), { font_available: false });
  assert.equal(byKey(skip, "font").status, "skip");
  assert.equal(skip.status, "pass");
});

test("fontsFromBbox: 2nd smallest word height / 0.9 per page; ignores 1-char and vertical words", () => {
  const w = (h, text, wd = 40) => `<word xMin="10" yMin="100" xMax="${10 + wd}" yMax="${100 + h}">${text}</word>`;
  const html = `<page width="595" height="842">${w(7.4, "ab")}${w(7.4, "cd")}${w(7.4, "ef")}${w(2, "x")}${w(200, "vertical", 10)}${w(11.1, "big")}</page>` +
    `<page width="595" height="842">${w(7.4, "only")}${w(11.1, "two")}${w(11.1, "z")}</page><page width="595" height="842"></page>`;
  assert.deepEqual(fontsFromBbox(html), [8.2, 12.3, null]);
});

let hasPoppler = true;
try { execFileSync(process.env.PDFINFO_BIN || "pdfinfo", ["-v"], { stdio: "ignore" }); } catch { hasPoppler = false; }

test("extract + analyze on a real PDF (poppler)", { skip: !hasPoppler && "poppler not installed" }, async () => {
  const file = path.join(os.tmpdir(), `crocoai-pf-${process.pid}.pdf`);
  fs.writeFileSync(file, makePdf([
    { ...A4, lines: [{ text: "Team 17870 Perpetuum Mobile", size: 24 }] },
    { ...LETTER, lines: [{ text: "17870 Ana Popescu built it", size: 12 }, { text: "small footnote text here", size: 8 }] },
  ]));
  try {
    const x = await extract(file);
    assert.equal(x.pages.length, 2);
    assert.equal(Math.round(x.pages[1].width), 612);
    assert.match(x.pages[1].text, /Ana Popescu/);
    const r = analyze({ fileSize: fs.statSync(file).size, ...x, members, teamNumber: "17870" });
    assert.equal(byKey(r, "full_names").status, "fail");
    assert.equal(byKey(r, "page_size").status, "warn");
    if (x.font_available) assert.equal(byKey(r, "font").status, "warn");
  } finally { fs.unlinkSync(file); }
});
