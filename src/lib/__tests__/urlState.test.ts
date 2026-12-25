import { describe, expect, it } from 'vitest'
import { BEAM_PRESETS, DEFAULT_CONFIG } from '../phasedArray'
import {
  decodeBeamConfigFromSearch,
  encodeBeamConfigToSearch,
  matchPresetId,
  type BeamUrlState,
} from '../urlState'

const FALLBACK: BeamUrlState = {
  config: { ...DEFAULT_CONFIG },
  slicePlane: 'none',
}

describe('urlState deep-link serialization & validation', () => {
  it('round-trips a standard single-beam configuration cleanly', () => {
    const state: BeamUrlState = {
      config: {
        nx: 16,
        ny: 16,
        dLambda: 0.5,
        steerAzimuthDeg: 28,
        steerElevationDeg: 14,
        taper: 'chebyshev',
        frequencyBand: 'mmwave_28ghz',
        dualBeam: false,
        beam2AzimuthDeg: -28,
        beam2ElevationDeg: 10,
      },
      slicePlane: 'none',
    }

    const search = encodeBeamConfigToSearch(state)
    expect(search.startsWith('?')).toBe(true)

    const params = new URLSearchParams(search)
    expect(params.get('n')).toBe('16')
    expect(params.get('d')).toBe('0.50')
    expect(params.get('az')).toBe('28')
    expect(params.get('el')).toBe('14')
    expect(params.get('taper')).toBe('chebyshev')
    expect(params.get('dual')).toBe('0')
    expect(params.get('az2')).toBeNull()
    expect(params.get('el2')).toBeNull()
    expect(params.get('slice')).toBe('0')

    const decoded = decodeBeamConfigFromSearch(search, FALLBACK)
    expect(decoded.config.nx).toBe(16)
    expect(decoded.config.ny).toBe(16)
    expect(decoded.config.dLambda).toBe(0.5)
    expect(decoded.config.steerAzimuthDeg).toBe(28)
    expect(decoded.config.steerElevationDeg).toBe(14)
    expect(decoded.config.taper).toBe('chebyshev')
    expect(decoded.config.dualBeam).toBe(false)
    expect(decoded.config.frequencyBand).toBe('mmwave_28ghz')
    expect(decoded.slicePlane).toBe('none')
  })

  it('round-trips Grating Lobe preset with 2D slice enabled (slice=1)', () => {
    const gratingPreset = BEAM_PRESETS.find((p) => p.id === 'grating-lobe')!
    const state: BeamUrlState = {
      config: { ...gratingPreset.config },
      slicePlane: 'y',
    }

    const search = encodeBeamConfigToSearch(state)
    const params = new URLSearchParams(search)
    expect(params.get('n')).toBe('8')
    expect(params.get('d')).toBe('0.95')
    expect(params.get('az')).toBe('26')
    expect(params.get('el')).toBe('0')
    expect(params.get('taper')).toBe('uniform')
    expect(params.get('dual')).toBe('0')
    expect(params.get('slice')).toBe('1')

    const decoded = decodeBeamConfigFromSearch(search, FALLBACK)
    expect(decoded.config.dLambda).toBe(0.95)
    expect(decoded.config.steerAzimuthDeg).toBe(26)
    expect(decoded.slicePlane).toBe('y')
  })

  it('round-trips Dual-Beam MU-MIMO configuration including az2 and el2', () => {
    const dualPreset = BEAM_PRESETS.find((p) => p.id === 'dual-beam-mumimo')!
    const state: BeamUrlState = {
      config: { ...dualPreset.config },
      slicePlane: 'none',
    }

    const search = encodeBeamConfigToSearch(state)
    const params = new URLSearchParams(search)
    expect(params.get('dual')).toBe('1')
    expect(params.get('az')).toBe('32')
    expect(params.get('el')).toBe('12')
    expect(params.get('az2')).toBe('-30')
    expect(params.get('el2')).toBe('-14')
    expect(params.get('taper')).toBe('hamming')

    const decoded = decodeBeamConfigFromSearch(search, FALLBACK)
    expect(decoded.config).toEqual(dualPreset.config)
    expect(decoded.slicePlane).toBe('none')
    expect(matchPresetId(decoded)).toBe('dual-beam-mumimo')
  })

  it('clamps out-of-range query parameters safely without breaking WebGL bounds', () => {
    const decoded = decodeBeamConfigFromSearch(
      '?n=999&d=5.75&az=180&el=-90&taper=hann&dual=1&az2=-200&el2=120&slice=1',
      FALLBACK,
    )

    expect(decoded.config.nx).toBe(16)
    expect(decoded.config.ny).toBe(16)
    expect(decoded.config.dLambda).toBe(1.2)
    expect(decoded.config.steerAzimuthDeg).toBe(60)
    expect(decoded.config.steerElevationDeg).toBe(-45)
    expect(decoded.config.taper).toBe('hann')
    expect(decoded.config.dualBeam).toBe(true)
    expect(decoded.config.beam2AzimuthDeg).toBe(-60)
    expect(decoded.config.beam2ElevationDeg).toBe(45)
    expect(decoded.slicePlane).toBe('y')

    // Lower bounds clamping
    const lowDecoded = decodeBeamConfigFromSearch('?n=1&d=0.01&az=-99&el=99&slice=0', FALLBACK)
    expect(lowDecoded.config.nx).toBe(4)
    expect(lowDecoded.config.dLambda).toBe(0.3)
    expect(lowDecoded.config.steerAzimuthDeg).toBe(-60)
    expect(lowDecoded.config.steerElevationDeg).toBe(45)
    expect(lowDecoded.slicePlane).toBe('none')
  })

  it('safely falls back to valid defaults when query params are malformed or empty', () => {
    const malformed = decodeBeamConfigFromSearch(
      '?n=abc&d=NaN&az=Infinity&el=&taper=invalidWindow&dual=maybe&az2=foo&el2=bar&slice=diagonal&band=99ghz',
      FALLBACK,
    )

    expect(malformed).toEqual(FALLBACK)
    expect(malformed.config).not.toBe(FALLBACK.config)

    const empty = decodeBeamConfigFromSearch('', FALLBACK)
    expect(empty).toEqual(FALLBACK)
  })

  it('preserves explicit X and Z slice planes as well as binary 1/0 slice flags', () => {
    const xState: BeamUrlState = { config: { ...DEFAULT_CONFIG }, slicePlane: 'x' }
    const zState: BeamUrlState = { config: { ...DEFAULT_CONFIG }, slicePlane: 'z' }

    expect(decodeBeamConfigFromSearch(encodeBeamConfigToSearch(xState), FALLBACK).slicePlane).toBe('x')
    expect(decodeBeamConfigFromSearch(encodeBeamConfigToSearch(zState), FALLBACK).slicePlane).toBe('z')
  })
})
