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
    hint: 'A/D or ←/→: Tilt  |  W/S or ↑/↓: Node  |  Drag node: Rotate',
  },
  [GameState.LEVEL_2]: {
    label: 'LEVEL 2',
    accent: '#38bdf8',
    orbitSpeed: -2.6,
    hint: 'A/D or ←/→: Tilt  |  W/S or ↑/↓: Node  |  Drag node: Rotate',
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
  state.ticks += 1;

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

  // Ceramic dial background
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#151922';
  ctx.fill();
  ctx.lineWidth = isSelected ? 2 : 1.25;
  ctx.strokeStyle = isSelected ? accent : 'rgba(255, 255, 255, 0.2)';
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
  ctx.fillStyle = '#1f2633';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = isDragging || isSelected ? accent : 'rgba(255, 255, 255, 0.35)';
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

  // Clear background
  ctx.fillStyle = '#0e1014';
  ctx.fillRect(0, 0, width, height);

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
    ctx.fillStyle = 'rgba(230, 233, 239, 0.52)';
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
  ctx.fillStyle = 'rgba(230, 233, 239, 0.72)';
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
    ctx.fillStyle = 'rgba(230, 233, 239, 0.56)';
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
