import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_DRIFT_HEIGHT,
  MIN_FLAKES,
  MAX_FLAKES,
  isSnowSeason,
  msUntilNextLocalMidnight,
  computeFlakeCount,
  createSnowField,
  resizeSnowField,
  updatePointerState,
  clearPointerState,
  stepSnowField,
  sampleDriftHeight,
} from '../src/utils/snowSimulation.js'

function makeRng(seed = 1234567) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

test('isSnowSeason is true exclusively from December 1 through December 24 inclusive', () => {
  assert.equal(isSnowSeason(new Date(2026, 10, 30, 23, 59, 59)), false, 'Nov 30 must be false')
  assert.equal(isSnowSeason(new Date(2026, 11, 1, 0, 0, 0)), true, 'Dec 1 00:00 must be true')
  assert.equal(isSnowSeason(new Date(2026, 11, 11, 15, 50, 0)), true, 'Dec 11 must be true')
  assert.equal(isSnowSeason(new Date(2026, 11, 24, 23, 59, 59)), true, 'Dec 24 23:59:59 must be true')
  assert.equal(isSnowSeason(new Date(2026, 11, 25, 0, 0, 0)), false, 'Dec 25 00:00 must be false')
  assert.equal(isSnowSeason(new Date(2026, 11, 31, 12, 0, 0)), false, 'Dec 31 must be false')
  assert.equal(isSnowSeason(new Date(2027, 0, 1, 0, 0, 0)), false, 'Jan 1 must be false')
  assert.equal(isSnowSeason(new Date(2026, 6, 15, 12, 0, 0)), false, 'July must be false')
})

test('msUntilNextLocalMidnight returns positive duration until next calendar day', () => {
  const late = new Date(2026, 11, 24, 23, 59, 50, 0)
  const ms = msUntilNextLocalMidnight(late)
  assert.equal(ms, 11_000)

  const midday = new Date(2026, 11, 11, 12, 0, 0, 0)
  const msMidday = msUntilNextLocalMidnight(midday)
  assert.ok(msMidday >= 12 * 3600 * 1000 && msMidday <= 12 * 3600 * 1000 + 2000)
})

test('computeFlakeCount clamps flake density cleanly across widths', () => {
  assert.equal(computeFlakeCount(200), MIN_FLAKES)
  assert.ok(computeFlakeCount(1280) > MIN_FLAKES && computeFlakeCount(1280) < MAX_FLAKES)
  assert.equal(computeFlakeCount(4000), MAX_FLAKES)
})

test('createSnowField initializes sorted layers, valid coordinates, and organic frost baseline', () => {
  const field = createSnowField(1280, 58, makeRng(42))
  assert.equal(field.flakes.length, computeFlakeCount(1280))
  for (let i = 1; i < field.flakes.length; i++) {
    assert.ok(field.flakes[i].layerIndex >= field.flakes[i - 1].layerIndex, 'flakes should be ordered far-to-near')
  }
  for (const f of field.flakes) {
    assert.ok(Number.isFinite(f.x) && f.x >= 0 && f.x <= 1280)
    assert.ok(Number.isFinite(f.y) && f.y >= -6 && f.y <= 58)
    assert.ok(f.radius > 0 && f.vy > 0)
  }
  for (let i = 0; i < field.bins; i++) {
    assert.ok(field.drift[i] > 0.5 && field.drift[i] <= MAX_DRIFT_HEIGHT)
  }
})

test('stepSnowField advances smoothly, clamps large dt, accumulates drift without exceeding cap', () => {
  const rng = makeRng(99)
  const field = createSnowField(960, 56, rng)
  const initialY = field.flakes[0].y

  // Passing a huge dt (e.g. tab resumed after 10s) must be clamped so flakes do not teleport
  stepSnowField(field, 10, 1000, rng)
  assert.ok(Math.abs(field.time - 0.05) < 1e-6)
  assert.ok(field.flakes[0].y !== initialY)

  // Run 600 frames (~10 seconds) so many flakes land and deposit into the snowdrift
  for (let frame = 0; frame < 600; frame++) {
    stepSnowField(field, 1 / 60, 1000 + frame * 16, rng)
  }

  for (const f of field.flakes) {
    assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y))
  }
  for (let i = 0; i < field.bins; i++) {
    assert.ok(Number.isFinite(field.drift[i]))
    assert.ok(field.drift[i] >= 0.5 && field.drift[i] <= MAX_DRIFT_HEIGHT)
  }
})

test('pointer motion creates directional wind that decays back to calm when cursor leaves', () => {
  const rng = makeRng(7)
  const field = createSnowField(1200, 58, rng)

  updatePointerState(field, 300, 28, 1000)
  updatePointerState(field, 420, 28, 1050) // moving right swiftly
  assert.ok(field.pointer.windTarget > 0, 'rightward cursor motion must induce positive wind')

  for (let i = 0; i < 15; i++) {
    stepSnowField(field, 1 / 60, 1050 + i * 16, rng)
  }
  assert.ok(field.pointer.windCurrent > 1, 'windCurrent should ramp up smoothly toward windTarget')

  clearPointerState(field)
  for (let i = 0; i < 180; i++) {
    stepSnowField(field, 1 / 60, 2000 + i * 16, rng)
  }
  assert.ok(Math.abs(field.pointer.windCurrent) < 0.25, `windCurrent should decay to calm, got ${field.pointer.windCurrent}`)
})

test('resizeSnowField preserves valid drift profile and adapts flake count', () => {
  const rng = makeRng(11)
  const field = createSnowField(1000, 58, rng)
  // Simulate extra accumulation in the center
  const mid = Math.floor(field.bins / 2)
  field.drift[mid] = MAX_DRIFT_HEIGHT

  resizeSnowField(field, 1600, 62, rng)
  assert.equal(field.width, 1600)
  assert.equal(field.height, 62)
  assert.equal(field.flakes.length, computeFlakeCount(1600))
  assert.ok(sampleDriftHeight(field, 800) > field.baseline[Math.floor(field.bins / 2)], 'center excess should survive resize')

  resizeSnowField(field, 900, 56, rng)
  assert.equal(field.flakes.length, computeFlakeCount(900))
})
