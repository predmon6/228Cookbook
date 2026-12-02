// Hands-free cookbook server: serves /public and proxies Budget Bytes.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOST, HttpError, homeShelves, loadRecipe, safeUrl, searchRecipes } from "./lib/budgetbytes.js";

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CACHE_MS = 60 * 60 * 1000;
const CACHE_MAX = 300;

// Small in-memory cache; also de-duplicates concurrent requests for the same key.
const cache = new Map();
function cached(key, make) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = make();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return value;
}

const app = express();
app.disable("x-powered-by");

app.get("/api/home", async (req, res) => {
  res.json(await cached("home", homeShelves));
});

app.get("/api/search", async (req, res) => {
  const q = String(req.query.q ?? "").trim().slice(0, 80);
  if (!q) throw new HttpError(400, "Type something to search for.");
  res.json(await cached(`search:${q.toLowerCase()}`, () => searchRecipes(q)));
});

app.get("/api/recipe", async (req, res) => {
  const u = safeUrl(String(req.query.url ?? ""));
  if (!u) throw new HttpError(400, `Only https://${HOST} recipe links are supported.`);
  res.json(await cached(`recipe:${u.href}`, () => loadRecipe(u.href)));
});

app.use(express.static(path.join(ROOT, "public")));

app.use((err, req, res, _next) => {
  const status = err.status ?? (err.name === "TimeoutError" ? 504 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status === 500 ? "Something went wrong on the server." : err.message });
});

app.listen(PORT, () => {
  console.log(`Hands-free cookbook → http://localhost:${PORT}`);
  cached("home", homeShelves).catch((e) => console.warn("Home preload failed:", e.message));
});
