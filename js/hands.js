// Thin wrapper around MediaPipe hand tracking plus the gesture checks the app needs.
import {
  FilesetResolver,
  HandLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const WASM_BASE =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export const LM = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_PIP: 6,
  INDEX_TIP: 8,
  MIDDLE_PIP: 10,
  MIDDLE_TIP: 12,
  RING_PIP: 14,
  RING_TIP: 16,
  PINKY_PIP: 18,
  PINKY_TIP: 20,
};

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const PINCH_DIST = 0.06;

export async function createHandTracker() {
  const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
  // GPU first, CPU as fallback for machines where WebGL delegates fail.
  for (const delegate of ["GPU", "CPU"]) {
    try {
      return await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: "video",
        numHands: 2,
      });
    } catch (err) {
      if (delegate === "CPU") throw err;
      console.warn("GPU delegate failed, retrying on CPU", err);
    }
  }
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function folded(lm, tip, pip) {
  return dist(lm[tip], lm[LM.WRIST]) < dist(lm[pip], lm[LM.WRIST]);
}

// A fist curls every finger in. Checked before pinch because a fist also
// puts the thumb tip near the index tip.
export function isFist(lm) {
  return (
    folded(lm, LM.INDEX_TIP, LM.INDEX_PIP) &&
    folded(lm, LM.MIDDLE_TIP, LM.MIDDLE_PIP) &&
    folded(lm, LM.RING_TIP, LM.RING_PIP) &&
    folded(lm, LM.PINKY_TIP, LM.PINKY_PIP)
  );
}

export function isPinching(lm) {
  if (dist(lm[LM.THUMB_TIP], lm[LM.INDEX_TIP]) > PINCH_DIST) return false;
  return !isFist(lm);
}

export function pinchPoint(lm) {
  return {
    x: (lm[LM.THUMB_TIP].x + lm[LM.INDEX_TIP].x) / 2,
    y: (lm[LM.THUMB_TIP].y + lm[LM.INDEX_TIP].y) / 2,
  };
}
