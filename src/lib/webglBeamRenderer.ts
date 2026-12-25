/**
 * Pure WebGL2 + GLSL ES 3.00 3D Volumetric Ray Marching Renderer
 * Zero external 3D libraries — raw WebGL2 API + custom shaders.
 */

import type { CameraProjectionState } from './beamExplainer'
import {
  anglesToDirectionCosines,
  computeTaperWeights,
  evaluate1DArrayFactor,
  type PhasedArrayConfig,
  type SlicePlane,
} from './phasedArray'

export interface RendererOptions {
  exposure: number // 0.5 .. 2.2
  slicePlane: SlicePlane
  autoOrbit: boolean
  trackPhone?: boolean
}

export type RendererStatus = 'active' | 'idle' | 'hidden'

export interface RendererStats {
  fps: number
  rendererName: string
  steps: number
  status: RendererStatus
}

export interface CameraMotionState {
  yaw: number
  pitch: number
  distance: number
  targetYaw: number
  targetPitch: number
  targetDistance: number
}

export const CAMERA_SETTLE_EPSILON = 1e-4

/**
 * Returns true when damped camera angles and zoom distance have converged to their targets.
 */
export function isCameraSettled(cam: CameraMotionState, eps = CAMERA_SETTLE_EPSILON): boolean {
  return (
    Math.abs(cam.targetYaw - cam.yaw) <= eps &&
    Math.abs(cam.targetPitch - cam.pitch) <= eps &&
    Math.abs(cam.targetDistance - cam.distance) <= eps
  )
}

/**
 * Determines whether the requestAnimationFrame loop should schedule another frame.
 */
export function shouldContinueRenderLoop(params: {
  disposed: boolean
  isHidden: boolean
  autoOrbit: boolean
  dirty: boolean
  cameraSettled: boolean
}): boolean {
  if (params.disposed || params.isHidden) return false
  return params.autoOrbit || params.dirty || !params.cameraSettled
}

const AF_LUT_WIDTH = 512

const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

const vec2 QUAD_VERTS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);

out vec2 vUv;

void main() {
  vec2 pos = QUAD_VERTS[gl_VertexID];
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;

// Camera uniforms
uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uFovScale;

// Phased array physics uniforms
uniform int uNx;
uniform int uNy;
uniform float uDLambda;
uniform vec2 uSteer1; // (ux1, uy1)
uniform vec2 uSteer2; // (ux2, uy2)
uniform int uDualBeam;
uniform float uWeightsX[16];
uniform float uWeightsY[16];

// Precomputed 512x2 RGBA16F separable complex array-factor LUT for fast exact ray marching:
// Row 0 (v = 0.25): RG = AF_x1(u), BA = AF_y1(u)
// Row 1 (v = 0.75): RG = AF_x2(u), BA = AF_y2(u)
uniform sampler2D uAfLut;

// Render controls
uniform float uExposure;
uniform int uSlicePlane; // 0: none, 1: X, 2: Y, 3: Z
uniform int uMarchSteps; // Adaptive 64..88 steps

const float PI = 3.14159265359;
const float TWO_PI = 6.28318530718;
const float BOUND_RADIUS = 2.65;

// Interleaved gradient noise for jittering ray start to eliminate banding
float ign(vec2 p) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(p, magic.xy)));
}

// Ray-sphere intersection centered at origin
vec2 intersectSphere(vec3 ro, vec3 rd, float radius) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - radius * radius;
  float h = b * b - c;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

// Ray-AABB intersection centered at origin with half-extents he
vec3 intersectBox(vec3 ro, vec3 rd, vec3 he, out vec3 outNormal) {
  vec3 invRd = 1.0 / (rd + sign(rd) * 1e-6);
  vec3 n = invRd * ro;
  vec3 k = abs(invRd) * he;
  vec3 t1 = -n - k;
  vec3 t2 = -n + k;
  float tN = max(max(t1.x, t1.y), t1.z);
  float tF = min(min(t2.x, t2.y), t2.z);
  if (tN > tF || tF < 0.0) {
    outNormal = vec3(0.0);
    return vec3(-1.0);
  }
  outNormal = -sign(rd) * step(t1.yzx, t1.xyz) * step(t1.zxy, t1.xyz);
  return vec3(tN, tF, 1.0);
}

vec2 cmul(vec2 a, vec2 b) {
  return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

// Exact phased-array normalized amplitude gain |AF(ux, uy)| in [0, 1] via RGBA16F separable LUT
float evalArrayAmplitude(vec3 dir) {
  float uxCoord = clamp(dir.x * 0.5 + 0.5, 0.0, 1.0);
  float uyCoord = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);

  vec2 afx1 = texture(uAfLut, vec2(uxCoord, 0.25)).rg;
  vec2 afy1 = texture(uAfLut, vec2(uyCoord, 0.25)).ba;
  vec2 af = cmul(afx1, afy1);

  if (uDualBeam == 1) {
    vec2 afx2 = texture(uAfLut, vec2(uxCoord, 0.75)).rg;
    vec2 afy2 = texture(uAfLut, vec2(uyCoord, 0.75)).ba;
    vec2 af2 = cmul(afx2, afy2);
    af = 0.5 * (af + af2);
  }

  float amp = length(af);
  // Subtle boost in dual-beam mode so each of the two beams reads as full-power
  if (uDualBeam == 1) {
    amp = min(1.0, amp * 1.48);
  }
  // Metallic ground plane attenuation behind the UPA (z < 0)
  float frontMask = mix(0.06, 1.0, smoothstep(-0.20, 0.08, dir.z));
  return amp * frontMask;
}

// High-dynamic-range scientific transfer colormap:
// deep indigo/violet nulls -> electric sapphire/cyan sidelobes -> radiant amber/white-gold core
vec3 fieldColormap(float t) {
  vec3 c0 = vec3(0.04, 0.04, 0.14); // deep obsidian-indigo
  vec3 c1 = vec3(0.18, 0.10, 0.42); // cosmic violet-indigo
  vec3 c2 = vec3(0.05, 0.40, 0.72); // deep sapphire
  vec3 c3 = vec3(0.04, 0.84, 0.88); // electric cyan-teal
  vec3 c4 = vec3(0.96, 0.65, 0.16); // radiant solar amber
  vec3 c5 = vec3(1.00, 0.95, 0.82); // incandescent white-gold

  if (t < 0.22) return mix(c0, c1, t / 0.22);
  if (t < 0.46) return mix(c1, c2, (t - 0.22) / 0.24);
  if (t < 0.68) return mix(c2, c3, (t - 0.46) / 0.22);
  if (t < 0.86) return mix(c3, c4, (t - 0.68) / 0.18);
  return mix(c4, c5, (t - 0.86) / 0.14);
}

// Cyclic phase palette for glowing physical antenna array elements
vec3 phaseColor(float phaseRad) {
  return 0.54 + 0.46 * cos(phaseRad + vec3(0.0, 2.094, 4.188));
}

// ACES Filmic tone mapping
vec3 acesFilm(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// Evaluate physical UPA hardware panel hit at point hitP with normal n
vec3 shadeAntennaPanel(vec3 hitP, vec3 n, vec2 panelHalf, vec3 viewDir) {
  vec3 baseCol = vec3(0.045, 0.055, 0.080);

  vec2 edgeDist = panelHalf - abs(hitP.xy);
  float minEdge = min(edgeDist.x, edgeDist.y);
  float bezel = 1.0 - smoothstep(0.008, 0.024, minEdge);
  baseCol = mix(baseCol, vec3(0.45, 0.34, 0.16), bezel * 0.75);

  vec3 lightDir = normalize(vec3(0.6, 0.8, 0.9));
  vec3 halfVec = normalize(lightDir + viewDir);
  float diff = max(dot(n, lightDir), 0.0);
  float spec = pow(max(dot(n, halfVec), 0.0), 36.0);
  vec3 col = baseCol * (0.45 + 0.75 * diff) + vec3(0.28, 0.34, 0.42) * spec * 0.55;

  // Front face (+Z): luminous patch antenna element lattice colored by excitation phase
  if (n.z > 0.5) {
    vec2 padHalf = panelHalf * 0.86;
    vec2 uvGrid = (hitP.xy + padHalf) / (2.0 * padHalf);
    if (uvGrid.x >= 0.0 && uvGrid.x <= 1.0 && uvGrid.y >= 0.0 && uvGrid.y <= 1.0) {
      vec2 gridPos = uvGrid * vec2(float(uNx), float(uNy));
      ivec2 cell = clamp(ivec2(floor(gridPos)), ivec2(0), ivec2(uNx - 1, uNy - 1));
      vec2 local = fract(gridPos) - 0.5;

      vec2 boxD = abs(local) - vec2(0.32);
      float patchMask = 1.0 - smoothstep(-0.04, 0.04, max(boxD.x, boxD.y));
      float coreDot = exp(-dot(local, local) * 28.0);

      float xi = float(cell.x) - float(uNx - 1) * 0.5;
      float yj = float(cell.y) - float(uNy - 1) * 0.5;
      float ampWeight = uWeightsX[cell.x] * uWeightsY[cell.y] * float(uNx * uNy);
      float taperVis = clamp(ampWeight * 0.85, 0.12, 1.45);

      float ph1 = -TWO_PI * uDLambda * (xi * uSteer1.x + yj * uSteer1.y);
      vec2 wComplex = vec2(cos(ph1), sin(ph1));
      if (uDualBeam == 1) {
        float ph2 = -TWO_PI * uDLambda * (xi * uSteer2.x + yj * uSteer2.y);
        wComplex = 0.5 * (wComplex + vec2(cos(ph2), sin(ph2)));
      }

      float elPhase = atan(wComplex.y, wComplex.x);
      float elMag = length(wComplex) * taperVis;
      vec3 pCol = phaseColor(elPhase - uTime * 1.4);

      vec3 patchTone = mix(vec3(0.22, 0.17, 0.10), pCol, 0.72);
      col = mix(col, patchTone * (0.45 + 0.95 * elMag), patchMask);
      col += pCol * coreDot * elMag * 1.45;
    }
  } else if (n.z < -0.5) {
    float fins = 0.5 + 0.5 * sin(hitP.x * 65.0);
    col += vec3(0.04, 0.05, 0.07) * fins;
  }

  return col;
}

// Subtle 3D equatorial coordinate compass grid (XZ plane, y = 0)
vec4 evalCoordinateGrid(vec3 ro, vec3 rd, float maxT) {
  if (abs(rd.y) < 1e-4) return vec4(0.0);
  float t = -ro.y / rd.y;
  if (t <= 0.0 || t >= maxT) return vec4(0.0);

  vec3 p = ro + rd * t;
  float r = length(p.xz);
  if (r > BOUND_RADIUS * 0.98 || r < 0.20) return vec4(0.0);

  float ring1 = exp(-pow((r - 0.80) / 0.011, 2.0));
  float ring2 = exp(-pow((r - 1.50) / 0.012, 2.0));
  float ring3 = exp(-pow((r - 2.20) / 0.014, 2.0));
  float rings = max(max(ring1 * 0.55, ring2 * 0.70), ring3 * 0.90);

  float az = atan(p.x, p.z);
  float spokeAngle = abs(fract((az / PI) * 6.0 + 0.5) - 0.5) * (PI / 6.0);
  float spokeDist = spokeAngle * r;
  float spokes = exp(-pow(spokeDist / 0.0085, 2.0)) * 0.45;

  float zAxis = exp(-pow(abs(p.x) / 0.012, 2.0)) * smoothstep(-0.1, 0.2, p.z) * 0.85;
  float xAxis = exp(-pow(abs(p.z) / 0.010, 2.0)) * 0.50;

  float forwardWeight = mix(0.28, 1.0, smoothstep(-0.3, 0.25, p.z));
  float fade = smoothstep(BOUND_RADIUS * 0.98, 1.9, r);

  float intensity = max(max(rings, spokes), max(zAxis, xAxis)) * forwardWeight * fade;
  vec3 gridCol = mix(vec3(0.16, 0.34, 0.48), vec3(0.26, 0.78, 0.85), zAxis);

  float steerLen1 = length(uSteer1);
  if (steerLen1 < 0.999) {
    vec2 dir1 = normalize(vec2(uSteer1.x, sqrt(max(0.001, 1.0 - dot(uSteer1, uSteer1)))));
    float proj = dot(p.xz, dir1);
    float perp = abs(p.x * dir1.y - p.z * dir1.x);
    if (proj > 0.25 && proj < 2.35) {
      float guide = exp(-pow(perp / 0.010, 2.0)) * smoothstep(2.35, 1.8, proj) * 0.55;
      gridCol = mix(gridCol, vec3(1.0, 0.76, 0.28), guide);
      intensity = max(intensity, guide * 0.85);
    }
  }

  return vec4(gridCol, intensity * 0.38);
}

// Crisp 2D cross-section heatmap slice when slice mode is active
vec4 evalSlicePlane(vec3 ro, vec3 rd, float maxT, out float sliceT) {
  sliceT = -1.0;
  if (uSlicePlane == 0) return vec4(0.0);

  vec3 planeN = vec3(0.0);
  float planeOffset = 0.0;
  if (uSlicePlane == 1) {
    planeN = vec3(1.0, 0.0, 0.0);
    planeOffset = 0.0;
  } else if (uSlicePlane == 2) {
    planeN = vec3(0.0, 1.0, 0.0);
    planeOffset = 0.0;
  } else {
    planeN = vec3(0.0, 0.0, 1.0);
    planeOffset = 0.95;
  }

  float denom = dot(rd, planeN);
  if (abs(denom) < 1e-4) return vec4(0.0);
  float t = (planeOffset - dot(ro, planeN)) / denom;
  if (t <= 0.0 || t >= maxT) return vec4(0.0);

  vec3 p = ro + rd * t;
  float r = length(p);
  if (r > BOUND_RADIUS * 0.96 || r < 0.14) return vec4(0.0);

  sliceT = t;
  vec3 dir = p / r;
  float amp = evalArrayAmplitude(dir);
  float db = 20.0 * log(max(amp, 1e-4)) / log(10.0);
  float normDb = clamp((db + 36.0) / 36.0, 0.0, 1.0);

  float lobeRadius = 0.24 + 2.15 * pow(normDb, 1.42);
  float radialField = smoothstep(lobeRadius + 0.10, lobeRadius - 0.08, r);
  float fieldVal = normDb * mix(0.28, 1.0, radialField);

  float contourFreq = fract(db / 6.0);
  float contourLine = smoothstep(0.07, 0.0, min(contourFreq, 1.0 - contourFreq));
  float outerRim = exp(-pow((r - BOUND_RADIUS * 0.95) / 0.015, 2.0));

  vec3 col = fieldColormap(pow(fieldVal, 0.92)) * (0.45 + 1.35 * radialField);
  col += vec3(0.85, 0.96, 1.0) * contourLine * radialField * 0.24;
  col += vec3(0.32, 0.82, 0.92) * outerRim * 0.85;

  float alpha = clamp(0.18 + 0.72 * radialField + outerRim * 0.65, 0.0, 0.92);
  return vec4(col, alpha);
}

bool isClippedBySlice(vec3 p) {
  if (uSlicePlane == 1) return p.x > 0.0;
  if (uSlicePlane == 2) return p.y > 0.0;
  if (uSlicePlane == 3) return p.z > 0.95;
  return false;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 screen = vec2(ndc.x * aspect, ndc.y);

  vec3 rd = normalize(uCamForward + screen.x * uCamRight * uFovScale + screen.y * uCamUp * uFovScale);
  vec3 ro = uCamPos;

  float bgGrad = exp(-dot(screen * 0.55, screen * 0.55));
  vec3 bgCol = vec3(0.018, 0.025, 0.048) + vec3(0.012, 0.024, 0.042) * bgGrad;

  vec2 panelHalf = vec2(
    clamp(float(uNx) * uDLambda * 0.068, 0.22, 0.56),
    clamp(float(uNy) * uDLambda * 0.068, 0.22, 0.56)
  );
  vec3 panelNormal = vec3(0.0);
  vec3 boxHit = intersectBox(ro, rd, vec3(panelHalf, 0.026), panelNormal);
  bool hitPanel = boxHit.z > 0.5 && boxHit.x > 0.0;
  float panelT = hitPanel ? boxHit.x : 1e5;

  vec2 sphereHit = intersectSphere(ro, rd, BOUND_RADIUS);

  vec3 accumColor = vec3(0.0);
  float transmittance = 1.0;

  vec4 gridSample = evalCoordinateGrid(ro, rd, panelT);

  float sliceT = -1.0;
  vec4 sliceSample = evalSlicePlane(ro, rd, panelT, sliceT);

  if (sphereHit.y > 0.0) {
    float tStart = max(0.0, sphereHit.x);
    float tEnd = min(sphereHit.y, panelT);

    if (tEnd > tStart) {
      int steps = clamp(uMarchSteps, 64, 96);
      float span = tEnd - tStart;
      float dt = span / float(steps);
      float jitter = ign(gl_FragCoord.xy);
      float t = tStart + dt * jitter;

      bool sliceComposited = false;

      for (int stepIdx = 0; stepIdx < 96; stepIdx++) {
        if (stepIdx >= steps) break;

        if (!sliceComposited && sliceT > 0.0 && t >= sliceT) {
          accumColor += transmittance * sliceSample.rgb * sliceSample.a * uExposure * 1.15;
          transmittance *= (1.0 - sliceSample.a * 0.78);
          sliceComposited = true;
          if (transmittance < 0.02) break;
        }

        vec3 p = ro + rd * t;
        if (!isClippedBySlice(p)) {
          float r = length(p);
          if (r > 0.14 && r < BOUND_RADIUS) {
            vec3 dir = p / r;
            float amp = evalArrayAmplitude(dir);

            if (amp > 0.015) {
              float db = 20.0 * log(max(amp, 1e-4)) / log(10.0);
              float normDb = clamp((db + 34.0) / 34.0, 0.0, 1.0);

              float lobeRadius = 0.24 + 2.15 * pow(normDb, 1.42);
              float distToShell = r - lobeRadius;

              if (distToShell < 0.20) {
                float inside = smoothstep(0.05, -0.14, distToShell);
                float shell = exp(-pow(distToShell / 0.058, 2.0));

                float wave = 0.88 + 0.12 * sin(r * 14.5 - uTime * 3.4);

                float nearFade = smoothstep(0.14, 0.36, r);
                float farFade = 1.0 / (1.0 + 0.32 * r * r);

                float powerWeight = pow(normDb, 2.05);
                float coreWeight = smoothstep(0.68, 0.98, normDb) * inside;

                float density = (inside * powerWeight * 0.92 + shell * pow(normDb, 1.35) * 1.55) * nearFade * farFade;
                float emissionStrength = (inside * powerWeight * 1.45 * wave + shell * pow(normDb, 1.25) * 2.55 + coreWeight * 2.65 * wave) * nearFade * farFade * uExposure;

                vec3 col = fieldColormap(clamp(normDb + shell * 0.09, 0.0, 1.0));
                col += vec3(0.10, 0.45, 0.58) * shell * (1.0 - coreWeight) * 0.42;

                float sigmaT = density * 1.05;
                float stepAtten = exp(-sigmaT * dt);
                accumColor += transmittance * col * emissionStrength * dt;
                transmittance *= stepAtten;

                if (transmittance < 0.015) break;
              }
            }
          }
        }

        t += dt;
      }

      if (!sliceComposited && sliceT > 0.0 && sliceT <= tEnd) {
        accumColor += transmittance * sliceSample.rgb * sliceSample.a * uExposure * 1.15;
        transmittance *= (1.0 - sliceSample.a * 0.78);
      }
    }
  }

  vec3 backSurface = bgCol;
  if (gridSample.a > 0.001) {
    backSurface = mix(backSurface, gridSample.rgb, gridSample.a);
  }
  if (hitPanel) {
    vec3 hitP = ro + rd * panelT;
    vec3 panelCol = shadeAntennaPanel(hitP, panelNormal, panelHalf, -rd);
    backSurface = panelCol;
  }

  vec3 finalHdr = accumColor + transmittance * backSurface;

  vec3 mapped = acesFilm(finalHdr * 1.08);
  float vig = 1.0 - 0.16 * dot(ndc * 0.75, ndc * 0.75);
  mapped *= vig;
  mapped = pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));

  fragColor = vec4(mapped, 1.0);
}
`

// IEEE 754 float32 -> float16 bit conversion for universally filterable WebGL2 RGBA16F LUT
const floatView = new Float32Array(1)
const int32View = new Int32Array(floatView.buffer)

function floatToHalf(val: number): number {
  floatView[0] = val
  const x = int32View[0]
  const sign = (x >> 16) & 0x8000
  let exp = ((x >> 23) & 0xff) - 127 + 15
  let mant = (x >> 13) & 0x03ff

  if (exp <= 0) {
    if (exp < -10) return sign
    mant = ((x & 0x007fffff) | 0x00800000) >> (1 - exp + 13)
    return sign | mant
  }
  if (exp >= 31) {
    return sign | 0x7c00
  }
  return sign | (exp << 10) | mant
}

interface UniformLocations {
  uResolution: WebGLUniformLocation | null
  uTime: WebGLUniformLocation | null
  uCamPos: WebGLUniformLocation | null
  uCamForward: WebGLUniformLocation | null
  uCamRight: WebGLUniformLocation | null
  uCamUp: WebGLUniformLocation | null
  uFovScale: WebGLUniformLocation | null
  uNx: WebGLUniformLocation | null
  uNy: WebGLUniformLocation | null
  uDLambda: WebGLUniformLocation | null
  uSteer1: WebGLUniformLocation | null
  uSteer2: WebGLUniformLocation | null
  uDualBeam: WebGLUniformLocation | null
  uWeightsX: WebGLUniformLocation | null
  uWeightsY: WebGLUniformLocation | null
  uAfLut: WebGLUniformLocation | null
  uExposure: WebGLUniformLocation | null
  uSlicePlane: WebGLUniformLocation | null
  uMarchSteps: WebGLUniformLocation | null
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error('Failed to allocate WebGL2 shader object')
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error'
    gl.deleteShader(shader)
    throw new Error(`GLSL compile error: ${log}`)
  }
  return shader
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc)
  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    throw new Error('Failed to allocate WebGL2 program')
  }
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'Unknown link error'
    gl.deleteProgram(program)
    throw new Error(`GLSL link error: ${log}`)
  }
  return program
}

function slicePlaneToInt(plane: SlicePlane): number {
  switch (plane) {
    case 'x':
      return 1
    case 'y':
      return 2
    case 'z':
      return 3
    default:
      return 0
  }
}

export class WebGLBeamRenderer {
  private readonly canvas: HTMLCanvasElement
  private readonly gl: WebGL2RenderingContext
  private readonly program: WebGLProgram
  private readonly vao: WebGLVertexArrayObject | null
  private readonly afLutTex: WebGLTexture | null
  private readonly afLutHalfData = new Uint16Array(AF_LUT_WIDTH * 2 * 4)
  private readonly uniforms: UniformLocations

  private config: PhasedArrayConfig
  private options: RendererOptions
  private weightsXBuf = new Float32Array(16)
  private weightsYBuf = new Float32Array(16)
  private steer1Buf: [number, number] = [0, 0]
  private steer2Buf: [number, number] = [0, 0]

  // Adaptive quality parameters (stays within 64..84 steps; adapts smoothly on software GPUs)
  private isSoftwareGpu = false
  private renderScale = 1.0
  private marchSteps = 84

  // Smooth damped Orbit Camera state
  private readonly defaultYaw = 0.68
  private readonly defaultPitch = 0.32
  private readonly defaultDistance = 5.1
  private readonly targetCenter: [number, number, number] = [0, 0, 0.42]

  private yaw = 0.68
  private pitch = 0.32
  private distance = 5.1
  private targetYaw = 0.68
  private targetPitch = 0.32
  private targetDistance = 5.1

  // Pointer & pinch tracking
  private activePointers = new Map<number, { x: number; y: number }>()
  private lastPinchDist: number | null = null
  private isDragging = false

  // On-demand dirty-flag & visibility-pause loop state
  private rafId: number | null = null
  private dirty = true
  private isHidden = false
  private status: RendererStatus = 'active'
  private elapsedAnimSec = 0
  private lastFrameMs = 0
  private frameCounter = 0
  private fpsAccumStartMs = 0
  private lastReportedFps = 60
  private disposed = false
  private onStats?: (stats: RendererStats) => void
  private onCameraFrame?: (camera: CameraProjectionState) => void
  private rendererName = 'WebGL2'
  private viewportCssWidth = 0
  private viewportCssHeight = 0

  constructor(
    canvas: HTMLCanvasElement,
    initialConfig: PhasedArrayConfig,
    initialOptions: RendererOptions,
    onStats?: (stats: RendererStats) => void,
    onCameraFrame?: (camera: CameraProjectionState) => void,
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    })

    if (!gl) {
      throw new Error('WebGL2 is not supported in this browser or GPU context.')
    }

    this.canvas = canvas
    this.gl = gl
    this.config = initialConfig
    this.options = initialOptions
    this.onStats = onStats
    this.onCameraFrame = onCameraFrame
    this.isHidden = typeof document !== 'undefined' ? document.hidden : false

    const dbgInfo = gl.getExtension('WEBGL_debug_renderer_info')
    if (dbgInfo) {
      const rawName = gl.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL)
      if (typeof rawName === 'string' && rawName.trim().length > 0) {
        this.rendererName = rawName.trim()
      }
    }
    const lowerName = this.rendererName.toLowerCase()
    if (
      lowerName.includes('swiftshader') ||
      lowerName.includes('llvmpipe') ||
      lowerName.includes('software') ||
      lowerName.includes('basic render')
    ) {
      this.isSoftwareGpu = true
      this.renderScale = 0.5
      this.marchSteps = 64
    }

    this.program = createProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE)
    this.vao = gl.createVertexArray()
    this.afLutTex = gl.createTexture()

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.afLutTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

    this.uniforms = {
      uResolution: gl.getUniformLocation(this.program, 'uResolution'),
      uTime: gl.getUniformLocation(this.program, 'uTime'),
      uCamPos: gl.getUniformLocation(this.program, 'uCamPos'),
      uCamForward: gl.getUniformLocation(this.program, 'uCamForward'),
      uCamRight: gl.getUniformLocation(this.program, 'uCamRight'),
      uCamUp: gl.getUniformLocation(this.program, 'uCamUp'),
      uFovScale: gl.getUniformLocation(this.program, 'uFovScale'),
      uNx: gl.getUniformLocation(this.program, 'uNx'),
      uNy: gl.getUniformLocation(this.program, 'uNy'),
      uDLambda: gl.getUniformLocation(this.program, 'uDLambda'),
      uSteer1: gl.getUniformLocation(this.program, 'uSteer1'),
      uSteer2: gl.getUniformLocation(this.program, 'uSteer2'),
      uDualBeam: gl.getUniformLocation(this.program, 'uDualBeam'),
      uWeightsX: gl.getUniformLocation(this.program, 'uWeightsX[0]'),
      uWeightsY: gl.getUniformLocation(this.program, 'uWeightsY[0]'),
      uAfLut: gl.getUniformLocation(this.program, 'uAfLut'),
      uExposure: gl.getUniformLocation(this.program, 'uExposure'),
      uSlicePlane: gl.getUniformLocation(this.program, 'uSlicePlane'),
      uMarchSteps: gl.getUniformLocation(this.program, 'uMarchSteps'),
    }

    const now = performance.now()
    this.lastFrameMs = now
    this.fpsAccumStartMs = now

    this.syncPhysicsBuffers()
    this.bindInputListeners()
    this.resize()
    if (this.isHidden) {
      this.dirty = true
      this.emitStats('hidden')
    } else {
      this.requestRender()
    }
  }

  public requestRender(): void {
    this.dirty = true
    if (this.disposed || this.isHidden) return

    if (this.rafId === null) {
      const now = performance.now()
      this.lastFrameMs = now
      this.fpsAccumStartMs = now
      this.frameCounter = 0
      if (this.status !== 'active') {
        this.emitStats('active')
      }
      this.rafId = requestAnimationFrame(this.tick)
    }
  }

  public updateConfig(nextConfig: PhasedArrayConfig): void {
    this.config = nextConfig
    this.syncPhysicsBuffers()
    this.requestRender()
  }

  public updateOptions(nextOptions: RendererOptions): void {
    const changed =
      this.options.exposure !== nextOptions.exposure ||
      this.options.slicePlane !== nextOptions.slicePlane ||
      this.options.autoOrbit !== nextOptions.autoOrbit ||
      Boolean(this.options.trackPhone) !== Boolean(nextOptions.trackPhone)
    this.options = nextOptions
    if (changed) {
      this.requestRender()
    }
  }

  public resetCamera(): void {
    this.targetYaw = this.defaultYaw
    this.targetPitch = this.defaultPitch
    this.targetDistance = this.defaultDistance
    this.requestRender()
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect()
    this.viewportCssWidth = rect.width
    this.viewportCssHeight = rect.height
    const baseDpr = this.isSoftwareGpu ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.75)
    const effectiveScale = baseDpr * this.renderScale
    const width = Math.max(1, Math.floor(rect.width * effectiveScale))
    const height = Math.max(1, Math.floor(rect.height * effectiveScale))
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
      this.gl.viewport(0, 0, width, height)
      this.requestRender()
    }
  }

  public dispose(): void {
    this.disposed = true
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.unbindInputListeners()
    if (this.afLutTex) {
      this.gl.deleteTexture(this.afLutTex)
    }
    if (this.vao) {
      this.gl.deleteVertexArray(this.vao)
    }
    this.gl.deleteProgram(this.program)
  }

  private emitStats(status: RendererStatus, fps = this.lastReportedFps): void {
    this.status = status
    this.lastReportedFps = fps
    this.onStats?.({
      fps,
      rendererName: this.rendererName,
      steps: this.marchSteps,
      status,
    })
  }

  private syncPhysicsBuffers(): void {
    const wx = computeTaperWeights(this.config.nx, this.config.taper)
    const wy = computeTaperWeights(this.config.ny, this.config.taper)
    this.weightsXBuf.fill(0)
    this.weightsYBuf.fill(0)
    for (let i = 0; i < wx.length && i < 16; i++) this.weightsXBuf[i] = wx[i]
    for (let j = 0; j < wy.length && j < 16; j++) this.weightsYBuf[j] = wy[j]

    const [ux1, uy1] = anglesToDirectionCosines(
      this.config.steerAzimuthDeg,
      this.config.steerElevationDeg,
    )
    const [ux2, uy2] = anglesToDirectionCosines(
      this.config.beam2AzimuthDeg,
      this.config.beam2ElevationDeg,
    )
    this.steer1Buf = [ux1, uy1]
    this.steer2Buf = [ux2, uy2]

    // Populate 512x2 RGBA16F separable complex array-factor LUT
    const data = this.afLutHalfData
    const dLambda = this.config.dLambda
    const row1Offset = AF_LUT_WIDTH * 4

    for (let i = 0; i < AF_LUT_WIDTH; i++) {
      const u = -1 + (2 * i) / (AF_LUT_WIDTH - 1)
      const afx1 = evaluate1DArrayFactor(wx, dLambda, u - ux1)
      const afy1 = evaluate1DArrayFactor(wy, dLambda, u - uy1)

      const idx0 = i * 4
      data[idx0] = floatToHalf(afx1.re)
      data[idx0 + 1] = floatToHalf(afx1.im)
      data[idx0 + 2] = floatToHalf(afy1.re)
      data[idx0 + 3] = floatToHalf(afy1.im)

      const idx1 = row1Offset + i * 4
      if (this.config.dualBeam) {
        const afx2 = evaluate1DArrayFactor(wx, dLambda, u - ux2)
        const afy2 = evaluate1DArrayFactor(wy, dLambda, u - uy2)
        data[idx1] = floatToHalf(afx2.re)
        data[idx1 + 1] = floatToHalf(afx2.im)
        data[idx1 + 2] = floatToHalf(afy2.re)
        data[idx1 + 3] = floatToHalf(afy2.im)
      } else {
        data[idx1] = 0
        data[idx1 + 1] = 0
        data[idx1 + 2] = 0
        data[idx1 + 3] = 0
      }
    }

    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.afLutTex)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA16F,
      AF_LUT_WIDTH,
      2,
      0,
      gl.RGBA,
      gl.HALF_FLOAT,
      data,
    )
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId)
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    this.isDragging = true
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values())
      this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    }
  }

  private handlePointerMove = (e: PointerEvent): void => {
    const prev = this.activePointers.get(e.pointerId)
    if (!prev) return

    if (this.activePointers.size === 1) {
      const dx = e.clientX - prev.x
      const dy = e.clientY - prev.y
      if (dx === 0 && dy === 0) return
      this.targetYaw -= dx * 0.0068
      this.targetPitch = Math.max(-1.38, Math.min(1.38, this.targetPitch + dy * 0.0062))
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      this.requestRender()
    } else if (this.activePointers.size === 2) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const pts = Array.from(this.activePointers.values())
      const nextDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      if (this.lastPinchDist !== null && nextDist > 0 && nextDist !== this.lastPinchDist) {
        const scale = this.lastPinchDist / nextDist
        this.targetDistance = Math.max(2.6, Math.min(9.2, this.targetDistance * scale))
        this.requestRender()
      }
      this.lastPinchDist = nextDist
    }
  }

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId)
    }
    this.activePointers.delete(e.pointerId)
    if (this.activePointers.size < 2) {
      this.lastPinchDist = null
    }
    if (this.activePointers.size === 0) {
      this.isDragging = false
      if (this.options.autoOrbit) {
        this.requestRender()
      }
    }
  }

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault()
    const delta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120)
    if (delta === 0) return
    this.targetDistance = Math.max(2.6, Math.min(9.2, this.targetDistance * (1 + delta * 0.0014)))
    this.requestRender()
  }

  private handleDoubleClick = (): void => {
    this.resetCamera()
  }

  private handleVisibilityChange = (): void => {
    const hidden = typeof document !== 'undefined' && document.hidden
    this.isHidden = hidden

    if (hidden) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId)
        this.rafId = null
      }
      this.emitStats('hidden')
      return
    }

    // Reset frame timer on return so camera delta never jumps, then redraw cleanly
    const now = performance.now()
    this.lastFrameMs = now
    this.fpsAccumStartMs = now
    this.frameCounter = 0
    this.requestRender()
  }

  private bindInputListeners(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown)
    this.canvas.addEventListener('pointermove', this.handlePointerMove)
    this.canvas.addEventListener('pointerup', this.handlePointerUp)
    this.canvas.addEventListener('pointercancel', this.handlePointerUp)
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false })
    this.canvas.addEventListener('dblclick', this.handleDoubleClick)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange)
    }
  }

  private unbindInputListeners(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown)
    this.canvas.removeEventListener('pointermove', this.handlePointerMove)
    this.canvas.removeEventListener('pointerup', this.handlePointerUp)
    this.canvas.removeEventListener('pointercancel', this.handlePointerUp)
    this.canvas.removeEventListener('wheel', this.handleWheel)
    this.canvas.removeEventListener('dblclick', this.handleDoubleClick)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange)
    }
  }

  private tick = (nowMs: number): void => {
    this.rafId = null
    if (this.disposed || this.isHidden) return

    const frameDeltaMs = Math.max(0, nowMs - this.lastFrameMs)
    const dtSec = Math.min(0.05, Math.max(0.001, frameDeltaMs / 1000))
    this.lastFrameMs = nowMs

    if (this.options.autoOrbit && !this.isDragging) {
      this.targetYaw += dtSec * 0.22
    }

    const damp = 1 - Math.exp(-dtSec * 10.5)
    this.yaw += (this.targetYaw - this.yaw) * damp
    this.pitch += (this.targetPitch - this.pitch) * damp
    this.distance += (this.targetDistance - this.distance) * damp

    const cameraSettled = isCameraSettled({
      yaw: this.yaw,
      pitch: this.pitch,
      distance: this.distance,
      targetYaw: this.targetYaw,
      targetPitch: this.targetPitch,
      targetDistance: this.targetDistance,
    })

    if (cameraSettled && !this.options.autoOrbit && !this.isDragging) {
      this.yaw = this.targetYaw
      this.pitch = this.targetPitch
      this.distance = this.targetDistance
    }

    const isContinuous = this.options.autoOrbit || Boolean(this.options.trackPhone)

    if (isContinuous || !cameraSettled) {
      this.elapsedAnimSec += dtSec
    }

    // Clear dirty before draw; adaptive resize below may re-mark dirty for a crisp follow-up frame
    this.dirty = false
    this.renderFrame(this.elapsedAnimSec)

    this.frameCounter++
    const elapsedFpsMs = nowMs - this.fpsAccumStartMs
    if (elapsedFpsMs >= 450) {
      const fps = Math.round((this.frameCounter * 1000) / elapsedFpsMs)
      this.frameCounter = 0
      this.fpsAccumStartMs = nowMs

      // Adaptively scale resolution/steps if GPU frame rate drops below 22 FPS
      if (fps < 22 && (this.renderScale > 0.45 || this.marchSteps > 64)) {
        this.renderScale = Math.max(0.45, this.renderScale * 0.82)
        this.marchSteps = 64
        this.resize()
      } else if (!this.isSoftwareGpu && fps >= 55 && this.renderScale < 1.0) {
        this.renderScale = Math.min(1.0, this.renderScale * 1.1)
        this.marchSteps = 84
        this.resize()
      }

      this.emitStats('active', fps)
    }

    const keepRunning = shouldContinueRenderLoop({
      disposed: this.disposed,
      isHidden: this.isHidden,
      autoOrbit: isContinuous,
      dirty: this.dirty,
      cameraSettled,
    })

    if (keepRunning) {
      if (this.status !== 'active') {
        this.emitStats('active')
      }
      this.rafId = requestAnimationFrame(this.tick)
    } else {
      this.emitStats('idle')
    }
  }

  private renderFrame(elapsedSec: number): void {
    const gl = this.gl
    const [cx, cy, cz] = this.targetCenter

    // Pull back gracefully on narrow portrait viewports so the full 3D beam and target markers fit
    const aspect =
      this.viewportCssHeight > 0
        ? this.viewportCssWidth / this.viewportCssHeight
        : this.canvas.width / Math.max(this.canvas.height, 1)
    const portraitScale = aspect < 0.95 ? Math.min(2.15, 0.95 / Math.max(0.44, aspect)) : 1.0
    const effectiveDistance = this.distance * portraitScale

    const cosPitch = Math.cos(this.pitch)
    const camX = cx + effectiveDistance * cosPitch * Math.sin(this.yaw)
    const camY = cy + effectiveDistance * Math.sin(this.pitch)
    const camZ = cz + effectiveDistance * cosPitch * Math.cos(this.yaw)

    let fx = cx - camX
    let fy = cy - camY
    let fz = cz - camZ
    const fLen = Math.hypot(fx, fy, fz) || 1
    fx /= fLen
    fy /= fLen
    fz /= fLen

    let rx = -fz
    const ry = 0
    let rz = fx
    const rLen = Math.hypot(rx, ry, rz) || 1
    rx /= rLen
    rz /= rLen

    const ux = ry * fz - rz * fy
    const uy = rz * fx - rx * fz
    const uz = rx * fy - ry * fx

    gl.useProgram(this.program)
    if (this.vao) gl.bindVertexArray(this.vao)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.afLutTex)

    const fovScale = Math.tan((44 * Math.PI) / 360)

    gl.uniform2f(this.uniforms.uResolution, this.canvas.width, this.canvas.height)
    gl.uniform1f(this.uniforms.uTime, elapsedSec)
    gl.uniform3f(this.uniforms.uCamPos, camX, camY, camZ)
    gl.uniform3f(this.uniforms.uCamForward, fx, fy, fz)
    gl.uniform3f(this.uniforms.uCamRight, rx, ry, rz)
    gl.uniform3f(this.uniforms.uCamUp, ux, uy, uz)
    gl.uniform1f(this.uniforms.uFovScale, fovScale)

    gl.uniform1i(this.uniforms.uNx, this.config.nx)
    gl.uniform1i(this.uniforms.uNy, this.config.ny)
    gl.uniform1f(this.uniforms.uDLambda, this.config.dLambda)
    gl.uniform2f(this.uniforms.uSteer1, this.steer1Buf[0], this.steer1Buf[1])
    gl.uniform2f(this.uniforms.uSteer2, this.steer2Buf[0], this.steer2Buf[1])
    gl.uniform1i(this.uniforms.uDualBeam, this.config.dualBeam ? 1 : 0)
    gl.uniform1fv(this.uniforms.uWeightsX, this.weightsXBuf)
    gl.uniform1fv(this.uniforms.uWeightsY, this.weightsYBuf)
    gl.uniform1i(this.uniforms.uAfLut, 0)

    gl.uniform1f(this.uniforms.uExposure, this.options.exposure)
    gl.uniform1i(this.uniforms.uSlicePlane, slicePlaneToInt(this.options.slicePlane))
    gl.uniform1i(this.uniforms.uMarchSteps, this.marchSteps)

    gl.drawArrays(gl.TRIANGLES, 0, 3)

    if (this.onCameraFrame) {
      this.onCameraFrame({
        camPos: [camX, camY, camZ],
        camForward: [fx, fy, fz],
        camRight: [rx, ry, rz],
        camUp: [ux, uy, uz],
        fovScale,
        viewportWidth: this.viewportCssWidth,
        viewportHeight: this.viewportCssHeight,
      })
    }
  }
}
