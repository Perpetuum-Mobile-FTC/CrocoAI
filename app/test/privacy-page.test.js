// Public privacy page (/confidentialitate) rendered from knowledge/informare-date.md — the URL given to TestFlight.
const { test } = require("node:test");
const assert = require("node:assert");
const { markdownToHtml } = require("../src/pages");

test("markdownToHtml: headings, lists, emphasis, https links; everything else escaped", () => {
  const html = markdownToHtml("<!-- versiune: 1 -->\n# Titlu\n\nText **tare** și *ușor*.\n\n- unu\n- [doi](https://ex.ro)\n\n<script>alert(1)</script> [x](javascript:alert(1))");
  assert.match(html, /<h1>Titlu<\/h1>/);
  assert.match(html, /<strong>tare<\/strong>/);
  assert.match(html, /<em>ușor<\/em>/);
  assert.match(html, /<ul>\n<li>unu<\/li>\n<li><a href="https:\/\/ex.ro" rel="noopener">doi<\/a><\/li>\n<\/ul>/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /href="javascript/);
  assert.doesNotMatch(html, /versiune/);
  assert.match(markdownToHtml("- primul rând\n  continuare"), /<li>primul rând continuare<\/li>/);
});

test("GET /confidentialitate is public HTML", async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-privacy";
  const { server } = require("../server");
  await new Promise((r) => server.listen(0, r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/confidentialitate`, { redirect: "manual" });
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /<h1>Informare privind prelucrarea datelor/);
    assert.match(body, /Versiunea 1\.2/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
