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
    accent: '#6ee7b7',
    orbitSpeed: 0.45,
    hint: 'Press Enter / Space or click to start',
  },
  [GameState.LEVEL_1]: {
    label: 'LEVEL 1',
    accent: '#6ee7b7',
    orbitSpeed: 1.25,
    hint: 'R: Reset  |  N: Level 2  |  L: Lose  |  Esc: Title',
  },
  [GameState.LEVEL_2]: {
    label: 'LEVEL 2',
    accent: '#38bdf8',
    orbitSpeed: -2.6,
    hint: 'R: Reset  |  W: Win  |  L: Lose  |  Esc: Title',
  },
  [GameState.WIN]: {
    label: 'WIN',
    accent: '#facc15',
    orbitSpeed: 0.8,
    hint: 'Enter / Space / R or click to play again  |  Esc: Title',
  },
  [GameState.LOSE]: {
    label: 'LOSE',
    accent: '#f87171',
    orbitSpeed: 0,
    hint: 'R: Retry  |  Enter: Level 1  |  Esc: Title',
  },
});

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

// Pointer state for responsive canvas buttons
const pointer = {
  x: -1,
  y: -1,
  hoveredId: null,
};

// Game state & per-state simulation data
const state = {
  current: GameState.TITLE,
  lastPlayableLevel: GameState.LEVEL_1,
  resets: 0,
  ticks: 0,
  stateTime: 0,
  prevAngle: 0,
  angle: 0,
  fps: 0,
};

function resetSimulationValues() {
  state.ticks = 0;
  state.stateTime = 0;
  state.prevAngle = 0;
  state.angle = 0;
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
  const target =
    state.current === GameState.LEVEL_1 || state.current === GameState.LEVEL_2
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
  const cx = width * 0.5;
  const cy = height * 0.5;
  const compact = width < 520;
  const footerY = Math.min(height - 52, cy + Math.min(width, height) * 0.34);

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
            label: compact ? 'WIN' : 'WIN [W]',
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
  const hit = findButtonAt(pointer.x, pointer.y);
  pointer.hoveredId = hit ? hit.id : null;
  canvas.style.cursor = hit ? 'pointer' : 'default';
}

function getCanvasPointerCoords(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

// Mouse / pointer handlers
canvas.addEventListener('pointermove', (event) => {
  const pos = getCanvasPointerCoords(event);
  pointer.x = pos.x;
  pointer.y = pos.y;
  updateCursor();
});

canvas.addEventListener('pointerleave', () => {
  pointer.x = -1;
  pointer.y = -1;
  pointer.hoveredId = null;
  canvas.style.cursor = 'default';
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  const pos = getCanvasPointerCoords(event);
  pointer.x = pos.x;
  pointer.y = pos.y;

  const hit = findButtonAt(pos.x, pos.y);
  if (hit) {
    hit.onClick();
    return;
  }

  // Click anywhere outside buttons on TITLE to start immediately
  if (state.current === GameState.TITLE) {
    startNewGame();
  }
});

// Keyboard handlers (instant transitions & resets)
window.addEventListener('keydown', (event) => {
  if (event.repeat) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  const key = event.key.toLowerCase();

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
      if (key === 'enter' || key === ' ') {
        event.preventDefault();
        startNewGame();
      }
      break;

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
      if (key === 'w') {
        event.preventDefault();
        setState(GameState.WIN);
      } else if (key === 'l') {
        event.preventDefault();
        setState(GameState.LOSE);
      }
      break;
  }
});

// Fixed-timestep simulation update
function update(dt) {
  const cfg = STATE_CONFIG[state.current];
  state.prevAngle = state.angle;
  state.angle += dt * cfg.orbitSpeed;
  state.stateTime += dt;
  state.ticks += 1;
}

// Drawing helpers
function drawButton(button, isHovered) {
  const r = 6;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(button.x, button.y, button.w, button.h, r);
  ctx.fillStyle = isHovered ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.05)';
  ctx.fill();
  ctx.lineWidth = isHovered ? 1.5 : 1;
  ctx.strokeStyle = isHovered ? button.accent : 'rgba(255, 255, 255, 0.22)';
  ctx.stroke();

  ctx.fillStyle = isHovered ? '#ffffff' : button.accent;
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(button.label, button.x + button.w * 0.5, button.y + button.h * 0.5 + 0.5);
  ctx.restore();
}

function render(alpha) {
  const { width, height, dpr } = viewport;
  const cfg = STATE_CONFIG[state.current];
  const cx = width * 0.5;
  const cy = height * 0.5;
  const minDim = Math.min(width, height);
  const radius = minDim * 0.18;

  // Clear background
  ctx.fillStyle = '#0e1014';
  ctx.fillRect(0, 0, width, height);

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
  ctx.lineWidth = state.current === GameState.LEVEL_2 ? 2 : 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * pulse, 0, Math.PI * 2);
  ctx.stroke();

  // Interpolated angle indicator dot
  const angle = state.prevAngle + (state.angle - state.prevAngle) * alpha;
  const dotX = cx + Math.cos(angle) * radius * pulse;
  const dotY = cy + Math.sin(angle) * radius * pulse;

  ctx.fillStyle = cfg.accent;
  ctx.beginPath();
  ctx.arc(dotX, dotY, state.current === GameState.LEVEL_2 ? 7 : 6, 0, Math.PI * 2);
  ctx.fill();

  // Center state headline for non-HUD overlay states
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
  } else {
    // Active level label inside center ring
    ctx.fillStyle = cfg.accent;
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(cfg.label, cx, cy - 8);

    ctx.fillStyle = 'rgba(230, 233, 239, 0.58)';
    ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(`${state.stateTime.toFixed(1)}s`, cx, cy + 14);
  }

  // Interactive canvas buttons
  const buttons = getActiveButtons();
  for (let i = 0; i < buttons.length; i += 1) {
    drawButton(buttons[i], buttons[i].id === pointer.hoveredId);
  }

  // Top-left loop diagnostics
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(230, 233, 239, 0.72)';
  ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText(
    `${width}x${height} @${dpr}x  |  ${state.fps.toFixed(0)} FPS  |  ${FIXED_HZ} Hz tick #${state.ticks}  |  resets: ${state.resets}`,
    16,
    16
  );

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
  } else {
    accumulator = 0;
    fpsFrames = 0;
    fpsElapsed = 0;
    startLoop();
  }
});

startLoop();
