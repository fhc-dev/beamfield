import { describe, expect, it } from 'vitest'
import {
  computeTargetMarkerPositions,
  getBeamExplanation,
  projectWorldToScreen,
  type CameraProjectionState,
} from '../beamExplainer'
import {
  BEAM_PRESETS,
  computeRFMetrics,
  DEFAULT_CONFIG,
  type PhasedArrayConfig,
} from '../phasedArray'

function makeConfig(overrides: Partial<PhasedArrayConfig> = {}): PhasedArrayConfig {
  return { ...DEFAULT_CONFIG, ...overrides }
}

const TEST_CAMERA: CameraProjectionState = {
  camPos: [0, 0, 5],
  camForward: [0, 0, -1],
  camRight: [1, 0, 0],
  camUp: [0, 1, 0],
  fovScale: Math.tan((44 * Math.PI) / 360),
  viewportWidth: 1000,
  viewportHeight: 500,
}

describe('getBeamExplanation plain-English state explainer', () => {
  it('explains Single Beam (normal) mode in plain English with array size', () => {
    const cfg = makeConfig({ nx: 8, ny: 8, taper: 'uniform', dualBeam: false, dLambda: 0.5 })
    const metrics = computeRFMetrics(cfg)
    const exp = getBeamExplanation(cfg, metrics)

    expect(exp.tone).toBe('normal')
    expect(exp.text).toContain('Phone #1')
    expect(exp.text).toContain('8×8')
    expect(exp.text).toMatch(/spotlight/i)
  })

  it('explains Dual-Beam MU-MIMO mode serving Phone #1 and Phone #2 simultaneously', () => {
    const cfg = makeConfig({
      nx: 12,
      ny: 12,
      taper: 'uniform',
      dualBeam: true,
      steerAzimuthDeg: 30,
      beam2AzimuthDeg: -30,
    })
    const metrics = computeRFMetrics(cfg)
    const exp = getBeamExplanation(cfg, metrics)

    expect(exp.tone).toBe('dual')
    expect(exp.text).toContain('Phone #1')
    expect(exp.text).toContain('Phone #2')
    expect(exp.text).toMatch(/two independent beams/i)

    // Dual-Beam + tapering also mentions dimmed edge elements suppressing sidelobes
    const taperedDual = makeConfig({ ...cfg, taper: 'chebyshev' })
    const taperedExp = getBeamExplanation(taperedDual, computeRFMetrics(taperedDual))
    expect(taperedExp.tone).toBe('dual')
    expect(taperedExp.text).toMatch(/edge elements are dimmed/i)
    expect(taperedExp.text).toMatch(/sidelobes/i)
  })

  it('triggers Grating Lobe warning when d/λ > 0.55 and grating lobes appear', () => {
    const gratingPreset = BEAM_PRESETS.find((p) => p.id === 'grating-lobe')!
    const metrics = computeRFMetrics(gratingPreset.config)
    const exp = getBeamExplanation(gratingPreset.config, metrics)

    expect(exp.tone).toBe('warning')
    expect(exp.text).toMatch(/Warning:/i)
    expect(exp.text).toMatch(/ghost beams/i)
    expect(exp.text).toMatch(/grating lobes/i)
  })

  it('explains Hann and Chebyshev amplitude tapering sidelobe suppression', () => {
    for (const taper of ['hann', 'chebyshev'] as const) {
      const cfg = makeConfig({ nx: 12, ny: 12, taper, dualBeam: false, dLambda: 0.5 })
      const metrics = computeRFMetrics(cfg)
      const exp = getBeamExplanation(cfg, metrics)

      expect(exp.tone).toBe('taper')
      expect(exp.text).toMatch(/edge elements are dimmed/i)
      expect(exp.text).toMatch(/side-leakage/i)
      expect(exp.text).toMatch(/sidelobes/i)
    }
  })
})

describe('3D-to-2D camera projection helpers', () => {
  it('projects points along the camera center axis to exact viewport center', () => {
    const p = projectWorldToScreen([0, 0, 0], TEST_CAMERA)
    expect(p.visible).toBe(true)
    expect(p.x).toBeCloseTo(500, 4)
    expect(p.y).toBeCloseTo(250, 4)
    expect(p.depth).toBeCloseTo(5, 4)
  })

  it('projects offset world coordinates accurately respecting aspect ratio and Y-up NDC', () => {
    // At depth = 5, y = 5 * fovScale maps to ndcY = +1 => top edge y = 0
    // aspect = 1000 / 500 = 2.0, so x = 5 * fovScale * 2 maps to ndcX = +1 => right edge x = 1000
    const yHalf = 5 * TEST_CAMERA.fovScale * 0.5
    const xHalf = 5 * TEST_CAMERA.fovScale * 2.0 * 0.5
    const p = projectWorldToScreen([xHalf, yHalf, 0], TEST_CAMERA)

    expect(p.visible).toBe(true)
    expect(p.ndcX).toBeCloseTo(0.5, 5)
    expect(p.ndcY).toBeCloseTo(0.5, 5)
    expect(p.x).toBeCloseTo(750, 3)
    expect(p.y).toBeCloseTo(125, 3)
  })

  it('marks points behind the camera as not visible', () => {
    const behind = projectWorldToScreen([0, 0, 8], TEST_CAMERA)
    expect(behind.visible).toBe(false)
    expect(behind.depth).toBeLessThan(0)
  })

  it('shifts Phone #1 projected position on steering and includes Phone #2 only in dual-beam mode', () => {
    const rightCfg = makeConfig({ steerAzimuthDeg: 35, steerElevationDeg: 10, dualBeam: false })
    const leftCfg = makeConfig({ steerAzimuthDeg: -35, steerElevationDeg: -10, dualBeam: false })

    const rightPos = computeTargetMarkerPositions(rightCfg, TEST_CAMERA)
    const leftPos = computeTargetMarkerPositions(leftCfg, TEST_CAMERA)

    expect(rightPos.origin.visible).toBe(true)
    expect(rightPos.ue1.visible).toBe(true)
    expect(rightPos.ue2).toBeNull()

    // Positive azimuth (+X) projects to the right of negative azimuth (-X)
    expect(rightPos.ue1.x).toBeGreaterThan(leftPos.ue1.x)
    // Positive elevation (+Y) projects higher (smaller CSS y) than negative elevation (-Y)
    expect(rightPos.ue1.y).toBeLessThan(leftPos.ue1.y)

    const dualCfg = makeConfig({
      dualBeam: true,
      steerAzimuthDeg: 30,
      beam2AzimuthDeg: -30,
    })
    const dualPos = computeTargetMarkerPositions(dualCfg, TEST_CAMERA)
    expect(dualPos.ue2).not.toBeNull()
    expect(dualPos.ue2!.visible).toBe(true)
    expect(dualPos.ue1.x).toBeGreaterThan(dualPos.ue2!.x)
  })
})
