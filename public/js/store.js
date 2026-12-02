// localStorage helpers. Every access is wrapped: private windows can throw.

const PREFIX = "cookbook.v2.";

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the app still works, it just won't remember */
  }
}

// ---- Recipe progress: { [url]: { title, image, total, step, finished, updatedAt } }

export function allProgress() {
  return load("progress", {});
}

export function getProgress(url) {
  return allProgress()[url] ?? null;
}

export function setProgress(url, entry) {
  const all = allProgress();
  all[url] = { ...entry, updatedAt: Date.now() };
  save("progress", all);
}

export function forgetProgress(url) {
  const all = allProgress();
  delete all[url];
  save("progress", all);
}

export function inProgressList() {
  return Object.entries(allProgress())
    .map(([url, p]) => ({ url, ...p }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function percent(p) {
  if (!p?.total) return 0;
  if (p.finished) return 100;
  return Math.round(((p.step ?? 0) / p.total) * 100);
}
