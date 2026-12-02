// Hands-free cookbook: views, actions, and wiring between camera, gestures,
// attention, timer and progress.

import * as store from "./store.js";
import { KitchenTimer, formatTime, unlockAudio } from "./timer.js";
import { Attention } from "./attention.js";
import { GestureEngine, POSE_ICON, drawHand } from "./gestures.js";
import { Vision } from "./vision.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
};

const state = {
  view: "browse",
  recipe: null,
  step: 0,
  finished: false,
  pick: { row: 0, col: 0 },
};

// ================================================================ API

async function api(path) {
  const res = await fetch(path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

// ================================================================ browse

function tile({ title, image, url, progress, onForget }) {
  const img = image
    ? el("img", { src: image, alt: "", loading: "lazy", referrerPolicy: "no-referrer" })
    : el("div", { className: "no-img", textContent: "🍲" });
  const body = el("div", { className: "tile-body" }, el("span", { className: "tile-title", textContent: title }));
  if (progress != null) {
    body.append(
      el("span", { className: "meta", textContent: progress >= 100 ? "Finished" : `${progress}% cooked` }),
      el("div", { className: "tile-progress" }, el("div", { style: `width:${progress}%` })),
    );
  }
  const node = el("button", { className: "tile", type: "button" }, img, body);
  node.dataset.url = url;
  node.addEventListener("click", () => openRecipe(url));
  if (onForget) {
    const x = el("button", { className: "forget", type: "button", title: "Remove", textContent: "×" });
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      onForget();
    });
    node.append(x);
  }
  return node;
}

function shelf(title, note, tiles) {
  const head = el("div", { className: "shelf-head" }, el("h2", { textContent: title }), el("span", { className: "meta", textContent: note }));
  const row = el("div", { className: "shelf-row" }, ...tiles);
  return el("section", { className: "shelf" }, head, row);
}

let homeShelves = [];

async function loadHome() {
  renderShelves();
  try {
    homeShelves = await api("/api/home");
    $("home-loading").hidden = true;
  } catch (err) {
    $("home-loading").textContent = `Couldn't reach Budget Bytes: ${err.message}`;
  }
  renderShelves();
}

function renderShelves() {
  const box = $("shelves");
  box.replaceChildren();
  const cooking = store.inProgressList();
  if (cooking.length) {
    box.append(
      shelf(
        "Continue cooking",
        "Your progress is saved",
        cooking.map((p) =>
          tile({
            ...p,
            progress: store.percent(p),
            onForget: () => {
              store.forgetProgress(p.url);
              renderShelves();
              renderProgress();
            },
          }),
        ),
      ),
    );
  }
  for (const s of homeShelves) box.append(shelf(s.title, s.note, s.recipes.map((r) => tile(r))));
  clampPick();
}

async function runSearch(q) {
  q = q.trim();
  if (!q) return clearSearch();
  $("results").hidden = false;
  $("shelves").hidden = true;
  $("results-title").textContent = `Searching for “${q}”…`;
  $("results-grid").replaceChildren();
  showView("browse");
  try {
    const results = await api(`/api/search?q=${encodeURIComponent(q)}`);
    $("results-title").textContent = results.length ? `Results for “${q}”` : `Nothing found for “${q}”`;
    $("results-grid").replaceChildren(...results.map((r) => tile(r)));
  } catch (err) {
    $("results-title").textContent = err.message;
  }
  state.pick = { row: 0, col: 0 };
  clampPick();
  $("search-input").blur();
}

function clearSearch() {
  $("search-input").value = "";
  $("results").hidden = true;
  $("shelves").hidden = false;
  state.pick = { row: 0, col: 0 };
  clampPick();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---- highlight navigation: tiles grouped into rows (a shelf, or one line of the grid)

function navRows() {
  if (!$("results").hidden) {
    const rows = new Map();
    for (const t of $("results-grid").querySelectorAll(".tile")) {
      const key = Math.round(t.offsetTop / 10);
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(t);
    }
    return [...rows.values()];
  }
  return [...$("shelves").querySelectorAll(".shelf-row")].map((r) => [...r.children]).filter((r) => r.length);
}

function clampPick({ scroll = false } = {}) {
  const rows = navRows();
  document.querySelectorAll(".tile.picked").forEach((t) => t.classList.remove("picked"));
  if (!rows.length) return null;
  state.pick.row = Math.max(0, Math.min(rows.length - 1, state.pick.row));
  state.pick.col = Math.max(0, Math.min(rows[state.pick.row].length - 1, state.pick.col));
  const t = rows[state.pick.row][state.pick.col];
  t.classList.add("picked");
  if (scroll) t.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
  return t;
}

function movePick(dRow, dCol) {
  state.pick.row += dRow;
  state.pick.col += dCol;
  clampPick({ scroll: true });
}

function openPicked() {
  const t = clampPick();
  if (t) openRecipe(t.dataset.url);
}

// ================================================================ cook

async function openRecipe(url) {
  showView("cook");
  state.recipe = null;
  $("recipe-title").textContent = "Loading recipe…";
  $("recipe-meta").textContent = "";
  $("ingredient-list").replaceChildren();
  $("step-text").textContent = "";
  $("step-count").textContent = "";
  $("step-section").textContent = "";
  $("timer-suggest").hidden = true;
  try {
    const recipe = await api(`/api/recipe?url=${encodeURIComponent(url)}`);
    const saved = store.getProgress(url);
    state.recipe = recipe;
    state.step = Math.min(saved?.step ?? 0, recipe.steps.length - 1);
    state.finished = false;
    renderRecipe();
    saveProgress();
    if (saved && saved.step > 0) toast(`Picked up at step ${state.step + 1}`);
  } catch (err) {
    $("recipe-title").textContent = "Couldn't open that recipe";
    $("step-text").textContent = err.message;
  }
}

function renderRecipe() {
  const r = state.recipe;
  $("recipe-title").textContent = r.title;
  const meta = [r.totalMinutes && `${r.totalMinutes} min total`, `${r.steps.length} steps`].filter(Boolean);
  $("recipe-meta").textContent = meta.join(" · ");
  $("servings").textContent = r.servings ? `· serves ${r.servings}` : "";
  $("source-link").href = r.url;
  $("ingredient-list").replaceChildren(...r.ingredients.map((text) => el("li", { textContent: text })));
  renderStep();
}

function renderStep(direction) {
  const r = state.recipe;
  if (!r) return;
  const card = $("step-card");
  card.classList.toggle("done-card", state.finished);
  if (direction) {
    card.classList.remove("bump-next", "bump-prev");
    void card.offsetWidth; // restart animation
    card.classList.add(direction > 0 ? "bump-next" : "bump-prev");
  }

  if (state.finished) {
    $("step-count").textContent = "Done";
    $("step-section").textContent = "";
    $("step-text").replaceChildren(
      el("span", { className: "big", textContent: "🎉" }),
      el("br"),
      `You finished ${r.title}. Enjoy!`,
      el("br"),
      el("span", { className: "meta", textContent: "👎 or Esc to head back to recipes" }),
    );
    $("timer-suggest").hidden = true;
    $("prev-btn").disabled = false;
    $("next-btn").disabled = true;
    markIngredients([]);
    renderProgress();
    return;
  }

  const step = r.steps[state.step];
  $("step-count").textContent = `Step ${state.step + 1} of ${r.steps.length}`;
  $("step-section").textContent = step.section ?? "";
  const used = r.ingredients.map((ing, i) => [i, ingredientWords(ing)]).filter(([, w]) => w.some((x) => stepWords(step.text).has(x)));
  $("step-text").replaceChildren(...highlight(step.text, new Set(used.flatMap(([i]) => ingredientWords(r.ingredients[i])))));
  markIngredients(used.map(([i]) => i));

  const sug = $("timer-suggest");
  sug.hidden = !step.timer;
  if (step.timer) sug.textContent = `👍 Set a ${formatTime(step.timer)} timer`;
  $("prev-btn").disabled = state.step === 0;
  $("next-btn").disabled = false;
  $("next-btn").textContent = state.step === r.steps.length - 1 ? "Finish 🎉" : "Next 👉";
  renderProgress();
}

function setStep(i) {
  const r = state.recipe;
  if (!r) return;
  stopReading(); // don't keep reading the old step
  if (state.finished) {
    if (i < r.steps.length) {
      state.finished = false;
      state.step = r.steps.length - 1;
      renderStep(-1);
      saveProgress();
    }
    return;
  }
  if (i >= r.steps.length) {
    state.finished = true;
    renderStep(1);
    saveProgress();
    return;
  }
  if (i < 0 || i === state.step) return;
  const dir = Math.sign(i - state.step);
  state.step = i;
  renderStep(dir);
  saveProgress();
}

function saveProgress() {
  const r = state.recipe;
  if (!r) return;
  store.setProgress(r.url, {
    title: r.title,
    image: r.image,
    total: r.steps.length,
    step: state.finished ? r.steps.length : state.step,
    finished: state.finished,
  });
}

function useSuggestedTimer() {
  const step = !state.finished && state.recipe?.steps[state.step];
  if (step?.timer) {
    timer.set(step.timer);
    return `Timer set for ${formatTime(step.timer)}`;
  }
  return null;
}

// ---- ingredient matching (light-weight: shared nouns between step and ingredient)

const SKIP = new Set(
  `cup cups tsp tbsp teaspoon teaspoons tablespoon tablespoons oz ounce ounces lb lbs pound pounds gram grams
  clove cloves can cans package jar bunch stick sticks slice slices sprig sprigs pinch dash large medium small whole
  fresh freshly dried frozen chopped minced diced sliced shredded grated crushed ground melted softened boneless
  skinless extra virgin low sodium unsalted salted divided taste optional for and the with plus more into about
  inch inches cut piece pieces each half thin thinly finely roughly packed light dark cold warm hot room temperature
  cooked uncooked raw prepared serving garnish`.split(/\s+/),
);
const singular = (w) => w.replace(/ies$/, "y").replace(/(?<=[^s])s$/, "");

function ingredientWords(ing) {
  const base = ing.replace(/\([^)]*\)/g, " ").split(",")[0].toLowerCase();
  return [...new Set(base.match(/[a-z]{3,}/g) ?? [])].map(singular).filter((w) => !SKIP.has(w));
}

function stepWords(text) {
  return new Set((text.toLowerCase().match(/[a-z]{3,}/g) ?? []).map(singular));
}

function highlight(text, words) {
  if (!words.size) return [text];
  return text.split(/([A-Za-z]+)/).map((part) => (words.has(singular(part.toLowerCase())) ? el("mark", { textContent: part }) : part));
}

function markIngredients(indices) {
  const items = $("ingredient-list").children;
  [...items].forEach((li, i) => li.classList.toggle("used", indices.includes(i)));
  items[indices[0]]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

// ================================================================ views + HUD

function showView(view) {
  stopReading();
  state.view = view;
  document.body.dataset.view = view;
  $("browse").hidden = view !== "browse";
  $("cook").hidden = view !== "cook";
  if (view === "browse") {
    state.recipe = null;
    renderShelves();
  }
  window.scrollTo({ top: 0 });
  renderProgress();
}

function goBack() {
  if (state.view === "cook") {
    showView("browse");
    return "Back to recipes";
  }
  if (!$("results").hidden) {
    clearSearch();
    return "Back to home";
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
  state.pick = { row: 0, col: 0 };
  clampPick();
  return null;
}

function renderProgress() {
  let p = null;
  if (state.view === "cook" && state.recipe) {
    p = { title: state.recipe.title, total: state.recipe.steps.length, step: state.finished ? state.recipe.steps.length : state.step, finished: state.finished };
  } else {
    p = store.inProgressList().find((x) => !x.finished) ?? null;
  }
  const seg = $("segments");
  if (!p) {
    $("progress-label").textContent = "No recipe in progress";
    $("progress-pct").textContent = "";
    seg.replaceChildren();
    return;
  }
  const pct = store.percent(p);
  const where = p.finished ? "Finished" : `Step ${Math.min(p.step + 1, p.total)} of ${p.total}`;
  $("progress-label").textContent = state.view === "cook" ? where : `Continue: ${p.title} · ${where}`;
  $("progress-pct").textContent = `${pct}%`;
  seg.classList.toggle("complete", !!p.finished);
  seg.replaceChildren(
    ...Array.from({ length: p.total }, (_, i) => el("i", { className: i < p.step ? "done" : i === p.step ? "current" : "" })),
  );
}

let toastTimer = null;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
}

// ================================================================ timer

const timer = new KitchenTimer();

function renderTimer() {
  $("timer-display").textContent = formatTime(timer.seconds);
  $("hud-timer").dataset.state = timer.state;
  $("t-toggle").textContent = timer.state === "ringing" ? "Stop" : timer.running ? "Pause" : "Start";
}
timer.addEventListener("tick", renderTimer);
timer.addEventListener("change", renderTimer);
timer.addEventListener("done", () => toast("⏰ Time's up! Open palm to stop"));

function timerToggle() {
  const before = timer.state;
  if (before === "idle") {
    const msg = useSuggestedTimer();
    if (msg) return msg;
    timer.set(60, { start: false });
    return "Timer at 1:00 — 🖐 again to start";
  }
  timer.toggle();
  return before === "ringing" ? "Alarm off" : timer.running ? "Timer started" : "Timer paused";
}

// ================================================================ actions (shared by gestures, keys, buttons)

const LABEL = {
  "point-left": "Point left",
  "point-right": "Point right",
  "point-up": "Point up",
  "point-down": "Point down",
  "thumb-up": "Thumbs up",
  "thumb-down": "Thumbs down",
  palm: "Open palm",
  fist: "Fist",
  peace: "Peace sign",
};

function act(pose) {
  unlockAudio();
  if ($("trainer").open) return null;
  if ($("help").open) {
    if (pose === "thumb-up" || pose === "palm" || pose === "thumb-down") $("help").close();
    return "Closed guide";
  }

  // timer poses work everywhere
  if (pose === "palm") return timerToggle();
  if (pose === "peace") {
    timer.add(60);
    return `Timer ${formatTime(timer.seconds)}`;
  }
  if (pose === "fist") return readAloud();

  if (state.view === "browse") {
    const moves = { "point-left": [0, -1], "point-right": [0, 1], "point-up": [-1, 0], "point-down": [1, 0] };
    if (moves[pose]) {
      movePick(...moves[pose]);
      return null;
    }
    if (pose === "thumb-up") {
      openPicked();
      return "Opening recipe";
    }
    if (pose === "thumb-down") return goBack();
  } else {
    if (pose === "point-right") return setStep(state.step + 1), state.finished ? "Finished!" : `Step ${state.step + 1}`;
    if (pose === "point-left") return setStep(state.step - 1), `Step ${state.step + 1}`;
    if (pose === "point-up" || pose === "point-down") {
      scrollIngredients(pose === "point-down" ? 1 : -1);
      return null;
    }
    if (pose === "thumb-up") return useSuggestedTimer() ?? "No timer in this step";
    if (pose === "thumb-down") return goBack();
  }
  return null;
}

// ---- read aloud (✊ / V). Reads the current step, or the highlighted recipe while browsing.
// Doing it again while it's talking stops it.

function readAloud() {
  if (!("speechSynthesis" in window)) return "Read aloud isn't supported in this browser";
  if (speechSynthesis.speaking) {
    stopReading();
    return "Stopped reading";
  }
  // Chrome only lets a page speak after the user has clicked or pressed a key once.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
    return "Click anywhere on the page once to turn on read aloud";
  }
  let text = null;
  if (state.view === "cook" && state.recipe) {
    const step = state.recipe.steps[state.step];
    text = state.finished
      ? `You finished ${state.recipe.title}. Enjoy!`
      : `Step ${state.step + 1}. ${step.text}`;
  } else {
    text = clampPick()?.querySelector(".tile-title")?.textContent ?? null;
  }
  if (!text) return "Nothing to read";
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.95;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  return "Reading aloud";
}

function stopReading() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

function scrollIngredients(dir) {
  const list = document.querySelector(".ingredients");
  const scrollable = list.scrollHeight > list.clientHeight + 4;
  (scrollable ? list : window).scrollBy({ top: dir * 160, behavior: "smooth" });
}

function perform(pose, source) {
  const msg = act(pose);
  if (source === "gesture") $("last-action").textContent = `${POSE_ICON[pose]} ${LABEL[pose]}${msg ? ` → ${msg}` : ""}`;
  if (msg && source === "gesture") toast(msg);
}

// ================================================================ camera, gestures, attention

const attention = new Attention();
const engine = new GestureEngine((pose) => perform(pose, "gesture"));
const vision = new Vision($("video"), onFrame);
vision.onError = (err) => {
  console.error(err);
  stopCamera();
  setText("gesture-status", "Hand tracking failed on this device: keyboard still works");
};
const RING = 2 * Math.PI * 17;
let lastStatus = "";

function setText(id, text) {
  const node = $(id);
  if (node.textContent !== text) node.textContent = text;
}

function onFrame({ hand, face, now }) {
  // Attention gating is turned off for now: gestures always work.
  // To bring it back, use: const accept = attention.update(face, now);
  attention.update(face, now);
  trainer.collect(attention.features, face);
  const accept = true;

  document.body.classList.toggle("inattentive", !accept);
  $("cam-box").dataset.attn = "off";

  const { pose, progress, cooling } = engine.update(hand, now, accept);
  $("hold-ring").style.strokeDashoffset = String(RING * (1 - progress));
  setText("pose-icon", pose ? POSE_ICON[pose] : hand ? "✋" : "·");

  let status;
  if (!accept) status = face ? "Gestures paused: look at the screen" : "Gestures paused: face the camera";
  else if (cooling) status = "Got it, one moment…";
  else if (pose) status = `Holding ${LABEL[pose]}…`;
  else if (hand) status = "Hand seen: make a gesture";
  else status = "Ready: show your hand";
  if (status !== lastStatus) setText("gesture-status", (lastStatus = status));

  drawHand($("overlay"), hand, accept ? "#7cf29a" : "#e6a23c");
}

async function startCamera() {
  $("cam-off").hidden = false;
  $("cam-off").textContent = "Starting…";
  setText("gesture-status", "Loading hand + face models…");
  try {
    if (!vision.gestures) await vision.init();
    await vision.start();
    if (!vision.running) return; // failed on the first frame; onError already reported it
    $("cam-off").hidden = true;
    $("cam-toggle").textContent = "Pause cam";
  } catch (err) {
    console.error(err);
    $("cam-off").textContent = "No camera";
    setText(
      "gesture-status",
      err.name === "NotAllowedError" ? "Camera blocked: allow it to use gestures" : "Camera unavailable: keyboard still works",
    );
    $("cam-toggle").textContent = "Retry cam";
  }
}

function stopCamera() {
  vision.stop();
  engine.reset();
  $("cam-off").hidden = false;
  $("cam-off").textContent = "Camera paused";
  $("cam-box").dataset.attn = "off";
  setText("gesture-status", "Camera paused (C to resume)");
  setText("pose-icon", "·");
  $("hold-ring").style.strokeDashoffset = String(RING);
  drawHand($("overlay"), null);
  $("cam-toggle").textContent = "Resume cam";
}

function toggleCamera() {
  if (vision.running) stopCamera();
  else startCamera();
}

// ================================================================ attention training

const PHASES = [
  { key: "looking", ready: "Look at the screen", prompt: "Keep looking at the screen. Move your head a little, like you're reading.", ms: 4000 },
  { key: "away", ready: "Now look away", prompt: "Look where you cook: down at the cutting board, over at the stove, off to the side.", ms: 6000 },
];

const trainer = {
  phase: -1,
  samples: { looking: [], away: [] },
  collecting: false,

  open() {
    $("attn-enabled").checked = attention.enabled;
    $("train-note").textContent = attention.trained ? "You've trained it before. Starting again replaces that." : "Using the default rule for now.";
    $("train-prompt").textContent = vision.running ? "Press Start when you're in your cooking spot." : "Turn the camera on first (C).";
    $("train-fill").style.width = "0";
    $("train-video").srcObject = vision.stream;
    $("train-video").play().catch(() => {});
    $("trainer").showModal();
  },

  async run() {
    if (!vision.running) return toast("Camera is off");
    $("train-start").disabled = true;
    this.samples = { looking: [], away: [] };
    for (const [i, phase] of PHASES.entries()) {
      for (let n = 3; n > 0; n--) {
        $("train-prompt").textContent = `${phase.ready} in ${n}…`;
        $("train-fill").style.width = "0";
        await wait(1000);
        if (!$("trainer").open) return this.stop();
      }
      $("train-prompt").textContent = phase.prompt;
      this.phase = i;
      this.collecting = true;
      const t0 = performance.now();
      while (performance.now() - t0 < phase.ms) {
        $("train-fill").style.width = `${((performance.now() - t0) / phase.ms) * 100}%`;
        $("train-note").textContent = `${this.samples[phase.key].length} samples`;
        await wait(50);
        if (!$("trainer").open) return this.stop();
      }
      this.collecting = false;
    }
    const { looking, away } = this.samples;
    if (looking.length < 20 || away.length < 10) {
      $("train-prompt").textContent = "Didn't see your face enough. Check the lighting and try again.";
    } else {
      attention.train(looking, away);
      $("train-prompt").textContent = "All set! Gestures now listen only when you're looking.";
      $("train-note").textContent = `Learned from ${looking.length} looking + ${away.length} away samples.`;
      toast("Attention trained 👀");
    }
    this.stop();
  },

  collect(features, face) {
    if (!this.collecting || !face || !features) return;
    this.samples[PHASES[this.phase].key].push(features);
  },

  stop() {
    this.collecting = false;
    this.phase = -1;
    $("train-start").disabled = false;
  },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ================================================================ wiring

function wire() {
  $("home-btn").onclick = () => {
    showView("browse");
    clearSearch();
  };
  $("search-form").onsubmit = (e) => {
    e.preventDefault();
    runSearch($("search-input").value);
  };
  $("clear-search").onclick = clearSearch;
  $("back-btn").onclick = () => showView("browse");
  $("prev-btn").onclick = () => setStep(state.step - 1);
  $("next-btn").onclick = () => setStep(state.step + 1);
  $("timer-suggest").onclick = () => toast(useSuggestedTimer() ?? "");
  $("t-toggle").onclick = () => {
    unlockAudio();
    toast(timerToggle());
  };
  $("t-plus").onclick = () => timer.add(60);
  $("t-minus").onclick = () => timer.add(-60);
  $("t-reset").onclick = () => timer.reset();
  $("cam-toggle").onclick = toggleCamera;
  $("help-btn").onclick = () => $("help").showModal();
  $("train-start").onclick = () => trainer.run();
  $("train-cancel").onclick = () => $("trainer").close();
  $("train-reset").onclick = () => {
    attention.resetTraining();
    $("train-note").textContent = "Training cleared: using the default rule.";
  };
  $("attn-enabled").onchange = (e) => attention.setEnabled(e.target.checked);
  $("trainer").addEventListener("close", () => trainer.stop());

  document.addEventListener("keydown", onKey);
  window.addEventListener("resize", () => clampPick());
}

function onKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = e.target.matches?.("input, textarea");
  if (typing) {
    if (e.key === "Escape") e.target.blur();
    return;
  }
  if ($("trainer").open || ($("help").open && e.key !== "?")) return;

  const keyPose = {
    ArrowLeft: "point-left",
    ArrowRight: "point-right",
    ArrowUp: "point-up",
    ArrowDown: "point-down",
    Enter: "thumb-up",
    Escape: "thumb-down",
    Backspace: "thumb-down",
    " ": "palm",
    "+": "peace",
    "=": "peace",
    v: "fist",
  }[e.key];

  if (e.key === "Enter" && state.view === "cook") return; // Enter shouldn't set timers by surprise
  if (keyPose) {
    e.preventDefault();
    const msg = act(keyPose);
    if (msg && (keyPose === "palm" || keyPose === "peace" || keyPose === "fist")) toast(msg);
    return;
  }
  switch (e.key) {
    case "-":
      timer.add(-60);
      break;
    case "r":
      timer.reset();
      toast("Timer reset");
      break;
    case "s":
      toast(useSuggestedTimer() ?? "No timer in this step");
      break;
    case "c":
      toggleCamera();
      break;
    case "/":
      e.preventDefault();
      $("search-input").focus();
      break;
    case "?":
      $("help").open ? $("help").close() : $("help").showModal();
      break;
  }
}

// ================================================================ start

wire();
renderTimer();
renderProgress();
loadHome();
startCamera();
if (!store.load("seenHelp", false)) {
  store.save("seenHelp", true);
  $("help").showModal();
}
