const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const agenda = require("../services/agenda");

const router = express.Router();
router.use(requireAuth);

// ?from=YYYY-MM-DD&to=YYYY-MM-DD (default: the next 30 days): events + the actor's due dates + team deadlines.
router.get("/agenda", wrap((req, res) => {
  res.json(agenda.agenda(req.user, { from: req.query.from, to: req.query.to }));
}));

module.exports = router;
