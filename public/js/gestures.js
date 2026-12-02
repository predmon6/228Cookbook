// Turns hand frames into named poses, then into actions with a hold-to-fire ring.
//
// Poses: point-left / point-right / point-up / point-down (measured from landmarks),
// thumb-up, thumb-down, palm, fist, peace (from MediaPipe's gesture recognizer).
//
// A pose must be held for HOLD_MS before it fires. After any gesture fires, nothing
// else can fire for COOLDOWN_MS, and a new pose has to be held from scratch once that
// pause is over, so one movement can't trigger two actions by accident.
// "Repeat" poses (pointing, peace) fire again each time the cooldown ends while still
// held; the rest fire once and need the hand to change.

const HOLD_MS = 550;
const COOLDOWN_MS = 1000;
const MIN_SCORE = 0.6;
const LOST_GRACE_MS = 180; // brief tracking blips don't reset a hold

const RECOGNIZER_POSES = {
  Thumb_Up: "thumb-up",
  Thumb_Down: "thumb-down",
  Open_Palm: "palm",
  Closed_Fist: "fist",
  Victory: "peace",
};

export const POSE_ICON = {
  "point-left": "👈",
  "point-right": "👉",
  "point-up": "☝️",
  "point-down": "👇",
  "thumb-up": "👍",
  "thumb-down": "👎",
  palm: "🖐",
  fist: "✊",
  peace: "✌️",
};

const REPEATS = new Set(["point-left", "point-right", "point-up", "point-down", "peace"]);

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Finger is extended when its tip is clearly farther from the wrist than its middle joint.
function extended(p, tip, pip) {
  return dist(p[tip], p[0]) > dist(p[pip], p[0]) * 1.12;
}

// Index out, other three fingers curled -> direction of the index finger, in the
// user's frame of reference (the camera image is mirrored, so x is flipped).
function pointing(p) {
  const scale = dist(p[0], p[9]) || 1e-6;
  const indexOut = extended(p, 8, 6) && dist(p[8], p[5]) > scale * 0.55;
  const othersCurled = !extended(p, 12, 10) && !extended(p, 16, 14) && !extended(p, 20, 18);
  if (!indexOut || !othersCurled) return null;
  const dx = -(p[8].x - p[5].x);
  const dy = p[8].y - p[5].y;
  if (Math.abs(dx) > Math.abs(dy) * 1.1) return dx > 0 ? "point-right" : "point-left";
  if (Math.abs(dy) > Math.abs(dx) * 1.1) return dy < 0 ? "point-up" : "point-down";
  return null;
}

export function classify(hand) {
  if (!hand) return null;
  const point = pointing(hand.landmarks);
  if (point) return point;
  if (hand.score >= MIN_SCORE) return RECOGNIZER_POSES[hand.category] ?? null;
  return null;
}

export class GestureEngine {
  constructor(onFire) {
    this.onFire = onFire; // (pose) => void
    this.pose = null;
    this.since = 0;
    this.lastFire = 0;
    this.fired = false;
    this.lostAt = 0;
  }

  // Call every frame. Returns { pose, progress 0..1, cooling } for the HUD.
  update(hand, now, accept) {
    let pose = accept ? classify(hand) : null;

    // keep the current pose through a brief dropout
    if (!pose && this.pose) {
      if (!this.lostAt) this.lostAt = now;
      if (now - this.lostAt < LOST_GRACE_MS) pose = this.pose;
    } else {
      this.lostAt = 0;
    }

    if (pose !== this.pose) {
      this.pose = pose;
      this.since = now;
      this.fired = false;
    }

    // Pause after the last action: a new pose's hold doesn't start counting yet.
    if (this.lastFire && now - this.lastFire < COOLDOWN_MS) {
      if (!this.fired) this.since = now;
      return { pose, progress: 0, cooling: true };
    }
    if (!pose) return { pose: null, progress: 0, cooling: false };

    if (!this.fired) {
      const held = now - this.since;
      if (held < HOLD_MS) return { pose, progress: held / HOLD_MS, cooling: false };
      this.fire(pose, now);
    } else if (REPEATS.has(pose)) {
      this.fire(pose, now); // still holding after the cooldown: repeat
    }
    return { pose, progress: 1, cooling: false };
  }

  fire(pose, now) {
    this.fired = true;
    this.lastFire = now;
    this.onFire(pose);
  }

  reset() {
    this.pose = null;
    this.fired = false;
    this.lostAt = 0;
    this.lastFire = 0;
  }
}

// Hand skeleton for the little preview.
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

export function drawHand(canvas, hand, color) {
  const ctx = canvas.getContext("2d");
  const w = (canvas.width = canvas.clientWidth * devicePixelRatio);
  const h = (canvas.height = canvas.clientHeight * devicePixelRatio);
  ctx.clearRect(0, 0, w, h);
  if (!hand) return;
  // the video is object-fit: cover at 4:3, matching the canvas box closely enough
  const p = hand.landmarks.map((l) => ({ x: l.x * w, y: l.y * h }));
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * devicePixelRatio;
  ctx.beginPath();
  for (const [a, b] of BONES) {
    ctx.moveTo(p[a].x, p[a].y);
    ctx.lineTo(p[b].x, p[b].y);
  }
  ctx.stroke();
  ctx.fillStyle = color;
  for (const q of p) {
    ctx.beginPath();
    ctx.arc(q.x, q.y, 2.5 * devicePixelRatio, 0, Math.PI * 2);
    ctx.fill();
  }
}
