const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

// Viewport state (CSS pixels)
const viewport = {
  width: 0,
  height: 0,
  dpr: 1,
};

const MAX_DPR = 2;

// Offscreen kiln chamber cache (rebuilt only on resize/DPR change)
const kilnCache = document.createElement('canvas');
const kilnCtx = kilnCache.getContext('2d');
let kilnCacheWidth = 0;
let kilnCacheHeight = 0;
let kilnCacheDpr = 0;

function createRng(seed) {
  let s = seed >>> 0;
  return function next() {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getKilnFrameMetrics(width, height) {
  const sideWall = clamp(Math.floor(width * 0.068), 22, 86);
  const topWall = clamp(Math.floor(height * 0.11), 36, 94);
  const shelfHeight = clamp(Math.floor(height * 0.105), 42, 82);
  const shelfY = height - shelfHeight;
  const archSpan = width - sideWall * 2;
  const archRise = clamp(Math.floor(Math.min(height * 0.13, archSpan * 0.14)), 28, 96);
  const coilTop = topWall + archRise * 0.65;
  const coilBottom = shelfY - 18;

  return {
    sideWall,
    topWall,
    shelfHeight,
    shelfY,
    archSpan,
    archRise,
    coilTop,
    coilBottom,
  };
}

function drawBrickTexture(
  targetCtx,
  x,
  y,
  w,
  h,
  baseRgb,
  rng,
  { radius = 3, highlight = 0.14, shadow = 0.24, speckles = 10 } = {}
) {
  const [r, g, b] = baseRgb;

  // Base ceramic firebrick fill
  targetCtx.beginPath();
  targetCtx.roundRect(x, y, w, h, radius);
  targetCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  targetCtx.fill();

  // Subtle kiln-flash vertical shading across the brick face
  const faceGrad = targetCtx.createLinearGradient(x, y, x, y + h);
  faceGrad.addColorStop(0, `rgba(255, 224, 185, ${highlight})`);
  faceGrad.addColorStop(0.52, 'rgba(0, 0, 0, 0)');
  faceGrad.addColorStop(1, `rgba(20, 10, 6, ${shadow})`);
  targetCtx.fillStyle = faceGrad;
  targetCtx.fill();

  // Soft scorch / ash flash patch on select bricks
  if (rng() > 0.64) {
    const sx = x + w * (0.2 + rng() * 0.6);
    const sy = y + h * (0.2 + rng() * 0.6);
    const sr = Math.max(w, h) * (0.28 + rng() * 0.34);
    const scorch = targetCtx.createRadialGradient(sx, sy, 0, sx, sy, sr);
    const isLightFlash = rng() > 0.55;
    scorch.addColorStop(
      0,
      isLightFlash ? 'rgba(220, 152, 92, 0.14)' : 'rgba(24, 11, 7, 0.22)'
    );
    scorch.addColorStop(1, 'rgba(0, 0, 0, 0)');
    targetCtx.fillStyle = scorch;
    targetCtx.fill();
  }

  // Fine grog speckles (cream silica & dark iron-oxide flecks)
  for (let i = 0; i < speckles; i += 1) {
    const px = x + 3 + rng() * Math.max(1, w - 6);
    const py = y + 3 + rng() * Math.max(1, h - 6);
    const pr = 0.6 + rng() * 1.15;
    const isLight = rng() > 0.48;
    targetCtx.fillStyle = isLight
      ? `rgba(245, 208, 166, ${(0.08 + rng() * 0.14).toFixed(3)})`
      : `rgba(28, 14, 9, ${(0.12 + rng() * 0.18).toFixed(3)})`;
    targetCtx.fillRect(px, py, pr, pr);
  }

  // Occasional subtle hairline firing crack
  if (rng() > 0.84 && w > 28 && h > 16) {
    const cx0 = x + w * (0.18 + rng() * 0.64);
    const cy0 = y + (rng() > 0.5 ? 2 : h - 2);
    const dir = cy0 < y + h * 0.5 ? 1 : -1;
    targetCtx.beginPath();
    targetCtx.moveTo(cx0, cy0);
    targetCtx.lineTo(cx0 + (rng() - 0.5) * 9, cy0 + dir * (h * 0.35));
    targetCtx.lineTo(cx0 + (rng() - 0.5) * 14, cy0 + dir * (h * 0.65));
    targetCtx.strokeStyle = 'rgba(22, 11, 7, 0.34)';
    targetCtx.lineWidth = 0.8;
    targetCtx.stroke();
  }

  // Crisp top/left rim bevel highlight & bottom/right edge shade
  targetCtx.beginPath();
  targetCtx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, radius);
  targetCtx.strokeStyle = 'rgba(255, 210, 165, 0.09)';
  targetCtx.lineWidth = 1;
  targetCtx.stroke();
}

function pickBrickRgb(palette, rng, jitter = 12) {
  const base = palette[Math.floor(rng() * palette.length)];
  const delta = Math.round((rng() - 0.5) * 2 * jitter);
  return [
    clamp(base[0] + delta, 18, 225),
    clamp(base[1] + Math.round(delta * 0.78), 12, 185),
    clamp(base[2] + Math.round(delta * 0.62), 8, 155),
  ];
}

function buildKilnChamberCache() {
  const { width, height, dpr } = viewport;
  if (width <= 0 || height <= 0) return;

  if (
    kilnCacheWidth === width &&
    kilnCacheHeight === height &&
    kilnCacheDpr === dpr
  ) {
    return;
  }

  kilnCacheWidth = width;
  kilnCacheHeight = height;
  kilnCacheDpr = dpr;

  kilnCache.width = Math.round(width * dpr);
  kilnCache.height = Math.round(height * dpr);
  kilnCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const rng = createRng(0xc1a7b1c);
  const m = getKilnFrameMetrics(width, height);

  // Back wall palette: warm insulating refractory firebricks
  const backPalette = [
    [104, 58, 37],
    [118, 66, 42],
    [92, 50, 32],
    [126, 74, 46],
    [84, 45, 29],
    [112, 62, 38],
  ];

  // Outer arch / side pilaster palette: deeper soot-seasoned firebricks
  const framePalette = [
    [66, 36, 24],
    [58, 31, 21],
    [76, 42, 28],
    [50, 27, 18],
    [70, 39, 25],
  ];

  // 1. Mortar base for back wall
  kilnCtx.fillStyle = '#25150f';
  kilnCtx.fillRect(0, 0, width, height);

  // 2. Running-bond ceramic firebrick back wall
  const brickW = clamp(Math.round(width * 0.072), 54, 94);
  const brickH = clamp(Math.round(brickW * 0.4), 22, 38);
  const mortar = 3;
  const rows = Math.ceil(m.shelfY / (brickH + mortar)) + 1;

  for (let row = 0; row < rows; row += 1) {
    const y = row * (brickH + mortar);
    const stagger = row % 2 === 1 ? (brickW + mortar) * 0.5 : 0;
    const cols = Math.ceil((width + brickW) / (brickW + mortar)) + 1;

    for (let col = -1; col < cols; col += 1) {
      const x = col * (brickW + mortar) + stagger;
      const wJitter = (rng() - 0.5) * 4;
      const rgb = pickBrickRgb(backPalette, rng, 11);
      drawBrickTexture(kilnCtx, x, y, brickW + wJitter, brickH, rgb, rng, {
        radius: 2.5,
        highlight: 0.13,
        shadow: 0.25,
        speckles: 9,
      });
    }
  }

  // Subtle vertical soot darkening near corners & upper vault shadow
  const backShade = kilnCtx.createRadialGradient(
    width * 0.5,
    height * 0.52,
    Math.min(width, height) * 0.12,
    width * 0.5,
    height * 0.48,
    Math.max(width, height) * 0.78
  );
  backShade.addColorStop(0, 'rgba(255, 170, 92, 0.13)');
  backShade.addColorStop(0.55, 'rgba(28, 15, 9, 0.2)');
  backShade.addColorStop(1, 'rgba(12, 6, 4, 0.72)');
  kilnCtx.fillStyle = backShade;
  kilnCtx.fillRect(0, 0, width, m.shelfY + 2);

  // Faint horizontal courses of warm ash haze along lower back wall
  const lowerWarmth = kilnCtx.createLinearGradient(0, m.shelfY - height * 0.28, 0, m.shelfY);
  lowerWarmth.addColorStop(0, 'rgba(255, 140, 56, 0)');
  lowerWarmth.addColorStop(1, 'rgba(255, 132, 48, 0.18)');
  kilnCtx.fillStyle = lowerWarmth;
  kilnCtx.fillRect(0, m.shelfY - height * 0.28, width, height * 0.28);

  // 3. Vaulted interior arch cutout path (outer framing masonry sits outside)
  const archPath = new Path2D();
  archPath.moveTo(0, 0);
  archPath.lineTo(width, 0);
  archPath.lineTo(width, m.shelfY);
  archPath.lineTo(width - m.sideWall, m.shelfY);
  archPath.lineTo(width - m.sideWall, m.topWall + m.archRise);
  archPath.quadraticCurveTo(
    width * 0.5,
    m.topWall - m.archRise * 0.58,
    m.sideWall,
    m.topWall + m.archRise
  );
  archPath.lineTo(m.sideWall, m.shelfY);
  archPath.lineTo(0, m.shelfY);
  archPath.closePath();

  // Cast soft drop shadow from outer arch onto recessed back wall
  kilnCtx.save();
  kilnCtx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  kilnCtx.shadowBlur = 28;
  kilnCtx.fillStyle = '#180e0a';
  kilnCtx.fill(archPath);
  kilnCtx.restore();

  // Fill framing masonry clipped to outer arch
  kilnCtx.save();
  kilnCtx.clip(archPath);
  kilnCtx.fillStyle = '#180e0a';
  kilnCtx.fillRect(0, 0, width, m.shelfY);

  const fBrickW = clamp(Math.round(width * 0.06), 44, 78);
  const fBrickH = clamp(Math.round(fBrickW * 0.44), 20, 34);
  const fRows = Math.ceil(m.shelfY / (fBrickH + mortar)) + 1;
  for (let row = 0; row < fRows; row += 1) {
    const y = row * (fBrickH + mortar);
    const stagger = row % 2 === 1 ? (fBrickW + mortar) * 0.5 : 0;
    const fCols = Math.ceil((width + fBrickW) / (fBrickW + mortar)) + 1;
    for (let col = -1; col < fCols; col += 1) {
      const x = col * (fBrickW + mortar) + stagger;
      const rgb = pickBrickRgb(framePalette, rng, 9);
      drawBrickTexture(kilnCtx, x, y, fBrickW, fBrickH, rgb, rng, {
        radius: 2,
        highlight: 0.1,
        shadow: 0.3,
        speckles: 6,
      });
    }
  }
  kilnCtx.restore();

  // 4. Wedge-shaped firebrick arch voussoirs curving over the chamber
  const numVoussoirs = clamp(Math.round(width / 54), 11, 21);
  const archThickness = clamp(Math.round(Math.min(width, height) * 0.052), 24, 42);
  const p0 = { x: m.sideWall, y: m.topWall + m.archRise };
  const p1 = { x: width * 0.5, y: m.topWall - m.archRise * 0.58 };
  const p2 = { x: width - m.sideWall, y: m.topWall + m.archRise };

  function quadPoint(t) {
    const u = 1 - t;
    return {
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    };
  }

  function quadNormal(t) {
    const dx = 2 * (1 - t) * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
    const dy = 2 * (1 - t) * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
    const len = Math.hypot(dx, dy) || 1;
    // Outward normal pointing upward into the arch wall
    return { x: dy / len, y: -dx / len };
  }

  for (let i = 0; i < numVoussoirs; i += 1) {
    const isKeystone = i === Math.floor(numVoussoirs / 2);
    const t0 = i / numVoussoirs + 0.004;
    const t1 = (i + 1) / numVoussoirs - 0.004;
    const extra = isKeystone ? 7 : 0;

    const a0 = quadPoint(t0);
    const a1 = quadPoint(t1);
    const n0 = quadNormal(t0);
    const n1 = quadNormal(t1);

    const b0 = { x: a0.x + n0.x * (archThickness + extra), y: a0.y + n0.y * (archThickness + extra) };
    const b1 = { x: a1.x + n1.x * (archThickness + extra), y: a1.y + n1.y * (archThickness + extra) };

    const rgb = pickBrickRgb(isKeystone ? [[136, 78, 48]] : backPalette, rng, 9);
    kilnCtx.beginPath();
    kilnCtx.moveTo(a0.x, a0.y);
    kilnCtx.lineTo(a1.x, a1.y);
    kilnCtx.lineTo(b1.x, b1.y);
    kilnCtx.lineTo(b0.x, b0.y);
    kilnCtx.closePath();

    kilnCtx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    kilnCtx.fill();

    // Inner rim highlight facing the glowing kiln chamber
    kilnCtx.beginPath();
    kilnCtx.moveTo(a0.x, a0.y);
    kilnCtx.lineTo(a1.x, a1.y);
    kilnCtx.strokeStyle = 'rgba(255, 198, 132, 0.32)';
    kilnCtx.lineWidth = 1.5;
    kilnCtx.stroke();

    kilnCtx.strokeStyle = 'rgba(20, 10, 6, 0.55)';
    kilnCtx.lineWidth = 1.25;
    kilnCtx.beginPath();
    kilnCtx.moveTo(a0.x, a0.y);
    kilnCtx.lineTo(b0.x, b0.y);
    kilnCtx.lineTo(b1.x, b1.y);
    kilnCtx.lineTo(a1.x, a1.y);
    kilnCtx.stroke();
  }

  // 5. Recessed heating coil channels along left & right pilasters
  const coilW = clamp(Math.floor(m.sideWall * 0.24), 6, 16);
  const coilH = Math.max(40, m.coilBottom - m.coilTop);
  for (const side of ['left', 'right']) {
    const cx =
      side === 'left'
        ? m.sideWall - coilW * 0.55
        : width - m.sideWall - coilW * 0.45;
    kilnCtx.beginPath();
    kilnCtx.roundRect(cx, m.coilTop, coilW, coilH, 4);
    kilnCtx.fillStyle = '#1b0b06';
    kilnCtx.fill();
    kilnCtx.strokeStyle = 'rgba(255, 164, 88, 0.18)';
    kilnCtx.lineWidth = 1;
    kilnCtx.stroke();
  }

  // 6. Lower refractory ceramic hearth / kiln shelf slab
  const shelfGrad = kilnCtx.createLinearGradient(0, m.shelfY, 0, height);
  shelfGrad.addColorStop(0, '#5a3525');
  shelfGrad.addColorStop(0.16, '#41251a');
  shelfGrad.addColorStop(0.55, '#2b1811');
  shelfGrad.addColorStop(1, '#190e0a');
  kilnCtx.fillStyle = shelfGrad;
  kilnCtx.fillRect(0, m.shelfY, width, m.shelfHeight);

  // Subtle kiln shelf tile joints & beveled top edge
  const slabBevel = kilnCtx.createLinearGradient(0, m.shelfY, 0, m.shelfY + 7);
  slabBevel.addColorStop(0, 'rgba(255, 198, 134, 0.42)');
  slabBevel.addColorStop(1, 'rgba(255, 198, 134, 0)');
  kilnCtx.fillStyle = slabBevel;
  kilnCtx.fillRect(0, m.shelfY, width, 7);

  kilnCtx.strokeStyle = 'rgba(255, 214, 165, 0.18)';
  kilnCtx.lineWidth = 1;
  kilnCtx.beginPath();
  kilnCtx.moveTo(0, m.shelfY + 0.5);
  kilnCtx.lineTo(width, m.shelfY + 0.5);
  kilnCtx.stroke();

  // Hearth slab seam divisions & speckles
  const numSlabs = clamp(Math.round(width / 210), 2, 6);
  const slabW = width / numSlabs;
  kilnCtx.strokeStyle = 'rgba(14, 7, 5, 0.55)';
  kilnCtx.lineWidth = 2;
  for (let i = 1; i < numSlabs; i += 1) {
    const sx = Math.round(i * slabW);
    kilnCtx.beginPath();
    kilnCtx.moveTo(sx, m.shelfY);
    kilnCtx.lineTo(sx, height);
    kilnCtx.stroke();
  }

  for (let i = 0; i < Math.floor(width * 0.18); i += 1) {
    const px = rng() * width;
    const py = m.shelfY + 3 + rng() * (m.shelfHeight - 6);
    kilnCtx.fillStyle =
      rng() > 0.5 ? 'rgba(255, 212, 168, 0.08)' : 'rgba(18, 9, 6, 0.2)';
    kilnCtx.fillRect(px, py, 1.5, 1.5);
  }

  // Soft outer rim vignette framing the entire single-screen viewport
  const edgeVig = kilnCtx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    Math.min(width, height) * 0.26,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.75
  );
  edgeVig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  edgeVig.addColorStop(1, 'rgba(10, 5, 3, 0.48)');
  kilnCtx.fillStyle = edgeVig;
  kilnCtx.fillRect(0, 0, width, height);
}

// Lightweight floating kiln embers / dust motes
const EMBER_COUNT = 22;
const embers = (() => {
  const rng = createRng(0xe3b45f);
  return Array.from({ length: EMBER_COUNT }, () => ({
    x: rng(),
    y: rng(),
    speedY: 0.018 + rng() * 0.032,
    swayAmp: 0.006 + rng() * 0.012,
    swayFreq: 0.7 + rng() * 1.1,
    phase: rng() * Math.PI * 2,
    size: 1 + rng() * 1.8,
    alpha: 0.22 + rng() * 0.4,
  }));
})();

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
  buildKilnChamberCache();
}

if (typeof ResizeObserver !== 'undefined') {
  const resizeObserver = new ResizeObserver(resizeCanvas);
  resizeObserver.observe(canvas);
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Core game states
const GameState = Object.freeze({
  TITLE: 'TITLE',
  LEVEL_1: 'LEVEL_1',
  LEVEL_2: 'LEVEL_2',
  WIN: 'WIN',
  LOSE: 'LOSE',
});

const STATE_CONFIG = Object.freeze({
  [GameState.TITLE]: {
    label: 'TITLE',
    accent: '#7ee7b8',
    glowRgb: '255, 146, 56',
    glowStrength: 0.9,
    orbitSpeed: 0.45,
    hint: 'Press Enter / Space or click to start',
  },
  [GameState.LEVEL_1]: {
    label: 'LEVEL 1',
    accent: '#7ee7b8',
    glowRgb: '255, 138, 48',
    glowStrength: 0.95,
    orbitSpeed: 1.25,
    hint: 'A/D or ←/→: Tilt  |  W/S or ↑/↓: Node  |  Drag node: Rotate',
  },
  [GameState.LEVEL_2]: {
    label: 'LEVEL 2',
    accent: '#7dd3fc',
    glowRgb: '255, 168, 60',
    glowStrength: 1.15,
    orbitSpeed: -2.6,
    hint: 'A/D or ←/→: Tilt  |  W/S or ↑/↓: Node  |  Drag node: Rotate',
  },
  [GameState.WIN]: {
    label: 'WIN',
    accent: '#fde047',
    glowRgb: '255, 206, 92',
    glowStrength: 1.2,
    orbitSpeed: 0.8,
    hint: 'Enter / Space / R or click to play again  |  Esc: Title',
  },
  [GameState.LOSE]: {
    label: 'LOSE',
    accent: '#fca5a5',
    glowRgb: '217, 75, 43',
    glowStrength: 0.65,
    orbitSpeed: 0,
    hint: 'R: Retry  |  Enter: Level 1  |  Esc: Title',
  },
});

// Inclinometer constants
const MAX_TILT_DEG = 45;
const MAX_TILT_RAD = (MAX_TILT_DEG * Math.PI) / 180;
const KEY_TILT_SPEED = (60 * Math.PI) / 180; // rad/s when holding A/D or Left/Right
const DRAG_LINEAR_SENSITIVITY = 0.0085; // rad per pixel when dragging near pivot
const DRAG_PIVOT_DEADZONE = 18; // px
const MIN_HIT_RADIUS_BONUS = 18; // px extra padding around beam handles

const LEVEL_NODES = Object.freeze({
  [GameState.LEVEL_1]: [
    { id: 'A', label: 'NODE A', offsetX: -0.22, offsetY: -0.02, initialDeg: 0 },
    { id: 'B', label: 'NODE B', offsetX: 0.22, offsetY: -0.02, initialDeg: 0 },
  ],
  [GameState.LEVEL_2]: [
    { id: 'A', label: 'NODE A', offsetX: -0.28, offsetY: -0.04, initialDeg: 0 },
    { id: 'B', label: 'NODE B', offsetX: 0, offsetY: -0.04, initialDeg: 0 },
    { id: 'C', label: 'NODE C', offsetX: 0.28, offsetY: -0.04, initialDeg: 0 },
  ],
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad) {
  return (rad * 180) / Math.PI;
}

function createNodesForState(gameState) {
  const defs = LEVEL_NODES[gameState] || [];
  return defs.map((def) => {
    const rad = clamp(degToRad(def.initialDeg || 0), -MAX_TILT_RAD, MAX_TILT_RAD);
    return {
      id: def.id,
      label: def.label,
      offsetX: def.offsetX,
      offsetY: def.offsetY,
      angle: rad,
      prevAngle: rad,
      targetAngle: rad,
    };
  });
}

// Fixed-timestep simulation config
const FIXED_HZ = 60;
const FIXED_DT = 1 / FIXED_HZ;
const MAX_FRAME_DT = 0.25; // Prevents spiral of death after long pauses

// Loop state (declared early so transitions can reset accumulator instantly)
let rafId = null;
let lastTime = 0;
let accumulator = 0;
let fpsFrames = 0;
let fpsElapsed = 0;

// Unified input controller (keyboard WASD/Arrows + mouse/touch drag)
const input = {
  keys: new Set(),
  tiltAxis: 0, // [-1, 1] unified horizontal/tilt input
  verticalAxis: 0, // [-1, 1] tracked for unified axis consumers
  source: 'idle', // 'idle' | 'keyboard' | 'drag'

  pointerX: -1,
  pointerY: -1,
  hoveredButtonId: null,
  hoveredNodeId: null,

  draggingNodeId: null,
  dragPointerId: null,
  dragMode: null, // 'rotate' | 'linear'
  dragLastX: 0,
  dragLastY: 0,
  dragLastPointerAngle: 0,
  dragAxisSample: 0,
};

// Game state & per-state simulation data
const state = {
  current: GameState.TITLE,
  lastPlayableLevel: GameState.LEVEL_1,
  resets: 0,
  ticks: 0,
  stateTime: 0,
  ambientTime: 0,
  prevAngle: 0,
  angle: 0,
  fps: 0,
  nodes: [],
  activeNodeIndex: 0,
};

function isPlayableState(s = state.current) {
  return s === GameState.LEVEL_1 || s === GameState.LEVEL_2;
}

function getActiveNode() {
  if (!state.nodes.length) return null;
  const idx = clamp(state.activeNodeIndex, 0, state.nodes.length - 1);
  return state.nodes[idx];
}

function getNodeById(id) {
  return state.nodes.find((node) => node.id === id) || null;
}

function selectNodeByIndex(index) {
  if (!state.nodes.length) return;
  const count = state.nodes.length;
  state.activeNodeIndex = ((index % count) + count) % count;
}

function selectNodeById(id) {
  const idx = state.nodes.findIndex((node) => node.id === id);
  if (idx !== -1) {
    state.activeNodeIndex = idx;
  }
}

function cycleActiveNode(delta) {
  if (state.nodes.length < 2) return;
  selectNodeByIndex(state.activeNodeIndex + delta);
}

function cancelDrag() {
  if (input.dragPointerId !== null && canvas.releasePointerCapture) {
    try {
      if (canvas.hasPointerCapture(input.dragPointerId)) {
        canvas.releasePointerCapture(input.dragPointerId);
      }
    } catch {
      // Ignore synthetic events without active pointer capture
    }
  }
  input.draggingNodeId = null;
  input.dragPointerId = null;
  input.dragMode = null;
  input.dragAxisSample = 0;
}

function syncKeyboardAxes() {
  const left = input.keys.has('a') || input.keys.has('arrowleft');
  const right = input.keys.has('d') || input.keys.has('arrowright');
  const up = input.keys.has('w') || input.keys.has('arrowup');
  const down = input.keys.has('s') || input.keys.has('arrowdown');

  const keyTilt = (right ? 1 : 0) - (left ? 1 : 0);
  input.verticalAxis = (up ? 1 : 0) - (down ? 1 : 0);

  if (input.draggingNodeId !== null) {
    input.source = 'drag';
    input.tiltAxis = input.dragAxisSample;
  } else if (keyTilt !== 0) {
    input.source = 'keyboard';
    input.tiltAxis = keyTilt;
  } else {
    input.source = 'idle';
    input.tiltAxis = 0;
  }
}

function resetSimulationValues() {
  state.ticks = 0;
  state.stateTime = 0;
  state.prevAngle = 0;
  state.angle = 0;
  state.nodes = createNodesForState(state.current);
  state.activeNodeIndex = 0;
  cancelDrag();
  syncKeyboardAxes();
  accumulator = 0;
  lastTime = performance.now();
}

function setState(nextState, { isReset = false } = {}) {
  if (!STATE_CONFIG[nextState]) return;

  if (nextState === GameState.LEVEL_1 || nextState === GameState.LEVEL_2) {
    state.lastPlayableLevel = nextState;
  }

  state.current = nextState;
  if (isReset) {
    state.resets += 1;
  }
  resetSimulationValues();
  updateCursor();
}

function resetCurrentLevel() {
  const target = isPlayableState()
    ? state.current
    : state.current === GameState.LOSE
      ? state.lastPlayableLevel
      : GameState.LEVEL_1;
  setState(target, { isReset: true });
}

function resetToTitle() {
  setState(GameState.TITLE, { isReset: true });
}

function startNewGame() {
  setState(GameState.LEVEL_1, { isReset: state.current !== GameState.TITLE });
}

// Compute screen-space geometry for a node (responsive to viewport resize)
function getNodeGeometry(node) {
  const { width, height } = viewport;
  const minDim = Math.min(width, height);
  const count = Math.max(1, state.nodes.length);
  const spread = count >= 3 ? Math.min(width * 0.88, 760) : Math.min(width * 0.72, 540);
  const maxRadius = (spread / (count * 2.25));
  const radius = clamp(Math.min(minDim * 0.16, maxRadius), 42, 92);

  const cx = width * 0.5 + node.offsetX * Math.min(width, 960);
  const cy = height * 0.5 + node.offsetY * height;

  return {
    cx,
    cy,
    radius,
    beamHalfLen: radius * 0.92,
    hitRadius: radius + MIN_HIT_RADIUS_BONUS,
  };
}

function findNodeAt(x, y) {
  if (!isPlayableState()) return null;

  let closest = null;
  let closestDist = Infinity;

  for (let i = state.nodes.length - 1; i >= 0; i -= 1) {
    const node = state.nodes[i];
    const geom = getNodeGeometry(node);
    const dx = x - geom.cx;
    const dy = y - geom.cy;
    const dist = Math.hypot(dx, dy);

    if (dist <= geom.hitRadius && dist < closestDist) {
      closest = node;
      closestDist = dist;
    }
  }

  return closest;
}

// Responsive button layout per state
function layoutRowButtons(items, centerY, { height = 38, gap = 12, minWidth = 112 } = {}) {
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const widths = items.map((item) => Math.max(minWidth, ctx.measureText(item.label).width + 32));
  const totalWidth = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, items.length - 1);
  let x = (viewport.width - totalWidth) * 0.5;

  return items.map((item, i) => {
    const w = widths[i];
    const button = {
      id: item.id,
      label: item.label,
      accent: item.accent,
      onClick: item.onClick,
      x,
      y: centerY - height * 0.5,
      w,
      h: height,
    };
    x += w + gap;
    return button;
  });
}

function getActiveButtons() {
  const { width, height } = viewport;
  const cy = height * 0.5;
  const compact = width < 520;
  const footerY = Math.min(height - 46, Math.max(cy + 140, height - 60));

  switch (state.current) {
    case GameState.TITLE:
      return layoutRowButtons(
        [
          {
            id: 'start',
            label: 'PLAY [ENTER]',
            accent: '#6ee7b7',
            onClick: startNewGame,
          },
        ],
        Math.min(height - 64, cy + 96),
        { height: 46, minWidth: 180 }
      );

    case GameState.LEVEL_1:
      return layoutRowButtons(
        [
          {
            id: 'reset',
            label: compact ? 'RESET' : 'RESET [R]',
            accent: '#e6e9ef',
            onClick: resetCurrentLevel,
          },
          {
            id: 'level2',
            label: compact ? 'LVL 2' : 'LEVEL 2 [N]',
            accent: '#38bdf8',
            onClick: () => setState(GameState.LEVEL_2),
          },
          {
            id: 'lose',
            label: compact ? 'LOSE' : 'LOSE [L]',
            accent: '#f87171',
            onClick: () => setState(GameState.LOSE),
          },
          {
            id: 'title',
            label: compact ? 'TITLE' : 'TITLE [ESC]',
            accent: '#94a3b8',
            onClick: resetToTitle,
          },
        ],
        footerY,
        { height: 36, gap: compact ? 8 : 12, minWidth: compact ? 74 : 118 }
      );

    case GameState.LEVEL_2:
      return layoutRowButtons(
        [
          {
            id: 'reset',
            label: compact ? 'RESET' : 'RESET [R]',
            accent: '#e6e9ef',
            onClick: resetCurrentLevel,
          },
          {
            id: 'win',
            label: compact ? 'WIN' : 'WIN [V]',
            accent: '#facc15',
            onClick: () => setState(GameState.WIN),
          },
          {
            id: 'lose',
            label: compact ? 'LOSE' : 'LOSE [L]',
            accent: '#f87171',
            onClick: () => setState(GameState.LOSE),
          },
          {
            id: 'title',
            label: compact ? 'TITLE' : 'TITLE [ESC]',
            accent: '#94a3b8',
            onClick: resetToTitle,
          },
        ],
        footerY,
        { height: 36, gap: compact ? 8 : 12, minWidth: compact ? 74 : 118 }
      );

    case GameState.WIN:
      return layoutRowButtons(
        [
          {
            id: 'play-again',
            label: 'PLAY AGAIN [R]',
            accent: '#facc15',
            onClick: startNewGame,
          },
          {
            id: 'title',
            label: 'TITLE [ESC]',
            accent: '#94a3b8',
            onClick: resetToTitle,
          },
        ],
        Math.min(height - 64, cy + 96),
        { height: 42, gap: 12, minWidth: compact ? 120 : 152 }
      );

    case GameState.LOSE:
      return layoutRowButtons(
        [
          {
            id: 'retry',
            label: `RETRY ${STATE_CONFIG[state.lastPlayableLevel].label} [R]`,
            accent: '#f87171',
            onClick: resetCurrentLevel,
          },
          {
            id: 'level1',
            label: 'LEVEL 1 [ENTER]',
            accent: '#6ee7b7',
            onClick: startNewGame,
          },
          {
            id: 'title',
            label: 'TITLE [ESC]',
            accent: '#94a3b8',
            onClick: resetToTitle,
          },
        ],
        Math.min(height - 64, cy + 96),
        { height: 40, gap: compact ? 8 : 12, minWidth: compact ? 96 : 140 }
      );

    default:
      return [];
  }
}

function findButtonAt(x, y) {
  const buttons = getActiveButtons();
  for (let i = buttons.length - 1; i >= 0; i -= 1) {
    const b = buttons[i];
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
      return b;
    }
  }
  return null;
}

function updateCursor() {
  if (input.draggingNodeId !== null) {
    input.hoveredButtonId = null;
    input.hoveredNodeId = input.draggingNodeId;
    canvas.style.cursor = 'grabbing';
    return;
  }

  const buttonHit = findButtonAt(input.pointerX, input.pointerY);
  input.hoveredButtonId = buttonHit ? buttonHit.id : null;
  if (buttonHit) {
    input.hoveredNodeId = null;
    canvas.style.cursor = 'pointer';
    return;
  }

  const nodeHit = findNodeAt(input.pointerX, input.pointerY);
  input.hoveredNodeId = nodeHit ? nodeHit.id : null;
  canvas.style.cursor = nodeHit ? 'grab' : 'default';
}

function getCanvasPointerCoords(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

// Mouse / touch / drag listeners
canvas.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  const pos = getCanvasPointerCoords(event);
  input.pointerX = pos.x;
  input.pointerY = pos.y;

  // Priority 1: Canvas UI buttons
  const buttonHit = findButtonAt(pos.x, pos.y);
  if (buttonHit) {
    buttonHit.onClick();
    return;
  }

  // Priority 2: Click anywhere on TITLE to start immediately
  if (state.current === GameState.TITLE) {
    startNewGame();
    return;
  }

  // Priority 3: Grab & drag inclinometer node
  const nodeHit = findNodeAt(pos.x, pos.y);
  if (nodeHit) {
    selectNodeById(nodeHit.id);
    const geom = getNodeGeometry(nodeHit);
    const dx = pos.x - geom.cx;
    const dy = pos.y - geom.cy;
    const dist = Math.hypot(dx, dy);

    input.draggingNodeId = nodeHit.id;
    input.dragPointerId = event.pointerId;
    input.dragMode = dist < DRAG_PIVOT_DEADZONE ? 'linear' : 'rotate';
    input.dragLastX = pos.x;
    input.dragLastY = pos.y;
    input.dragLastPointerAngle = Math.atan2(dy, dx);
    input.dragAxisSample = 0;

    if (canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic events
      }
    }

    syncKeyboardAxes();
    updateCursor();
  }
});

canvas.addEventListener('pointermove', (event) => {
  const pos = getCanvasPointerCoords(event);
  input.pointerX = pos.x;
  input.pointerY = pos.y;

  if (input.draggingNodeId !== null && event.pointerId === input.dragPointerId) {
    const node = getNodeById(input.draggingNodeId);
    if (!node) {
      cancelDrag();
      syncKeyboardAxes();
      updateCursor();
      return;
    }

    const geom = getNodeGeometry(node);
    const dx = pos.x - geom.cx;
    const dy = pos.y - geom.cy;
    const dist = Math.hypot(dx, dy);

    let deltaAngle = 0;

    // Seamlessly switch to angular drag once pointer leaves the pivot deadzone
    if (input.dragMode === 'linear' && dist >= DRAG_PIVOT_DEADZONE) {
      input.dragMode = 'rotate';
      input.dragLastPointerAngle = Math.atan2(dy, dx);
    }

    if (input.dragMode === 'rotate' && dist >= DRAG_PIVOT_DEADZONE * 0.6) {
      const pointerAngle = Math.atan2(dy, dx);
      deltaAngle = normalizeAngle(pointerAngle - input.dragLastPointerAngle);
      input.dragLastPointerAngle = pointerAngle;
    } else {
      deltaAngle = (pos.x - input.dragLastX) * DRAG_LINEAR_SENSITIVITY;
    }

    input.dragLastX = pos.x;
    input.dragLastY = pos.y;

    if (deltaAngle !== 0) {
      node.targetAngle = clamp(node.targetAngle + deltaAngle, -MAX_TILT_RAD, MAX_TILT_RAD);
      input.dragAxisSample = clamp(deltaAngle / degToRad(4), -1, 1);
    } else {
      input.dragAxisSample = 0;
    }

    syncKeyboardAxes();
    updateCursor();
    return;
  }

  updateCursor();
});

function handlePointerEnd(event) {
  if (input.draggingNodeId !== null && event.pointerId === input.dragPointerId) {
    cancelDrag();
    syncKeyboardAxes();
    updateCursor();
  }
}

canvas.addEventListener('pointerup', handlePointerEnd);
canvas.addEventListener('pointercancel', handlePointerEnd);

canvas.addEventListener('pointerleave', () => {
  if (input.draggingNodeId !== null) return; // Pointer capture keeps drag active
  input.pointerX = -1;
  input.pointerY = -1;
  input.hoveredButtonId = null;
  input.hoveredNodeId = null;
  canvas.style.cursor = 'default';
});

// Keyboard handlers (unified WASD / Arrow Keys + state/reset triggers)
const HANDLED_CONTROL_KEYS = new Set([
  'w',
  'a',
  's',
  'd',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
  'tab',
]);

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  const key = event.key.toLowerCase();

  // Prevent browser scrolling/focus-cycling for gameplay keys (even on repeat)
  if (HANDLED_CONTROL_KEYS.has(key) || (key === ' ' && !isPlayableState())) {
    event.preventDefault();
  }

  // Track continuous movement/tilt keys
  if (HANDLED_CONTROL_KEYS.has(key) && key !== 'tab') {
    input.keys.add(key);
    syncKeyboardAxes();
  }

  if (event.repeat) return;

  // Node cycling with W/S, Up/Down, or Tab during playable levels
  if (isPlayableState()) {
    if (key === 'w' || key === 'arrowup') {
      cycleActiveNode(-1);
      return;
    }
    if (key === 's' || key === 'arrowdown') {
      cycleActiveNode(1);
      return;
    }
    if (key === 'tab') {
      cycleActiveNode(event.shiftKey ? -1 : 1);
      return;
    }
  }

  // Global instant reset triggers
  if (key === 'r') {
    event.preventDefault();
    if (event.shiftKey) {
      resetToTitle();
    } else {
      resetCurrentLevel();
    }
    return;
  }

  if (key === 'escape') {
    event.preventDefault();
    resetToTitle();
    return;
  }

  // Direct level shortcuts
  if (key === '1') {
    event.preventDefault();
    setState(GameState.LEVEL_1, { isReset: state.current === GameState.LEVEL_1 });
    return;
  }
  if (key === '2') {
    event.preventDefault();
    setState(GameState.LEVEL_2, { isReset: state.current === GameState.LEVEL_2 });
    return;
  }

  // State-specific keyboard actions
  switch (state.current) {
    case GameState.TITLE:
    case GameState.WIN:
    case GameState.LOSE:
      if (key === 'enter' || key === ' ') {
        event.preventDefault();
        startNewGame();
      }
      break;

    case GameState.LEVEL_1:
      if (key === 'n') {
        event.preventDefault();
        setState(GameState.LEVEL_2);
      } else if (key === 'l') {
        event.preventDefault();
        setState(GameState.LOSE);
      }
      break;

    case GameState.LEVEL_2:
      if (key === 'v') {
        event.preventDefault();
        setState(GameState.WIN);
      } else if (key === 'l') {
        event.preventDefault();
        setState(GameState.LOSE);
      }
      break;
  }
});

window.addEventListener('keyup', (event) => {
  const key = event.key.toLowerCase();
  if (input.keys.delete(key)) {
    syncKeyboardAxes();
  }
});

window.addEventListener('blur', () => {
  input.keys.clear();
  cancelDrag();
  syncKeyboardAxes();
  updateCursor();
});

// Fixed-timestep simulation update
function update(dt) {
  const cfg = STATE_CONFIG[state.current];
  state.prevAngle = state.angle;
  state.angle += dt * cfg.orbitSpeed;
  state.stateTime += dt;
  state.ambientTime += dt;
  state.ticks += 1;

  // Drift warm kiln embers upward gently
  for (let i = 0; i < embers.length; i += 1) {
    const e = embers[i];
    e.y -= e.speedY * dt;
    if (e.y < -0.05) {
      e.y = 0.96;
      e.x = (e.x + 0.37) % 1;
    }
  }

  if (isPlayableState()) {
    syncKeyboardAxes();

    const activeNode = getActiveNode();
    if (activeNode && input.source === 'keyboard' && input.tiltAxis !== 0) {
      activeNode.targetAngle = clamp(
        activeNode.targetAngle + input.tiltAxis * KEY_TILT_SPEED * dt,
        -MAX_TILT_RAD,
        MAX_TILT_RAD
      );
    }

    // Update previous & smoothed angles for crisp interpolated rendering
    for (let i = 0; i < state.nodes.length; i += 1) {
      const node = state.nodes[i];
      node.prevAngle = node.angle;
      const diff = node.targetAngle - node.angle;
      // Direct snap when dragging or nearly settled; fast spring for keyboard
      if (input.draggingNodeId === node.id || Math.abs(diff) < 0.0005) {
        node.angle = node.targetAngle;
      } else {
        node.angle += diff * Math.min(1, dt * 24);
      }
    }

    // Decay drag axis sample smoothly when pointer stops moving while held
    if (input.draggingNodeId !== null) {
      input.dragAxisSample *= 0.8;
      if (Math.abs(input.dragAxisSample) < 0.01) {
        input.dragAxisSample = 0;
      }
    }
  }
}

// Drawing helpers
function drawKilnChamber() {
  const { width, height } = viewport;
  const cfg = STATE_CONFIG[state.current];
  const m = getKilnFrameMetrics(width, height);
  const t = state.ambientTime;
  const pulse = 0.9 + Math.sin(t * 2.1) * 0.06 + Math.sin(t * 5.3) * 0.03;
  const strength = cfg.glowStrength * pulse;

  // Draw cached high-DPI brick chamber backdrop
  ctx.drawImage(kilnCache, 0, 0, width, height);

  // Dynamic warm ambient lighting pass
  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  // Hearth bounce glow rising from kiln shelf
  const hearthGlow = ctx.createRadialGradient(
    width * 0.5,
    m.shelfY + 12,
    Math.min(width, height) * 0.04,
    width * 0.5,
    m.shelfY * 0.85,
    Math.max(width, height) * 0.56
  );
  hearthGlow.addColorStop(0, `rgba(${cfg.glowRgb}, ${(0.24 * strength).toFixed(3)})`);
  hearthGlow.addColorStop(0.42, `rgba(${cfg.glowRgb}, ${(0.1 * strength).toFixed(3)})`);
  hearthGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = hearthGlow;
  ctx.fillRect(0, 0, width, height);

  // Left & right glowing recessed heating coils + wall radiance
  const coilW = clamp(Math.floor(m.sideWall * 0.24), 6, 16);
  const coilH = Math.max(40, m.coilBottom - m.coilTop);
  const coilMidY = m.coilTop + coilH * 0.5;

  for (const side of ['left', 'right']) {
    const cx =
      side === 'left'
        ? m.sideWall - coilW * 0.55
        : width - m.sideWall - coilW * 0.45;
    const centerX = cx + coilW * 0.5;

    // Soft side-wall radiant bloom
    const sideBloom = ctx.createRadialGradient(
      centerX,
      coilMidY,
      4,
      centerX,
      coilMidY,
      Math.min(width * 0.34, 290)
    );
    sideBloom.addColorStop(0, `rgba(${cfg.glowRgb}, ${(0.3 * strength).toFixed(3)})`);
    sideBloom.addColorStop(0.35, `rgba(${cfg.glowRgb}, ${(0.09 * strength).toFixed(3)})`);
    sideBloom.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sideBloom;
    ctx.fillRect(0, 0, width, m.shelfY);

    // Heating coil ribbon segments
    const coilGrad = ctx.createLinearGradient(0, m.coilTop, 0, m.coilBottom);
    coilGrad.addColorStop(0, `rgba(${cfg.glowRgb}, ${(0.22 * strength).toFixed(3)})`);
    coilGrad.addColorStop(0.5, `rgba(255, 224, 152, ${(0.82 * Math.min(1.15, strength)).toFixed(3)})`);
    coilGrad.addColorStop(1, `rgba(${cfg.glowRgb}, ${(0.28 * strength).toFixed(3)})`);

    ctx.beginPath();
    ctx.roundRect(cx + 1.5, m.coilTop + 4, Math.max(3, coilW - 3), Math.max(12, coilH - 8), 3);
    ctx.fillStyle = coilGrad;
    ctx.fill();

    // Subtle horizontal louver bars across the coil vent
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(26, 14, 10, 0.55)';
    ctx.lineWidth = 1.5;
    const barCount = Math.max(4, Math.floor(coilH / 22));
    for (let b = 1; b < barCount; b += 1) {
      const by = m.coilTop + (coilH / barCount) * b;
      ctx.beginPath();
      ctx.moveTo(cx, by);
      ctx.lineTo(cx + coilW, by);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'screen';
  }

  // Rising warm ember motes inside chamber interior
  const interiorLeft = m.sideWall + 12;
  const interiorWidth = Math.max(40, width - (m.sideWall + 12) * 2);
  for (let i = 0; i < embers.length; i += 1) {
    const e = embers[i];
    const ex =
      interiorLeft +
      clamp(e.x + Math.sin(t * e.swayFreq + e.phase) * e.swayAmp, 0, 1) * interiorWidth;
    const ey = e.y * m.shelfY;
    if (ey < m.topWall * 0.6) continue;

    const fade = clamp(1 - Math.abs(e.y - 0.5) * 1.9, 0, 1);
    const a = e.alpha * fade * Math.min(1.2, strength);
    if (a <= 0.01) continue;

    ctx.beginPath();
    ctx.arc(ex, ey, e.size, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 204, 128, ${a.toFixed(3)})`;
    ctx.fill();
  }

  ctx.restore();
}

function drawButton(button, isHovered) {
  const r = 6;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(button.x, button.y, button.w, button.h, r);
  ctx.fillStyle = isHovered ? 'rgba(54, 34, 24, 0.9)' : 'rgba(20, 12, 9, 0.72)';
  ctx.fill();
  ctx.lineWidth = isHovered ? 1.5 : 1;
  ctx.strokeStyle = isHovered ? button.accent : 'rgba(255, 212, 168, 0.28)';
  ctx.stroke();

  ctx.fillStyle = isHovered ? '#fffaf0' : button.accent;
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(button.label, button.x + button.w * 0.5, button.y + button.h * 0.5 + 0.5);
  ctx.restore();
}

function drawInclinometerNode(node, isSelected, isHovered, isDragging, accent, alpha) {
  const geom = getNodeGeometry(node);
  const { cx, cy, radius, beamHalfLen } = geom;
  const angle = node.prevAngle + (node.angle - node.prevAngle) * alpha;
  const deg = radToDeg(angle);

  ctx.save();

  // Outer selection/hover halo
  if (isSelected || isHovered || isDragging) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 9, 0, Math.PI * 2);
    ctx.strokeStyle = isDragging
      ? accent
      : isSelected
        ? `${accent}aa`
        : 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = isDragging ? 2 : 1.25;
    if (!isDragging && !isSelected) {
      ctx.setLineDash([4, 4]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Warm mounting cast shadow behind dial
  ctx.beginPath();
  ctx.arc(cx, cy + 5, radius + 4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10, 5, 3, 0.45)';
  ctx.fill();

  // Ceramic dial background
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(24, 16, 13, 0.9)';
  ctx.fill();
  ctx.lineWidth = isSelected ? 2 : 1.25;
  ctx.strokeStyle = isSelected ? accent : 'rgba(255, 214, 168, 0.3)';
  ctx.stroke();

  // Protractor tick marks along both sides (-45° to +45°)
  const tickInner = radius - 10;
  const tickOuter = radius - 3;
  for (let tickDeg = -MAX_TILT_DEG; tickDeg <= MAX_TILT_DEG; tickDeg += 15) {
    const tickRad = degToRad(tickDeg);
    const isZero = tickDeg === 0;
    const len = isZero ? tickInner - 4 : tickInner;

    for (const side of [0, Math.PI]) {
      const a = tickRad + side;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.lineTo(cx + Math.cos(a) * tickOuter, cy + Math.sin(a) * tickOuter);
      ctx.strokeStyle = isZero ? 'rgba(230, 233, 239, 0.55)' : 'rgba(230, 233, 239, 0.2)';
      ctx.lineWidth = isZero ? 1.5 : 1;
      ctx.stroke();
    }
  }

  // Tilting inclinometer beam
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  // Beam body
  ctx.beginPath();
  ctx.roundRect(-beamHalfLen, -9, beamHalfLen * 2, 18, 9);
  ctx.fillStyle = '#2d1e18';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = isDragging || isSelected ? accent : 'rgba(255, 214, 168, 0.42)';
  ctx.stroke();

  // Spirit-level bubble (shifts with tilt angle)
  const bubbleOffset = clamp(angle / MAX_TILT_RAD, -1, 1) * (beamHalfLen * 0.45);
  ctx.beginPath();
  ctx.arc(bubbleOffset, 0, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();

  // Center index ticks on vial
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-7, -9);
  ctx.lineTo(-7, 9);
  ctx.moveTo(7, -9);
  ctx.lineTo(7, 9);
  ctx.stroke();

  // End-cap drag handles
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(dir * beamHalfLen, 0, isDragging || isHovered ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fillStyle = isDragging ? '#ffffff' : isSelected ? accent : '#94a3b8';
    ctx.fill();
  }

  ctx.restore();

  // Center pivot pin
  ctx.beginPath();
  ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = '#e6e9ef';
  ctx.fill();

  // Node label (above) and degree readout (below)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = isSelected ? accent : 'rgba(230, 233, 239, 0.65)';
  ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText(node.label, cx, cy - radius - 14);

  const formattedDeg = `${deg >= 0 ? '+' : ''}${deg.toFixed(1)}°`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = isDragging ? '#ffffff' : 'rgba(230, 233, 239, 0.88)';
  ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText(formattedDeg, cx, cy + radius + 14);

  ctx.restore();
}

function render(alpha) {
  const { width, height, dpr } = viewport;
  const cfg = STATE_CONFIG[state.current];
  const cx = width * 0.5;
  const cy = height * 0.5;
  const minDim = Math.min(width, height);
  const radius = minDim * 0.18;

  // Single-screen kiln chamber background, ceramic brick textures & warm lighting
  drawKilnChamber();

  if (isPlayableState()) {
    // Subtle horizon reference line connecting inclinometer nodes
    const first = state.nodes[0];
    const last = state.nodes[state.nodes.length - 1];
    if (first && last) {
      const gFirst = getNodeGeometry(first);
      const gLast = getNodeGeometry(last);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(Math.max(24, gFirst.cx - gFirst.radius - 28), gFirst.cy);
      ctx.lineTo(Math.min(width - 24, gLast.cx + gLast.radius + 28), gLast.cy);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw inclinometer nodes
    const activeNode = getActiveNode();
    for (let i = 0; i < state.nodes.length; i += 1) {
      const node = state.nodes[i];
      drawInclinometerNode(
        node,
        activeNode && node.id === activeNode.id,
        input.hoveredNodeId === node.id,
        input.draggingNodeId === node.id,
        cfg.accent,
        alpha
      );
    }

    // Control hint above action buttons
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(248, 228, 204, 0.72)';
    ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(cfg.hint, cx, Math.min(height - 76, Math.max(cy + 112, height - 88)));
  } else {
    // Subtle center crosshair
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - radius * 1.4, cy);
    ctx.lineTo(cx + radius * 1.4, cy);
    ctx.moveTo(cx, cy - radius * 1.4);
    ctx.lineTo(cx, cy + radius * 1.4);
    ctx.stroke();

    // Reference circle (pulsing slightly on WIN)
    const pulse =
      state.current === GameState.WIN ? 1 + Math.sin(state.stateTime * 5) * 0.05 : 1;
    ctx.strokeStyle = `${cfg.accent}44`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * pulse, 0, Math.PI * 2);
    ctx.stroke();

    // Interpolated angle indicator dot
    const angle = state.prevAngle + (state.angle - state.prevAngle) * alpha;
    const dotX = cx + Math.cos(angle) * radius * pulse;
    const dotY = cy + Math.sin(angle) * radius * pulse;

    ctx.fillStyle = cfg.accent;
    ctx.beginPath();
    ctx.arc(dotX, dotY, 6, 0, Math.PI * 2);
    ctx.fill();

    // Center state headline for overlay states
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (state.current === GameState.TITLE) {
      ctx.fillStyle = '#f1f5f9';
      ctx.font = `700 ${Math.max(28, Math.min(54, Math.floor(minDim * 0.075)))}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.fillText('CERAMIC INCLINOMETER', cx, cy - 16);

      ctx.fillStyle = 'rgba(230, 233, 239, 0.6)';
      ctx.font = '14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText(cfg.hint, cx, cy + 28);
    } else if (state.current === GameState.WIN) {
      ctx.fillStyle = cfg.accent;
      ctx.font = `700 ${Math.max(30, Math.min(56, Math.floor(minDim * 0.08)))}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.fillText('YOU WIN', cx, cy - 14);

      ctx.fillStyle = 'rgba(230, 233, 239, 0.68)';
      ctx.font = '14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText(cfg.hint, cx, cy + 28);
    } else if (state.current === GameState.LOSE) {
      ctx.fillStyle = cfg.accent;
      ctx.font = `700 ${Math.max(30, Math.min(56, Math.floor(minDim * 0.08)))}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.fillText('GAME OVER', cx, cy - 14);

      ctx.fillStyle = 'rgba(230, 233, 239, 0.68)';
      ctx.font = '14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText(`Failed on ${STATE_CONFIG[state.lastPlayableLevel].label}`, cx, cy + 28);
    }
  }

  // Interactive canvas buttons
  const buttons = getActiveButtons();
  for (let i = 0; i < buttons.length; i += 1) {
    drawButton(buttons[i], buttons[i].id === input.hoveredButtonId);
  }

  // Top-left loop diagnostics
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(252, 234, 212, 0.85)';
  ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText(
    `${width}x${height} @${dpr}x  |  ${state.fps.toFixed(0)} FPS  |  ${FIXED_HZ} Hz tick #${state.ticks}  |  resets: ${state.resets}`,
    16,
    16
  );

  // Unified input readout on playable levels
  if (isPlayableState()) {
    const activeNode = getActiveNode();
    const deg = activeNode ? radToDeg(activeNode.angle) : 0;
    const degStr = `${deg >= 0 ? '+' : ''}${deg.toFixed(1)}°`;
    ctx.fillStyle = 'rgba(248, 224, 198, 0.72)';
    ctx.fillText(
      `active: ${activeNode ? activeNode.label : 'none'} (${degStr})  |  input: ${input.source}  |  axis: ${input.tiltAxis.toFixed(2)}`,
      16,
      36
    );
  }

  // Top-right current state badge
  const badgeText = cfg.label;
  ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const badgeW = ctx.measureText(badgeText).width + 20;
  const badgeH = 26;
  const badgeX = width - badgeW - 16;
  const badgeY = 12;

  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 5);
  ctx.fillStyle = `${cfg.accent}22`;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = cfg.accent;
  ctx.stroke();

  ctx.fillStyle = cfg.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, badgeX + badgeW * 0.5, badgeY + badgeH * 0.5 + 0.5);
}

// Game loop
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
    input.keys.clear();
    cancelDrag();
    syncKeyboardAxes();
  } else {
    accumulator = 0;
    fpsFrames = 0;
    fpsElapsed = 0;
    startLoop();
  }
});

startLoop();
