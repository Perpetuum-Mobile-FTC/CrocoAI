const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const behaviors = require("../services/behaviors");

const router = express.Router();
router.use(requireAuth);

router.get("/catalog", wrap((req, res) => {
  res.json(behaviors.catalog(req.user));
}));

router.get("/summary", wrap((req, res) => {
  res.json(behaviors.summary(req.user));
}));

router.get("/member/:id", wrap((req, res) => {
  res.json(behaviors.listFor(req.user, req.params.id));
}));

router.post("/", wrap((req, res) => {
  res.json(behaviors.record(req.user, req.body));
}));

// Contestație (Art. 29.9): { text } / no body / { accept, note }
router.post("/:id/contest", wrap((req, res) => {
  res.json(behaviors.contest(req.user, req.params.id, req.body));
}));
router.post("/:id/contest/mentor", wrap((req, res) => {
  res.json(behaviors.escalate(req.user, req.params.id));
}));
router.post("/:id/contest/decide", wrap((req, res) => {
  res.json(behaviors.decideContest(req.user, req.params.id, req.body));
}));

router.delete("/:id", wrap((req, res) => {
  res.json(behaviors.remove(req.user, req.params.id));
}));

module.exports = router;
