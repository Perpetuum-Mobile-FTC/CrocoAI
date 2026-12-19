// Statistici (TL + co-leader): one read-only JSON over services/stats.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const stats = require("../services/stats");

const router = express.Router();
router.use(requireAuth);

router.get("/", wrap((req, res) => res.json(stats.overview(req.user))));

module.exports = router;
