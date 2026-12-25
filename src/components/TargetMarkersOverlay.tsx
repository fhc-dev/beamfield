import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import {
  computeTargetMarkerPositions,
  type CameraProjectionState,
} from '../lib/beamExplainer'
import type { PhasedArrayConfig } from '../lib/phasedArray'

export interface TargetMarkersOverlayHandle {
  syncCamera: (camera: CameraProjectionState) => void
}

interface TargetMarkersOverlayProps {
  config: PhasedArrayConfig
  visible: boolean
  ref?: Ref<TargetMarkersOverlayHandle>
}

function setPinTransform(
  el: HTMLDivElement | null,
  x: number,
  y: number,
  show: boolean,
): void {
  if (!el) return
  if (!show) {
    el.style.opacity = '0'
    return
  }
  el.style.opacity = '1'
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
}

function setLineCoords(
  line: SVGLineElement | null,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  show: boolean,
): void {
  if (!line) return
  if (!show) {
    line.style.opacity = '0'
    return
  }
  line.style.opacity = '1'
  line.setAttribute('x1', x1.toFixed(1))
  line.setAttribute('y1', y1.toFixed(1))
  line.setAttribute('x2', x2.toFixed(1))
  line.setAttribute('y2', y2.toFixed(1))
}

export function TargetMarkersOverlay({ config, visible, ref }: TargetMarkersOverlayProps) {
  const configRef = useRef(config)
  const visibleRef = useRef(visible)
  const lastCameraRef = useRef<CameraProjectionState | null>(null)

  const line1Ref = useRef<SVGLineElement | null>(null)
  const line2Ref = useRef<SVGLineElement | null>(null)
  const originPinRef = useRef<HTMLDivElement | null>(null)
  const ue1PinRef = useRef<HTMLDivElement | null>(null)
  const ue2PinRef = useRef<HTMLDivElement | null>(null)

  const applyProjection = (camera: CameraProjectionState, cfg: PhasedArrayConfig, isVis: boolean) => {
    if (!isVis) return
    const pos = computeTargetMarkerPositions(cfg, camera)

    setPinTransform(originPinRef.current, pos.origin.x, pos.origin.y, pos.origin.visible)
    setPinTransform(ue1PinRef.current, pos.ue1.x, pos.ue1.y, pos.ue1.visible)

    const showLine1 = pos.origin.visible && pos.ue1.visible
    setLineCoords(line1Ref.current, pos.origin.x, pos.origin.y, pos.ue1.x, pos.ue1.y, showLine1)

    const showUe2 = Boolean(cfg.dualBeam && pos.ue2?.visible)
    if (pos.ue2) {
      setPinTransform(ue2PinRef.current, pos.ue2.x, pos.ue2.y, showUe2)
      setLineCoords(
        line2Ref.current,
        pos.origin.x,
        pos.origin.y,
        pos.ue2.x,
        pos.ue2.y,
        pos.origin.visible && showUe2,
      )
    } else {
      setPinTransform(ue2PinRef.current, 0, 0, false)
      setLineCoords(line2Ref.current, 0, 0, 0, 0, false)
    }
  }

  useEffect(() => {
    configRef.current = config
    visibleRef.current = visible
    if (visible && lastCameraRef.current) {
      applyProjection(lastCameraRef.current, config, true)
    }
  }, [config, visible])

  useImperativeHandle(
    ref,
    () => ({
      syncCamera: (camera: CameraProjectionState) => {
        lastCameraRef.current = camera
        applyProjection(camera, configRef.current, visibleRef.current)
      },
    }),
    [],
  )

  return (
    <div
      id="target-markers-overlay"
      className={`target-markers-overlay${visible ? '' : ' is-hidden'}`}
      aria-hidden="true"
    >
      <svg className="target-lines-svg">
        <line ref={line1Ref} className="target-line target-line-ue1" />
        <line ref={line2Ref} className="target-line target-line-ue2" />
      </svg>

      {/* Origin anchor: 5G Array */}
      <div ref={originPinRef} id="marker-origin" className="target-pin target-pin-origin">
        <span className="origin-diamond" />
        <span className="target-tag target-tag-origin">5G Array</span>
      </div>

      {/* Primary target: Phone #1 (UE-1) */}
      <div ref={ue1PinRef} id="marker-ue1" className="target-pin target-pin-ue1">
        <svg className="reticle-svg" viewBox="0 0 28 28" width="24" height="24">
          <circle cx="14" cy="14" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.25" strokeDasharray="3 2.5" />
          <circle cx="14" cy="14" r="2.6" fill="currentColor" />
          <line x1="14" y1="1.5" x2="14" y2="5.5" stroke="currentColor" strokeWidth="1.2" />
          <line x1="14" y1="22.5" x2="14" y2="26.5" stroke="currentColor" strokeWidth="1.2" />
          <line x1="1.5" y1="14" x2="5.5" y2="14" stroke="currentColor" strokeWidth="1.2" />
          <line x1="22.5" y1="14" x2="26.5" y2="14" stroke="currentColor" strokeWidth="1.2" />
        </svg>
        <span className="target-tag target-tag-ue1">
          <svg className="phone-glyph" viewBox="0 0 12 16" width="9" height="12">
            <rect x="1.5" y="1" width="9" height="14" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="6" cy="12.5" r="0.8" fill="currentColor" />
          </svg>
          Phone #1 (UE-1)
        </span>
      </div>

      {/* Secondary target: Phone #2 (UE-2) for Dual-Beam MU-MIMO */}
      <div ref={ue2PinRef} id="marker-ue2" className="target-pin target-pin-ue2">
        <svg className="reticle-svg" viewBox="0 0 28 28" width="24" height="24">
          <circle cx="14" cy="14" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.25" strokeDasharray="3 2.5" />
          <circle cx="14" cy="14" r="2.6" fill="currentColor" />
          <line x1="14" y1="1.5" x2="14" y2="5.5" stroke="currentColor" strokeWidth="1.2" />
          <line x1="14" y1="22.5" x2="14" y2="26.5" stroke="currentColor" strokeWidth="1.2" />
          <line x1="1.5" y1="14" x2="5.5" y2="14" stroke="currentColor" strokeWidth="1.2" />
          <line x1="22.5" y1="14" x2="26.5" y2="14" stroke="currentColor" strokeWidth="1.2" />
        </svg>
        <span className="target-tag target-tag-ue2">
          <svg className="phone-glyph" viewBox="0 0 12 16" width="9" height="12">
            <rect x="1.5" y="1" width="9" height="14" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="6" cy="12.5" r="0.8" fill="currentColor" />
          </svg>
          Phone #2 (UE-2)
        </span>
      </div>
    </div>
  )
}
