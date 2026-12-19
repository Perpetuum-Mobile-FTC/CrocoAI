// Portofoliu + interviu (docs/design-portofoliu.md §7). Thin wrappers over services/portfolio*, services/interview.
const express = require("express");
const fs = require("fs");
const multer = require("multer");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const { DomainError } = require("../domain/errors");
const { PORTFOLIO_UPLOAD_MAX_BYTES } = require("../domain/rules");
const portfolio = require("../services/portfolio");
const versions = require("../services/portfolio-versions");
const interview = require("../services/interview");
const conversation = require("../services/conversation");

const mp = multer({ storage: multer.memoryStorage(), limits: { fileSize: PORTFOLIO_UPLOAD_MAX_BYTES, files: 1 } }).single("file");
function upload(req, res, next) {
  mp(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return next(new DomainError("INVALID", `Fișier prea mare (max ${PORTFOLIO_UPLOAD_MAX_BYTES / 1024 / 1024} MB).`));
    if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT") return next(new DomainError("INVALID", "Trimite un singur fișier (câmpul „file”)."));
    next(err);
  });
}

const router = express.Router();
router.use(requireAuth);

// Planner
router.get("/", wrap((req, res) => res.json(portfolio.overview(req.user))));
router.post("/pages", wrap((req, res) => res.status(201).json(portfolio.createPage(req.user, req.body || {}))));
router.put("/pages/order", wrap((req, res) => res.json(portfolio.reorder(req.user, (req.body || {}).ids))));
router.put("/pages/:id", wrap((req, res) => res.json(portfolio.updatePage(req.user, req.params.id, req.body || {}))));
router.delete("/pages/:id", wrap((req, res) => res.json(portfolio.deletePage(req.user, req.params.id))));

// Versions + A201 check
router.get("/versions", wrap((req, res) => res.json(versions.list(req.user))));
router.post("/versions", upload, wrap(async (req, res) => res.status(201).json(await versions.upload(req.user, req.body || {}, req.file))));
router.get("/versions/:id", wrap((req, res) => res.json(versions.get(req.user, req.params.id))));
router.post("/versions/:id/recheck", wrap(async (req, res) => res.json(await versions.recheck(req.user, req.params.id))));
router.delete("/versions/:id", wrap((req, res) => res.json(versions.remove(req.user, req.params.id))));
router.get("/versions/:id/file", wrap((req, res) => {
  const f = versions.openFile(req.user, req.params.id);
  const inline = req.query.download !== "1";
  res.setHeader("Content-Type", f.mime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  const ascii = f.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`);
  res.send(fs.readFileSync(f.path)); // not res.sendFile: requires options.root on Express 5
}));

// Interview
router.get("/interview/questions", wrap((req, res) => res.json(interview.questions(req.user, { award: req.query.award || undefined }))));
router.get("/interview/rehearsals", wrap((req, res) => res.json(interview.listRehearsals(req.user))));
router.post("/interview/rehearsals", wrap((req, res) => res.status(201).json(interview.createRehearsal(req.user, req.body || {}))));
router.put("/interview/rehearsals/:id", wrap((req, res) => res.json(interview.updateRehearsal(req.user, req.params.id, req.body || {}))));
router.delete("/interview/rehearsals/:id", wrap((req, res) => res.json(interview.removeRehearsal(req.user, req.params.id))));
router.get("/interview/speakers", wrap((req, res) => res.json(interview.speakers(req.user))));
// The „Simulare cu AI” button: the same „interviu <premiu>” command, sent through the member's web chat (so the
// conversation continues in Chat AI, same pipeline and limits).
router.post("/interview/mock", wrap(async (req, res) => {
  const text = interview.checkStart(req.user, (req.body || {}).award);
  res.json(await conversation.handleMessage({ actor: req.user, channel: "web", text }));
}));

module.exports = router;
