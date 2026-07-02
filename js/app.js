// not a robot. A captcha from 2030: prove you are human by photographing your
// face with a hand gesture, then reassembling the shredded pieces in the air.
import {
  createHandTracker,
  HAND_CONNECTIONS,
  isFist,
  isPinching,
  pinchPoint,
} from "./hands.js";
import { downloadCertificate } from "./certificate.js";

const GRID = 3;
const GUTTER = 8;
const PINCH_HOLD_MS = 250;
const COUNTDOWN_S = 3;
const PUZZLE_TIME_S = 60;
const FIST_HOLD_MS = 900;
const MIN_FRAME_SIDE = 120;
const GRAB_RADIUS = 160;
const BRAND_BLUE = "#4a90e2";

// photobooth style filter
const CONTRAST = 1.28;
const BRIGHTNESS = 12;
const NOISE = 14;

const $ = (id) => document.getElementById(id);
const landing = $("landing");
const notRobotBtn = $("notRobotBtn");
const widgetLabel = $("widgetLabel");
const widgetNote = $("widgetNote");
const botCounter = $("botCounter");
const modal = $("modal");
const headKicker = $("headKicker");
const headTitle = $("headTitle");
const headHint = $("headHint");
const loadOverlay = $("loadOverlay");
const loadText = $("loadText");
const loadRetry = $("loadRetry");
const verdict = $("verdict");
const verdictIcon = $("verdictIcon");
const verdictTitle = $("verdictTitle");
const verdictSub = $("verdictSub");
const verdictStats = $("verdictStats");
const verdictFine = $("verdictFine");
const downloadBtn = $("downloadBtn");
const againBtn = $("againBtn");
const timerEl = $("timer");
const progressEl = $("progress");
const resetBtn = $("resetBtn");
const verifyBtn = $("verifyBtn");
const video = $("webcam");
const canvas = $("scene");
const ctx = canvas.getContext("2d");

let tracker = null;
let snapshot = null; // offscreen mirrored copy of the video frame
let state = "idle"; // idle | framing | countdown | puzzle | verdict
let loopRunning = false;
let hands = [];
let prevPinchPts = [];

let frameBox = null; // live rect between the two pinch points
let frozenBox = null; // square locked in when the countdown starts
let pinchHoldStart = 0;
let countdownStart = 0;
let flashUntil = 0;

let board = null; // {x, y, cell, size}
let photo = null; // square canvas of the captured face
let tiles = [];
let lockedCount = 0;
let allLocked = false;
let drag = null; // {tile, pt, offX, offY, fromCell}
let puzzleStartAt = 0;
let timerEnd = 0;
let solveSeconds = 0;
let fistStart = 0;
let result = null; // {id, score, seconds}

// ---------------------------------------------------------------- landing

let bots = 8441092;
setInterval(() => {
  bots += 1 + Math.floor(Math.random() * 40);
  botCounter.textContent = bots.toLocaleString();
}, 1800);

notRobotBtn.addEventListener("click", () => {
  if (notRobotBtn.classList.contains("busy") || notRobotBtn.classList.contains("flagged")) return;
  notRobotBtn.classList.add("busy");
  setTimeout(() => {
    notRobotBtn.classList.remove("busy");
    notRobotBtn.classList.add("flagged");
    widgetLabel.textContent = "Checkbox rejected.";
    widgetNote.textContent =
      "Clicks can be faked. Level 4 biometric verification required.";
    setTimeout(openVerification, 1100);
  }, 1200);
});

async function openVerification() {
  landing.classList.add("blurred");
  modal.classList.remove("hidden");
  loadOverlay.classList.remove("hidden");
  loadRetry.classList.add("hidden");
  startLoadChatter();
  try {
    await initCameraAndModel();
  } catch (err) {
    console.error(err);
    stopLoadChatter();
    loadText.textContent = err.userMessage || "Something failed while loading.";
    loadRetry.classList.remove("hidden");
    return;
  }
  stopLoadChatter();
  loadOverlay.classList.add("hidden");
  resetToFraming();
  if (!loopRunning) {
    loopRunning = true;
    requestAnimationFrame(loop);
  }
}

loadRetry.addEventListener("click", openVerification);

const CHATTER = [
  "Loading biometric module (10 MB of trust)",
  "Contacting humanity server",
  "Warming up suspicion engine",
  "Counting your fingers remotely",
];
let chatterTimer = 0;
function startLoadChatter() {
  let i = 0;
  loadText.textContent = CHATTER[0];
  chatterTimer = setInterval(() => {
    i = (i + 1) % CHATTER.length;
    loadText.textContent = CHATTER[i];
  }, 1600);
}
function stopLoadChatter() {
  clearInterval(chatterTimer);
}

async function initCameraAndModel() {
  if (!video.srcObject) {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: false,
      });
    } catch (err) {
      err.userMessage =
        "Camera access denied. Ironically, refusing the camera is exactly what a robot would do.";
      throw err;
    }
    video.srcObject = stream;
    await new Promise((res) => (video.onloadedmetadata = res));
    await video.play();

    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    snapshot = document.createElement("canvas");
    snapshot.width = canvas.width;
    snapshot.height = canvas.height;

    const cell = Math.floor((Math.min(canvas.width, canvas.height) * 0.8 - 2 * GUTTER) / GRID);
    const size = cell * GRID + 2 * GUTTER;
    board = {
      cell,
      size,
      x: Math.round((canvas.width - size) / 2),
      y: Math.round((canvas.height - size) / 2),
    };
  }

  if (!tracker) {
    try {
      tracker = await createHandTracker();
    } catch (err) {
      err.userMessage =
        "Could not load the hand tracking model. Check your connection and try again.";
      throw err;
    }
  }
}

// ---------------------------------------------------------------- states

function setHeader(kicker, title, hint) {
  headKicker.textContent = kicker;
  headTitle.textContent = title;
  headHint.textContent = hint;
}

function resetToFraming() {
  state = "framing";
  frameBox = null;
  frozenBox = null;
  pinchHoldStart = 0;
  tiles = [];
  photo = null;
  drag = null;
  lockedCount = 0;
  allLocked = false;
  fistStart = 0;
  result = null;
  verdict.classList.add("hidden");
  verifyBtn.disabled = true;
  timerEl.textContent = "";
  progressEl.textContent = "";
  setHeader(
    "Verification level 4 · biometric",
    "Photograph your face",
    "Frame your face with both hands, then pinch both to capture"
  );
}

resetBtn.addEventListener("click", () => {
  if (state !== "idle") resetToFraming();
});

verifyBtn.addEventListener("click", () => {
  if (allLocked && !result) pass();
});

againBtn.addEventListener("click", resetToFraming);

downloadBtn.addEventListener("click", () => {
  if (result && photo) downloadCertificate({ photo, ...result });
});

// ---------------------------------------------------------------- loop

function loop() {
  requestAnimationFrame(loop);
  if (state === "idle") return;

  hands = [];
  if (tracker && video.readyState >= 2) {
    const res = tracker.detectForVideo(video, performance.now());
    hands = res.landmarks || [];
  }

  const now = performance.now();
  if (state === "framing") updateFraming(now);
  else if (state === "countdown") updateCountdown(now);
  else if (state === "puzzle") updatePuzzle(now);

  draw(now);
  prevPinchPts = currentPinchPts();
}

function toPx(lm) {
  // the video is drawn mirrored, so landmarks are mirrored to match
  return { x: (1 - lm.x) * canvas.width, y: lm.y * canvas.height };
}

function currentPinchPts() {
  return hands.filter(isPinching).map((lm) => toPx(pinchPoint(lm)));
}

// ---------------------------------------------------------------- framing

function updateFraming(now) {
  const pts = currentPinchPts();
  if (pts.length >= 2) {
    const [a, b] = pts;
    frameBox = {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
    const bigEnough = Math.max(frameBox.w, frameBox.h) >= MIN_FRAME_SIDE;
    if (bigEnough) {
      if (!pinchHoldStart) pinchHoldStart = now;
      if (now - pinchHoldStart >= PINCH_HOLD_MS) {
        frozenBox = squareFrom(frameBox);
        countdownStart = now;
        state = "countdown";
        setHeader("Hold still", "Capturing your face", "The photo takes itself");
      }
    } else {
      pinchHoldStart = 0;
    }
  } else {
    frameBox = null;
    pinchHoldStart = 0;
  }
}

function squareFrom(box) {
  // never larger than the video itself, or the crop would leave the frame
  const side = Math.min(Math.max(box.w, box.h), canvas.width, canvas.height);
  let x = box.x + box.w / 2 - side / 2;
  let y = box.y + box.h / 2 - side / 2;
  x = Math.max(0, Math.min(canvas.width - side, x));
  y = Math.max(0, Math.min(canvas.height - side, y));
  return { x, y, side };
}

// ---------------------------------------------------------------- countdown

function updateCountdown(now) {
  const elapsed = (now - countdownStart) / 1000;
  if (elapsed >= COUNTDOWN_S) {
    capture();
    flashUntil = now + 180;
    startPuzzle(now);
  }
}

function capture() {
  const sctx = snapshot.getContext("2d");
  sctx.save();
  sctx.scale(-1, 1);
  sctx.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
  sctx.restore();

  const side = board.cell * GRID;
  photo = document.createElement("canvas");
  photo.width = side;
  photo.height = side;
  const pctx = photo.getContext("2d", { willReadFrequently: true });
  pctx.drawImage(
    snapshot,
    frozenBox.x, frozenBox.y, frozenBox.side, frozenBox.side,
    0, 0, side, side
  );
  boothFilter(pctx, side);
}

// black and white, crunched contrast, grain and faint scanlines
function boothFilter(pctx, side) {
  const img = pctx.getImageData(0, 0, side, side);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = ((i / 4) / side) | 0;
    let v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    v = (v - 128) * CONTRAST + 128 + BRIGHTNESS;
    v += (Math.random() - 0.5) * 2 * NOISE;
    if (y % 4 === 0) v -= 9;
    v = Math.max(0, Math.min(255, v));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  pctx.putImageData(img, 0, 0);
}

// ---------------------------------------------------------------- puzzle

function startPuzzle(now) {
  const order = derangement(GRID * GRID);
  tiles = [];
  for (let home = 0; home < GRID * GRID; home++) {
    const start = cellPos(home);
    tiles.push({
      home,
      cell: order[home],
      x: start.x,
      y: start.y,
      rot: 0,
      targRot: (Math.random() - 0.5) * 0.2,
      locked: false,
      lockAnim: 0,
      delay: now + 500 + home * 60,
    });
  }
  lockedCount = 0;
  allLocked = false;
  drag = null;
  puzzleStartAt = now;
  timerEnd = now + PUZZLE_TIME_S * 1000;
  state = "puzzle";
  setHeader(
    "Robots cannot do this (yet)",
    "Rearrange all squares containing your face",
    "Pinch a square to grab it, move it, release to drop"
  );
  progressEl.textContent = "0 / 9 verified";
}

function derangement(n) {
  const order = [...Array(n).keys()];
  do {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  } while (order.some((v, i) => v === i));
  return order;
}

function cellPos(cell) {
  const col = cell % GRID;
  const row = Math.floor(cell / GRID);
  return {
    x: board.x + col * (board.cell + GUTTER),
    y: board.y + row * (board.cell + GUTTER),
  };
}

function cellAt(cx, cy) {
  // nearest cell to a tile center, or -1 when clearly off the board
  const margin = 40;
  if (
    cx < board.x - margin || cx > board.x + board.size + margin ||
    cy < board.y - margin || cy > board.y + board.size + margin
  ) {
    return -1;
  }
  const step = board.cell + GUTTER;
  const col = Math.max(0, Math.min(GRID - 1, Math.round((cx - board.x - board.cell / 2) / step)));
  const row = Math.max(0, Math.min(GRID - 1, Math.round((cy - board.y - board.cell / 2) / step)));
  return row * GRID + col;
}

function updatePuzzle(now) {
  if (!allLocked && now >= timerEnd) {
    fail();
    return;
  }

  const pts = currentPinchPts();

  if (drag) {
    // follow the pinch that is closest to where the drag was last seen
    let best = null;
    let bestD = GRAB_RADIUS;
    for (const p of pts) {
      const d = Math.hypot(p.x - drag.pt.x, p.y - drag.pt.y);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    if (best) {
      drag.pt = best;
      drag.tile.x = best.x - drag.offX;
      drag.tile.y = best.y - drag.offY;
    } else {
      releaseDrag();
    }
  } else if (!allLocked) {
    // a pinch that was not there last frame can grab a tile
    for (const p of pts) {
      const isNew = !prevPinchPts.some(
        (q) => Math.hypot(p.x - q.x, p.y - q.y) < 90
      );
      if (!isNew) continue;
      const tile = tileUnder(p);
      if (tile) {
        drag = {
          tile,
          pt: p,
          offX: p.x - tile.x,
          offY: p.y - tile.y,
          fromCell: tile.cell,
        };
        break;
      }
    }
  }

  // tiles glide toward their cell unless grabbed
  for (const t of tiles) {
    if (drag && drag.tile === t) continue;
    const target = now < t.delay ? cellPos(t.home) : cellPos(t.cell);
    t.x += (target.x - t.x) * 0.18;
    t.y += (target.y - t.y) * 0.18;
    t.rot += (t.targRot - t.rot) * 0.2;
  }

  if (allLocked && !result) {
    const fist = hands.some(isFist);
    if (fist) {
      if (!fistStart) fistStart = now;
      if (now - fistStart >= FIST_HOLD_MS) pass();
    } else {
      fistStart = 0;
    }
  }
}

function tileUnder(p) {
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (t.locked) continue;
    if (p.x >= t.x && p.x <= t.x + board.cell && p.y >= t.y && p.y <= t.y + board.cell) {
      return t;
    }
  }
  return null;
}

function releaseDrag() {
  const { tile, fromCell } = drag;
  drag = null;
  const target = cellAt(tile.x + board.cell / 2, tile.y + board.cell / 2);
  if (target === -1) return; // slides back to its old cell

  const occupant = tiles.find((t) => t !== tile && t.cell === target);
  if (occupant && occupant.locked) return;

  tile.cell = target;
  if (occupant) {
    occupant.cell = fromCell;
    maybeLock(occupant);
  }
  maybeLock(tile);
}

function maybeLock(tile) {
  if (tile.locked || tile.cell !== tile.home) return;
  tile.locked = true;
  tile.lockAnim = performance.now();
  tile.targRot = 0;
  lockedCount++;
  progressEl.textContent = `${lockedCount} / 9 verified`;
  if (lockedCount === GRID * GRID) {
    allLocked = true;
    solveSeconds = (performance.now() - puzzleStartAt) / 1000;
    verifyBtn.disabled = false;
    setHeader(
      "Biometric assembly complete",
      "You put yourself back together",
      "Hold a fist to submit your proof of humanity"
    );
  }
}

// ---------------------------------------------------------------- verdicts

function randomId() {
  return [...crypto.getRandomValues(new Uint8Array(4))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function pass() {
  result = {
    id: randomId(),
    seconds: solveSeconds,
    score: (93 + Math.random() * 6).toFixed(1),
  };
  state = "verdict";
  showVerdict(true);
}

function fail() {
  state = "verdict";
  showVerdict(false);
}

function showVerdict(passed) {
  verdict.classList.remove("hidden");
  verdictIcon.className = passed ? "verdict-icon pass" : "verdict-icon fail";
  verdictIcon.textContent = passed ? "✓" : "✕";
  downloadBtn.classList.toggle("hidden", !passed);
  if (passed) {
    verdictTitle.textContent = "You are human (probably)";
    verdictSub.textContent = "Verification complete. Welcome back to the internet.";
    verdictStats.innerHTML = [
      row("Verification ID", result.id),
      row("Assembly time", result.seconds.toFixed(1) + "s"),
      row("Humanity score", result.score + "%"),
      row("Median human", "58s"),
      row("Median robot", "gave up"),
    ].join("");
    verdictFine.textContent =
      "Certificate valid for 24 hours. Humanity must be re-proven daily.";
  } else {
    verdictTitle.textContent = "Verification failed";
    verdictSub.textContent = "Time ran out. That was suspiciously robotic.";
    verdictStats.innerHTML = [
      row("Humanity score", (5 + Math.random() * 15).toFixed(1) + "%"),
      row("Suspicion level", "elevated"),
    ].join("");
    verdictFine.textContent =
      "If you believe you are human, consult your manufacturer.";
  }
}

function row(k, v) {
  return `<div class="stat"><span>${k}</span><span>${v}</span></div>`;
}

// ---------------------------------------------------------------- drawing

function draw(now) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const inPuzzle = state === "puzzle";
  ctx.save();
  ctx.globalAlpha = inPuzzle ? 0.35 : 1;
  ctx.scale(-1, 1);
  ctx.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
  ctx.restore();
  if (inPuzzle) {
    ctx.fillStyle = "rgba(12, 16, 24, 0.45)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  if (state === "framing" && frameBox) drawFrameBox(frameBox, now);
  if (state === "countdown") drawCountdown(now);
  if (inPuzzle) drawBoard(now);

  drawHands();

  if (now < flashUntil) {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // footer timer
  if (inPuzzle && !allLocked) {
    const left = Math.max(0, timerEnd - now) / 1000;
    const m = Math.floor(left / 60);
    const s = Math.floor(left % 60).toString().padStart(2, "0");
    timerEl.textContent = `${m}:${s}`;
    timerEl.classList.toggle("urgent", left < 11);
  } else if (allLocked) {
    timerEl.textContent = "";
  }
}

function drawFrameBox(box, now) {
  const { x, y, w, h } = box;
  ctx.strokeStyle = BRAND_BLUE;
  ctx.lineWidth = 3;
  const c = Math.min(34, w / 3, h / 3);
  // photo style corner brackets
  const corners = [
    [x, y, c, 0, 0, c],
    [x + w, y, -c, 0, 0, c],
    [x, y + h, c, 0, 0, -c],
    [x + w, y + h, -c, 0, 0, -c],
  ];
  for (const [cx, cy, dx1, dy1, dx2, dy2] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx1, cy + dy1);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx2, cy + dy2);
    ctx.stroke();
  }
  if (pinchHoldStart) {
    ctx.fillStyle = "rgba(74, 144, 226, 0.15)";
    ctx.fillRect(x, y, w, h);
  }
}

function drawCountdown(now) {
  const { x, y, side } = frozenBox;
  ctx.strokeStyle = BRAND_BLUE;
  ctx.lineWidth = 4;
  ctx.strokeRect(x, y, side, side);
  const n = Math.ceil(COUNTDOWN_S - (now - countdownStart) / 1000);
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `bold ${Math.round(side * 0.4)}px Arial`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), x + side / 2, y + side / 2);
  ctx.textBaseline = "alphabetic";
}

function drawBoard(now) {
  // white sheet behind the grid, like the real image captcha
  const pad = 14;
  ctx.fillStyle = "#fff";
  roundRect(board.x - pad, board.y - pad, board.size + pad * 2, board.size + pad * 2, 10);
  ctx.fill();

  // empty cell placeholders
  ctx.fillStyle = "#e9edf2";
  for (let i = 0; i < GRID * GRID; i++) {
    const p = cellPos(i);
    ctx.fillRect(p.x, p.y, board.cell, board.cell);
  }

  const ordered = [...tiles].sort((a, b) => {
    if (drag) {
      if (a === drag.tile) return 1;
      if (b === drag.tile) return -1;
    }
    return a.locked === b.locked ? 0 : a.locked ? -1 : 1;
  });

  for (const t of ordered) drawTile(t, now);

  if (allLocked && !result && fistStart) {
    const p = Math.min(1, (now - fistStart) / FIST_HOLD_MS);
    const cy = board.y + board.size + 44;
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(canvas.width / 2, cy, 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#34a853";
    ctx.beginPath();
    ctx.arc(canvas.width / 2, cy, 22, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    ctx.stroke();
  }
}

function drawTile(t, now) {
  const sx = ((t.home % GRID) * board.cell);
  const sy = (Math.floor(t.home / GRID) * board.cell);
  const grabbed = drag && drag.tile === t;
  const cx = t.x + board.cell / 2;
  const cy = t.y + board.cell / 2;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(t.rot);
  if (grabbed) {
    ctx.scale(1.07, 1.07);
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
  }
  ctx.drawImage(
    photo,
    sx, sy, board.cell, board.cell,
    -board.cell / 2, -board.cell / 2, board.cell, board.cell
  );
  ctx.restore();

  if (t.locked) {
    // captcha style check in the corner, pops in then settles
    const age = (now - t.lockAnim) / 300;
    const k = Math.min(1, age);
    const r = 13 * (k < 0.7 ? k / 0.7 * 1.25 : 1.25 - (k - 0.7) / 0.3 * 0.25);
    ctx.fillStyle = "#34a853";
    ctx.beginPath();
    ctx.arc(t.x + 16, t.y + 16, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(t.x + 10, t.y + 16);
    ctx.lineTo(t.x + 14.5, t.y + 20.5);
    ctx.lineTo(t.x + 22, t.y + 11);
    ctx.stroke();
  }
}

function drawHands() {
  for (const lm of hands) {
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = 2;
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = toPx(lm[a]);
      const pb = toPx(lm[b]);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    for (const p of lm) {
      const q = toPx(p);
      ctx.beginPath();
      ctx.arc(q.x, q.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (isPinching(lm)) {
      const p = toPx(pinchPoint(lm));
      ctx.fillStyle = BRAND_BLUE;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
