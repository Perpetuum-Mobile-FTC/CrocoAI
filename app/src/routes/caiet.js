// Caiet de inginerie (docs/design-caiet-outreach.md §5): thin wrappers over services/notebook.js.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const { uploadArray } = require("../middleware/upload");
const notebook = require("../services/notebook");
const print = require("../services/jurnal-print");
const { sendJurnalFile } = require("./jurnal-file");

const router = express.Router();
router.use(requireAuth);

const filters = (q) => ({ subsystem: q.subsystem || undefined, award: q.award || undefined, type: q.type || undefined,
  author_id: q.author_id || undefined, from: q.from || undefined, to: q.to || undefined, q: q.q || undefined });

router.get("/", wrap((req, res) => {
  res.json({ entries: notebook.list(req.user, filters(req.query)), can_create: notebook.canCreate(req.user) });
}));
router.get("/meta", wrap((req, res) => res.json(notebook.meta(req.user))));
router.get("/print", wrap((req, res) => {
  const f = { subsystem: req.query.subsystem || undefined, award: req.query.award || undefined, from: req.query.from || undefined,
    to: req.query.to || undefined, all: req.query.all === "1" };
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(print.notebookPage(notebook.forPortfolio(req.user, f), f));
}));
router.get("/files/:id", wrap((req, res) => sendJurnalFile(res, notebook.openFile(req.user, req.params.id, { original: req.query.original === "1" }), req.query.download === "1")));
router.delete("/files/:id", wrap((req, res) => res.json(notebook.removeFile(req.user, req.params.id))));
router.post("/", wrap((req, res) => res.status(201).json(notebook.create(req.user, req.body || {}))));
router.get("/:id", wrap((req, res) => res.json(notebook.get(req.user, req.params.id))));
router.put("/:id", wrap((req, res) => res.json(notebook.update(req.user, req.params.id, req.body || {}))));
router.delete("/:id", wrap((req, res) => res.json(notebook.remove(req.user, req.params.id))));
router.post("/:id/files", uploadArray("files"), wrap(async (req, res) => res.json(await notebook.addFiles(req.user, req.params.id, req.files))));

module.exports = router;
