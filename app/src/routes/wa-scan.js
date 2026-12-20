// Admin -> "Din grupuri, peste noapte" (docs/design-citire-grupuri.md). Mounted under /api/admin/wa-scan; rights are checked in
// the service (wa_scan.manage = Team Leader / Co-Leader).
const express = require("express");
const { wrap } = require("../middleware/error-handler");
const waScan = require("../services/wa-scan");

const router = express.Router();

router.get("/", wrap((req, res) => res.json(waScan.overview(req.user))));

// Starts a run in the background and answers at once; the page polls GET / for the status.
router.post("/run", wrap((req, res) => {
  waScan.runNow(req.user);
  res.status(202).json({ started: true });
}));

router.post("/items/:id/undo", wrap((req, res) => res.json(waScan.undo(req.user, req.params.id))));
router.post("/items/:id/approve", wrap((req, res) => res.json(waScan.approve(req.user, req.params.id, req.body || {}))));
router.post("/items/:id/dismiss", wrap((req, res) => res.json(waScan.dismiss(req.user, req.params.id))));

module.exports = router;
