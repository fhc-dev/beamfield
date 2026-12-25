/**
 * Pure TypeScript 5G NR Massive MIMO Uniform Planar Array (UPA) RF Physics Engine.
 *
 * Coordinate convention:
 * - The UPA lies in the XY plane (z = 0), centered at the origin.
 * - Boresight is along +Z.
 * - Direction vector for azimuth (phi) and elevation (theta):
 *     u_x = cos(theta) * sin(phi)
 *     u_y = sin(theta)
 *     u_z = cos(theta) * cos(phi)
 */

export type ArrayDimension = 4 | 8 | 12 | 16
export type TaperWindow = 'uniform' | 'hann' | 'hamming' | 'chebyshev'
export type FrequencyBand = 'sub6_3_5ghz' | 'mmwave_28ghz'
export type SlicePlane = 'none' | 'x' | 'y' | 'z'

export interface PhasedArrayConfig {
  nx: ArrayDimension
  ny: ArrayDimension
  dLambda: number // Element spacing in wavelengths (0.30 .. 1.20)
  steerAzimuthDeg: number // -60 .. +60
  steerElevationDeg: number // -45 .. +45
  taper: TaperWindow
  frequencyBand: FrequencyBand
  dualBeam: boolean
  beam2AzimuthDeg: number // -60 .. +60
  beam2ElevationDeg: number // -45 .. +45
}

export interface FrequencySpec {
  id: FrequencyBand
  label: string
  shortLabel: string
  frequencyGhz: number
  wavelengthMm: number
}

export interface ComplexNumber {
  re: number
  im: number
}

export interface PatternCutSample {
  angleDeg: number
  linearGain: number
  dbGain: number
}

export interface RFMetrics {
  peakDirectivityDbi: number
  hpbwAzimuthDeg: number
  hpbwElevationDeg: number
  firstSidelobeLevelDb: number
  gratingLobeRisk: boolean
  gratingLobeThreshold: number
  taperEfficiency: number
  apertureWidthMm: number
  apertureHeightMm: number
  elementCount: number
  azimuthCut: PatternCutSample[]
  elevationCut: PatternCutSample[]
  peakAzimuthDeg: number
  peakElevationDeg: number
}

export interface BeamPreset {
  id: string
  name: string
  shortName: string
  description: string
  config: PhasedArrayConfig
  exposure?: number
  slicePlane?: SlicePlane
}

export const FREQUENCY_SPECS: Record<FrequencyBand, FrequencySpec> = {
  sub6_3_5ghz: {
    id: 'sub6_3_5ghz',
    label: '3.5 GHz Sub-6 (n78)',
    shortLabel: '3.5 GHz',
    frequencyGhz: 3.5,
    wavelengthMm: 299.792458 / 3.5,
  },
  mmwave_28ghz: {
    id: 'mmwave_28ghz',
    label: '28 GHz mmWave (n257)',
    shortLabel: '28 GHz',
    frequencyGhz: 28.0,
    wavelengthMm: 299.792458 / 28.0,
  },
}

export const DEFAULT_CONFIG: PhasedArrayConfig = {
  nx: 8,
  ny: 8,
  dLambda: 0.5,
  steerAzimuthDeg: 0,
  steerElevationDeg: 0,
  taper: 'uniform',
  frequencyBand: 'sub6_3_5ghz',
  dualBeam: false,
  beam2AzimuthDeg: -28,
  beam2ElevationDeg: 10,
}

export const BEAM_PRESETS: BeamPreset[] = [
  {
    id: 'sub6-boresight',
    name: '5G Sub-6 8×8 Bore-sight',
    shortName: 'Sub-6 8×8',
    description: 'Standard 3.5 GHz n78 64-element UPA with half-wavelength spacing at boresight.',
    config: {
      nx: 8,
      ny: 8,
      dLambda: 0.5,
      steerAzimuthDeg: 0,
      steerElevationDeg: 0,
      taper: 'uniform',
      frequencyBand: 'sub6_3_5ghz',
      dualBeam: false,
      beam2AzimuthDeg: -30,
      beam2ElevationDeg: 10,
    },
    exposure: 1.15,
    slicePlane: 'none',
  },
  {
    id: 'mmwave-steered',
    name: 'mmWave 16×16 Steered',
    shortName: 'mmWave 16×16',
    description: 'High-gain 28 GHz 256-element pencil beam steered to +28° azimuth, +14° elevation.',
    config: {
      nx: 16,
      ny: 16,
      dLambda: 0.5,
      steerAzimuthDeg: 28,
      steerElevationDeg: 14,
      taper: 'uniform',
      frequencyBand: 'mmwave_28ghz',
      dualBeam: false,
      beam2AzimuthDeg: -28,
      beam2ElevationDeg: -10,
    },
    exposure: 1.25,
    slicePlane: 'none',
  },
  {
    id: 'chebyshev-suppressed',
    name: 'Sidelobe Suppressed (Chebyshev)',
    shortName: 'Chebyshev -30 dB',
    description: 'Dolph-Chebyshev amplitude taper achieving equiripple -30 dB sidelobe suppression.',
    config: {
      nx: 12,
      ny: 12,
      dLambda: 0.5,
      steerAzimuthDeg: 15,
      steerElevationDeg: 0,
      taper: 'chebyshev',
      frequencyBand: 'mmwave_28ghz',
      dualBeam: false,
      beam2AzimuthDeg: -25,
      beam2ElevationDeg: 0,
    },
    exposure: 1.3,
    slicePlane: 'none',
  },
  {
    id: 'grating-lobe',
    name: 'Grating Lobe Demo (d=0.95λ)',
    shortName: 'Grating 0.95λ',
    description: 'Spatial aliasing when element spacing exceeds 1 / (1 + sin|θ|), spawning a false grating beam.',
    config: {
      nx: 8,
      ny: 8,
      dLambda: 0.95,
      steerAzimuthDeg: 26,
      steerElevationDeg: 0,
      taper: 'uniform',
      frequencyBand: 'mmwave_28ghz',
      dualBeam: false,
      beam2AzimuthDeg: -26,
      beam2ElevationDeg: 0,
    },
    exposure: 1.15,
    slicePlane: 'none',
  },
  {
    id: 'dual-beam-mumimo',
    name: 'Dual-Beam MU-MIMO',
    shortName: 'Dual MU-MIMO',
    description: 'Complex weight superposition synthesizing two simultaneous independent 5G user beams.',
    config: {
      nx: 12,
      ny: 12,
      dLambda: 0.5,
      steerAzimuthDeg: 32,
      steerElevationDeg: 12,
      taper: 'hamming',
      frequencyBand: 'mmwave_28ghz',
      dualBeam: true,
      beam2AzimuthDeg: -30,
      beam2ElevationDeg: -14,
    },
    exposure: 1.35,
    slicePlane: 'none',
  },
]

const DEG_TO_RAD = Math.PI / 180
const TWO_PI = Math.PI * 2
const MIN_DB = -50

export function degToRad(deg: number): number {
  return deg * DEG_TO_RAD
}

/**
 * Convert azimuth (phi) and elevation (theta) in degrees to direction cosines (ux, uy, uz).
 */
export function anglesToDirectionCosines(
  azimuthDeg: number,
  elevationDeg: number,
): [number, number, number] {
  const phi = degToRad(azimuthDeg)
  const theta = degToRad(elevationDeg)
  const cosTheta = Math.cos(theta)
  return [cosTheta * Math.sin(phi), Math.sin(theta), cosTheta * Math.cos(phi)]
}

/**
 * Evaluate Chebyshev polynomial of the first kind T_m(x).
 */
function chebyshevPoly(m: number, x: number): number {
  if (x > 1) {
    return Math.cosh(m * Math.acosh(x))
  }
  if (x < -1) {
    const sign = m % 2 === 0 ? 1 : -1
    return sign * Math.cosh(m * Math.acosh(-x))
  }
  return Math.cos(m * Math.acos(x))
}

/**
 * Compute normalized 1D amplitude tapering weights for an N-element linear axis.
 * Weights are strictly positive and normalized so sum(w) === 1.
 */
export function computeTaperWeights(n: number, taper: TaperWindow, chebyshevSllDb = 30): number[] {
  if (n <= 1) return [1]

  const raw = new Array<number>(n)

  if (taper === 'uniform') {
    raw.fill(1)
  } else if (taper === 'hann') {
    // Centered raised-cosine window (avoids zeroing edge elements on small arrays)
    for (let i = 0; i < n; i++) {
      raw[i] = 0.5 * (1 - Math.cos((TWO_PI * (i + 1)) / (n + 1)))
    }
  } else if (taper === 'hamming') {
    for (let i = 0; i < n; i++) {
      raw[i] = 0.54 - 0.46 * Math.cos((TWO_PI * i) / (n - 1))
    }
  } else {
    // Exact Dolph-Chebyshev synthesis targeting -chebyshevSllDb equiripple sidelobes
    const order = n - 1
    const r = Math.pow(10, chebyshevSllDb / 20)
    const beta = Math.cosh(Math.acosh(r) / order)

    const spectral = new Array<number>(n)
    for (let k = 0; k < n; k++) {
      spectral[k] = chebyshevPoly(order, beta * Math.cos((Math.PI * k) / n))
    }

    const half = (n - 1) * 0.5
    for (let i = 0; i < n; i++) {
      const m = i - half
      let acc = 0
      for (let k = 0; k < n; k++) {
        acc += spectral[k] * Math.cos((TWO_PI * k * m) / n)
      }
      raw[i] = Math.max(1e-6, acc / n)
    }
  }

  let sum = 0
  for (let i = 0; i < n; i++) {
    sum += raw[i]
  }
  const invSum = sum > 0 ? 1 / sum : 1 / n
  for (let i = 0; i < n; i++) {
    raw[i] *= invSum
  }
  return raw
}

/**
 * Evaluate a single 1D complex array factor along one axis given direction cosine delta (u - u0).
 */
export function evaluate1DArrayFactor(
  weights: readonly number[],
  dLambda: number,
  deltaU: number,
): ComplexNumber {
  const n = weights.length
  const half = (n - 1) * 0.5
  const kDelta = TWO_PI * dLambda * deltaU
  let re = 0
  let im = 0
  for (let i = 0; i < n; i++) {
    const phase = (i - half) * kDelta
    const w = weights[i]
    re += w * Math.cos(phase)
    im += w * Math.sin(phase)
  }
  return { re, im }
}

/**
 * Evaluate complex 2D UPA array factor at direction cosines (ux, uy).
 * In Dual-Beam MU-MIMO mode, uses exact complex weight superposition of both beams.
 */
export function evaluateComplexArrayFactor(
  config: PhasedArrayConfig,
  ux: number,
  uy: number,
  wx?: readonly number[],
  wy?: readonly number[],
): ComplexNumber {
  const weightsX = wx ?? computeTaperWeights(config.nx, config.taper)
  const weightsY = wy ?? computeTaperWeights(config.ny, config.taper)

  const [ux1, uy1] = anglesToDirectionCosines(config.steerAzimuthDeg, config.steerElevationDeg)
  const afx1 = evaluate1DArrayFactor(weightsX, config.dLambda, ux - ux1)
  const afy1 = evaluate1DArrayFactor(weightsY, config.dLambda, uy - uy1)

  const re1 = afx1.re * afy1.re - afx1.im * afy1.im
  const im1 = afx1.re * afy1.im + afx1.im * afy1.re

  if (!config.dualBeam) {
    return { re: re1, im: im1 }
  }

  const [ux2, uy2] = anglesToDirectionCosines(config.beam2AzimuthDeg, config.beam2ElevationDeg)
  const afx2 = evaluate1DArrayFactor(weightsX, config.dLambda, ux - ux2)
  const afy2 = evaluate1DArrayFactor(weightsY, config.dLambda, uy - uy2)

  const re2 = afx2.re * afy2.re - afx2.im * afy2.im
  const im2 = afx2.re * afy2.im + afx2.im * afy2.re

  return {
    re: 0.5 * (re1 + re2),
    im: 0.5 * (im1 + im2),
  }
}

/**
 * Evaluate linear power gain |AF(ux, uy)|^2 normalized so peak single-beam boresight gain = 1.
 */
export function evaluatePowerGain(
  config: PhasedArrayConfig,
  ux: number,
  uy: number,
  wx?: readonly number[],
  wy?: readonly number[],
): number {
  const c = evaluateComplexArrayFactor(config, ux, uy, wx, wy)
  return c.re * c.re + c.im * c.im
}

/**
 * Convert linear power ratio to dB, clamped at floorDb.
 */
export function linearPowerToDb(power: number, floorDb = MIN_DB): number {
  if (power <= 1e-12) return floorDb
  return Math.max(floorDb, 10 * Math.log10(power))
}

/**
 * Build a 1D lookup table of complex array factor values over u in [-1, 1] for fast numerical integration.
 */
function build1DFactorLut(
  weights: readonly number[],
  dLambda: number,
  uSteer: number,
  bins: number,
): { re: Float64Array; im: Float64Array } {
  const re = new Float64Array(bins + 1)
  const im = new Float64Array(bins + 1)
  for (let b = 0; b <= bins; b++) {
    const u = -1 + (2 * b) / bins
    const val = evaluate1DArrayFactor(weights, dLambda, u - uSteer)
    re[b] = val.re
    im[b] = val.im
  }
  return { re, im }
}

function sampleLut(lut: { re: Float64Array; im: Float64Array }, u: number, bins: number): [number, number] {
  const t = (u + 1) * 0.5 * bins
  const idx = Math.max(0, Math.min(bins - 1, Math.floor(t)))
  const frac = t - idx
  const re = lut.re[idx] + (lut.re[idx + 1] - lut.re[idx]) * frac
  const im = lut.im[idx] + (lut.im[idx + 1] - lut.im[idx]) * frac
  return [re, im]
}

/**
 * Numerically integrate peak directivity (dBi) over the forward hemisphere (2*pi sr)
 * assuming a metallic ground-plane UPA (typical 5G NR patch panel).
 */
function computeHemisphereDirectivityDbi(
  config: PhasedArrayConfig,
  wx: readonly number[],
  wy: readonly number[],
): number {
  const bins = 1024
  const [ux1, uy1] = anglesToDirectionCosines(config.steerAzimuthDeg, config.steerElevationDeg)
  const lutX1 = build1DFactorLut(wx, config.dLambda, ux1, bins)
  const lutY1 = build1DFactorLut(wy, config.dLambda, uy1, bins)

  let lutX2: { re: Float64Array; im: Float64Array } | null = null
  let lutY2: { re: Float64Array; im: Float64Array } | null = null
  if (config.dualBeam) {
    const [ux2, uy2] = anglesToDirectionCosines(config.beam2AzimuthDeg, config.beam2ElevationDeg)
    lutX2 = build1DFactorLut(wx, config.dLambda, ux2, bins)
    lutY2 = build1DFactorLut(wy, config.dLambda, uy2, bins)
  }

  // Peak power at steered target(s)
  let peakPower = evaluatePowerGain(config, ux1, uy1, wx, wy)
  if (config.dualBeam) {
    const [ux2, uy2] = anglesToDirectionCosines(config.beam2AzimuthDeg, config.beam2ElevationDeg)
    peakPower = Math.max(peakPower, evaluatePowerGain(config, ux2, uy2, wx, wy))
  }

  // Midpoint spherical quadrature over forward hemisphere: alpha in [0, pi/2], beta in [0, 2*pi)
  const nAlpha = 96
  const nBeta = 144
  const dAlpha = (Math.PI * 0.5) / nAlpha
  const dBeta = TWO_PI / nBeta

  const cosBeta = new Float64Array(nBeta)
  const sinBeta = new Float64Array(nBeta)
  for (let j = 0; j < nBeta; j++) {
    const beta = (j + 0.5) * dBeta
    cosBeta[j] = Math.cos(beta)
    sinBeta[j] = Math.sin(beta)
  }

  let radiatedIntegral = 0
  let maxSampledPower = peakPower

  for (let i = 0; i < nAlpha; i++) {
    const alpha = (i + 0.5) * dAlpha
    const sinA = Math.sin(alpha)
    const solidWeight = sinA * dAlpha * dBeta

    let ringSum = 0
    for (let j = 0; j < nBeta; j++) {
      const ux = sinA * cosBeta[j]
      const uy = sinA * sinBeta[j]

      const [rx1, ix1] = sampleLut(lutX1, ux, bins)
      const [ry1, iy1] = sampleLut(lutY1, uy, bins)
      let re = rx1 * ry1 - ix1 * iy1
      let im = rx1 * iy1 + ix1 * ry1

      if (lutX2 && lutY2) {
        const [rx2, ix2] = sampleLut(lutX2, ux, bins)
        const [ry2, iy2] = sampleLut(lutY2, uy, bins)
        re = 0.5 * (re + (rx2 * ry2 - ix2 * iy2))
        im = 0.5 * (im + (rx2 * iy2 + ix2 * ry2))
      }

      const p = re * re + im * im
      if (p > maxSampledPower) maxSampledPower = p
      ringSum += p
    }
    radiatedIntegral += ringSum * solidWeight
  }

  if (radiatedIntegral <= 1e-12) return 0
  const directivityLinear = (4 * Math.PI * maxSampledPower) / radiatedIntegral
  return 10 * Math.log10(Math.max(1e-6, directivityLinear))
}

/**
 * Measure -3 dB Half-Power Beamwidth (HPBW) around a target peak index in a 1D pattern cut.
 */
function measureHpbwDeg(samples: readonly PatternCutSample[], peakIdx: number): number {
  const halfPowerDb = samples[peakIdx].dbGain - 3.0103
  const n = samples.length

  let leftAngle = samples[0].angleDeg
  for (let i = peakIdx; i > 0; i--) {
    const curr = samples[i].dbGain
    const prev = samples[i - 1].dbGain
    if (prev <= halfPowerDb) {
      const denom = curr - prev
      const frac = denom > 1e-9 ? (curr - halfPowerDb) / denom : 0
      leftAngle = samples[i].angleDeg - frac * (samples[i].angleDeg - samples[i - 1].angleDeg)
      break
    }
  }

  let rightAngle = samples[n - 1].angleDeg
  for (let i = peakIdx; i < n - 1; i++) {
    const curr = samples[i].dbGain
    const next = samples[i + 1].dbGain
    if (next <= halfPowerDb) {
      const denom = curr - next
      const frac = denom > 1e-9 ? (curr - halfPowerDb) / denom : 0
      rightAngle = samples[i].angleDeg + frac * (samples[i + 1].angleDeg - samples[i].angleDeg)
      break
    }
  }

  return Math.max(0.1, rightAngle - leftAngle)
}

/**
 * Find the highest sidelobe level (dB relative to main peak) on a 1D pattern cut.
 * Walks past the first nulls on either side of the main lobe(s) and finds the maximum sidelobe peak.
 */
function measureSidelobeLevelDb(
  samples: readonly PatternCutSample[],
  mainPeakIdx: number,
  secondaryAngleDeg?: number,
): number {
  const n = samples.length
  const peakDb = samples[mainPeakIdx].dbGain

  // Find left first null from mainPeakIdx
  let leftNullIdx = 0
  for (let i = mainPeakIdx - 1; i > 0; i--) {
    if (samples[i].dbGain <= samples[i - 1].dbGain && samples[i].dbGain < peakDb - 1.5) {
      leftNullIdx = i
      break
    }
  }

  // Find right first null from mainPeakIdx
  let rightNullIdx = n - 1
  for (let i = mainPeakIdx + 1; i < n - 1; i++) {
    if (samples[i].dbGain <= samples[i + 1].dbGain && samples[i].dbGain < peakDb - 1.5) {
      rightNullIdx = i
      break
    }
  }

  // If dual-beam, also exclude the main lobe region of beam 2
  let secLeftIdx = -1
  let secRightIdx = -1
  if (secondaryAngleDeg !== undefined) {
    let bestIdx = 0
    let bestDist = Infinity
    for (let i = 0; i < n; i++) {
      const d = Math.abs(samples[i].angleDeg - secondaryAngleDeg)
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    // Refine to local maximum near secondaryAngleDeg
    let secPeakIdx = bestIdx
    const searchWindow = 10
    for (
      let i = Math.max(0, bestIdx - searchWindow);
      i <= Math.min(n - 1, bestIdx + searchWindow);
      i++
    ) {
      if (samples[i].dbGain > samples[secPeakIdx].dbGain) {
        secPeakIdx = i
      }
    }
    secLeftIdx = secPeakIdx
    for (let i = secPeakIdx - 1; i > 0; i--) {
      if (samples[i].dbGain <= samples[i - 1].dbGain) {
        secLeftIdx = i
        break
      }
    }
    secRightIdx = secPeakIdx
    for (let i = secPeakIdx + 1; i < n - 1; i++) {
      if (samples[i].dbGain <= samples[i + 1].dbGain) {
        secRightIdx = i
        break
      }
    }
  }

  let maxSidelobeDb = MIN_DB
  for (let i = 0; i < n; i++) {
    const insideMain = i >= leftNullIdx && i <= rightNullIdx
    const insideSecondary = secLeftIdx >= 0 && i >= secLeftIdx && i <= secRightIdx
    if (!insideMain && !insideSecondary) {
      if (samples[i].dbGain > maxSidelobeDb) {
        maxSidelobeDb = samples[i].dbGain
      }
    }
  }

  return maxSidelobeDb - peakDb
}

/**
 * Compute full 2D pattern cuts and exact RF metrics for a given UPA configuration.
 */
export function computeRFMetrics(config: PhasedArrayConfig): RFMetrics {
  const wx = computeTaperWeights(config.nx, config.taper)
  const wy = computeTaperWeights(config.ny, config.taper)

  // Taper illumination efficiency (eta_t = (sum w)^2 / (N * sum w^2))
  let sumSqX = 0
  for (let i = 0; i < wx.length; i++) sumSqX += wx[i] * wx[i]
  let sumSqY = 0
  for (let j = 0; j < wy.length; j++) sumSqY += wy[j] * wy[j]
  const taperEfficiency = (1 / (config.nx * sumSqX)) * (1 / (config.ny * sumSqY))

  // Sample Azimuth cut (-90..+90 deg at 0.5 deg steps) through steered elevation plane
  const stepDeg = 0.5
  const sampleCount = Math.round(180 / stepDeg) + 1 // 361 samples
  const rawAzPower = new Float64Array(sampleCount)
  const rawElPower = new Float64Array(sampleCount)

  let maxAzPower = 1e-12
  let maxElPower = 1e-12

  for (let i = 0; i < sampleCount; i++) {
    const angle = -90 + i * stepDeg
    const [uxAz, uyAz] = anglesToDirectionCosines(angle, config.steerElevationDeg)
    const pAz = evaluatePowerGain(config, uxAz, uyAz, wx, wy)
    rawAzPower[i] = pAz
    if (pAz > maxAzPower) maxAzPower = pAz

    const [uxEl, uyEl] = anglesToDirectionCosines(config.steerAzimuthDeg, angle)
    const pEl = evaluatePowerGain(config, uxEl, uyEl, wx, wy)
    rawElPower[i] = pEl
    if (pEl > maxElPower) maxElPower = pEl
  }

  const refPower = Math.max(maxAzPower, maxElPower, 1e-12)
  const azimuthCut: PatternCutSample[] = new Array(sampleCount)
  const elevationCut: PatternCutSample[] = new Array(sampleCount)

  let azPeakIdx = 0
  let elPeakIdx = 0
  let azNearestPeakIdx = Math.round((config.steerAzimuthDeg + 90) / stepDeg)
  let elNearestPeakIdx = Math.round((config.steerElevationDeg + 90) / stepDeg)

  for (let i = 0; i < sampleCount; i++) {
    const angle = -90 + i * stepDeg
    const normAz = rawAzPower[i] / refPower
    const normEl = rawElPower[i] / refPower
    azimuthCut[i] = {
      angleDeg: angle,
      linearGain: normAz,
      dbGain: linearPowerToDb(normAz),
    }
    elevationCut[i] = {
      angleDeg: angle,
      linearGain: normEl,
      dbGain: linearPowerToDb(normEl),
    }
    if (rawAzPower[i] >= rawAzPower[azPeakIdx]) azPeakIdx = i
    if (rawElPower[i] >= rawElPower[elPeakIdx]) elPeakIdx = i
  }

  // For single-beam mode use global cut peak; for dual-beam refine peak around primary steer angle
  if (config.dualBeam) {
    const win = 16
    let bestAz = azNearestPeakIdx
    for (
      let i = Math.max(0, azNearestPeakIdx - win);
      i <= Math.min(sampleCount - 1, azNearestPeakIdx + win);
      i++
    ) {
      if (azimuthCut[i].linearGain > azimuthCut[bestAz].linearGain) bestAz = i
    }
    azNearestPeakIdx = bestAz

    let bestEl = elNearestPeakIdx
    for (
      let i = Math.max(0, elNearestPeakIdx - win);
      i <= Math.min(sampleCount - 1, elNearestPeakIdx + win);
      i++
    ) {
      if (elevationCut[i].linearGain > elevationCut[bestEl].linearGain) bestEl = i
    }
    elNearestPeakIdx = bestEl
  } else {
    azNearestPeakIdx = azPeakIdx
    elNearestPeakIdx = elPeakIdx
  }

  const hpbwAzimuthDeg = measureHpbwDeg(azimuthCut, azNearestPeakIdx)
  const hpbwElevationDeg = measureHpbwDeg(elevationCut, elNearestPeakIdx)

  const sllAz = measureSidelobeLevelDb(
    azimuthCut,
    azNearestPeakIdx,
    config.dualBeam ? config.beam2AzimuthDeg : undefined,
  )
  const sllEl = measureSidelobeLevelDb(
    elevationCut,
    elNearestPeakIdx,
    config.dualBeam ? config.beam2ElevationDeg : undefined,
  )
  const firstSidelobeLevelDb = Math.max(sllAz, sllEl)

  // Grating lobe condition: d / lambda > 1 / (1 + sin(|theta_max|))
  const maxSinSteer = Math.max(
    Math.abs(Math.sin(degToRad(config.steerAzimuthDeg))),
    Math.abs(Math.sin(degToRad(config.steerElevationDeg))),
    config.dualBeam ? Math.abs(Math.sin(degToRad(config.beam2AzimuthDeg))) : 0,
    config.dualBeam ? Math.abs(Math.sin(degToRad(config.beam2ElevationDeg))) : 0,
  )
  const gratingLobeThreshold = 1 / (1 + maxSinSteer)
  const gratingLobeRisk = config.dLambda > gratingLobeThreshold

  const peakDirectivityDbi = computeHemisphereDirectivityDbi(config, wx, wy)

  const freqSpec = FREQUENCY_SPECS[config.frequencyBand]
  const apertureWidthMm = config.nx * config.dLambda * freqSpec.wavelengthMm
  const apertureHeightMm = config.ny * config.dLambda * freqSpec.wavelengthMm

  return {
    peakDirectivityDbi,
    hpbwAzimuthDeg,
    hpbwElevationDeg,
    firstSidelobeLevelDb,
    gratingLobeRisk,
    gratingLobeThreshold,
    taperEfficiency,
    apertureWidthMm,
    apertureHeightMm,
    elementCount: config.nx * config.ny,
    azimuthCut,
    elevationCut,
    peakAzimuthDeg: azimuthCut[azNearestPeakIdx].angleDeg,
    peakElevationDeg: elevationCut[elNearestPeakIdx].angleDeg,
  }
}
