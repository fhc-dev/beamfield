import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PolarPatternChart } from './components/PolarPatternChart'
import {
  TargetMarkersOverlay,
  type TargetMarkersOverlayHandle,
} from './components/TargetMarkersOverlay'
import { ViewportCanvas, type ViewportHandle } from './components/ViewportCanvas'
import { getBeamExplanation, type CameraProjectionState } from './lib/beamExplainer'
import { computeTrackedAngles } from './lib/beamTracker'
import {
  BEAM_PRESETS,
  computeRFMetrics,
  FREQUENCY_SPECS,
  type ArrayDimension,
  type BeamPreset,
  type FrequencyBand,
  type PhasedArrayConfig,
  type SlicePlane,
  type TaperWindow,
} from './lib/phasedArray'
import {
  decodeBeamConfigFromSearch,
  encodeBeamConfigToSearch,
  matchPresetId,
  type BeamUrlState,
} from './lib/urlState'
import type { RendererStats } from './lib/webglBeamRenderer'

const ARRAY_SIZES: ArrayDimension[] = [4, 8, 12, 16]
const TAPER_OPTIONS: { id: TaperWindow; label: string }[] = [
  { id: 'uniform', label: 'Uniform' },
  { id: 'hann', label: 'Hann' },
  { id: 'hamming', label: 'Hamming' },
  { id: 'chebyshev', label: 'Chebyshev' },
]
const SLICE_OPTIONS: { id: SlicePlane; label: string }[] = [
  { id: 'none', label: 'Off' },
  { id: 'x', label: 'X' },
  { id: 'y', label: 'Y' },
  { id: 'z', label: 'Z' },
]

const DEFAULT_URL_STATE: BeamUrlState = {
  config: BEAM_PRESETS[0].config,
  slicePlane: BEAM_PRESETS[0].slicePlane ?? 'none',
}

function hydrateInitialState(): {
  config: PhasedArrayConfig
  slicePlane: SlicePlane
  presetId: string
  exposure: number
} {
  const search = typeof window !== 'undefined' ? window.location.search : ''
  const decoded = decodeBeamConfigFromSearch(search, DEFAULT_URL_STATE)
  const presetId = matchPresetId(decoded)
  const matchedPreset = BEAM_PRESETS.find((p) => p.id === presetId)
  return {
    config: decoded.config,
    slicePlane: decoded.slicePlane,
    presetId,
    exposure: matchedPreset?.exposure ?? 1.15,
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall back to execCommand copy below
    }
  }
  if (typeof document === 'undefined') return false
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    textarea.style.pointerEvents = 'none'
    document.body.appendChild(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}

function formatSignedDeg(deg: number): string {
  const rounded = Math.round(deg)
  return rounded > 0 ? `+${rounded}°` : `${rounded}°`
}

function formatDb(val: number): string {
  return Math.abs(val) < 0.05 ? '0.0' : val.toFixed(1)
}

export function App() {
  const viewportRef = useRef<ViewportHandle>(null)
  const markersOverlayRef = useRef<TargetMarkersOverlayHandle>(null)
  const presetsBarRef = useRef<HTMLElement | null>(null)
  const copiedTimerRef = useRef<number | null>(null)
  const hasHydratedUrlRef = useRef(false)
  const trackElapsedRef = useRef(0)

  const [initial] = useState(hydrateInitialState)
  const [activePresetId, setActivePresetId] = useState<string>(initial.presetId)
  const [config, setConfig] = useState<PhasedArrayConfig>(initial.config)
  const [exposure, setExposure] = useState<number>(initial.exposure)
  const [slicePlane, setSlicePlane] = useState<SlicePlane>(initial.slicePlane)
  const [autoOrbit, setAutoOrbit] = useState<boolean>(false)
  const [trackPhone, setTrackPhone] = useState<boolean>(false)
  const [showTargets, setShowTargets] = useState<boolean>(true)
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false)
  const [shareCopied, setShareCopied] = useState<boolean>(false)
  const [presetsOverflowRight, setPresetsOverflowRight] = useState<boolean>(false)
  const [stats, setStats] = useState<RendererStats>({
    fps: 60,
    rendererName: 'WebGL2',
    steps: 84,
    status: 'active',
  })

  const syncPresetsOverflow = useCallback(() => {
    const el = presetsBarRef.current
    if (!el) return
    const hasMoreRight = el.scrollWidth - el.clientWidth - el.scrollLeft > 4
    setPresetsOverflowRight(hasMoreRight)
  }, [])

  useEffect(() => {
    const el = presetsBarRef.current
    if (!el) return
    syncPresetsOverflow()
    const observer = new ResizeObserver(syncPresetsOverflow)
    observer.observe(el)
    window.addEventListener('resize', syncPresetsOverflow)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncPresetsOverflow)
    }
  }, [syncPresetsOverflow])

  useEffect(() => {
    if (!drawerOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen])

  // Real-time 5G NR Beam Tracking loop (pauses cleanly when tab is hidden)
  useEffect(() => {
    if (!trackPhone || typeof window === 'undefined') return

    let rafId: number | null = null
    let lastTickMs = performance.now()

    const step = (nowMs: number) => {
      rafId = null
      if (document.hidden) return

      const dtSec = Math.min(0.05, Math.max(0, (nowMs - lastTickMs) / 1000))
      lastTickMs = nowMs
      trackElapsedRef.current += dtSec

      const t = trackElapsedRef.current
      setConfig((prev) => {
        const tracked = computeTrackedAngles(t, prev.dualBeam)
        return {
          ...prev,
          steerAzimuthDeg: tracked.az,
          steerElevationDeg: tracked.el,
          ...(prev.dualBeam
            ? {
                beam2AzimuthDeg: tracked.az2,
                beam2ElevationDeg: tracked.el2,
              }
            : {}),
        }
      })

      rafId = window.requestAnimationFrame(step)
    }

    const startTrackingLoop = () => {
      if (document.hidden || rafId !== null) return
      lastTickMs = performance.now()
      rafId = window.requestAnimationFrame(step)
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId)
          rafId = null
        }
      } else {
        startTrackingLoop()
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    startTrackingLoop()

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
    }
  }, [trackPhone])

  // Debounced URL query sync via history.replaceState (~150ms); paused while live tracking
  useEffect(() => {
    if (typeof window === 'undefined' || trackPhone) return
    const nextSearch = encodeBeamConfigToSearch({ config, slicePlane })

    // Keep clean root URL on initial load unless query params were already present
    if (!hasHydratedUrlRef.current) {
      hasHydratedUrlRef.current = true
      if (!window.location.search) return
    }

    const timerId = window.setTimeout(() => {
      if (window.location.search !== nextSearch) {
        const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
        window.history.replaceState(null, '', nextUrl)
      }
    }, 150)

    return () => window.clearTimeout(timerId)
  }, [config, slicePlane, trackPhone])

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current)
      }
    }
  }, [])

  const metrics = useMemo(() => computeRFMetrics(config), [config])
  const explanation = useMemo(
    () => getBeamExplanation(config, metrics, { isTracking: trackPhone }),
    [config, metrics, trackPhone],
  )
  const freqSpec = FREQUENCY_SPECS[config.frequencyBand]

  const rendererOptions = useMemo(
    () => ({
      exposure,
      slicePlane,
      autoOrbit,
      trackPhone,
    }),
    [exposure, slicePlane, autoOrbit, trackPhone],
  )

  const handleStats = useCallback((nextStats: RendererStats) => {
    setStats(nextStats)
  }, [])

  const handleCameraFrame = useCallback((camera: CameraProjectionState) => {
    markersOverlayRef.current?.syncCamera(camera)
  }, [])

  const handleShareLink = useCallback(async () => {
    if (typeof window === 'undefined') return
    const nextSearch = encodeBeamConfigToSearch({ config, slicePlane })
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
    if (window.location.search !== nextSearch) {
      window.history.replaceState(null, '', nextUrl)
    }

    await copyTextToClipboard(window.location.href)
    setShareCopied(true)
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current)
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setShareCopied(false)
      copiedTimerRef.current = null
    }, 1800)
  }, [config, slicePlane])

  const handleToggleTrackPhone = () => {
    setTrackPhone((prev) => {
      const next = !prev
      if (next) {
        setActivePresetId('custom')
      } else {
        setConfig((c) => ({
          ...c,
          steerAzimuthDeg: Math.round(c.steerAzimuthDeg),
          steerElevationDeg: Math.round(c.steerElevationDeg),
          beam2AzimuthDeg: Math.round(c.beam2AzimuthDeg),
          beam2ElevationDeg: Math.round(c.beam2ElevationDeg),
        }))
      }
      return next
    })
  }

  const applyPreset = (preset: BeamPreset) => {
    setTrackPhone(false)
    setActivePresetId(preset.id)
    setConfig({ ...preset.config })
    if (preset.exposure !== undefined) setExposure(preset.exposure)
    if (preset.slicePlane !== undefined) setSlicePlane(preset.slicePlane)
  }

  const updateConfig = <K extends keyof PhasedArrayConfig>(key: K, value: PhasedArrayConfig[K]) => {
    if (
      key === 'steerAzimuthDeg' ||
      key === 'steerElevationDeg' ||
      key === 'beam2AzimuthDeg' ||
      key === 'beam2ElevationDeg'
    ) {
      setTrackPhone(false)
    }
    setActivePresetId('custom')
    setConfig((prev) => ({ ...prev, [key]: value }))
  }

  const handleArraySizeChange = (size: ArrayDimension) => {
    setActivePresetId('custom')
    setConfig((prev) => ({ ...prev, nx: size, ny: size }))
  }

  const handleFrequencyChange = (band: FrequencyBand) => {
    updateConfig('frequencyBand', band)
  }

  return (
    <div className="app-shell">
      {/* Full-bleed 3D WebGL2 Volumetric Canvas + 3D-Projected Target Markers */}
      <main className="viewport-stage">
        <ViewportCanvas
          ref={viewportRef}
          config={config}
          options={rendererOptions}
          onStats={handleStats}
          onCameraFrame={handleCameraFrame}
        />
        <TargetMarkersOverlay
          ref={markersOverlayRef}
          config={config}
          visible={showTargets}
        />
      </main>

      {/* Top Editorial Bar: Brand + Quick Presets */}
      <header className="top-bar">
        <div className="brand-block">
          <div className="brand-top-row">
            <div className="brand-title-row">
              <h1 className="brand-title">BEAMFIELD</h1>
            </div>

            <div className="brand-actions">
              <button
                id="btn-share-link"
                type="button"
                className={`share-link-btn${shareCopied ? ' is-copied' : ''}`}
                title="Copy deep link to current beamforming configuration"
                onClick={handleShareLink}
              >
                {shareCopied ? 'Copied!' : 'Share Link'}
              </button>

              <button
                id="mobile-inspector-toggle"
                type="button"
                className="mobile-drawer-toggle"
                aria-expanded={drawerOpen}
                aria-controls="instrument-rail"
                onClick={() => setDrawerOpen(true)}
              >
                Controls
              </button>
            </div>
          </div>

          <p className="brand-subtitle brand-subtitle-full">
            {config.nx}×{config.ny} Massive MIMO · {freqSpec.label} ·{' '}
            {metrics.apertureWidthMm.toFixed(0)}×{metrics.apertureHeightMm.toFixed(0)} mm
          </p>
          <p className="brand-subtitle brand-subtitle-compact">
            {config.nx}×{config.ny} UPA · {freqSpec.shortLabel} · {metrics.apertureWidthMm.toFixed(0)}{' '}
            mm
          </p>
        </div>

        <div className={`presets-scroll-wrap${presetsOverflowRight ? ' has-overflow-right' : ''}`}>
          <nav
            ref={presetsBarRef}
            className="presets-bar"
            aria-label="Beamforming presets"
            onScroll={syncPresetsOverflow}
          >
            {BEAM_PRESETS.map((preset) => {
              const isActive = activePresetId === preset.id
              return (
                <button
                  key={preset.id}
                  id={`preset-${preset.id}`}
                  type="button"
                  className={`preset-btn${isActive ? ' is-active' : ''}`}
                  title={preset.description}
                  onClick={() => applyPreset(preset)}
                >
                  <span className="preset-label-full">{preset.name}</span>
                  <span className="preset-label-short">{preset.shortName}</span>
                </button>
              )
            })}
          </nav>
          <span className="presets-scroll-cue" aria-hidden="true">
            ›
          </span>
        </div>
      </header>

      {/* Bottom-Left Plain-English Explainer + Telemetry HUD + Shader Info */}
      <section className="telemetry-dock" aria-label="Live RF telemetry readouts">
        <div
          id="beam-explainer-banner"
          className={`explainer-banner tone-${explanation.tone}`}
          role="status"
          aria-live="polite"
        >
          {explanation.tone !== 'normal' && (
            <span className="explainer-badge">{explanation.badge}</span>
          )}
          <p className="explainer-text">{explanation.text}</p>
        </div>

        <div className="telemetry-grid">
          <div
            className="metric-cell"
            title="Directivity: How tightly the array focuses radio energy compared to an omnidirectional antenna. Higher dBi means stronger signal reach."
          >
            <span className="metric-label">Directivity</span>
            <span className="metric-value" id="metric-directivity">
              {metrics.peakDirectivityDbi.toFixed(1)}
              <span className="metric-unit"> dBi</span>
            </span>
          </div>

          <div
            className="metric-cell"
            title="Half-Power Beamwidth (HPBW): Angular width of the main beam where signal power stays above 50% (-3 dB). Smaller degrees = sharper spotlight."
          >
            <span className="metric-label">HPBW (Az / El)</span>
            <span className="metric-value" id="metric-hpbw">
              {metrics.hpbwAzimuthDeg.toFixed(1)}°
              <span className="metric-sep">/</span>
              {metrics.hpbwElevationDeg.toFixed(1)}°
            </span>
          </div>

          <div
            className="metric-cell"
            title="Peak Sidelobe Level (First SLL): Strength of the loudest unintended side-leakage lobe compared to the main beam. More negative dB = less interference."
          >
            <span className="metric-label">First SLL</span>
            <span className="metric-value" id="metric-sll">
              {formatDb(metrics.firstSidelobeLevelDb)}
              <span className="metric-unit"> dB</span>
            </span>
          </div>

          <div
            className="metric-cell metric-cell-status"
            title="Grating Lobe Risk: Ghost beams appear when antenna spacing d/λ exceeds 1/(1 + sin|θ|), leaking full-power duplicates into unintended directions."
          >
            <span className="metric-label">Grating Lobe</span>
            <div className="status-row">
              <span
                id="metric-grating-badge"
                className={`status-badge ${metrics.gratingLobeRisk ? 'status-warn' : 'status-ok'}`}
              >
                {metrics.gratingLobeRisk ? 'RISK' : 'CLEAR'}
              </span>
              <span className="status-threshold">
                d/λ {metrics.gratingLobeRisk ? '>' : '≤'} {metrics.gratingLobeThreshold.toFixed(2)}
              </span>
            </div>
          </div>
        </div>

        <div className="shader-meta-row">
          <div className="shader-badge" id="shader-info-badge" data-gpu-status={stats.status}>
            <span>WebGL2</span>
            <span className="meta-dot">·</span>
            <span>GLSL 300 es</span>
            <span className="meta-dot">·</span>
            <span>Ray Marching ({stats.steps} steps)</span>
            <span className="meta-dot">·</span>
            {stats.status === 'idle' ? (
              <span className="gpu-idle-value">IDLE · GPU Paused</span>
            ) : stats.status === 'hidden' ? (
              <span className="gpu-idle-value">PAUSED · Tab Hidden</span>
            ) : (
              <span className="fps-value">{stats.fps} FPS</span>
            )}
          </div>

          <div className="colormap-scale" aria-label="Field intensity colormap scale">
            <span className="scale-tick">-34 dB</span>
            <span className="scale-bar" />
            <span className="scale-tick">0 dB</span>
          </div>
        </div>
      </section>

      {/* Mobile backdrop for slide-over control rail */}
      {drawerOpen && (
        <div
          className="drawer-backdrop"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* Right-Side Translucent Scientific Instrument Control Rail */}
      <aside
        id="instrument-rail"
        className={`control-rail${drawerOpen ? ' is-open' : ''}`}
        aria-label="Phased array and renderer controls"
      >
        <div className="drawer-header">
          <span className="drawer-header-title">Instrument Controls</span>
          <button
            id="mobile-drawer-close"
            type="button"
            className="drawer-close-btn"
            aria-label="Close instrument controls"
            onClick={() => setDrawerOpen(false)}
          >
            Close ✕
          </button>
        </div>

        <div className="rail-scroll">
          {/* Section 1: Array Geometry & Band */}
          <section className="control-section">
            <div className="section-header-row">
              <span className="section-label">Array Architecture</span>
              <span className="section-meta">{metrics.elementCount} elements</span>
            </div>

            <div className="segmented-control two-col" role="group" aria-label="Frequency band">
              <button
                id="band-sub6"
                type="button"
                className={`seg-btn${config.frequencyBand === 'sub6_3_5ghz' ? ' is-active' : ''}`}
                onClick={() => handleFrequencyChange('sub6_3_5ghz')}
              >
                3.5 GHz Sub-6
              </button>
              <button
                id="band-mmwave"
                type="button"
                className={`seg-btn${config.frequencyBand === 'mmwave_28ghz' ? ' is-active' : ''}`}
                onClick={() => handleFrequencyChange('mmwave_28ghz')}
              >
                28 GHz mmWave
              </button>
            </div>

            <div className="control-stack">
              <div className="segmented-control four-col" role="group" aria-label="Array dimensions">
                {ARRAY_SIZES.map((sz) => (
                  <button
                    key={sz}
                    id={`array-size-${sz}`}
                    type="button"
                    className={`seg-btn${config.nx === sz ? ' is-active' : ''}`}
                    onClick={() => handleArraySizeChange(sz)}
                  >
                    {sz}×{sz}
                  </button>
                ))}
              </div>
              <p className="control-helper">More antennas = sharper, more focused beam</p>
            </div>

            <div className="slider-group">
              <div className="slider-header">
                <label htmlFor="slider-dlambda">Element Spacing d/λ</label>
                <span className={`slider-readout${metrics.gratingLobeRisk ? ' text-warn' : ''}`}>
                  {config.dLambda.toFixed(2)} λ
                </span>
              </div>
              <input
                id="slider-dlambda"
                type="range"
                min={0.3}
                max={1.2}
                step={0.01}
                value={config.dLambda}
                onChange={(e) => updateConfig('dLambda', parseFloat(e.target.value))}
              />
              <p className="control-helper">
                Distance between antennas (&gt;0.5λ creates ghost beams)
              </p>
            </div>
          </section>

          {/* Section 2: Electronic Beam Steering */}
          <section className="control-section">
            <div className="section-header-row">
              <span className="section-label">Beam Steering (Phone #1)</span>
              <button
                id="btn-boresight"
                type="button"
                className="inline-action"
                onClick={() => {
                  setTrackPhone(false)
                  setActivePresetId('custom')
                  setConfig((prev) => ({
                    ...prev,
                    steerAzimuthDeg: 0,
                    steerElevationDeg: 0,
                  }))
                }}
              >
                Boresight
              </button>
            </div>

            <div className="slider-group">
              <div className="slider-header">
                <label htmlFor="slider-az1">Azimuth φ</label>
                <span className="slider-readout">{formatSignedDeg(config.steerAzimuthDeg)}</span>
              </div>
              <input
                id="slider-az1"
                type="range"
                min={-60}
                max={60}
                step={1}
                value={config.steerAzimuthDeg}
                onChange={(e) => updateConfig('steerAzimuthDeg', parseFloat(e.target.value))}
              />
            </div>

            <div className="slider-group">
              <div className="slider-header">
                <label htmlFor="slider-el1">Elevation θ</label>
                <span className="slider-readout">{formatSignedDeg(config.steerElevationDeg)}</span>
              </div>
              <input
                id="slider-el1"
                type="range"
                min={-45}
                max={45}
                step={1}
                value={config.steerElevationDeg}
                onChange={(e) => updateConfig('steerElevationDeg', parseFloat(e.target.value))}
              />
              <p className="control-helper">
                Steers the beam horizontally / vertically toward the phone
              </p>
            </div>
          </section>

          {/* Section 3: Amplitude Taper & MU-MIMO */}
          <section className="control-section">
            <div className="section-header-row">
              <span className="section-label">Amplitude Taper</span>
              <span className="section-meta">
                η {(metrics.taperEfficiency * 100).toFixed(0)}%
              </span>
            </div>

            <div className="control-stack">
              <div className="segmented-control four-col" role="group" aria-label="Taper window">
                {TAPER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    id={`taper-${opt.id}`}
                    type="button"
                    className={`seg-btn${config.taper === opt.id ? ' is-active' : ''}`}
                    onClick={() => updateConfig('taper', opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="control-helper">
                Dims outer antennas to reduce side-leakage interference
              </p>
            </div>

            <div className="toggle-row">
              <div className="toggle-copy">
                <span className="toggle-title">Dual-Beam MU-MIMO</span>
                <span className="toggle-desc">Serve Phone #1 &amp; Phone #2 simultaneously</span>
              </div>
              <button
                id="toggle-dual-beam"
                type="button"
                role="switch"
                aria-checked={config.dualBeam}
                className={`switch-btn${config.dualBeam ? ' is-on' : ''}`}
                onClick={() => updateConfig('dualBeam', !config.dualBeam)}
              >
                <span className="switch-thumb" />
              </button>
            </div>

            {config.dualBeam && (
              <div className="dual-beam-sliders">
                <div className="slider-group">
                  <div className="slider-header">
                    <label htmlFor="slider-az2">Phone #2 Azimuth φ₂</label>
                    <span className="slider-readout">{formatSignedDeg(config.beam2AzimuthDeg)}</span>
                  </div>
                  <input
                    id="slider-az2"
                    type="range"
                    min={-60}
                    max={60}
                    step={1}
                    value={config.beam2AzimuthDeg}
                    onChange={(e) => updateConfig('beam2AzimuthDeg', parseFloat(e.target.value))}
                  />
                </div>

                <div className="slider-group">
                  <div className="slider-header">
                    <label htmlFor="slider-el2">Phone #2 Elevation θ₂</label>
                    <span className="slider-readout">
                      {formatSignedDeg(config.beam2ElevationDeg)}
                    </span>
                  </div>
                  <input
                    id="slider-el2"
                    type="range"
                    min={-45}
                    max={45}
                    step={1}
                    value={config.beam2ElevationDeg}
                    onChange={(e) => updateConfig('beam2ElevationDeg', parseFloat(e.target.value))}
                  />
                </div>
              </div>
            )}
          </section>

          {/* Section 4: Volumetric Optics & Cross-Section Slicer */}
          <section className="control-section">
            <div className="section-header-row">
              <span className="section-label">Volumetric Optics</span>
              <button
                id="btn-reset-view"
                type="button"
                className="inline-action"
                onClick={() => viewportRef.current?.resetCamera()}
              >
                Reset View
              </button>
            </div>

            <div className="optics-actions optics-actions-row">
              <button
                id="btn-track-phone"
                type="button"
                aria-pressed={trackPhone}
                className={`chip-toggle chip-track${trackPhone ? ' is-active' : ''}`}
                title="Animate moving phone target(s) while the 5G array tracks them in real time"
                onClick={handleToggleTrackPhone}
              >
                Track Phone
              </button>
              <button
                id="btn-toggle-targets"
                type="button"
                aria-pressed={showTargets}
                className={`chip-toggle${showTargets ? ' is-active' : ''}`}
                title="Show or hide 3D-projected 5G Array and Phone UE target markers"
                onClick={() => setShowTargets((prev) => !prev)}
              >
                Targets
              </button>
              <button
                id="btn-auto-orbit"
                type="button"
                aria-pressed={autoOrbit}
                className={`chip-toggle${autoOrbit ? ' is-active' : ''}`}
                onClick={() => setAutoOrbit((prev) => !prev)}
              >
                Auto-Orbit
              </button>
            </div>

            <div className="slider-group">
              <div className="slider-header">
                <label htmlFor="slider-exposure">Exposure / Density</label>
                <span className="slider-readout">{exposure.toFixed(2)}×</span>
              </div>
              <input
                id="slider-exposure"
                type="range"
                min={0.5}
                max={2.2}
                step={0.05}
                value={exposure}
                onChange={(e) => setExposure(parseFloat(e.target.value))}
              />
            </div>

            <div className="slice-row">
              <span className="slice-label">Cross-Section Slice</span>
              <div className="segmented-control four-col compact" role="group" aria-label="Slice plane">
                {SLICE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    id={`slice-${opt.id}`}
                    type="button"
                    className={`seg-btn${slicePlane === opt.id ? ' is-active' : ''}`}
                    onClick={() => setSlicePlane(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Section 5: Synchronized 2D Polar Pattern Cut */}
          <PolarPatternChart
            azimuthCut={metrics.azimuthCut}
            elevationCut={metrics.elevationCut}
            steerAzimuthDeg={config.steerAzimuthDeg}
            steerElevationDeg={config.steerElevationDeg}
            dualBeam={config.dualBeam}
            beam2AzimuthDeg={config.beam2AzimuthDeg}
          />

          <p className="viewport-hint">
            Drag canvas to orbit · Scroll / pinch to zoom · Double-click to reset
          </p>
        </div>
      </aside>
    </div>
  )
}

export default App
