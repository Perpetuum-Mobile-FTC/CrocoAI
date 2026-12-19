// Roluri Non-Tehnic (docs/design-roluri-nontehnic.md): thin wrapper over services/nontech-roles.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const roles = require("../services/nontech-roles");

const router = express.Router();
router.use(requireAuth);

router.get("/", wrap((req, res) => res.json(roles.overview(req.user))));
router.put("/me", wrap((req, res) => res.json(roles.choose(req.user, req.body))));
router.get("/roster", wrap((req, res) => res.json(roles.roster(req.user, { team: req.query.team }))));
router.get("/board", wrap((req, res) => res.json(roles.board(req.user))));
router.get("/member/:id", wrap((req, res) => res.json(roles.roleOf(req.user, req.params.id))));
router.put("/member/:id", wrap((req, res) => res.json(roles.assign(req.user, req.params.id, req.body))));
router.delete("/member/:id", wrap((req, res) => res.json(roles.clear(req.user, req.params.id))));
router.post("/lock", wrap((req, res) => res.json(roles.setLocked(req.user, (req.body || {}).locked))));
router.put("/coordinator", wrap((req, res) => res.json(roles.setCoordinator(req.user, req.body))));
router.put("/area-lead", wrap((req, res) => res.json(roles.setAreaLead(req.user, req.body))));
router.post("/apply-groups", wrap((req, res) => res.json(roles.applyGroups(req.user))));
router.post("/notify", wrap(async (req, res) => res.json(await roles.notify(req.user, req.body))));

module.exports = router;
