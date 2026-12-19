// Calendar de postări (docs/design-program-lucru.md §2.4): thin wrappers over services/social-posts.js.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const posts = require("../services/social-posts");

const router = express.Router();
router.use(requireAuth);

router.get("/meta", wrap((req, res) => res.json(posts.meta(req.user))));
router.get("/overview", wrap((req, res) => res.json(posts.overview(req.user))));
router.get("/owners", wrap((req, res) => res.json(posts.owners(req.user))));
router.put("/owners/:platform", wrap((req, res) => res.json(posts.setOwner(req.user, req.params.platform, (req.body || {}).member_id))));
router.delete("/examples", wrap((req, res) => res.json(posts.removeExamples(req.user))));
router.get("/", wrap((req, res) => {
  const { from, to, status, platform, mine } = req.query;
  res.json(posts.list(req.user, { from, to, status, platform, mine }));
}));
router.post("/", wrap((req, res) => res.json(posts.create(req.user, req.body))));
router.get("/:id", wrap((req, res) => res.json(posts.get(req.user, req.params.id))));
router.patch("/:id", wrap((req, res) => res.json(posts.update(req.user, req.params.id, req.body))));
router.delete("/:id", wrap((req, res) => res.json(posts.remove(req.user, req.params.id))));
router.put("/:id/metrics/:checkpoint", wrap((req, res) => res.json(posts.saveMetrics(req.user, req.params.id, req.params.checkpoint, req.body))));

module.exports = router;
