// Tehnic: Robot 3D + Simulări (docs/design-tehnic-3d.md). Thin wrappers over services/tech.js.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const tech = require("../services/tech");

const router = express.Router();
router.use(requireAuth);

router.get("/robot3d", wrap((req, res) => res.json(tech.manifest(req.user))));
router.get("/simulations", wrap((req, res) => res.json(tech.simulations(req.user))));

// res.sendFile needs `root` on Express 5 (CLAUDE.md); it also answers Range requests (iOS plays video only with Range).
router.get("/robot3d/files/:name", wrap((req, res, next) => {
  const f = tech.assetFile(req.user, req.params.name);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.sendFile(f.name, { root: f.root, headers: { "Content-Type": f.mime, "Cache-Control": "private, max-age=86400" } }, (err) => { if (err && !res.headersSent) next(err); });
}));

module.exports = router;
