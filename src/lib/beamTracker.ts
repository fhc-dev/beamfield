/**
 * Pure, deterministic 5G NR Beam Tracking trajectory math for moving UE targets.
 *
 * Phone #1 sweeps smoothly across the sector azimuth (-38°..+38°) while undulating
 * gently in elevation (-12°..+16°). When Dual-Beam MU-MIMO is active, Phone #2 follows
 * a complementary counter-path guaranteed to remain angularly separated from Phone #1.
 */

export const TRACK_AZ_MIN_DEG = -60
export const TRACK_AZ_MAX_DEG = 60
export const TRACK_EL_MIN_DEG = -45
export const TRACK_EL_MAX_DEG = 45

export interface TrackedBeamAngles {
  az: number
  el: number
  az2: number
  el2: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Compute smooth, bounded azimuth/elevation trajectories (in degrees) for
 * moving Phone #1 (UE-1) and complementary counter-moving Phone #2 (UE-2).
 */
export function computeTrackedAngles(
  elapsedSeconds: number,
  isDualBeam: boolean,
): TrackedBeamAngles {
  const t = Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0

  // Smooth walking/driving arc (~12.1 s full sector sweep)
  const omega = 0.52
  const phase1 = omega * t

  // Phone #1: azimuth in [-38°, +38°], elevation in [-12°, +16°]
  const rawAz1 = 38 * Math.sin(phase1)
  const rawEl1 = 2 + 14 * Math.cos(phase1)

  // Phone #2: antipodal counter-arc so UE-1 and UE-2 stay >=26° apart at all times
  const rawAz2 = isDualBeam ? -36 * Math.sin(phase1) : -30
  const rawEl2 = isDualBeam ? -1 - 15 * Math.cos(phase1) : 10

  return {
    az: clamp(rawAz1, TRACK_AZ_MIN_DEG, TRACK_AZ_MAX_DEG),
    el: clamp(rawEl1, TRACK_EL_MIN_DEG, TRACK_EL_MAX_DEG),
    az2: clamp(rawAz2, TRACK_AZ_MIN_DEG, TRACK_AZ_MAX_DEG),
    el2: clamp(rawEl2, TRACK_EL_MIN_DEG, TRACK_EL_MAX_DEG),
  }
}
