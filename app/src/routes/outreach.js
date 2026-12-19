// Outreach (docs/design-caiet-outreach.md §5): events, STEM contacts, sponsors - thin wrappers over the services.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const { uploadArray } = require("../middleware/upload");
const outreach = require("../services/outreach");
const sponsors = require("../services/sponsors");
const print = require("../services/jurnal-print");
const { sendJurnalFile } = require("./jurnal-file");

const router = express.Router();
router.use(requireAuth);

const range = (q) => ({ from: q.from || undefined, to: q.to || undefined });

router.get("/events", wrap((req, res) => res.json(outreach.listEvents(req.user, range(req.query)))));
router.get("/events/print", wrap((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(print.outreachPage(outreach.listEvents(req.user, range(req.query))));
}));
router.post("/events", wrap((req, res) => res.status(201).json(outreach.createEvent(req.user, req.body || {}))));
router.get("/events/:id", wrap((req, res) => res.json(outreach.getEvent(req.user, req.params.id))));
router.put("/events/:id", wrap((req, res) => res.json(outreach.updateEvent(req.user, req.params.id, req.body || {}))));
router.delete("/events/:id", wrap((req, res) => res.json(outreach.removeEvent(req.user, req.params.id))));
router.post("/events/:id/files", uploadArray("files"), wrap(async (req, res) => res.json(await outreach.addEventFiles(req.user, req.params.id, req.files))));
router.get("/files/:id", wrap((req, res) => sendJurnalFile(res, outreach.openEventFile(req.user, req.params.id), req.query.download === "1")));
router.delete("/files/:id", wrap((req, res) => res.json(outreach.removeEventFile(req.user, req.params.id))));

router.get("/contacts", wrap((req, res) => res.json(outreach.listContacts(req.user))));
router.post("/contacts", wrap((req, res) => res.status(201).json(outreach.createContact(req.user, req.body || {}))));
router.put("/contacts/:id", wrap((req, res) => res.json(outreach.updateContact(req.user, req.params.id, req.body || {}))));
router.delete("/contacts/:id", wrap((req, res) => res.json(outreach.removeContact(req.user, req.params.id))));

router.get("/sponsors", wrap((req, res) => res.json(sponsors.list(req.user))));
router.post("/sponsors", wrap((req, res) => res.status(201).json(sponsors.create(req.user, req.body || {}))));
router.put("/sponsors/:id", wrap((req, res) => res.json(sponsors.update(req.user, req.params.id, req.body || {}))));
router.put("/sponsors/:id/benefits", wrap((req, res) => res.json(sponsors.setBenefit(req.user, req.params.id, req.body || {}))));
router.delete("/sponsors/:id", wrap((req, res) => res.json(sponsors.remove(req.user, req.params.id))));

module.exports = router;
