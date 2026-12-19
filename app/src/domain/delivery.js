// Who gets a push and who still gets WhatsApp (design-aplicatii-mobile.md). Pure: no DB, no transports.
const { PUSH_ANDROID_STALE_MS, PUSH_DEVICE_IDLE_MS } = require("./rules");

// Devices a push can reach now: enabled, seen recently; Android (no APNs-style feedback) must have a fresh heartbeat.
function reachableDevices(devices, now) {
  return devices.filter((d) => {
    if (!d.push_enabled) return false;
    const age = now - new Date(d.last_seen_at).getTime();
    if (!(age <= PUSH_DEVICE_IDLE_MS)) return false;
    return d.platform !== "android" || age <= PUSH_ANDROID_STALE_MS;
  });
}

// Push replaces personal WhatsApp only when a device is reachable; alwaysWhatsapp forces both.
function channels({ devices, now, alwaysWhatsapp }) {
  const push = reachableDevices(devices, now);
  return { push, whatsapp: !!alwaysWhatsapp || push.length === 0 };
}

module.exports = { reachableDevices, channels };
