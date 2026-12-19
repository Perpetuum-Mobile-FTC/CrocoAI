// Sends a Caiet / Outreach file opened by a service ({ abs, name, mime, inline }).
const fs = require("fs");

function sendJurnalFile(res, f, forceDownload) {
  const inline = f.inline && !forceDownload;
  const ascii = f.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Type", f.mime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.send(fs.readFileSync(f.abs)); // not res.sendFile: requires options.root on Express 5
}

module.exports = { sendJurnalFile };
