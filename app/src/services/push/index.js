// Push entry point: one device row -> the right transport. Never throws.
const apns = require("./apns");
const ntfy = require("./ntfy");

const DEFAULT_TRANSPORTS = { apns: (req) => apns.send(req), ntfy: (req) => ntfy.send(req) };

function configured(env = process.env) {
  return { ios: apns.configured(env), android: ntfy.configured(env) };
}

// -> { ok, dead }. dead = the token/topic is permanently invalid (iOS only).
async function sendToDevice(device, payload, transports = DEFAULT_TRANSPORTS) {
  const fail = { ok: false, dead: false };
  try {
    if (device.platform === "ios") {
      if (!apns.configured()) return fail;
      const req = apns.buildRequest(process.env.APNS_TOPIC, device.token, payload);
      const { status, reason } = await transports.apns(req);
      if (status >= 200 && status < 300) return { ok: true, dead: false };
      return { ok: false, dead: apns.isDeadToken(status, reason) };
    }
    if (device.platform === "android") {
      if (!ntfy.configured()) return fail;
      const { status } = await transports.ntfy(ntfy.buildRequest(device.token, payload));
      return { ok: status >= 200 && status < 300, dead: false };
    }
    return fail;
  } catch {
    return fail;
  }
}

module.exports = { sendToDevice, configured };
