const fs = require("fs");
const path = require("path");

const dir = () => path.resolve(process.env.APK_DIR || path.join(__dirname, "..", "..", "data", "apk"));
const VERSION_NAME = /^\d+\.\d+\.\d+$/;

// Reads <dir>/latest.json (written by the release script). Returns null when absent or invalid;
// version_name is validated so it can never point outside the APK dir.
function latest() {
  const file = path.join(dir(), "latest.json");
  let raw;
  try { raw = fs.readFileSync(file, "utf8"); } catch { return null; }
  try {
    const j = JSON.parse(raw);
    if (!Number.isInteger(j.version_code) || typeof j.version_name !== "string" || !VERSION_NAME.test(j.version_name)) {
      console.error("[app-release] invalid latest.json (version_code / version_name)");
      return null;
    }
    return { version_code: j.version_code, version_name: j.version_name, notes: typeof j.notes === "string" ? j.notes : "" };
  } catch (e) {
    console.error("[app-release] latest.json is not valid JSON:", e.message);
    return null;
  }
}

const apkName = (release) => `crocoai-${release.version_name}.apk`;

module.exports = { dir, latest, apkName };
