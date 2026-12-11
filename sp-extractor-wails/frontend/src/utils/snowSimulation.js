// Pure simulation and seasonal availability logic for the Antigravity-style
// header snow effect. Kept DOM-free so it can be unit tested directly.

export const SNOW_SEASON_MONTH = 11 // December (0-indexed)
export const SNOW_SEASON_START_DAY = 1
export const SNOW_SEASON_END_DAY = 24

export const MIN_FLAKES = 36
export const MAX_FLAKES = 110
export const PX_PER_FLAKE = 19

const MAX_DT_SECONDS = 0.05
const MAX_WIND_SPEED = 36
const WAKE_RADIUS = 92

export const SNOW_LAYERS = [
  {
    name: 'far',
    weight: 0.45,
    radius: [0.7, 1.25],
    vy: [6, 11],
    swayAmp: [3, 7],
    swayFreq: [0.45, 0.95],
    opacity: [0.22, 0.42],
    windFactor: 0.35,
    sprite: 'cool',
  },
  {
    name: 'mid',
    weight: 0.35,
    radius: [1.25, 2.0],
    vy: [11, 18],
    swayAmp: [5, 11],
    swayFreq: [0.55, 1.15],
    opacity: [0.42, 0.68],
    windFactor: 0.7,
    sprite: 'soft',
  },
  {
    name: 'near',
    weight: 0.2,
    radius: [2.0, 3.1],
    vy: [17, 25],
    swayAmp: [7, 14],
    swayFreq: [0.65, 1.3],
    opacity: [0.62, 0.88],
    windFactor: 1.0,
    sprite: 'bright',
  },
]

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function randRange(rng, min, max) {
  return min + rng() * (max - min)
}

/**
 * Returns true only between December 1 and December 24 (inclusive) in local time.
 */
export function isSnowSeason(date = new Date()) {
  const month = date.getMonth()
  const day = date.getDate()
  return month === SNOW_SEASON_MONTH && day >= SNOW_SEASON_START_DAY && day <= SNOW_SEASON_END_DAY
}

/**
 * Returns milliseconds until 00:00:01 of the next local calendar day so an open
 * app automatically updates seasonal availability across midnight.
 */
export function msUntilNextLocalMidnight(date = new Date()) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 1, 0)
  return Math.max(1000, next.getTime() - date.getTime())
}

export function computeFlakeCount(width) {
  const safeW = Math.max(1, Number(width) || 0)
  return clamp(Math.round(safeW / PX_PER_FLAKE), MIN_FLAKES, MAX_FLAKES)
}

function pickLayer(rng) {
  const r = rng()
  let acc = 0
  for (let i = 0; i < SNOW_LAYERS.length; i++) {
    acc += SNOW_LAYERS[i].weight
    if (r <= acc) return i
  }
  return SNOW_LAYERS.length - 1
}

function createFlake(width, height, rng, initialSpread = false) {
  const layerIndex = pickLayer(rng)
  const spec = SNOW_LAYERS[layerIndex]
  const radius = randRange(rng, spec.radius[0], spec.radius[1])
  return {
    layerIndex,
    sprite: spec.sprite,
    x: rng() * width,
    y: initialSpread ? randRange(rng, -6, height) : -radius - rng() * 10,
    radius,
    vy: randRange(rng, spec.vy[0], spec.vy[1]),
    swayAmp: randRange(rng, spec.swayAmp[0], spec.swayAmp[1]),
    swayFreq: randRange(rng, spec.swayFreq[0], spec.swayFreq[1]),
    phase: rng() * Math.PI * 2,
    twinklePhase: rng() * Math.PI * 2,
    twinkleSpeed: randRange(rng, 1.1, 2.6),
    opacity: randRange(rng, spec.opacity[0], spec.opacity[1]),
    windFactor: spec.windFactor,
    gustVx: 0,
    gustVy: 0,
  }
}

export function createSnowField(width, height, rng = Math.random) {
  const safeW = Math.max(1, Number(width) || 1)
  const safeH = Math.max(1, Number(height) || 1)
  const count = computeFlakeCount(safeW)
  const flakes = []
  for (let i = 0; i < count; i++) {
    flakes.push(createFlake(safeW, safeH, rng, true))
  }
  // Draw far flakes first, near flakes last for clean depth layering
  flakes.sort((a, b) => a.layerIndex - b.layerIndex)

  return {
    width: safeW,
    height: safeH,
    time: 0,
    flakes,
    pointer: {
      active: false,
      hasPrev: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      windTarget: 0,
      windCurrent: 0,
      lastMoveMs: 0,
    },
  }
}

export function resizeSnowField(field, width, height, rng = Math.random) {
  const safeW = Math.max(1, Number(width) || 1)
  const safeH = Math.max(1, Number(height) || 1)
  if (!field) return createSnowField(safeW, safeH, rng)

  const oldW = Math.max(1, field.width)
  const oldH = Math.max(1, field.height)
  const scaleX = safeW / oldW
  const scaleY = safeH / oldH

  field.width = safeW
  field.height = safeH

  for (let i = 0; i < field.flakes.length; i++) {
    field.flakes[i].x = clamp(field.flakes[i].x * scaleX, 0, safeW)
    field.flakes[i].y = clamp(field.flakes[i].y * scaleY, -12, safeH)
  }

  const targetCount = computeFlakeCount(safeW)
  if (field.flakes.length < targetCount) {
    while (field.flakes.length < targetCount) {
      field.flakes.push(createFlake(safeW, safeH, rng, true))
    }
    field.flakes.sort((a, b) => a.layerIndex - b.layerIndex)
  } else if (field.flakes.length > targetCount) {
    field.flakes.length = targetCount
  }

  return field
}

export function updatePointerState(field, x, y, nowMs = Date.now()) {
  if (!field) return
  const p = field.pointer
  const cx = clamp(x, 0, field.width)
  const cy = clamp(y, 0, field.height)

  if (p.hasPrev) {
    const dt = Math.max((nowMs - p.lastMoveMs) / 1000, 0.008)
    const instVx = clamp((cx - p.x) / dt, -750, 750)
    const instVy = clamp((cy - p.y) / dt, -400, 400)
    p.vx = p.vx * 0.45 + instVx * 0.55
    p.vy = p.vy * 0.45 + instVy * 0.55
    p.windTarget = clamp(p.vx * 0.055, -MAX_WIND_SPEED, MAX_WIND_SPEED)
  }

  p.x = cx
  p.y = cy
  p.active = true
  p.hasPrev = true
  p.lastMoveMs = nowMs
}

export function clearPointerState(field) {
  if (!field) return
  const p = field.pointer
  p.active = false
  p.hasPrev = false
  p.vx = 0
  p.vy = 0
  p.windTarget = 0
}

export function stepSnowField(field, dtSeconds, nowMs, rng = Math.random) {
  if (!field) return
  const dt = clamp(Number(dtSeconds) || 0, 0, MAX_DT_SECONDS)
  if (dt <= 0) return

  field.time += dt
  const p = field.pointer

  // Decay breeze smoothly once the pointer stops moving or leaves the header
  const pointerStale = !p.active || (nowMs !== undefined && p.lastMoveMs > 0 && nowMs - p.lastMoveMs > 120)
  if (pointerStale) {
    const decay = Math.exp(-dt * 4.5)
    p.windTarget *= decay
    p.vx *= decay
    p.vy *= decay
    if (Math.abs(p.windTarget) < 0.05) p.windTarget = 0
  }

  const windLerp = 1 - Math.exp(-dt * 4.2)
  p.windCurrent += (p.windTarget - p.windCurrent) * windLerp

  const gustDecay = Math.exp(-dt * 3.4)
  const marginX = 6
  const width = field.width
  const height = field.height

  for (let i = 0; i < field.flakes.length; i++) {
    const f = field.flakes[i]

    // Subtle local wake when cursor moves near this flake
    if (p.active) {
      const dx = f.x - p.x
      const dy = f.y - p.y
      const distSq = dx * dx + dy * dy
      if (distSq < WAKE_RADIUS * WAKE_RADIUS) {
        const dist = Math.sqrt(distSq)
        const falloff = 1 - dist / WAKE_RADIUS
        const strength = falloff * falloff * f.windFactor
        const dragVx = clamp(p.vx * 0.09, -45, 45)
        const pushX = (dx / (dist + 8)) * 14
        const swirlY = clamp(p.vy * 0.03, -12, 12) - Math.min(10, Math.abs(p.vx) * 0.014)
        f.gustVx += (dragVx + pushX) * strength * dt * 6
        f.gustVy += swirlY * strength * dt * 5
      }
    }

    f.gustVx = clamp(f.gustVx * gustDecay, -48, 48)
    f.gustVy = clamp(f.gustVy * gustDecay, -16, 16)

    const sway = Math.sin(field.time * f.swayFreq + f.phase) * f.swayAmp
    const vx = sway + p.windCurrent * f.windFactor + f.gustVx
    const vy = Math.max(3, f.vy + f.gustVy)

    f.x += vx * dt
    f.y += vy * dt

    if (f.x < -marginX) {
      f.x = width + marginX
    } else if (f.x > width + marginX) {
      f.x = -marginX
    }

    if (f.y >= height + f.radius) {
      // Respawn softly above the top edge
      f.y = -f.radius - rng() * 10
      f.x = rng() * width
      f.gustVx = 0
      f.gustVy = 0
    }
  }
}
