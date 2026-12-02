// Camera + MediaPipe. Runs a GestureRecognizer (hand landmarks + canned poses)
// and a FaceLandmarker (for attention) on every new video frame.

const MP_VERSION = "0.10.35";
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODELS = {
  gesture: "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task",
  face: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
};

export class Vision {
  constructor(video, onFrame) {
    this.video = video;
    this.onFrame = onFrame;
    this.stream = null;
    this.gestures = null;
    this.faces = null;
    this.lastTime = -1;
    this.running = false;
  }

  async init(delegate = "GPU") {
    const { FilesetResolver, GestureRecognizer, FaceLandmarker } = await import(`${MP_URL}/vision_bundle.mjs`);
    const fileset = await FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
    this.gestures?.close();
    this.faces?.close();
    const make = (delegate) =>
      Promise.all([
        GestureRecognizer.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODELS.gesture, delegate },
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: 0.6,
          minTrackingConfidence: 0.5,
        }),
        FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODELS.face, delegate },
          runningMode: "VIDEO",
          numFaces: 1,
          outputFaceBlendshapes: true,
        }),
      ]);
    try {
      [this.gestures, this.faces] = await make(delegate);
      this.delegate = delegate;
    } catch (err) {
      if (delegate === "CPU") throw err;
      return this.init("CPU");
    }
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: "user" },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    this.running = true;
    this.#loop();
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  #loop = () => {
    if (!this.running) return;
    const v = this.video;
    if (v.readyState >= 2 && v.currentTime !== this.lastTime) {
      this.lastTime = v.currentTime;
      const now = performance.now();
      let g, f;
      try {
        g = this.gestures.recognizeForVideo(v, now);
        f = this.faces.detectForVideo(v, now);
      } catch (err) {
        // Some machines accept the GPU delegate but can't run it: retry on CPU once.
        this.running = false;
        if (this.delegate === "GPU") {
          console.warn("GPU inference failed, switching to CPU", err);
          this.init("CPU").then(() => { this.running = true; this.#loop(); }, (e) => this.onError?.(e));
        } else {
          this.onError?.(err);
        }
        return;
      }
      const hand = g.landmarks?.length
        ? {
            landmarks: g.landmarks[0],
            category: g.gestures?.[0]?.[0]?.categoryName ?? "None",
            score: g.gestures?.[0]?.[0]?.score ?? 0,
          }
        : null;
      const face = f.faceLandmarks?.length
        ? { landmarks: f.faceLandmarks[0], blendshapes: f.faceBlendshapes?.[0]?.categories ?? [] }
        : null;
      this.onFrame({ hand, face, now });
    }
    requestAnimationFrame(this.#loop);
  };
}
