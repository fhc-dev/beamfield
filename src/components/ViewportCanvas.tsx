import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import type { CameraProjectionState } from '../lib/beamExplainer'
import type { PhasedArrayConfig } from '../lib/phasedArray'
import {
  WebGLBeamRenderer,
  type RendererOptions,
  type RendererStats,
} from '../lib/webglBeamRenderer'

export interface ViewportHandle {
  resetCamera: () => void
}

interface ViewportCanvasProps {
  config: PhasedArrayConfig
  options: RendererOptions
  onStats: (stats: RendererStats) => void
  onCameraFrame?: (camera: CameraProjectionState) => void
  ref?: Ref<ViewportHandle>
}

export function ViewportCanvas({
  config,
  options,
  onStats,
  onCameraFrame,
  ref,
}: ViewportCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rendererRef = useRef<WebGLBeamRenderer | null>(null)
  const initialConfigRef = useRef(config)
  const initialOptionsRef = useRef(options)
  const onStatsRef = useRef(onStats)
  const onCameraFrameRef = useRef(onCameraFrame)

  const [webglError, setWebglError] = useState<string | null>(null)

  useEffect(() => {
    onStatsRef.current = onStats
  }, [onStats])

  useEffect(() => {
    onCameraFrameRef.current = onCameraFrame
  }, [onCameraFrame])

  useImperativeHandle(
    ref,
    () => ({
      resetCamera: () => {
        rendererRef.current?.resetCamera()
      },
    }),
    [],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let renderer: WebGLBeamRenderer | null = null
    try {
      renderer = new WebGLBeamRenderer(
        canvas,
        initialConfigRef.current,
        initialOptionsRef.current,
        (stats) => onStatsRef.current(stats),
        (camera) => onCameraFrameRef.current?.(camera),
      )
      rendererRef.current = renderer
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to initialize WebGL2 context.'
      queueMicrotask(() => setWebglError(msg))
      return
    }

    const resizeObserver = new ResizeObserver(() => {
      renderer?.resize()
    })
    resizeObserver.observe(canvas)

    const onWindowResize = () => renderer?.resize()
    window.addEventListener('resize', onWindowResize)

    return () => {
      window.removeEventListener('resize', onWindowResize)
      resizeObserver.disconnect()
      renderer?.dispose()
      rendererRef.current = null
    }
  }, [])

  useEffect(() => {
    rendererRef.current?.updateConfig(config)
  }, [config])

  useEffect(() => {
    rendererRef.current?.updateOptions(options)
  }, [options])

  if (webglError) {
    return (
      <div className="webgl-fallback" role="alert">
        <div className="webgl-fallback-panel">
          <p className="fallback-eyebrow">WebGL2 Context Unavailable</p>
          <h2>Hardware 3D Ray Marching Requires WebGL2</h2>
          <p className="fallback-body">{webglError}</p>
          <p className="fallback-hint">
            Enable hardware acceleration in your browser settings or open BeamField in a modern
            WebGL2-capable browser. The 2D RF physics engine and polar pattern cut remain active in
            the inspector.
          </p>
        </div>
      </div>
    )
  }

  return (
    <canvas
      ref={canvasRef}
      id="beamfield-webgl2-canvas"
      className="viewport-canvas"
      aria-label="3D WebGL2 volumetric 5G Massive MIMO radiation field viewport. Drag to orbit, scroll or pinch to zoom, double-click to reset view."
    />
  )
}
