const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

// Viewport state (CSS pixels)
const viewport = {
  width: 0,
  height: 0,
  dpr: 1,
};

const MAX_DPR = 2;

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

  viewport.width = width;
  viewport.height = height;
  viewport.dpr = dpr;

  const bufferWidth = Math.round(width * dpr);
  const bufferHeight = Math.round(height * dpr);

  if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
    canvas.width = bufferWidth;
    canvas.height = bufferHeight;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// Keep canvas synced with viewport / container changes
if (typeof ResizeObserver !== 'undefined') {
  const resizeObserver = new ResizeObserver(resizeCanvas);
  resizeObserver.observe(canvas);
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Fixed-timestep simulation config
const FIXED_HZ = 60;
const FIXED_DT = 1 / FIXED_HZ;
const MAX_FRAME_DT = 0.25; // Prevents spiral of death after long pauses

// Example simulation state (with previous value for render interpolation)
const state = {
  ticks: 0,
  simTime: 0,
  prevAngle: 0,
  angle: 0,
  fps: 0,
};

function update(dt) {
  state.prevAngle = state.angle;
  state.angle += dt * 1.25; // radians per second
  state.simTime += dt;
  state.ticks += 1;
}

function render(alpha) {
  const { width, height, dpr } = viewport;

  // Clear background
  ctx.fillStyle = '#0e1014';
  ctx.fillRect(0, 0, width, height);

  // Subtle center crosshair
  const cx = width * 0.5;
  const cy = height * 0.5;
  const radius = Math.min(width, height) * 0.18;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - radius * 1.4, cy);
  ctx.lineTo(cx + radius * 1.4, cy);
  ctx.moveTo(cx, cy - radius * 1.4);
  ctx.lineTo(cx, cy + radius * 1.4);
  ctx.stroke();

  // Reference circle
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Interpolated angle between previous and current fixed tick
  const angle = state.prevAngle + (state.angle - state.prevAngle) * alpha;
  const dotX = cx + Math.cos(angle) * radius;
  const dotY = cy + Math.sin(angle) * radius;

  ctx.fillStyle = '#6ee7b7';
  ctx.beginPath();
  ctx.arc(dotX, dotY, 6, 0, Math.PI * 2);
  ctx.fill();

  // Compact loop diagnostics
  ctx.fillStyle = 'rgba(230, 233, 239, 0.72)';
  ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `${width}x${height} @${dpr}x  |  ${state.fps.toFixed(0)} FPS  |  ${FIXED_HZ} Hz tick #${state.ticks}`,
    16,
    16
  );
}

// Game loop state
let rafId = null;
let lastTime = 0;
let accumulator = 0;
let fpsFrames = 0;
let fpsElapsed = 0;

function frame(now) {
  const rawDt = (now - lastTime) / 1000;
  lastTime = now;

  const frameDt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DT);
  accumulator += frameDt;

  // FPS sampling (smoothed once every 0.25s)
  fpsFrames += 1;
  fpsElapsed += rawDt;
  if (fpsElapsed >= 0.25) {
    state.fps = fpsFrames / fpsElapsed;
    fpsFrames = 0;
    fpsElapsed = 0;
  }

  while (accumulator >= FIXED_DT) {
    update(FIXED_DT);
    accumulator -= FIXED_DT;
  }

  const alpha = accumulator / FIXED_DT;
  render(alpha);

  rafId = requestAnimationFrame(frame);
}

function startLoop() {
  if (rafId !== null) return;
  lastTime = performance.now();
  rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  if (rafId === null) return;
  cancelAnimationFrame(rafId);
  rafId = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopLoop();
  } else {
    accumulator = 0;
    fpsFrames = 0;
    fpsElapsed = 0;
    startLoop();
  }
});

startLoop();
