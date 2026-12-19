// ntfy publisher (Android push). JSON publish to the base URL, topic in the body.
const APP_URL = "https://crocoai.perpetuummobile.tech";

// Same-origin path only: a single leading "/", not "//" and not "/\".
function isSamePath(link) {
  return typeof link === "string" && link.startsWith("/") && !link.startsWith("//") && !link.startsWith("/\\");
}

function configured(env = process.env) {
  return Boolean(env.NTFY_URL && env.NTFY_TOKEN);
}

function buildRequest(topic, { title, body, link, badge }, env = process.env) {
  const msg = { topic, title, message: body, priority: 4, tags: [] };
  if (badge !== undefined && badge !== null) msg.tags.push(`badge:${badge}`);
  if (isSamePath(link)) msg.click = APP_URL + link;
  return {
    url: env.NTFY_URL,
    headers: { Authorization: `Bearer ${env.NTFY_TOKEN}`, "Content-Type": "application/json" },
    body: msg,
  };
}

// Real transport: ({ url, headers, body }) -> { status }. Rejects on network errors.
async function send(req) {
  const res = await fetch(req.url, {
    method: "POST",
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal: AbortSignal.timeout(10_000),
  });
  await res.arrayBuffer().catch(() => {});
  return { status: res.status };
}

module.exports = { buildRequest, configured, send };
