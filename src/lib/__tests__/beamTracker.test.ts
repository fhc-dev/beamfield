import { describe, expect, it } from 'vitest'
import { getBeamExplanation } from '../beamExplainer'
import {
  computeTrackedAngles,
  TRACK_AZ_MAX_DEG,
  TRACK_AZ_MIN_DEG,
  TRACK_EL_MAX_DEG,
  TRACK_EL_MIN_DEG,
} from '../beamTracker'
import { computeRFMetrics, DEFAULT_CONFIG, type PhasedArrayConfig } from '../phasedArray'

function makeConfig(overrides: Partial<PhasedArrayConfig> = {}): PhasedArrayConfig {
  return { ...DEFAULT_CONFIG, ...overrides }
}

describe('beamTracker deterministic trajectory math', () => {
  it('sweeps Phone #1 smoothly within azimuth [-38°, +38°] and elevation [-12°, +16°]', () => {
    let minAz = Infinity
    let maxAz = -Infinity
    let minEl = Infinity
    let maxEl = -Infinity
    let prev = computeTrackedAngles(0, false)

    for (let step = 1; step <= 400; step++) {
      const t = step * 0.05 // 0 .. 20s
      const curr = computeTrackedAngles(t, false)

      expect(curr.az).toBeGreaterThanOrEqual(TRACK_AZ_MIN_DEG)
      expect(curr.az).toBeLessThanOrEqual(TRACK_AZ_MAX_DEG)
      expect(curr.el).toBeGreaterThanOrEqual(TRACK_EL_MIN_DEG)
      expect(curr.el).toBeLessThanOrEqual(TRACK_EL_MAX_DEG)

      // Smooth motion: no abrupt jumps between 50ms samples
      expect(Math.abs(curr.az - prev.az)).toBeLessThan(2.5)
      expect(Math.abs(curr.el - prev.el)).toBeLessThan(1.5)

      minAz = Math.min(minAz, curr.az)
      maxAz = Math.max(maxAz, curr.az)
      minEl = Math.min(minEl, curr.el)
      maxEl = Math.max(maxEl, curr.el)
      prev = curr
    }

    expect(minAz).toBeLessThan(-36)
    expect(maxAz).toBeGreaterThan(36)
    expect(minEl).toBeLessThan(-10)
    expect(maxEl).toBeGreaterThan(14)
  })

  it('keeps Phone #1 and Phone #2 on non-colliding counter-paths in Dual-Beam MU-MIMO mode', () => {
    let minAngularSeparation = Infinity
    let minAz2 = Infinity
    let maxAz2 = -Infinity

    for (let step = 0; step <= 400; step++) {
      const t = step * 0.05
      const curr = computeTrackedAngles(t, true)

      expect(curr.az2).toBeGreaterThanOrEqual(TRACK_AZ_MIN_DEG)
      expect(curr.az2).toBeLessThanOrEqual(TRACK_AZ_MAX_DEG)
      expect(curr.el2).toBeGreaterThanOrEqual(TRACK_EL_MIN_DEG)
      expect(curr.el2).toBeLessThanOrEqual(TRACK_EL_MAX_DEG)

      const separation = Math.hypot(curr.az - curr.az2, curr.el - curr.el2)
      minAngularSeparation = Math.min(minAngularSeparation, separation)

      minAz2 = Math.min(minAz2, curr.az2)
      maxAz2 = Math.max(maxAz2, curr.az2)
    }

    // UE-1 and UE-2 must never collide at any point in the cycle
    expect(minAngularSeparation).toBeGreaterThan(25)
    expect(minAz2).toBeLessThan(-34)
    expect(maxAz2).toBeGreaterThan(34)
  })

  it('handles non-finite timestamps safely and deterministically', () => {
    const atZero = computeTrackedAngles(0, true)
    expect(computeTrackedAngles(Number.NaN, true)).toEqual(atZero)
    expect(computeTrackedAngles(Number.POSITIVE_INFINITY, true)).toEqual(atZero)
  })
})

describe('getBeamExplanation live beam tracking copy', () => {
  it('explains single-beam live 5G beam tracking clearly', () => {
    const cfg = makeConfig({ dualBeam: false, dLambda: 0.5 })
    const metrics = computeRFMetrics(cfg)
    const exp = getBeamExplanation(cfg, metrics, { isTracking: true })

    expect(exp.tone).toBe('tracking')
    expect(exp.badge).toMatch(/Beam Tracking/i)
    expect(exp.text).toMatch(/Live 5G Beam Tracking/i)
    expect(exp.text).toContain('Phone #1')
    expect(exp.text).toMatch(/locked on target/i)
  })

  it('explains dual-beam live tracking mentioning both Phone #1 and Phone #2', () => {
    const cfg = makeConfig({ dualBeam: true, dLambda: 0.5 })
    const metrics = computeRFMetrics(cfg)
    const exp = getBeamExplanation(cfg, metrics, { isTracking: true })

    expect(exp.tone).toBe('dual')
    expect(exp.badge).toMatch(/Beam Tracking/i)
    expect(exp.text).toMatch(/Live 5G Beam Tracking/i)
    expect(exp.text).toContain('Phone #1')
    expect(exp.text).toContain('Phone #2')
    expect(exp.text).toMatch(/two independent beams/i)
  })

  it('preserves grating lobe warning while tracking if d/λ triggers ghost beams', () => {
    const cfg = makeConfig({ dLambda: 0.95, steerAzimuthDeg: 28, dualBeam: false })
    const metrics = computeRFMetrics(cfg)
    const exp = getBeamExplanation(cfg, metrics, { isTracking: true })

    expect(exp.tone).toBe('warning')
    expect(exp.text).toMatch(/ghost beams/i)
    expect(exp.text).toMatch(/grating lobes/i)
  })
})
