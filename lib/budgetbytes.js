// Budget Bytes client: lists posts through the WordPress REST API and reads
// a single recipe from the page's schema.org JSON-LD.
// Browsers can't call budgetbytes.com directly (CORS), so this runs on the server.

import * as cheerio from "cheerio";

export const HOST = "www.budgetbytes.com";
const USER_AGENT = "HandsFreeCookbook/2.0 (IMS 228 student project; one request at a time)";
const TIMEOUT_MS = 10_000;
const GAP_MS = 400; // pause between requests so we stay polite
const MAX_STEP_CHARS = 220; // longer steps get split so they fit on one screen

// Budget Bytes category ids (from /wp-json/wp/v2/categories)
const CATEGORY = {
  recipes: 55,
  roundups: 28,
  extraBytes: 983,
  quick: 770,
  under150: 10048,
  dessert: 33,
  spring: 12640,
  summer: 12637,
  fall: 12638,
  winter: 12639,
};

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------- fetching

// Only https://www.budgetbytes.com/... is ever fetched (SSRF guard).
export function safeUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== HOST || u.port || u.username || u.password) return null;
  u.hash = "";
  return u;
}

let chain = Promise.resolve();
let lastAt = 0;

// Serialised fetch with a small gap; redirects are followed by hand so they can't leave the site.
function politeFetch(url) {
  const run = async () => {
    const wait = lastAt + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    return follow(url, 3);
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

async function follow(url, hopsLeft) {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location) {
    const next = safeUrl(new URL(location, url).href);
    if (!next || hopsLeft === 0) throw new HttpError(502, "Budget Bytes redirected somewhere we don't follow.");
    return follow(next.href, hopsLeft - 1);
  }
  if (!res.ok) throw new HttpError(502, `Budget Bytes answered ${res.status}.`);
  return res;
}

// ---------------------------------------------------------------- text

export function plainText(html) {
  if (html == null) return "";
  return cheerio.load(`<div>${html}</div>`)("div").text().replace(/\s+/g, " ").trim();
}

// "1 cup rice ($0.32)" -> "1 cup rice"; "(150g, $0.17*)" -> "(150g)"
export function cleanIngredient(html) {
  return plainText(html)
    .replace(/,?\s*\$\d+(?:\.\d+)?\**/g, "")
    .replace(/\(\s*,\s*/g, "(")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanStep(html) {
  return plainText(html)
    .replace(/\s*\(see [^)]*\bnotes?\)/gi, "")
    .replace(/\*+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Split on sentence ends, packing sentences into chunks up to MAX_STEP_CHARS.
export function splitLongStep(text, max = MAX_STEP_CHARS) {
  if (text.length <= max) return [text];
  const out = [];
  let cur = "";
  for (const s of text.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/)) {
    if (cur && cur.length + 1 + s.length > max) {
      out.push(cur);
      cur = s;
    } else {
      cur = cur ? `${cur} ${s}` : s;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// ---------------------------------------------------------------- listings

async function listPosts(params) {
  const api = new URL(`https://${HOST}/wp-json/wp/v2/posts`);
  api.search = new URLSearchParams({ ...params, _fields: "id,title,link,yoast_head_json.og_image" });
  const posts = await (await politeFetch(api.href)).json();
  if (!Array.isArray(posts)) throw new HttpError(502, "Unexpected answer from Budget Bytes.");
  return posts
    .filter((p) => safeUrl(p.link))
    .map((p) => ({
      title: plainText(p.title?.rendered),
      url: p.link,
      image: p.yoast_head_json?.og_image?.[0]?.url ?? null,
    }));
}

const notRoundups = { categories_exclude: `${CATEGORY.extraBytes},${CATEGORY.roundups}` };

export function searchRecipes(q) {
  return listPosts({ search: q, per_page: "18", orderby: "relevance", ...notRoundups });
}

function inCategory(id, n) {
  return listPosts({ categories: String(id), per_page: String(n), ...notRoundups });
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function currentSeason(month = new Date().getMonth()) {
  if (month >= 2 && month <= 4) return { name: "Spring", id: CATEGORY.spring };
  if (month >= 5 && month <= 7) return { name: "Summer", id: CATEGORY.summer };
  if (month >= 8 && month <= 10) return { name: "Fall", id: CATEGORY.fall };
  return { name: "Winter", id: CATEGORY.winter };
}

// Shelves for the home screen. Each recipe appears at most once across shelves.
export async function homeShelves() {
  const season = currentSeason();
  const seen = new Set();
  const take = (list, n) => {
    const fresh = list.filter((r) => !seen.has(r.url)).slice(0, n);
    fresh.forEach((r) => seen.add(r.url));
    return fresh;
  };
  const shelves = [
    { id: "new", title: "Fresh off the stove", note: "Newest on Budget Bytes", recipes: take(await inCategory(CATEGORY.recipes, 10), 10) },
    { id: "season", title: `${season.name} favorites`, note: "Cooking for the season", recipes: take(shuffle(await inCategory(season.id, 40)), 10) },
    { id: "quick", title: "Quick & easy", note: "On the table fast", recipes: take(shuffle(await inCategory(CATEGORY.quick, 40)), 10) },
    { id: "cheap", title: "Under $1.50 a serving", note: "Easy on the wallet", recipes: take(shuffle(await inCategory(CATEGORY.under150, 40)), 10) },
    { id: "sweet", title: "Something sweet", note: "Desserts & treats", recipes: take(shuffle(await inCategory(CATEGORY.dessert, 40)), 10) },
  ];
  return shelves.filter((s) => s.recipes.length);
}

// ---------------------------------------------------------------- recipe parsing

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function findRecipe(node) {
  if (!node || typeof node !== "object") return null;
  if (!Array.isArray(node) && asArray(node["@type"]).includes("Recipe")) return node;
  const children = Array.isArray(node) ? node : [node["@graph"], node.mainEntity].filter(Boolean);
  for (const child of children) {
    const hit = findRecipe(child);
    if (hit) return hit;
  }
  return null;
}

// strings | HowToStep | HowToSection (nested) -> [{ text, section }]
export function flattenSteps(node, section = null) {
  if (node == null) return [];
  if (typeof node === "string") return [{ text: cleanStep(node), section }];
  if (Array.isArray(node)) return node.flatMap((n) => flattenSteps(n, section));
  if (node.itemListElement) {
    const name = asArray(node["@type"]).includes("HowToSection") ? plainText(node.name) || section : section;
    return flattenSteps(node.itemListElement, name);
  }
  return [{ text: cleanStep(node.text ?? node.name ?? ""), section }];
}

// ISO 8601 duration ("PT1H25M") -> minutes
export function isoMinutes(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(String(iso || ""));
  if (!m) return null;
  const total = (Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3] || 0);
  return total || null;
}

export function parseServings(yieldVal) {
  for (const y of asArray(yieldVal)) {
    const m = String(y).match(/\d+/);
    if (m) return Number(m[0]);
  }
  return null;
}

// "simmer for 10-15 minutes" -> 600 seconds (uses the low end of a range)
export function findTimerSeconds(text) {
  const m = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const secs = unit.startsWith("h") ? n * 3600 : unit.startsWith("m") ? n * 60 : n;
  return secs >= 10 && secs <= 6 * 3600 ? Math.round(secs) : null;
}

export function parseRecipePage(html, url) {
  const $ = cheerio.load(html);
  let recipe = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (recipe) return;
    try {
      recipe = findRecipe(JSON.parse($(el).text()));
    } catch {
      /* ignore malformed JSON-LD blocks */
    }
  });
  if (!recipe) throw new HttpError(422, "That page isn't a single recipe (it may be a roundup or article).");

  const ingredients = asArray(recipe.recipeIngredient).map(cleanIngredient).filter(Boolean);
  const steps = flattenSteps(recipe.recipeInstructions)
    .filter((s) => s.text)
    .flatMap((s) => splitLongStep(s.text).map((text) => ({ text, section: s.section, timer: findTimerSeconds(text) })));
  if (!steps.length) throw new HttpError(422, "That recipe has no instructions we can read.");

  const image = asArray(recipe.image).map((i) => (typeof i === "string" ? i : i?.url)).find(Boolean) ?? null;
  const title =
    plainText($("h1.entry-title").first().text()) ||
    plainText($('meta[property="og:title"]').attr("content")).replace(/\s*[-|–]\s*Budget Bytes$/i, "") ||
    plainText(recipe.name) ||
    "Untitled recipe";

  return {
    title,
    url,
    image,
    servings: parseServings(recipe.recipeYield),
    totalMinutes: isoMinutes(recipe.totalTime) ?? ((isoMinutes(recipe.prepTime) ?? 0) + (isoMinutes(recipe.cookTime) ?? 0) || null),
    ingredients,
    steps,
  };
}

export async function loadRecipe(url) {
  const html = await (await politeFetch(url)).text();
  return parseRecipePage(html, url);
}
