import { describe, expect, it } from 'vitest'
import {
  anglesToDirectionCosines,
  BEAM_PRESETS,
  computeRFMetrics,
  computeTaperWeights,
  DEFAULT_CONFIG,
  evaluatePowerGain,
  type PhasedArrayConfig,
} from '../phasedArray'

function makeConfig(overrides: Partial<PhasedArrayConfig> = {}): PhasedArrayConfig {
  return { ...DEFAULT_CONFIG, ...overrides }
}

describe('phasedArray RF physics engine', () => {
  it('computes normalized positive taper weights summing to 1 for all windows', () => {
    const tapers = ['uniform', 'hann', 'hamming', 'chebyshev'] as const
    const sizes = [4, 8, 12, 16] as const

    for (const taper of tapers) {
      for (const n of sizes) {
        const weights = computeTaperWeights(n, taper)
        expect(weights).toHaveLength(n)

        const sum = weights.reduce((acc, w) => acc + w, 0)
        expect(sum).toBeCloseTo(1, 6)

        for (const w of weights) {
          expect(w).toBeGreaterThan(0)
        }

        // Tapered windows must be symmetric around center
        for (let i = 0; i < n / 2; i++) {
          expect(weights[i]).toBeCloseTo(weights[n - 1 - i], 6)
        }
      }
    }
  })

  it('produces uniform array first sidelobe level around -13.2 dB (± 1.0 dB)', () => {
    const metrics8 = computeRFMetrics(makeConfig({ nx: 8, ny: 8, taper: 'uniform', dLambda: 0.5 }))
    expect(metrics8.firstSidelobeLevelDb).toBeGreaterThan(-14.2)
    expect(metrics8.firstSidelobeLevelDb).toBeLessThan(-12.2)

    const metrics16 = computeRFMetrics(
      makeConfig({ nx: 16, ny: 16, taper: 'uniform', dLambda: 0.5 }),
    )
    expect(metrics16.firstSidelobeLevelDb).toBeGreaterThan(-14.2)
    expect(metrics16.firstSidelobeLevelDb).toBeLessThan(-12.2)
  })

  it('significantly lowers sidelobe level with Hann, Hamming, and Chebyshev tapering', () => {
    const uniformMetrics = computeRFMetrics(
      makeConfig({ nx: 12, ny: 12, taper: 'uniform', dLambda: 0.5 }),
    )
    const hannMetrics = computeRFMetrics(
      makeConfig({ nx: 12, ny: 12, taper: 'hann', dLambda: 0.5 }),
    )
    const hammingMetrics = computeRFMetrics(
      makeConfig({ nx: 12, ny: 12, taper: 'hamming', dLambda: 0.5 }),
    )
    const chebyshevMetrics = computeRFMetrics(
      makeConfig({ nx: 12, ny: 12, taper: 'chebyshev', dLambda: 0.5 }),
    )

    expect(hannMetrics.firstSidelobeLevelDb).toBeLessThan(-25)
    expect(hammingMetrics.firstSidelobeLevelDb).toBeLessThan(-25)
    expect(chebyshevMetrics.firstSidelobeLevelDb).toBeLessThan(-28)

    expect(hannMetrics.firstSidelobeLevelDb).toBeLessThan(uniformMetrics.firstSidelobeLevelDb - 10)
    expect(chebyshevMetrics.firstSidelobeLevelDb).toBeLessThan(
      uniformMetrics.firstSidelobeLevelDb - 14,
    )
  })

  it('steers the main lobe peak accurately to steerAzimuthDeg and steerElevationDeg', () => {
    const targetAz = 32
    const targetEl = -18
    const cfg = makeConfig({
      nx: 12,
      ny: 12,
      dLambda: 0.5,
      steerAzimuthDeg: targetAz,
      steerElevationDeg: targetEl,
      taper: 'uniform',
    })

    const metrics = computeRFMetrics(cfg)
    expect(Math.abs(metrics.peakAzimuthDeg - targetAz)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(metrics.peakElevationDeg - targetEl)).toBeLessThanOrEqual(0.5)

    // Verify direct power gain at steered direction equals unity (0 dB)
    const [ux, uy] = anglesToDirectionCosines(targetAz, targetEl)
    expect(evaluatePowerGain(cfg, ux, uy)).toBeCloseTo(1.0, 6)
  })

  it('narrows HPBW and increases peakDirectivityDbi for 16×16 vs 4×4 arrays', () => {
    const small = computeRFMetrics(makeConfig({ nx: 4, ny: 4, dLambda: 0.5, taper: 'uniform' }))
    const medium = computeRFMetrics(makeConfig({ nx: 8, ny: 8, dLambda: 0.5, taper: 'uniform' }))
    const large = computeRFMetrics(makeConfig({ nx: 16, ny: 16, dLambda: 0.5, taper: 'uniform' }))

    // Larger aperture => narrower half-power beamwidth
    expect(large.hpbwAzimuthDeg).toBeLessThan(medium.hpbwAzimuthDeg)
    expect(medium.hpbwAzimuthDeg).toBeLessThan(small.hpbwAzimuthDeg)
    expect(large.hpbwElevationDeg).toBeLessThan(small.hpbwElevationDeg)

    // 16x16 has 16x more elements than 4x4 (~12 dB directivity increase)
    expect(large.peakDirectivityDbi).toBeGreaterThan(medium.peakDirectivityDbi + 5)
    expect(medium.peakDirectivityDbi).toBeGreaterThan(small.peakDirectivityDbi + 5)
    expect(large.peakDirectivityDbi - small.peakDirectivityDbi).toBeGreaterThan(10.5)
  })

  it('triggers gratingLobeRisk when dLambda > 1 / (1 + sin(|steer|))', () => {
    const steerDeg = 30 // sin(30°) = 0.5 => threshold = 1 / 1.5 = 0.6667
    const expectedThreshold = 1 / (1 + Math.sin((steerDeg * Math.PI) / 180))

    const safe = computeRFMetrics(
      makeConfig({ steerAzimuthDeg: steerDeg, steerElevationDeg: 0, dLambda: 0.62 }),
    )
    expect(safe.gratingLobeThreshold).toBeCloseTo(expectedThreshold, 5)
    expect(safe.gratingLobeRisk).toBe(false)

    const risky = computeRFMetrics(
      makeConfig({ steerAzimuthDeg: steerDeg, steerElevationDeg: 0, dLambda: 0.75 }),
    )
    expect(risky.gratingLobeThreshold).toBeCloseTo(expectedThreshold, 5)
    expect(risky.gratingLobeRisk).toBe(true)

    // Built-in Grating Lobe Demo preset must trigger risk
    const gratingPreset = BEAM_PRESETS.find((p) => p.id === 'grating-lobe')
    expect(gratingPreset).toBeDefined()
    const presetMetrics = computeRFMetrics(gratingPreset!.config)
    expect(presetMetrics.gratingLobeRisk).toBe(true)
  })

  it('synthesizes two distinct main beams in Dual-Beam MU-MIMO mode', () => {
    const cfg = makeConfig({
      nx: 12,
      ny: 12,
      dLambda: 0.5,
      taper: 'hamming',
      steerAzimuthDeg: 30,
      steerElevationDeg: 0,
      dualBeam: true,
      beam2AzimuthDeg: -30,
      beam2ElevationDeg: 0,
    })
    const metrics = computeRFMetrics(cfg)

    // Both +30° and -30° should be near 0 dB while boresight (0°) is deeply nulled
    const sampleAt = (deg: number) =>
      metrics.azimuthCut.find((s) => Math.abs(s.angleDeg - deg) < 0.01)!

    expect(sampleAt(30).dbGain).toBeGreaterThan(-1.0)
    expect(sampleAt(-30).dbGain).toBeGreaterThan(-1.0)
    expect(sampleAt(0).dbGain).toBeLessThan(-18.0)
  })
})
