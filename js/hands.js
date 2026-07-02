// Thin wrapper around MediaPipe hand tracking, plus a smoothing and gesture
// layer. Raw landmarks jitter and flicker, so hands get a stable id across
// frames, an EMA filter, and pinch detection with hysteresis.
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
  MIDDLE_MCP: 9,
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

// pinch is measured relative to palm size, so sitting further from the
// camera does not change how hard you have to pinch
const PINCH_ENTER = 0.36;
const PINCH_EXIT = 0.56;
const SMOOTHING = 0.45; // EMA weight for new samples
const MATCH_DIST = 0.28; // how far a wrist can move and still be the same hand
const KEEP_LOST_MS = 250; // how long a vanished hand is remembered

export async function createHandTracker() {
  const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
  // GPU first, CPU as fallback for machines where WebGL delegates fail.
  for (const delegate of ["GPU", "CPU"]) {
    try {
      return await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: "video",
        numHands: 2,
        minHandPresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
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

function palmSize(lm) {
  return Math.max(dist(lm[LM.WRIST], lm[LM.MIDDLE_MCP]), 1e-6);
}

export function pinchStrength(lm) {
  return dist(lm[LM.THUMB_TIP], lm[LM.INDEX_TIP]) / palmSize(lm);
}

function folded(lm, tip, pip) {
  return dist(lm[tip], lm[LM.WRIST]) < dist(lm[pip], lm[LM.WRIST]);
}

// A fist curls every finger in. It wins over pinch because a fist also puts
// the thumb tip near the index tip.
export function isFist(lm) {
  return (
    folded(lm, LM.INDEX_TIP, LM.INDEX_PIP) &&
    folded(lm, LM.MIDDLE_TIP, LM.MIDDLE_PIP) &&
    folded(lm, LM.RING_TIP, LM.RING_PIP) &&
    folded(lm, LM.PINKY_TIP, LM.PINKY_PIP)
  );
}

export function pinchPoint(lm) {
  return {
    x: (lm[LM.THUMB_TIP].x + lm[LM.INDEX_TIP].x) / 2,
    y: (lm[LM.THUMB_TIP].y + lm[LM.INDEX_TIP].y) / 2,
  };
}

let nextId = 1;
let tracked = [];

// Feed raw detections in, get stable smoothed hands out:
// { id, lm, pinch, fist, lastSeen }
export function updateTracked(rawHands, now) {
  const claimed = new Set();
  for (const raw of rawHands) {
    const wrist = raw[LM.WRIST];
    let hand = null;
    let best = MATCH_DIST;
    for (const t of tracked) {
      if (claimed.has(t.id)) continue;
      const d = dist(t.lm[LM.WRIST], wrist);
      if (d < best) {
        hand = t;
        best = d;
      }
    }
    if (!hand) {
      hand = {
        id: nextId++,
        lm: raw.map((p) => ({ x: p.x, y: p.y })),
        pinch: false,
        fist: false,
      };
      tracked.push(hand);
    } else {
      for (let i = 0; i < hand.lm.length; i++) {
        hand.lm[i].x += (raw[i].x - hand.lm[i].x) * SMOOTHING;
        hand.lm[i].y += (raw[i].y - hand.lm[i].y) * SMOOTHING;
      }
    }
    claimed.add(hand.id);
    hand.lastSeen = now;
    hand.fist = isFist(hand.lm);
    if (hand.fist) {
      hand.pinch = false;
    } else {
      const s = pinchStrength(hand.lm);
      hand.pinch = hand.pinch ? s < PINCH_EXIT : s < PINCH_ENTER;
    }
  }
  tracked = tracked.filter((t) => now - t.lastSeen < KEEP_LOST_MS);
  return tracked;
}
