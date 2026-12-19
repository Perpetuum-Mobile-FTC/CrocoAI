// Mobile app devices (design-aplicatii-mobile.md). Every route needs a session except the Android heartbeat,
// which authenticates with the device secret only - so requireAuth is per route, not router-wide.
const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const { ipKey } = require("../domain/ip");
const { createRateLimiter } = require("../middleware/rate-limit");
const devices = require("../services/devices");

const router = express.Router();
const heartbeatLimit = createRateLimiter({ windowMs: 60 * 1000, max: 20 });

router.post("/heartbeat", (req, res) => {
  if (heartbeatLimit.limited(ipKey(req.ip))) return res.status(429).json({ error: "Prea multe cereri." });
  res.status(devices.heartbeat(req.get("X-Device-Secret")) ? 204 : 404).end();
});

router.get("/badge", requireAuth, wrap((req, res) => {
  res.json({ count: devices.badgeCount(req.user.id) });
}));

router.post("/", requireAuth, wrap((req, res) => {
  res.json(devices.register(req.user, req.body));
}));

router.patch("/:id", requireAuth, wrap((req, res) => {
  devices.update(req.user, req.params.id, req.body);
  res.json({ ok: true });
}));

router.delete("/:id", requireAuth, wrap((req, res) => {
  devices.remove(req.user, req.params.id);
  res.json({ ok: true });
}));

router.post("/:id/touch", requireAuth, wrap((req, res) => {
  devices.touch(req.user, req.params.id);
  res.json({ ok: true });
}));

module.exports = router;
