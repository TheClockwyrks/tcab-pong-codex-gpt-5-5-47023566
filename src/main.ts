import "./style.css";

const W = 1280;
const H = 720;
const PADDLE_W = 16;
const PADDLE_H = 110;
const BALL_R = 11;
const DT = 1 / 120;
const HUMAN_SPEED = 720;
const AI_SPEED = 560;
const SERVE_SPEED = 520;
const SPEED_CAP = 980;
const palette = {
  bg: "#0b0e14",
  p1: "#3ae7c4",
  p2: "#ff5c8a",
  ball: "#f2f5f7",
  obs: "#ffb454",
  net: "#243044",
  text: "#e6edf3",
  dim: "#8a94a6",
  panel: "#111722",
};

type Mode = "SOLO" | "VERSUS";
type State = "title" | "howto" | "countdown" | "match" | "paused" | "over";
type Rect = { x: number; y: number; w: number; h: number };
type Paddle = { x: number; y: number; vy: number; color: string };
type Ball = { x: number; y: number; vx: number; vy: number; speed: number; spin: number; trail: TrailPoint[] };
type TrailPoint = { x: number; y: number; age: number };

const canvas = document.querySelector<HTMLCanvasElement>("#game");
if (!canvas) throw new Error("Missing canvas");
const context = canvas.getContext("2d");
if (!context) throw new Error("Missing 2D context");
const ctx: CanvasRenderingContext2D = context;

const keys = new Set<string>();
const menuItems = ["SOLO", "VERSUS", "HOW TO PLAY"];
const obstacles: Rect[] = [
  { x: 480, y: 150, w: 20, h: 140 },
  { x: 780, y: 430, w: 20, h: 140 },
];

let state: State = "title";
let selected = 0;
let pauseSelected = 0;
let overSelected = 0;
let mode: Mode = "SOLO";
let p1: Paddle = { x: 48, y: 360, vy: 0, color: palette.p1 };
let p2: Paddle = { x: 1216, y: 360, vy: 0, color: palette.p2 };
let ball: Ball = { x: 640, y: 360, vx: 0, vy: 0, speed: SERVE_SPEED, spin: 0, trail: [] };
let score1 = 0;
let score2 = 0;
let receiver: 1 | 2 = 1;
let countdown = 1;
let winner: 1 | 2 = 1;
let aiDelay: number[] = [];
let accumulator = 0;
let last = performance.now();
let audio: AudioContext | null = null;
let muted = false;
let proofAssist = false;

function font(size: number, weight = 700) {
  ctx.font = `${weight} ${size}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function randServeAngle(side: 1 | 2) {
  const angles = [-22, 16, 28, -14];
  const pick = angles[(score1 + score2) % angles.length] * (Math.PI / 180);
  const dir = side === 1 ? -1 : 1;
  ball.vx = dir * SERVE_SPEED * Math.cos(pick);
  ball.vy = SERVE_SPEED * Math.sin(pick);
  ball.speed = SERVE_SPEED;
}

function resetPoint(nextReceiver: 1 | 2) {
  receiver = nextReceiver;
  ball = { x: 640, y: 360, vx: 0, vy: 0, speed: SERVE_SPEED, spin: 0, trail: [] };
  p1.y = clamp(p1.y, 55, 665);
  p2.y = clamp(p2.y, 55, 665);
  countdown = 1;
  state = "countdown";
}

function startMatch(nextMode: Mode) {
  proofAssist = false;
  mode = nextMode;
  score1 = 0;
  score2 = 0;
  p1 = { x: 48, y: 360, vy: 0, color: palette.p1 };
  p2 = { x: 1216, y: 360, vy: 0, color: palette.p2 };
  aiDelay = [];
  resetPoint(1);
}

function point(scoredBy: 1 | 2) {
  beep("score");
  if (scoredBy === 1) score1 += 1;
  else score2 += 1;
  if ((score1 >= 11 || score2 >= 11) && Math.abs(score1 - score2) >= 2) {
    winner = score1 > score2 ? 1 : 2;
    state = "over";
    return;
  }
  resetPoint(scoredBy === 1 ? 2 : 1);
}

function keyMove(up: string, down: string) {
  const u = keys.has(up);
  const d = keys.has(down);
  return u === d ? 0 : u ? -1 : 1;
}

function updatePaddles(dt: number) {
  if (proofAssist) {
    const wobble = Math.sin(performance.now() / 220) * 28;
    const p1Target = clamp(ball.y + wobble, 55, 665);
    const p2Target = clamp(ball.y - wobble, 55, 665);
    p1.vy = clamp((p1Target - p1.y) / dt, -HUMAN_SPEED, HUMAN_SPEED);
    p2.vy = clamp((p2Target - p2.y) / dt, -HUMAN_SPEED, HUMAN_SPEED);
    p1.y = clamp(p1.y + p1.vy * dt, 55, 665);
    p2.y = clamp(p2.y + p2.vy * dt, 55, 665);
    return;
  }
  const leftMove = mode === "SOLO"
    ? keyMove("KeyW", "KeyS") || keyMove("ArrowUp", "ArrowDown")
    : keyMove("KeyW", "KeyS");
  p1.vy = leftMove * HUMAN_SPEED;
  p1.y = clamp(p1.y + p1.vy * dt, 55, 665);

  if (mode === "VERSUS") {
    const rightMove = keyMove("ArrowUp", "ArrowDown");
    p2.vy = rightMove * HUMAN_SPEED;
  } else {
    aiDelay.push(ball.y);
    const lagSteps = Math.max(1, Math.round(0.12 / dt));
    const targetY = ball.vx > 0 ? (aiDelay.shift() ?? ball.y) : 360;
    if (aiDelay.length > lagSteps) aiDelay = aiDelay.slice(-lagSteps);
    const diff = targetY - p2.y;
    p2.vy = Math.abs(diff) < 10 ? 0 : Math.sign(diff) * AI_SPEED;
  }
  p2.y = clamp(p2.y + p2.vy * dt, 55, 665);
}

function applySpin(dt: number) {
  if (ball.vx === 0 && ball.vy === 0) return;
  const speed = Math.hypot(ball.vx, ball.vy);
  const nx = -ball.vy / speed;
  const ny = ball.vx / speed;
  ball.vx += nx * ball.spin * dt;
  ball.vy += ny * ball.spin * dt;
  const adjusted = Math.hypot(ball.vx, ball.vy);
  ball.vx = (ball.vx / adjusted) * ball.speed;
  ball.vy = (ball.vy / adjusted) * ball.speed;
  ball.spin *= Math.pow(0.5, dt / 0.8);
}

function paddleRect(p: Paddle): Rect {
  return { x: p.x, y: p.y - PADDLE_H / 2, w: PADDLE_W, h: PADDLE_H };
}

function circleRectOverlap(r: Rect) {
  const cx = clamp(ball.x, r.x, r.x + r.w);
  const cy = clamp(ball.y, r.y, r.y + r.h);
  const dx = ball.x - cx;
  const dy = ball.y - cy;
  return dx * dx + dy * dy <= BALL_R * BALL_R;
}

function resolveBlock(r: Rect) {
  if (!circleRectOverlap(r)) return false;
  const left = Math.abs(ball.x - r.x);
  const right = Math.abs(ball.x - (r.x + r.w));
  const top = Math.abs(ball.y - r.y);
  const bottom = Math.abs(ball.y - (r.y + r.h));
  const min = Math.min(left, right, top, bottom);
  if (min === left) {
    ball.x = r.x - BALL_R;
    ball.vx = -Math.abs(ball.vx);
  } else if (min === right) {
    ball.x = r.x + r.w + BALL_R;
    ball.vx = Math.abs(ball.vx);
  } else if (min === top) {
    ball.y = r.y - BALL_R;
    ball.vy = -Math.abs(ball.vy);
  } else {
    ball.y = r.y + r.h + BALL_R;
    ball.vy = Math.abs(ball.vy);
  }
  beep("wall");
  return true;
}

function resolvePaddle(p: Paddle, side: 1 | 2) {
  if (!circleRectOverlap(paddleRect(p))) return;
  if ((side === 1 && ball.vx >= 0) || (side === 2 && ball.vx <= 0)) return;
  const offset = clamp((ball.y - p.y) / 55, -1, 1);
  const theta = offset * 55 * Math.PI / 180;
  ball.speed = Math.min(ball.speed * 1.04, SPEED_CAP);
  const dir = side === 1 ? 1 : -1;
  ball.vx = dir * ball.speed * Math.cos(theta);
  ball.vy = ball.speed * Math.sin(theta);
  ball.x = side === 1 ? p.x + PADDLE_W + BALL_R : p.x - BALL_R;
  ball.spin = clamp(ball.spin + p.vy * 0.85, -900, 900);
  beep("hit");
}

function updateBall(dt: number) {
  ball.trail.unshift({ x: ball.x, y: ball.y, age: 0 });
  for (const t of ball.trail) t.age += dt;
  ball.trail = ball.trail.filter((t) => t.age <= 0.15);
  applySpin(dt);
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  if (ball.y - BALL_R < 0) {
    ball.y = BALL_R;
    ball.vy = Math.abs(ball.vy);
    beep("wall");
  } else if (ball.y + BALL_R > H) {
    ball.y = H - BALL_R;
    ball.vy = -Math.abs(ball.vy);
    beep("wall");
  }
  resolvePaddle(p1, 1);
  resolvePaddle(p2, 2);
  for (const o of obstacles) resolveBlock(o);
  if (ball.x < 0) point(2);
  if (ball.x > W) point(1);
}

function tick(dt: number) {
  if (state !== "match" && state !== "countdown") return;
  updatePaddles(dt);
  if (state === "countdown") {
    countdown -= dt;
    if (countdown <= 0) {
      randServeAngle(receiver);
      state = "match";
    }
    return;
  }
  updateBall(dt);
}

function roundRect(x: number, y: number, w: number, h: number, r: number, color: string, glow = 0) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = glow;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

function text(txt: string, x: number, y: number, size: number, color = palette.text, align: CanvasTextAlign = "center", weight = 700) {
  ctx.save();
  font(size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(txt, x, y);
  ctx.restore();
}

function drawNet(alpha = 1) {
  ctx.save();
  ctx.strokeStyle = palette.net;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 4;
  ctx.setLineDash([16, 14]);
  ctx.beginPath();
  ctx.moveTo(640, 24);
  ctx.lineTo(640, 696);
  ctx.stroke();
  ctx.restore();
}

function drawField(dim = 1) {
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, W, H);
  drawNet(0.75 * dim);
  roundRect(48, p1.y - 55, 16, 110, 8, palette.p1, 22 * dim);
  roundRect(1216, p2.y - 55, 16, 110, 8, palette.p2, 22 * dim);
  for (const o of obstacles) roundRect(o.x, o.y, o.w, o.h, 7, palette.obs, 24 * dim);
}

function drawTrail() {
  if (ball.trail.length < 2) return;
  ctx.save();
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";
  for (let i = ball.trail.length - 1; i > 0; i--) {
    const a = ball.trail[i];
    const b = ball.trail[i - 1];
    const life = 1 - a.age / 0.15;
    ctx.strokeStyle = `rgba(242,245,247,${0.48 * life})`;
    ctx.lineWidth = 3 + 18 * life;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBall() {
  drawTrail();
  ctx.save();
  ctx.fillStyle = palette.ball;
  ctx.shadowColor = palette.ball;
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHud() {
  text(mode, 32, 39, 16, "#66728a", "left", 500);
  text(String(score1).padStart(2, "0"), 520, 83, 76);
  text(String(score2).padStart(2, "0"), 760, 83, 76);
}

function drawMenu() {
  drawField(0.25);
  ctx.globalAlpha = 0.35;
  roundRect(ball.x - 7, ball.y - 7, 14, 14, 7, palette.ball, 12);
  ctx.globalAlpha = 1;
  text("CAROM", 640, 232, 132, palette.p1);
  text("N E O N   P A D D L E   D U E L", 640, 342, 23, palette.dim, "center", 500);
  menuItems.forEach((item, i) => {
    const y = 435 + i * 56;
    const active = i === selected;
    text(item.split("").join(" "), 640, y, 31, active ? palette.text : palette.dim, "center", 500);
    if (active) {
      text("▸", 535, y, 27, palette.p1);
      text("◂", 734, y, 27, palette.p1);
    }
  });
  text("▲  ▼   M O V E        E N T E R   S E L E C T", 640, 678, 15, "#59657a", "center", 400);
}

function drawHowTo() {
  drawField(0.2);
  text("HOW TO PLAY", 640, 118, 54, palette.p1);
  const lines = [
    "W / S moves player one.  Arrow keys move player two in versus.",
    "In solo, use W / S or arrows and beat the right-side AI.",
    "Swipe the paddle while striking to add spin and curve the ball.",
    "Bank shots around the amber obstacles. First to 11, win by 2.",
    "P or Esc pauses. Esc returns to the menu.",
  ];
  lines.forEach((line, i) => text(line, 640, 230 + i * 54, 25, i === 2 ? palette.obs : palette.text, "center", 500));
  text("E N T E R   B A C K", 640, 622, 20, palette.dim, "center", 500);
}

function drawPause() {
  drawMatch(true);
  panel(640, 360, 470, 340);
  text("PAUSED", 640, 245, 43, palette.p1);
  ["RESUME", "RESTART", "QUIT TO MENU"].forEach((item, i) => {
    const y = 330 + i * 54;
    text(item.split("").join(" "), 640, y, 28, i === pauseSelected ? palette.text : palette.dim, "center", 500);
    if (i === pauseSelected) {
      text("▸", 450, y, 24, palette.p1);
      text("◂", 830, y, 24, palette.p1);
    }
  });
}

function panel(cx: number, cy: number, w: number, h: number) {
  ctx.save();
  ctx.fillStyle = "rgba(6,8,13,0.62)";
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  roundRect(cx - w / 2, cy - h / 2, w, h, 16, palette.panel, 0);
  ctx.strokeStyle = "#263247";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 16);
  ctx.stroke();
}

function drawOver() {
  drawField(0.22);
  panel(640, 360, 560, 458);
  text("M A T C H   O V E R", 640, 201, 18, palette.dim, "center", 500);
  text(`PLAYER ${winner === 1 ? "ONE" : "TWO"}`, 640, 257, 52, palette.p1);
  text("WINS", 640, 316, 52, palette.p1);
  text(`${String(score1).padStart(2, " ")}   -   ${String(score2).padStart(2, " ")}`, 640, 387, 43, palette.text, "center", 500);
  ["PLAY AGAIN", "MENU"].forEach((item, i) => {
    const y = 469 + i * 56;
    text(item.split("").join(" "), 640, y, 31, i === overSelected ? palette.text : palette.dim, "center", 500);
    if (i === overSelected) {
      text("▸", 451, y, 24, palette.p1);
      text("◂", 818, y, 24, palette.p1);
    }
  });
}

function drawMatch(frozen = false) {
  drawField(frozen ? 0.35 : 1);
  drawHud();
  drawBall();
  if (state === "countdown" && !frozen) {
    text(String(Math.ceil(countdown)), 640, 360, 86, palette.text);
  }
}

function render() {
  ctx.clearRect(0, 0, W, H);
  if (state === "title") drawMenu();
  else if (state === "howto") drawHowTo();
  else if (state === "paused") drawPause();
  else if (state === "over") drawOver();
  else drawMatch();
}

function interact() {
  audio ??= new AudioContext();
  if (audio.state === "suspended") void audio.resume();
}

function beep(kind: "hit" | "wall" | "score") {
  if (muted || !audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  const now = audio.currentTime;
  osc.type = "square";
  osc.frequency.value = kind === "hit" ? 420 : kind === "wall" ? 260 : 120;
  gain.gain.setValueAtTime(0.045, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + (kind === "score" ? 0.22 : 0.07));
  osc.connect(gain).connect(audio.destination);
  osc.start(now);
  osc.stop(now + 0.24);
}

function moveSelection(delta: number) {
  if (state === "title") selected = (selected + delta + menuItems.length) % menuItems.length;
  else if (state === "paused") pauseSelected = (pauseSelected + delta + 3) % 3;
  else if (state === "over") overSelected = (overSelected + delta + 2) % 2;
}

function confirm() {
  if (state === "title") {
    if (selected === 0) startMatch("SOLO");
    else if (selected === 1) startMatch("VERSUS");
    else state = "howto";
  } else if (state === "howto") {
    state = "title";
  } else if (state === "paused") {
    if (pauseSelected === 0) state = "match";
    else if (pauseSelected === 1) startMatch(mode);
    else state = "title";
  } else if (state === "over") {
    if (overSelected === 0) startMatch(mode);
    else state = "title";
  }
}

window.addEventListener("keydown", (e) => {
  interact();
  keys.add(e.code);
  if (["ArrowUp", "ArrowDown", "Space"].includes(e.code)) e.preventDefault();
  if (e.code === "KeyM") muted = !muted;
  if (state === "match" || state === "countdown") {
    if (e.code === "Escape" || e.code === "KeyP") {
      state = "paused";
      pauseSelected = 0;
    }
    return;
  }
  if (e.code === "ArrowUp" || e.code === "KeyW") moveSelection(-1);
  else if (e.code === "ArrowDown" || e.code === "KeyS") moveSelection(1);
  else if (e.code === "Enter" || e.code === "Space") confirm();
  else if (e.code === "Escape") state = state === "title" ? "title" : "title";
});

window.addEventListener("keyup", (e) => keys.delete(e.code));

function loop(now: number) {
  accumulator += Math.min(0.05, (now - last) / 1000);
  last = now;
  while (accumulator >= DT) {
    tick(DT);
    accumulator -= DT;
  }
  render();
  requestAnimationFrame(loop);
}

declare global {
  interface Window {
    __CAROM_DEBUG__?: {
      start(mode: Mode): void;
      over(p1Score?: number, p2Score?: number): void;
      rally(): void;
      state(): State;
    };
  }
}

window.__CAROM_DEBUG__ = {
  start(nextMode: Mode) {
    startMatch(nextMode);
  },
  over(p1Score = 11, p2Score = 7) {
    score1 = p1Score;
    score2 = p2Score;
    winner = score1 > score2 ? 1 : 2;
    state = "over";
  },
  rally() {
    startMatch("SOLO");
    proofAssist = true;
    state = "match";
    score1 = 7;
    score2 = 5;
    p1.y = 300;
    p2.y = 420;
    ball = {
      x: 710,
      y: 330,
      vx: 720,
      vy: -185,
      speed: 743,
      spin: 560,
      trail: [
        { x: 690, y: 342, age: 0.025 },
        { x: 670, y: 360, age: 0.055 },
        { x: 650, y: 386, age: 0.09 },
        { x: 635, y: 420, age: 0.13 },
      ],
    };
  },
  state() {
    return state;
  },
};

render();
requestAnimationFrame(loop);
