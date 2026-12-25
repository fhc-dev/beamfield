/**
 * Pure, safe URL query-parameter serialization & hydration for BeamField deep links.
 *
 * Query params:
 * - n: elements per side (4 | 8 | 12 | 16)
 * - d: element spacing in wavelengths (0.30 .. 1.20)
 * - az, el: primary beam azimuth (-60..60) & elevation (-45..45) in degrees
 * - taper: 'uniform' | 'hann' | 'hamming' | 'chebyshev'
 * - dual: '1' | '0' for Dual-Beam MU-MIMO
 * - az2, el2: secondary beam azimuth/elevation when dual is enabled
 * - slice: '0' | '1' | 'x' | 'y' | 'z' ('1' maps to horizontal Y slice, '0' to 'none')
 * - band: optional 'sub6' | 'mmwave'
 */

import {
  BEAM_PRESETS,
  type ArrayDimension,
  type FrequencyBand,
  type PhasedArrayConfig,
  type SlicePlane,
  type TaperWindow,
} from './phasedArray'

export interface BeamUrlState {
  config: PhasedArrayConfig
  slicePlane: SlicePlane
}

const VALID_DIMENSIONS: readonly ArrayDimension[] = [4, 8, 12, 16]
const VALID_TAPERS: readonly TaperWindow[] = ['uniform', 'hann', 'hamming', 'chebyshev']

const MIN_D_LAMBDA = 0.3
const MAX_D_LAMBDA = 1.2
const MIN_AZ_DEG = -60
const MAX_AZ_DEG = 60
const MIN_EL_DEG = -45
const MAX_EL_DEG = 45

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function parseFiniteNumber(raw: string | null): number | null {
  if (raw === null) return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  const num = Number(trimmed)
  return Number.isFinite(num) ? num : null
}

function parseDimension(raw: string | null, fallback: ArrayDimension): ArrayDimension {
  const num = parseFiniteNumber(raw)
  if (num === null) return fallback
  const rounded = Math.round(num)
  let nearest: ArrayDimension = VALID_DIMENSIONS[0]
  let bestDist = Math.abs(rounded - nearest)
  for (let i = 1; i < VALID_DIMENSIONS.length; i++) {
    const candidate = VALID_DIMENSIONS[i]
    const dist = Math.abs(rounded - candidate)
    if (dist < bestDist) {
      bestDist = dist
      nearest = candidate
    }
  }
  return nearest
}

function parseTaper(raw: string | null, fallback: TaperWindow): TaperWindow {
  if (raw === null) return fallback
  const normalized = raw.trim().toLowerCase()
  for (const t of VALID_TAPERS) {
    if (t === normalized) return t
  }
  return fallback
}

function parseBooleanFlag(raw: string | null, fallback: boolean): boolean {
  if (raw === null) return fallback
  const normalized = raw.trim().toLowerCase()
  if (normalized === '1' || normalized === 'true') return true
  if (normalized === '0' || normalized === 'false') return false
  return fallback
}

function parseSlicePlane(raw: string | null, fallback: SlicePlane): SlicePlane {
  if (raw === null) return fallback
  const normalized = raw.trim().toLowerCase()
  if (normalized === '0' || normalized === 'none' || normalized === 'false') return 'none'
  if (normalized === '1' || normalized === 'true' || normalized === 'y') return 'y'
  if (normalized === 'x') return 'x'
  if (normalized === 'z') return 'z'
  return fallback
}

function parseFrequencyBand(raw: string | null, fallback: FrequencyBand): FrequencyBand {
  if (raw === null) return fallback
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'sub6' || normalized === 'sub6_3_5ghz' || normalized === '3.5') {
    return 'sub6_3_5ghz'
  }
  if (normalized === 'mmwave' || normalized === 'mmwave_28ghz' || normalized === '28') {
    return 'mmwave_28ghz'
  }
  return fallback
}

function encodeSliceParam(plane: SlicePlane): string {
  if (plane === 'none') return '0'
  if (plane === 'y') return '1'
  return plane
}

/**
 * Serialize antenna & beam state into a clean, short URL search string (prefixed with `?`).
 */
export function encodeBeamConfigToSearch(state: BeamUrlState): string {
  const { config, slicePlane } = state
  const params = new URLSearchParams()

  params.set('n', String(config.nx))
  params.set('d', clamp(config.dLambda, MIN_D_LAMBDA, MAX_D_LAMBDA).toFixed(2))
  params.set('az', String(Math.round(clamp(config.steerAzimuthDeg, MIN_AZ_DEG, MAX_AZ_DEG))))
  params.set('el', String(Math.round(clamp(config.steerElevationDeg, MIN_EL_DEG, MAX_EL_DEG))))
  params.set('taper', config.taper)
  params.set('dual', config.dualBeam ? '1' : '0')

  if (config.dualBeam) {
    params.set('az2', String(Math.round(clamp(config.beam2AzimuthDeg, MIN_AZ_DEG, MAX_AZ_DEG))))
    params.set('el2', String(Math.round(clamp(config.beam2ElevationDeg, MIN_EL_DEG, MAX_EL_DEG))))
  }

  params.set('slice', encodeSliceParam(slicePlane))

  if (config.frequencyBand === 'mmwave_28ghz') {
    params.set('band', 'mmwave')
  }

  return `?${params.toString()}`
}

/**
 * Parse URL query string into a validated, clamped BeamUrlState, safely falling back
 * to `fallback` for missing or malformed parameters.
 */
export function decodeBeamConfigFromSearch(search: string, fallback: BeamUrlState): BeamUrlState {
  const query = search.startsWith('?') ? search.slice(1) : search
  if (query.trim().length === 0) {
    return {
      config: { ...fallback.config },
      slicePlane: fallback.slicePlane,
    }
  }

  const params = new URLSearchParams(query)

  const dim = parseDimension(params.get('n'), fallback.config.nx)

  const rawD = parseFiniteNumber(params.get('d'))
  const dLambda =
    rawD !== null ? Math.round(clamp(rawD, MIN_D_LAMBDA, MAX_D_LAMBDA) * 100) / 100 : fallback.config.dLambda

  const rawAz = parseFiniteNumber(params.get('az'))
  const steerAzimuthDeg =
    rawAz !== null ? Math.round(clamp(rawAz, MIN_AZ_DEG, MAX_AZ_DEG)) : fallback.config.steerAzimuthDeg

  const rawEl = parseFiniteNumber(params.get('el'))
  const steerElevationDeg =
    rawEl !== null ? Math.round(clamp(rawEl, MIN_EL_DEG, MAX_EL_DEG)) : fallback.config.steerElevationDeg

  const taper = parseTaper(params.get('taper'), fallback.config.taper)
  const dualBeam = parseBooleanFlag(params.get('dual'), fallback.config.dualBeam)

  const rawAz2 = parseFiniteNumber(params.get('az2'))
  const beam2AzimuthDeg =
    rawAz2 !== null ? Math.round(clamp(rawAz2, MIN_AZ_DEG, MAX_AZ_DEG)) : fallback.config.beam2AzimuthDeg

  const rawEl2 = parseFiniteNumber(params.get('el2'))
  const beam2ElevationDeg =
    rawEl2 !== null ? Math.round(clamp(rawEl2, MIN_EL_DEG, MAX_EL_DEG)) : fallback.config.beam2ElevationDeg

  const slicePlane = parseSlicePlane(params.get('slice'), fallback.slicePlane)
  const frequencyBand = parseFrequencyBand(params.get('band'), fallback.config.frequencyBand)

  return {
    config: {
      nx: dim,
      ny: dim,
      dLambda,
      steerAzimuthDeg,
      steerElevationDeg,
      taper,
      frequencyBand,
      dualBeam,
      beam2AzimuthDeg,
      beam2ElevationDeg,
    },
    slicePlane,
  }
}

/**
 * Returns the matching built-in preset ID if the hydrated state matches a preset, else `'custom'`.
 */
export function matchPresetId(state: BeamUrlState): string {
  for (const preset of BEAM_PRESETS) {
    const pc = preset.config
    const sc = state.config
    const sameDual = pc.dualBeam === sc.dualBeam
    const sameBeam2 =
      !pc.dualBeam ||
      (pc.beam2AzimuthDeg === sc.beam2AzimuthDeg && pc.beam2ElevationDeg === sc.beam2ElevationDeg)
    if (
      pc.nx === sc.nx &&
      pc.ny === sc.ny &&
      Math.abs(pc.dLambda - sc.dLambda) < 1e-4 &&
      pc.steerAzimuthDeg === sc.steerAzimuthDeg &&
      pc.steerElevationDeg === sc.steerElevationDeg &&
      pc.taper === sc.taper &&
      pc.frequencyBand === sc.frequencyBand &&
      sameDual &&
      sameBeam2 &&
      (preset.slicePlane ?? 'none') === state.slicePlane
    ) {
      return preset.id
    }
  }
  return 'custom'
}
