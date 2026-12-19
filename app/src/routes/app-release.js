const express = require("express");
const { wrap } = require("../middleware/error-handler");
const release = require("../services/app-release");

// Public: the sideloaded Android app checks for updates before login, and the APK is not secret.
const router = express.Router();

router.get("/android", wrap((req, res) => {
  const r = release.latest();
  if (!r) return res.status(404).json({ error: "Nicio versiune disponibilă." });
  res.json({ ...r, url: "/api/app/android/download" });
}));

router.get("/android/download", (req, res) => {
  const r = release.latest();
  if (!r) return res.status(404).json({ error: "Nicio versiune disponibilă." });
  const name = release.apkName(r);
  // Express 5: sendFile needs `root` (an absolute path alone 404s here).
  res.sendFile(name, {
    root: release.dir(),
    headers: { "Content-Type": "application/vnd.android.package-archive", "Content-Disposition": `attachment; filename="${name}"` },
  }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: "Fișierul APK lipsește." });
  });
});

module.exports = router;
