// not a robot. A captcha from 2030: prove you are human by photographing your
// face with a hand gesture, then reassembling the shredded pieces in the air.
import {
  createHandTracker,
  updateTracked,
  HAND_CONNECTIONS,
  pinchPoint,
} from "./hands.js";
import { downloadCertificate } from "./certificate.js";
import { sfx, ensureAudio, isMuted, setMuted } from "./sounds.js";

const GRID = 3;
const GUTTER = 8;
const PINCH_HOLD_MS = 350;
const COUNTDOWN_S = 3;
const PUZZLE_TIME_S = 60;
const FIST_HOLD_MS = 900;
const MIN_FRAME_SIDE = 120;
const GLITCH_MS = 450;
const DRAG_GRACE_MS = 200; // tracking can blip, keep the tile held this long
const GRAB_PAD = 18; // tiles are easier to hit than they look
const BRAND_BLUE = "#4a90e2";

// photobooth style filter
const CONTRAST = 1.28;
const BRIGHTNESS = 12;
const NOISE = 10;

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
const muteBtn = $("muteBtn");
const chip = $("chip");
const video = $("webcam");
const canvas = $("scene");
const ctx = canvas.getContext("2d");

let tracker = null;
let snapshot = null; // offscreen mirrored copy of the video frame
let state = "idle"; // idle | framing | countdown | puzzle | verdict
let loopRunning = false;
let lastNow = 0;
let hands = []; // tracked hands: {id, lm, pinch, fist}

let frameBox = null; // eased rect that chases the two pinch points
let charge = 0; // 0..1, how long the capture pinch has been held
let frozenBox = null; // square locked in when the countdown starts
let countdownStart = 0;
let lastCount = 0;
let flashUntil = 0;

let board = null; // {x, y, cell, size}
let photo = null; // square canvas of the captured face
let tiles = [];
let lockedCount = 0;
let allLocked = false;
let drag = null; // {handId, tile, offX, offY, fromCell, missingSince}
let hoverTile = null;
let readyHands = new Set(); // hands that have unpinched since the puzzle began
let glitchUntil = 0;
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
  ensureAudio();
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

function setChip(text) {
  if (chip.textContent !== text) chip.textContent = text;
  chip.classList.toggle("hidden", !text);
}

function resetToFraming() {
  state = "framing";
  frameBox = null;
  charge = 0;
  frozenBox = null;
  tiles = [];
  photo = null;
  drag = null;
  hoverTile = null;
  readyHands = new Set();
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

muteBtn.textContent = isMuted() ? "sound: off" : "sound: on";
muteBtn.addEventListener("click", () => {
  setMuted(!isMuted());
  muteBtn.textContent = isMuted() ? "sound: off" : "sound: on";
});

// ---------------------------------------------------------------- loop

function loop(now) {
  requestAnimationFrame(loop);
  if (state === "idle") return;
  const dt = Math.min(50, now - lastNow || 16);
  lastNow = now;

  if (tracker && video.readyState >= 2) {
    const res = tracker.detectForVideo(video, performance.now());
    hands = updateTracked(res.landmarks || [], now);
  } else {
    hands = [];
  }

  if (state === "framing") updateFraming(now, dt);
  else if (state === "countdown") updateCountdown(now);
  else if (state === "puzzle") updatePuzzle(now);

  draw(now);
}

function toPx(p) {
  // the video is drawn mirrored, so landmarks are mirrored to match
  return { x: (1 - p.x) * canvas.width, y: p.y * canvas.height };
}

function handPt(h) {
  return toPx(pinchPoint(h.lm));
}

// ---------------------------------------------------------------- framing

function updateFraming(now, dt) {
  const pinchers = hands.filter((h) => h.pinch);
  let target = null;
  if (pinchers.length >= 2) {
    const a = handPt(pinchers[0]);
    const b = handPt(pinchers[1]);
    target = {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }

  if (target) {
    if (!frameBox) {
      frameBox = target;
    } else {
      // the box chases the fingers instead of sticking to them, feels calmer
      frameBox.x += (target.x - frameBox.x) * 0.35;
      frameBox.y += (target.y - frameBox.y) * 0.35;
      frameBox.w += (target.w - frameBox.w) * 0.35;
      frameBox.h += (target.h - frameBox.h) * 0.35;
    }
  }

  const holding =
    target && Math.max(target.w, target.h) >= MIN_FRAME_SIDE;
  if (holding) {
    charge = Math.min(1, charge + dt / PINCH_HOLD_MS);
  } else {
    // decay instead of resetting, so a one frame blip does not punish
    charge = Math.max(0, charge - dt / 200);
    if (!target && charge === 0) frameBox = null;
  }

  setChip(
    hands.length === 0
      ? "SCANNING · 0 HANDS"
      : holding
        ? `CHARGING ${Math.round(charge * 100)}%`
        : `TRACKING · ${hands.length} HAND${hands.length > 1 ? "S" : ""}`
  );

  if (charge >= 1) {
    frozenBox = squareFrom(frameBox);
    countdownStart = now;
    lastCount = COUNTDOWN_S + 1;
    state = "countdown";
    setHeader("Hold still", "Capturing your face", "The photo takes itself");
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
  const n = Math.ceil(COUNTDOWN_S - elapsed);
  if (n !== lastCount && n > 0) {
    lastCount = n;
    sfx.tick();
  }
  setChip("HOLD STILL");
  if (elapsed >= COUNTDOWN_S) {
    capture();
    sfx.shutter();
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
    if (y % 4 === 0) v -= 6;
    v = Math.max(0, Math.min(255, v));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  pctx.putImageData(img, 0, 0);
}

// ---------------------------------------------------------------- puzzle

function startPuzzle(now) {
  glitchUntil = now + GLITCH_MS;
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
      delay: glitchUntil + home * 55,
    });
  }
  lockedCount = 0;
  allLocked = false;
  drag = null;
  hoverTile = null;
  readyHands = new Set();
  puzzleStartAt = glitchUntil;
  timerEnd = glitchUntil + PUZZLE_TIME_S * 1000;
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

  const inGlitch = now < glitchUntil;

  // hands that have let go at least once are allowed to grab, so nobody
  // ghost-grabs a tile with a pinch left over from the capture
  for (const h of hands) {
    if (!h.pinch) readyHands.add(h.id);
  }

  if (drag) {
    const hand = hands.find((h) => h.id === drag.handId);
    if (hand && hand.pinch) {
      drag.missingSince = 0;
      const p = handPt(hand);
      // the tile trails the pinch a little, which reads as weight
      drag.tile.x += (p.x - drag.offX - drag.tile.x) * 0.5;
      drag.tile.y += (p.y - drag.offY - drag.tile.y) * 0.5;
    } else if (hand && !hand.pinch) {
      releaseDrag();
    } else {
      if (!drag.missingSince) drag.missingSince = now;
      if (now - drag.missingSince > DRAG_GRACE_MS) releaseDrag();
    }
  } else if (!allLocked && !inGlitch) {
    for (const h of hands) {
      if (!h.pinch || !readyHands.has(h.id)) continue;
      const p = handPt(h);
      const tile = tileUnder(p);
      if (tile) {
        drag = {
          handId: h.id,
          tile,
          offX: Math.max(0, Math.min(board.cell, p.x - tile.x)),
          offY: Math.max(0, Math.min(board.cell, p.y - tile.y)),
          fromCell: tile.cell,
          missingSince: 0,
        };
        sfx.pick();
        break;
      }
    }
  }

  // what would be grabbed right now, for the hover outline
  hoverTile = null;
  if (!drag && !allLocked && !inGlitch) {
    for (const h of hands) {
      const t = tileUnder(handPt(h));
      if (t) {
        hoverTile = t;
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
    const fist = hands.some((h) => h.fist);
    if (fist) {
      if (!fistStart) fistStart = now;
      if (now - fistStart >= FIST_HOLD_MS) {
        pass();
        return;
      }
    } else {
      fistStart = 0;
    }
    setChip("AWAITING FIST");
  } else if (inGlitch) {
    setChip("FRAGMENTING BIOMETRIC");
  } else if (drag) {
    setChip(`GRIP · SQUARE ${drag.tile.home + 1}`);
  } else {
    setChip(`${hands.length} HAND${hands.length === 1 ? "" : "S"} · ${lockedCount}/9`);
  }
}

function tileUnder(p) {
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (t.locked) continue;
    if (
      p.x >= t.x - GRAB_PAD && p.x <= t.x + board.cell + GRAB_PAD &&
      p.y >= t.y - GRAB_PAD && p.y <= t.y + board.cell + GRAB_PAD
    ) {
      return t;
    }
  }
  return null;
}

function releaseDrag() {
  const { tile, fromCell } = drag;
  drag = null;
  const target = cellAt(tile.x + board.cell / 2, tile.y + board.cell / 2);
  if (target === -1) {
    sfx.drop();
    return; // slides back to its old cell
  }

  const occupant = tiles.find((t) => t !== tile && t.cell === target);
  if (occupant && occupant.locked) {
    sfx.drop();
    return;
  }

  tile.cell = target;
  let lockedSomething = false;
  if (occupant) {
    occupant.cell = fromCell;
    lockedSomething = maybeLock(occupant) || lockedSomething;
  }
  lockedSomething = maybeLock(tile) || lockedSomething;
  if (lockedSomething) sfx.lock();
  else sfx.drop();
}

function maybeLock(tile) {
  if (tile.locked || tile.cell !== tile.home) return false;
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
  return true;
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
  setChip("");
  sfx.win();
  showVerdict(true);
}

function fail() {
  state = "verdict";
  setChip("");
  sfx.fail();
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
      row("Humanity score", `<span id="scoreVal">0.0</span>%`),
      row("Median human", "58s"),
      row("Median robot", "gave up"),
    ].join("");
    animateScore(parseFloat(result.score));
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

function animateScore(target) {
  const el = $("scoreVal");
  if (!el) return;
  const t0 = performance.now();
  const dur = 900;
  (function step() {
    const k = Math.min(1, (performance.now() - t0) / dur);
    const eased = 1 - Math.pow(1 - k, 3);
    el.textContent = (target * eased).toFixed(1);
    if (k < 1 && !verdict.classList.contains("hidden")) requestAnimationFrame(step);
  })();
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

  if (state === "framing" && frameBox) drawFrameBox(frameBox);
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

function drawFrameBox(box) {
  const { x, y, w, h } = box;
  ctx.strokeStyle = BRAND_BLUE;
  ctx.lineWidth = 3 + charge * 2;
  const c = Math.min(34, w / 3, h / 3) + charge * 10;
  // photo style corner brackets that grow while the pinch is held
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
  if (charge > 0) {
    ctx.fillStyle = `rgba(74, 144, 226, ${0.06 + charge * 0.14})`;
    ctx.fillRect(x, y, w, h);
  }
}

function drawCountdown(now) {
  const { x, y, side } = frozenBox;
  ctx.strokeStyle = BRAND_BLUE;
  ctx.lineWidth = 4;
  ctx.strokeRect(x, y, side, side);
  const elapsed = (now - countdownStart) / 1000;
  const n = Math.max(1, Math.ceil(COUNTDOWN_S - elapsed));
  const frac = elapsed % 1;
  const pop = 1 + 0.3 * Math.max(0, 1 - frac * 3); // each number lands with a pop
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `bold ${Math.round(side * 0.4 * pop)}px Arial`;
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

  if (now < glitchUntil) {
    drawGlitch(now);
    return;
  }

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

  if (hoverTile && !drag) {
    ctx.strokeStyle = BRAND_BLUE;
    ctx.lineWidth = 3;
    ctx.strokeRect(hoverTile.x - 2, hoverTile.y - 2, board.cell + 4, board.cell + 4);
  }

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

// the captured photo tears into horizontal slices before scattering
function drawGlitch(now) {
  const k = (glitchUntil - now) / GLITCH_MS; // 1 -> 0
  const side = board.cell * GRID;
  const slices = 8;
  const sh = side / slices;
  for (let i = 0; i < slices; i++) {
    const dx = (Math.random() - 0.5) * 46 * k;
    ctx.drawImage(
      photo,
      0, i * sh, side, sh,
      board.x + dx, board.y + i * (sh + (GUTTER * 2) / slices), side, sh
    );
  }
  if (Math.random() < 0.3) {
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(board.x, board.y + Math.random() * board.size, board.size, 3);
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
    if (k < 1) {
      // brief green wash while the check pops, like ticking a captcha tile
      ctx.fillStyle = `rgba(52, 168, 83, ${0.25 * (1 - k)})`;
      ctx.fillRect(t.x, t.y, board.cell, board.cell);
    }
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
  for (const h of hands) {
    const lm = h.lm;
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 2;
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = toPx(lm[a]);
      const pb = toPx(lm[b]);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    for (const p of lm) {
      const q = toPx(p);
      ctx.beginPath();
      ctx.arc(q.x, q.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // a cursor ring at the pinch midpoint so you always know where you point
    const p = handPt(h);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
    if (h.pinch) {
      ctx.fillStyle = BRAND_BLUE;
      ctx.fill();
    } else {
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 2.5;
      ctx.stroke();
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
