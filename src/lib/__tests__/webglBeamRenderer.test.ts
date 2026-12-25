import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../phasedArray'
import {
  isCameraSettled,
  shouldContinueRenderLoop,
  WebGLBeamRenderer,
  type RendererStats,
} from '../webglBeamRenderer'

type Listener = (event: unknown) => void

function createMockEnvironment() {
  let drawCalls = 0
  let nowMs = 1000
  let nextRafId = 1
  const rafQueue = new Map<number, FrameRequestCallback>()
  const docListeners = new Map<string, Set<Listener>>()
  const canvasListeners = new Map<string, Set<Listener>>()
  let hidden = false

  const mockGl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA16F: 0x881a,
    RGBA: 0x1908,
    HALF_FLOAT: 0x140b,
    TRIANGLES: 0x0004,
    getExtension: () => null,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => {},
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    createTexture: () => ({}),
    activeTexture: () => {},
    bindTexture: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    deleteTexture: () => {},
    getUniformLocation: () => ({}),
    useProgram: () => {},
    viewport: () => {},
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform1fv: () => {},
    drawArrays: () => {
      drawCalls++
    },
  }

  const mockCanvas = {
    width: 0,
    height: 0,
    getContext: () => mockGl,
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    setPointerCapture: () => {},
    hasPointerCapture: () => false,
    releasePointerCapture: () => {},
    addEventListener: (type: string, fn: Listener) => {
      if (!canvasListeners.has(type)) canvasListeners.set(type, new Set())
      canvasListeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: Listener) => {
      canvasListeners.get(type)?.delete(fn)
    },
  }

  const mockDocument = {
    get hidden() {
      return hidden
    },
    addEventListener: (type: string, fn: Listener) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: Listener) => {
      docListeners.get(type)?.delete(fn)
    },
  }

  const mockWindow = {
    devicePixelRatio: 1,
  }

  vi.stubGlobal('window', mockWindow)
  vi.stubGlobal('document', mockDocument)
  vi.stubGlobal('performance', { now: () => nowMs })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextRafId++
    rafQueue.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    rafQueue.delete(id)
  })

  return {
    canvas: mockCanvas as unknown as HTMLCanvasElement,
    getDrawCalls: () => drawCalls,
    getPendingRafCount: () => rafQueue.size,
    flushFrame: (advanceMs = 16) => {
      nowMs += advanceMs
      const entries = Array.from(rafQueue.entries())
      rafQueue.clear()
      for (const [, cb] of entries) {
        cb(nowMs)
      }
    },
    setHidden: (nextHidden: boolean, advanceMs = 0) => {
      nowMs += advanceMs
      hidden = nextHidden
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn({})
      }
    },
    dispatchCanvasEvent: (type: string, event: Record<string, unknown>) => {
      for (const fn of canvasListeners.get(type) ?? []) {
        fn(event)
      }
    },
  }
}

describe('WebGLBeamRenderer idle & visibility power-saving helpers', () => {
  it('detects camera settling accurately', () => {
    expect(
      isCameraSettled({
        yaw: 0.68,
        pitch: 0.32,
        distance: 5.1,
        targetYaw: 0.68005,
        targetPitch: 0.32,
        targetDistance: 5.1,
      }),
    ).toBe(true)

    expect(
      isCameraSettled({
        yaw: 0.68,
        pitch: 0.32,
        distance: 5.1,
        targetYaw: 0.72,
        targetPitch: 0.32,
        targetDistance: 5.1,
      }),
    ).toBe(false)
  })

  it('determines RAF loop continuation for idle, active, and hidden states', () => {
    expect(
      shouldContinueRenderLoop({
        disposed: false,
        isHidden: false,
        autoOrbit: false,
        dirty: false,
        cameraSettled: true,
      }),
    ).toBe(false)

    expect(
      shouldContinueRenderLoop({
        disposed: false,
        isHidden: false,
        autoOrbit: false,
        dirty: false,
        cameraSettled: false,
      }),
    ).toBe(true)

    expect(
      shouldContinueRenderLoop({
        disposed: false,
        isHidden: true,
        autoOrbit: true,
        dirty: true,
        cameraSettled: false,
      }),
    ).toBe(false)

    expect(
      shouldContinueRenderLoop({
        disposed: false,
        isHidden: false,
        autoOrbit: true,
        dirty: false,
        cameraSettled: true,
      }),
    ).toBe(true)
  })
})

describe('WebGLBeamRenderer on-demand dirty-flag & visibilitychange lifecycle', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders once and pauses RAF (0 draw calls) when idle with autoOrbit OFF, waking on demand', () => {
    const env = createMockEnvironment()
    const statsLog: RendererStats[] = []

    const renderer = new WebGLBeamRenderer(
      env.canvas,
      DEFAULT_CONFIG,
      { exposure: 1.15, slicePlane: 'none', autoOrbit: false },
      (s) => statsLog.push(s),
    )

    // Initial mount schedules a single dirty render frame
    expect(env.getPendingRafCount()).toBe(1)
    env.flushFrame(16)

    // After rendering initial frame, loop stops and enters idle
    expect(env.getDrawCalls()).toBe(1)
    expect(env.getPendingRafCount()).toBe(0)
    expect(statsLog.at(-1)?.status).toBe('idle')

    // Advancing frames while idle triggers zero draw calls
    env.flushFrame(16)
    env.flushFrame(16)
    expect(env.getDrawCalls()).toBe(1)

    // Updating RF config wakes the renderer for exactly 1 frame and returns to idle
    renderer.updateConfig({ ...DEFAULT_CONFIG, steerAzimuthDeg: 25 })
    expect(env.getPendingRafCount()).toBe(1)
    env.flushFrame(16)
    expect(env.getDrawCalls()).toBe(2)
    expect(env.getPendingRafCount()).toBe(0)
    expect(statsLog.at(-1)?.status).toBe('idle')

    // Wheel zoom triggers damped camera motion until settled, then pauses RAF again
    env.dispatchCanvasEvent('wheel', { deltaY: 100, preventDefault: () => {} })
    expect(env.getPendingRafCount()).toBe(1)

    let ticks = 0
    while (env.getPendingRafCount() > 0 && ticks < 120) {
      env.flushFrame(16)
      ticks++
    }
    expect(ticks).toBeGreaterThan(2)
    expect(ticks).toBeLessThan(120)
    expect(env.getPendingRafCount()).toBe(0)
    expect(statsLog.at(-1)?.status).toBe('idle')

    renderer.dispose()
  })

  it('keeps continuous rendering with autoOrbit ON, pauses on visibilitychange hidden, and resumes cleanly', () => {
    const env = createMockEnvironment()
    const statsLog: RendererStats[] = []

    const renderer = new WebGLBeamRenderer(
      env.canvas,
      DEFAULT_CONFIG,
      { exposure: 1.15, slicePlane: 'none', autoOrbit: true },
      (s) => statsLog.push(s),
    )

    // Continuous rendering while visible
    env.flushFrame(16)
    env.flushFrame(16)
    expect(env.getDrawCalls()).toBe(2)
    expect(env.getPendingRafCount()).toBe(1)

    // Hide tab -> cancels RAF immediately and stops GPU work
    env.setHidden(true, 100)
    expect(env.getPendingRafCount()).toBe(0)
    expect(statsLog.at(-1)?.status).toBe('hidden')

    // Even if config updates while hidden, zero draw calls occur while hidden
    renderer.updateConfig({ ...DEFAULT_CONFIG, steerElevationDeg: 15 })
    expect(env.getPendingRafCount()).toBe(0)
    env.flushFrame(5000)
    expect(env.getDrawCalls()).toBe(2)

    // Return visible after 10s -> resumes RAF cleanly without camera jump
    env.setHidden(false, 10_000)
    expect(env.getPendingRafCount()).toBe(1)
    env.flushFrame(16)
    expect(env.getDrawCalls()).toBe(3)
    expect(env.getPendingRafCount()).toBe(1)
    expect(statsLog.at(-1)?.status).toBe('active')

    // Turning autoOrbit OFF lets camera settle and pauses GPU
    renderer.updateOptions({ exposure: 1.15, slicePlane: 'none', autoOrbit: false })
    let ticks = 0
    while (env.getPendingRafCount() > 0 && ticks < 120) {
      env.flushFrame(16)
      ticks++
    }
    expect(env.getPendingRafCount()).toBe(0)
    expect(statsLog.at(-1)?.status).toBe('idle')

    renderer.dispose()
  })
})
