// Kitchen timer. State survives a page reload (stored as an end timestamp).
import { load, save } from "./store.js";

const MAX_SECONDS = 99 * 60 + 59;

export class KitchenTimer extends EventTarget {
  constructor() {
    super();
    const s = load("timer", null);
    this.endsAt = s?.endsAt ?? null; // set while running
    this.remaining = s?.remaining ?? 0; // seconds, used while paused/idle
    this.ringing = false;
    this.alarm = null;
    if (this.endsAt && this.endsAt <= Date.now()) this.#finish();
    setInterval(() => this.#tick(), 250);
  }

  get running() {
    return this.endsAt != null;
  }

  get seconds() {
    return this.running ? Math.max(0, Math.ceil((this.endsAt - Date.now()) / 1000)) : this.remaining;
  }

  get state() {
    if (this.ringing) return "ringing";
    if (this.running) return "running";
    return this.remaining > 0 ? "paused" : "idle";
  }

  set(seconds, { start = true } = {}) {
    this.#silence();
    this.remaining = clamp(seconds);
    this.endsAt = null;
    if (start && this.remaining > 0) this.start();
    else this.#changed();
  }

  start() {
    if (this.ringing) return this.#silence();
    if (this.running || this.remaining <= 0) return;
    unlockAudio();
    this.endsAt = Date.now() + this.remaining * 1000;
    this.#changed();
  }

  pause() {
    if (!this.running) return;
    this.remaining = this.seconds;
    this.endsAt = null;
    this.#changed();
  }

  toggle() {
    if (this.ringing) this.#silence();
    else if (this.running) this.pause();
    else this.start();
  }

  add(seconds) {
    this.#silence();
    if (this.running) this.endsAt = Math.min(this.endsAt + seconds * 1000, Date.now() + MAX_SECONDS * 1000);
    else this.remaining = clamp(this.remaining + seconds);
    if (this.running && this.seconds <= 0) return this.reset();
    this.#changed();
  }

  reset() {
    this.#silence();
    this.endsAt = null;
    this.remaining = 0;
    this.#changed();
  }

  #tick() {
    if (this.running && this.endsAt <= Date.now()) this.#finish();
    this.dispatchEvent(new Event("tick"));
  }

  #finish() {
    this.endsAt = null;
    this.remaining = 0;
    this.ringing = true;
    this.#changed();
    this.dispatchEvent(new Event("done"));
    beep();
    this.alarm = setInterval(beep, 1500);
    this.giveUp = setTimeout(() => this.#silence(), 60_000); // stop ringing after a minute
  }

  #silence() {
    if (!this.ringing) return;
    this.ringing = false;
    clearInterval(this.alarm);
    clearTimeout(this.giveUp);
    this.#changed();
  }

  #changed() {
    save("timer", { endsAt: this.endsAt, remaining: this.remaining });
    this.dispatchEvent(new Event("change"));
  }
}

export function formatTime(total) {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const clamp = (n) => Math.max(0, Math.min(MAX_SECONDS, Math.round(n)));

// ---- three-note chime with Web Audio (no sound files needed)
let ctx = null;
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") ctx.resume();
  } catch {
    /* no audio available */
  }
}

function beep() {
  if (!ctx) return;
  [880, 1175, 1568].forEach((freq, i) => {
    const t = ctx.currentTime + i * 0.18;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.4);
  });
}
