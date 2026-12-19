// Program de lucru (docs/design-program-lucru.md §1.5): thin wrappers over services/lab-schedule.js.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const lab = require("../services/lab-schedule");

const router = express.Router();
router.use(requireAuth);

router.get("/me", wrap((req, res) => res.json(lab.myWeek(req.user, req.query.week))));
router.put("/me/weeks/:week", wrap((req, res) => res.json(lab.saveWeek(req.user, req.params.week, (req.body || {}).days))));
router.delete("/me/weeks/:week", wrap((req, res) => res.json(lab.resetWeek(req.user, req.params.week))));
router.post("/me/weeks/:week/copy-previous", wrap((req, res) => res.json(lab.copyPrevious(req.user, req.params.week))));
router.put("/me/default", wrap((req, res) => res.json(lab.saveDefault(req.user, (req.body || {}).days))));
router.put("/me/days/:date", wrap((req, res) => res.json(lab.setDay(req.user, req.params.date, (req.body || {}).intervals))));

router.get("/team", wrap((req, res) => res.json(lab.team(req.user, { week: req.query.week, dept: req.query.dept, group: req.query.group }))));
router.get("/day", wrap((req, res) => res.json(lab.day(req.user, req.query.date))));
router.get("/member/:id", wrap((req, res) => res.json(lab.memberPlan(req.user, req.params.id, { from: req.query.from, days: req.query.days }))));

router.get("/closures", wrap((req, res) => res.json(lab.listClosures(req.user, { from: req.query.from }))));
router.post("/closures", wrap((req, res) => res.json(lab.createClosure(req.user, req.body))));
router.delete("/closures/:id", wrap((req, res) => res.json(lab.removeClosure(req.user, req.params.id))));

module.exports = router;
