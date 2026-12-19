// „Am uitat parola” (2026-12-19): the member asks for a 6-digit WhatsApp code on the account's phone, then
// sets a new password with it. Same send limits as registration (otp_sends, registration.otp). The answer to
// request() doesn't say whether the account exists: an unknown user gets a reset_id that never verifies.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { normalizePhone } = require("../domain/phone");
const rules = require("../domain/rules");
const waGateway = require("./wa-gateway");
const { otp } = require("./registration");
const { LOGIN_ALLOWED_STATUSES } = require("../middleware/auth");

const WRONG = "Cod greșit sau expirat. Cere un cod nou.";

// Same lookup as members.authenticate: phone first, then username.
function findMember(identifier) {
  const id = String(identifier || "").trim();
  if (!id) return null;
  const digits = normalizePhone(id);
  const m = (digits && db.prepare("SELECT * FROM members WHERE phone = ?").get(digits))
    || db.prepare("SELECT * FROM members WHERE username = ?").get(id.toLowerCase());
  return m && LOGIN_ALLOWED_STATUSES.includes(m.status) && m.phone ? m : null;
}

async function request(identifier, ip, now = new Date()) {
  const nowMs = now.getTime();
  db.prepare("DELETE FROM password_resets WHERE code_expires_at <= ?").run(otp.iso(nowMs));
  const id = crypto.randomBytes(24).toString("hex");
  const answer = { reset_id: id, resend_after_sec: rules.OTP_RESEND_AFTER_SEC, code_ttl_min: rules.OTP_CODE_TTL_MIN };
  const m = findMember(identifier);
  if (!m) return answer;

  const ipHash = otp.hashIp(ip);
  otp.assertSendLimits(m.phone, ipHash, nowMs); // check + reservation in one synchronous block
  const code = otp.newCode();
  const sendId = db.transaction(() => {
    db.prepare("DELETE FROM password_resets WHERE member_id = ?").run(m.id); // only the newest code works
    db.prepare("INSERT INTO password_resets (id, member_id, code_hash, code_expires_at, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)")
      .run(id, m.id, otp.codeHash(id, code), otp.iso(nowMs + rules.OTP_CODE_TTL_MIN * otp.MIN), otp.iso(nowMs));
    return otp.reserveSend(m.phone, ipHash, nowMs);
  })();
  const text = `Codul tău CrocoAI pentru resetarea parolei: ${code} (valabil ${rules.OTP_CODE_TTL_MIN} minute). Dacă nu l-ai cerut tu, ignoră mesajul.`;
  if (!(await waGateway.sendWhatsApp(m.phone, text))) {
    db.prepare("DELETE FROM password_resets WHERE id = ?").run(id);
    otp.releaseSend(sendId);
    throw new DomainError("UNAVAILABLE", otp.SEND_FAILED);
  }
  return answer;
}

// Right code + valid password: new password, no forced change, every old session ends (token_version++).
function reset(resetId, code, newPassword, now = new Date()) {
  const nowMs = now.getTime();
  const pwErr = rules.passwordError(newPassword);
  if (pwErr) throw new DomainError("INVALID", pwErr); // before the code, so a bad password doesn't cost an attempt
  const row = typeof resetId === "string" && resetId ? db.prepare("SELECT * FROM password_resets WHERE id = ?").get(resetId) : null;
  if (!row || Date.parse(row.code_expires_at) <= nowMs) throw new DomainError("INVALID", WRONG);
  if (row.attempts >= rules.OTP_MAX_ATTEMPTS) throw new DomainError("LIMIT", "Prea multe încercări greșite. Cere un cod nou.");
  const given = Buffer.from(otp.codeHash(row.id, String(code || "").trim()), "hex");
  if (!crypto.timingSafeEqual(given, Buffer.from(row.code_hash, "hex"))) {
    const attempts = row.attempts + 1;
    db.prepare("UPDATE password_resets SET attempts = ? WHERE id = ?").run(attempts, row.id);
    const left = rules.OTP_MAX_ATTEMPTS - attempts;
    throw new DomainError("INVALID", left > 0 ? `Cod greșit. Mai ai ${left} ${left === 1 ? "încercare" : "încercări"}.` : "Cod greșit. Cere un cod nou.");
  }
  const m = db.prepare("SELECT * FROM members WHERE id = ?").get(row.member_id);
  if (!m || !LOGIN_ALLOWED_STATUSES.includes(m.status)) throw new DomainError("INVALID", WRONG);
  const hash = bcrypt.hashSync(String(newPassword), 10);
  db.transaction(() => {
    db.prepare(`UPDATE members SET password_hash = ?, must_change_password = 0, token_version = COALESCE(token_version, 1) + 1,
      phone_verified_at = COALESCE(phone_verified_at, ?) WHERE id = ?`).run(hash, otp.iso(nowMs), m.id);
    db.prepare("DELETE FROM password_resets WHERE member_id = ?").run(m.id);
  })();
  return db.prepare("SELECT * FROM members WHERE id = ?").get(m.id);
}

module.exports = { request, reset };
