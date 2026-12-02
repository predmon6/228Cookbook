// Attention: is the cook looking at the screen? Gestures are ignored when not.
//
// Each face frame becomes a small feature vector:
//   yaw   – nose offset from the middle of the face, left/right (head turn)
//   pitch – nose height between forehead and chin (head tilt)
//   gazeX – eye blendshapes, looking left/right
//   gazeY – eye blendshapes, looking up/down (looking down at the counter is the big one)
//
// Untrained, a simple threshold rule is used. After training, a k-nearest-neighbour
// vote over the user's own "looking" / "away" samples decides instead.

import { load, save } from "./store.js";

const K = 7;
const ON_AT = 0.65; // smoothed score needed to switch to "attentive"
const OFF_AT = 0.35; // ...and to switch back
const SMOOTH = 0.25; // exponential smoothing per frame
const NO_FACE_GRACE_MS = 500;

export function faceFeatures(face) {
  const p = face.landmarks;
  const nose = p[1], left = p[234], right = p[454], top = p[10], chin = p[152];
  const width = Math.abs(right.x - left.x) || 1e-6;
  const height = Math.abs(chin.y - top.y) || 1e-6;
  const yaw = (nose.x - (left.x + right.x) / 2) / width;
  const pitch = (nose.y - top.y) / height;

  const b = Object.fromEntries(face.blendshapes.map((c) => [c.categoryName, c.score]));
  const g = (name) => b[name] ?? 0;
  const gazeX = (g("eyeLookInLeft") + g("eyeLookOutRight") - g("eyeLookOutLeft") - g("eyeLookInRight")) / 2;
  const gazeY = (g("eyeLookUpLeft") + g("eyeLookUpRight") - g("eyeLookDownLeft") - g("eyeLookDownRight")) / 2;
  return [yaw, pitch, gazeX, gazeY];
}

function defaultRule([yaw, pitch, gazeX, gazeY]) {
  return Math.abs(yaw) < 0.16 && pitch > 0.38 && pitch < 0.68 && Math.abs(gazeX) < 0.45 && gazeY > -0.45;
}

// ---- trained model: standardised samples + kNN vote

function buildModel(looking, away) {
  const all = [...looking, ...away];
  const dims = all[0].length;
  const mean = Array.from({ length: dims }, (_, d) => avg(all.map((v) => v[d])));
  const std = Array.from({ length: dims }, (_, d) => Math.sqrt(avg(all.map((v) => (v[d] - mean[d]) ** 2))) || 1);
  const norm = (v) => v.map((x, d) => (x - mean[d]) / std[d]);
  return {
    mean,
    std,
    samples: [...looking.map((v) => [norm(v), 1]), ...away.map((v) => [norm(v), 0])],
    trainedAt: Date.now(),
  };
}

function knnVote(model, features) {
  const v = features.map((x, d) => (x - model.mean[d]) / model.std[d]);
  return model.samples
    .map(([s, label]) => [s.reduce((sum, x, d) => sum + (x - v[d]) ** 2, 0), label])
    .sort((a, b) => a[0] - b[0])
    .slice(0, K)
    .reduce((sum, [, label]) => sum + label, 0) / K;
}

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// ---- live tracker

export class Attention {
  constructor() {
    this.model = load("attention", null);
    this.enabled = load("attentionOn", true);
    this.score = 0.5;
    this.attentive = false;
    this.lastFaceAt = 0;
    this.features = null;
  }

  get trained() {
    return !!this.model;
  }

  // Returns true when gestures should be accepted.
  update(face, now) {
    if (face) {
      this.lastFaceAt = now;
      this.features = faceFeatures(face);
      const vote = this.model ? knnVote(this.model, this.features) : defaultRule(this.features) ? 1 : 0;
      this.score += (vote - this.score) * SMOOTH;
    } else {
      this.features = null;
      if (now - this.lastFaceAt > NO_FACE_GRACE_MS) this.score += (0 - this.score) * SMOOTH;
    }
    if (!this.attentive && this.score >= ON_AT) this.attentive = true;
    else if (this.attentive && this.score <= OFF_AT) this.attentive = false;
    return !this.enabled || this.attentive;
  }

  train(looking, away) {
    this.model = buildModel(looking, away);
    save("attention", this.model);
  }

  resetTraining() {
    this.model = null;
    save("attention", undefined);
  }

  setEnabled(on) {
    this.enabled = on;
    save("attentionOn", on);
  }
}
