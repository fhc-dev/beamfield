/**
 * Plain-English live state explainer & exact 3D-to-2D camera projection helpers
 * for non-RF visitors and target reticle overlays.
 */

import {
  anglesToDirectionCosines,
  type PhasedArrayConfig,
  type RFMetrics,
  type TaperWindow,
} from './phasedArray'

export type ExplanationTone = 'normal' | 'dual' | 'taper' | 'warning' | 'tracking'

export interface BeamExplanation {
  tone: ExplanationTone
  badge: string
  text: string
}

export interface BeamExplanationOptions {
  isTracking?: boolean
}

export interface CameraProjectionState {
  camPos: readonly [number, number, number]
  camForward: readonly [number, number, number]
  camRight: readonly [number, number, number]
  camUp: readonly [number, number, number]
  fovScale: number
  viewportWidth: number
  viewportHeight: number
}

export interface ProjectedPoint2D {
  x: number
  y: number
  ndcX: number
  ndcY: number
  depth: number
  visible: boolean
}

export interface TargetMarkerPositions {
  origin: ProjectedPoint2D
  ue1: ProjectedPoint2D
  ue2: ProjectedPoint2D | null
}

/** World-space distance from the origin to the Phone UE target reticles (just past the beam tip). */
export const TARGET_MARKER_RADIUS = 2.48

const TAPER_LABELS: Record<TaperWindow, string> = {
  uniform: 'Uniform',
  hann: 'Hann',
  hamming: 'Hamming',
  chebyshev: 'Chebyshev',
}

/**
 * Generate a concise, plain-English 1–2 line explanation of what the 3D volumetric
 * radiation pattern is currently doing.
 */
export function getBeamExplanation(
  config: PhasedArrayConfig,
  metrics: Pick<RFMetrics, 'gratingLobeRisk' | 'firstSidelobeLevelDb'>,
  options?: BeamExplanationOptions,
): BeamExplanation {
  const isTapered = config.taper !== 'uniform'
  const taperLabel = TAPER_LABELS[config.taper]
  const isTracking = Boolean(options?.isTracking)

  if (config.dLambda > 0.55 && metrics.gratingLobeRisk) {
    return {
      tone: 'warning',
      badge: isTracking ? 'Beam Tracking · Grating Warning' : 'Grating Lobe Warning',
      text: isTracking
        ? 'Warning: Tracking Phone #1, but antennas are spaced too far apart (d > 0.5λ), causing fake ghost beams (grating lobes) that waste power and create interference.'
        : 'Warning: Antennas are spaced too far apart (d > 0.5λ), causing fake ghost beams (grating lobes) that waste power and create interference.',
    }
  }

  if (isTracking) {
    if (config.dualBeam) {
      return {
        tone: 'dual',
        badge: 'Beam Tracking',
        text: 'Live 5G Beam Tracking: Phone #1 and Phone #2 are moving across the sector while the phased array continuously steers two independent beams to stay locked on both targets.',
      }
    }
    return {
      tone: 'tracking',
      badge: 'Beam Tracking',
      text: 'Live 5G Beam Tracking: Phone #1 is moving across the sector while the phased array continuously steers the beam to stay locked on target.',
    }
  }

  if (config.dualBeam) {
    const taperNote = isTapered
      ? ` Edge elements are dimmed (${taperLabel} taper) to suppress side-leakage (sidelobes) for cleaner signal isolation.`
      : ''
    return {
      tone: 'dual',
      badge: 'Dual-Beam MU-MIMO',
      text: `Splitting one antenna panel into two independent beams to serve Phone #1 and Phone #2 simultaneously.${taperNote}`,
    }
  }

  if (isTapered) {
    return {
      tone: 'taper',
      badge: `${taperLabel} Taper Active`,
      text: `Focusing 5G radio waves onto Phone #1 with a ${config.nx}×${config.ny} array — edge elements are dimmed (${taperLabel}) to suppress side-leakage (sidelobes) for cleaner signal isolation.`,
    }
  }

  return {
    tone: 'normal',
    badge: 'Live 5G Beamforming',
    text: `Focusing 5G radio waves like a narrow spotlight onto Phone #1 using an ${config.nx}×${config.ny} phased array.`,
  }
}

/**
 * Project a 3D world point onto 2D CSS pixel coordinates using the exact ray-marching
 * camera basis and FOV scale from WebGLBeamRenderer.
 */
export function projectWorldToScreen(
  worldPos: readonly [number, number, number],
  camera: CameraProjectionState,
): ProjectedPoint2D {
  const vx = worldPos[0] - camera.camPos[0]
  const vy = worldPos[1] - camera.camPos[1]
  const vz = worldPos[2] - camera.camPos[2]

  const depth =
    vx * camera.camForward[0] + vy * camera.camForward[1] + vz * camera.camForward[2]
  if (depth <= 0.05 || camera.viewportWidth <= 0 || camera.viewportHeight <= 0) {
    return { x: -9999, y: -9999, ndcX: 0, ndcY: 0, depth, visible: false }
  }

  const xCam = vx * camera.camRight[0] + vy * camera.camRight[1] + vz * camera.camRight[2]
  const yCam = vx * camera.camUp[0] + vy * camera.camUp[1] + vz * camera.camUp[2]
  const aspect = camera.viewportWidth / Math.max(camera.viewportHeight, 1)

  const ndcX = xCam / (depth * camera.fovScale * aspect)
  const ndcY = yCam / (depth * camera.fovScale)

  const x = (ndcX * 0.5 + 0.5) * camera.viewportWidth
  const y = (0.5 - ndcY * 0.5) * camera.viewportHeight
  const visible =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    ndcX >= -1.15 &&
    ndcX <= 1.15 &&
    ndcY >= -1.15 &&
    ndcY <= 1.15

  return { x, y, ndcX, ndcY, depth, visible }
}

/**
 * Compute projected 2D positions for the 5G Array origin, Phone #1 (UE-1), and optional Phone #2 (UE-2).
 */
export function computeTargetMarkerPositions(
  config: PhasedArrayConfig,
  camera: CameraProjectionState,
  radius = TARGET_MARKER_RADIUS,
): TargetMarkerPositions {
  const origin = projectWorldToScreen([0, 0, 0], camera)

  const [ux1, uy1, uz1] = anglesToDirectionCosines(
    config.steerAzimuthDeg,
    config.steerElevationDeg,
  )
  const ue1 = projectWorldToScreen([ux1 * radius, uy1 * radius, uz1 * radius], camera)

  let ue2: ProjectedPoint2D | null = null
  if (config.dualBeam) {
    const [ux2, uy2, uz2] = anglesToDirectionCosines(
      config.beam2AzimuthDeg,
      config.beam2ElevationDeg,
    )
    ue2 = projectWorldToScreen([ux2 * radius, uy2 * radius, uz2 * radius], camera)
  }

  return { origin, ue1, ue2 }
}
