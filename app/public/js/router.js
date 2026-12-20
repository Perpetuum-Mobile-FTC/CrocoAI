// Minimal History API router. Routes are { pattern, load } where pattern uses :param segments.
// load(params, container) returns a cleanup function (optional) run before the next route mounts. The cleanup may carry
// `onLocation(pathname, search, hash)`: a page that handles address changes itself (Echipă's popups, the reading pages'
// #anchors) returns true and is kept as it is, instead of being unmounted and mounted again (Back closes a popup).

const routes = [];
let current = { cleanup: null, onLocation: null };
let container = null;
let notFoundHandler = null;

export function register(pattern, load) {
  routes.push({ pattern, load, segments: pattern.split("/").filter(Boolean) });
}
export function setNotFound(handler) {
  notFoundHandler = handler;
}

function match(path) {
  const parts = path.split("/").filter(Boolean);
  for (const r of routes) {
    if (r.segments.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < r.segments.length; i++) {
      const seg = r.segments[i];
      if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(parts[i]);
      else if (seg !== parts[i]) { ok = false; break; }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

export async function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, "", path);
  else history.pushState({}, "", path);
  await render();
}

export async function render() {
  const path = location.pathname;
  if (current.onLocation) {
    let handled = false;
    try { handled = current.onLocation(path, location.search, location.hash) === true; } catch (e) { handled = false; }
    if (handled) { document.dispatchEvent(new CustomEvent("route:changed", { detail: { path } })); return; }
  }
  if (current.cleanup) { try { current.cleanup(); } catch (e) {} }
  current = { cleanup: null, onLocation: null };
  const m = match(path);
  if (!m) {
    if (notFoundHandler) notFoundHandler(container);
    return;
  }
  const cleanup = await m.route.load(m.params, container, location.hash);
  current = { cleanup: typeof cleanup === "function" ? cleanup : null, onLocation: cleanup && typeof cleanup.onLocation === "function" ? cleanup.onLocation : null };
  document.dispatchEvent(new CustomEvent("route:changed", { detail: { path } }));
}

export function init(rootEl) {
  container = rootEl;
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-link]");
    if (!a) return;
    const href = a.getAttribute("href");
    if (!href || href.startsWith("http") || a.target === "_blank") return;
    e.preventDefault();
    navigate(href);
  });
  window.addEventListener("popstate", render);
  render();
}
