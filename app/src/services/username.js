const crypto = require("crypto");
const db = require("../db");
const { TEMP_PASSWORD_LENGTH } = require("../domain/rules");

const MAX_BASE = 27; // at most 30 with the numeric suffix

// Lowercase words without diacritics; spaces and hyphens both separate words.
function words(str) {
  return String(str || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s-]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean);
}

// The ONLY way a username is made: firstname.lastname ("Ana-Maria Ștefănescu" -> ana.stefanescu), from the
// first given name and the whole family name, with a numeric suffix on collision.
// names: { first_name, last_name, full_name }; full_name is the fallback when the parts are missing.
function generateUsername(names) {
  const full = words(names.full_name);
  const first = words(names.first_name)[0] || full[0];
  const last = words(names.last_name).join("-") || (full.length > 1 ? full[full.length - 1] : "");
  const base = [first, last].filter(Boolean).join(".").slice(0, MAX_BASE).replace(/[.-]+$/, "") || "membru";
  const exists = db.prepare("SELECT 1 FROM members WHERE LOWER(username) = ?");
  let username = base;
  for (let n = 2; exists.get(username); n++) username = base + n;
  return username;
}

// Temporary passwords (create, reset, completion, onboarding): CSPRNG, no look-alike characters.
function randomPassword(len = TEMP_PASSWORD_LENGTH) {
  const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}

module.exports = { generateUsername, randomPassword };
