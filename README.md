# BeamField

[![CI](https://github.com/fhc-dev/beamfield/actions/workflows/ci.yml/badge.svg)](https://github.com/fhc-dev/beamfield/actions/workflows/ci.yml)

**Pure WebGL2 + GLSL 3D Volumetric Ray Marching Renderer for 5G Massive MIMO Phased-Array Beamforming**

Live Demo: **[fhc-dev.github.io/beamfield](https://fhc-dev.github.io/beamfield/)**

![BeamField v1 3D Volumetric 5G Massive MIMO Beam](docs/beamfield-v1-desktop.png)

## What It Does
BeamField is a zero-3D-engine (**no Three.js, no Babylon.js — pure WebGL2 + GLSL ES 3.00**) real-time volumetric radiation field renderer for 5G NR Uniform Planar Arrays (UPA). It evaluates phased-array electromagnetics directly on the GPU via volumetric ray marching while computing live RF antenna metrics and 2D polar cuts in TypeScript.

- **Pure GLSL ES 3.00 Volumetric Ray Marching**: Marches camera rays through a 3D bounding volume with Beer-Lambert optical accumulation, ACES filmic tone mapping, an interactive phase-colored antenna element lattice, and X/Y/Z cross-section plane slicing (`~84 KB` gzipped total bundle).
- **5G NR Massive MIMO Phased Array (`4×4` to `16×16`)**: Real-time beam steering (`Azimuth` / `Elevation`), frequency presets (`3.5 GHz Sub-6` vs `28 GHz mmWave`), and complex-weight **Dual-Beam MU-MIMO** superposition.
- **Amplitude Tapering & Grating Lobe Physics**: Switch between `Uniform`, `Hann`, `Hamming`, and `Chebyshev` tapering windows to suppress sidelobes (`-13 dB` → `< -30 dB`), or expand element spacing `d/λ` past `0.5λ` to observe physical **Grating Lobes** emerge in 3D.
- **Synchronized RF Telemetry & 2D Polar Cuts**: Real-time `Peak Directivity (dBi)`, `HPBW (°)`, `First Sidelobe Level (dB)`, `Grating Lobe` threshold warning, and 2D Azimuth/Elevation polar radiation plots.

![BeamField Grating Lobe Demo](docs/beamfield-v1-grating.png)

## Architecture

```mermaid
flowchart LR
  UI[Control Rail · Presets · Orbit Camera] --> PHYS[phasedArray.ts<br/>UPA Weights · Tapering · Directivity · HPBW · SLL · Grating Lobe]
  PHYS --> GL[webglBeamRenderer.ts<br/>Raw WebGL2 · GLSL 300 es Volumetric Ray Marcher]
  PHYS --> POLAR[2D Polar Radiation Cut & RF HUD]
```

## Development & Verification

```bash
npm install
npm test        # 7 unit tests verifying UPA directivity, HPBW, SLL, tapering, steering, and grating lobes
npm run lint    # oxlint
npm run dev     # local dev server
npm run build   # production static bundle (base: './')
```
