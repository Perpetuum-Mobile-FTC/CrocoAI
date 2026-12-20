const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const reminders = require("../services/reminders");

const router = express.Router();
router.use(requireAuth);

router.get("/", wrap((req, res) => {
  const { sent } = req.query;
  res.json(reminders.list(req.user, { sent: sent === undefined ? undefined : sent === "1" }));
}));

router.post("/", wrap((req, res) => {
  res.json(reminders.create(req.user, req.body));
}));

// Who may the caller set a group reminder for: ["tehnic"], ["tehnic","non-tehnic","echipa"], [] ...
router.get("/audiences", wrap((req, res) => res.json(reminders.audiencesFor(req.user))));

// { audience: "tehnic" | "non-tehnic" | "echipa", message, remind_at }
router.post("/group", wrap((req, res) => {
  res.json(reminders.createGroup(req.user, req.body));
}));

router.delete("/group/:id", wrap((req, res) => {
  reminders.removeGroup(req.user, req.params.id);
  res.json({ ok: true });
}));

router.delete("/:id", wrap((req, res) => {
  reminders.remove(req.user, req.params.id);
  res.json({ ok: true });
}));

module.exports = router;
