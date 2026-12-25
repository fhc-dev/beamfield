# BeamField — Engineering & Anti-Slop Frontend Standard

## Project Overview & Invariants
- **Zero 3D Engine**: Pure WebGL2 + custom GLSL ES 3.00 volumetric ray marching (`src/lib/webglBeamRenderer.ts`). Never introduce Three.js, Babylon.js, or external 3D frameworks.
- **Idle-GPU Discipline**: Preserve dirty-flag on-demand rendering (`IDLE · GPU Paused`) and `visibilitychange` background-tab suspension. Any UI overlay or telemetry sync must update only on dirty/active frames and never spin an idle `requestAnimationFrame` loop.
- **Deterministic Physics & State**: Keep RF electromagnetics (`src/lib/phasedArray.ts`), URL deep-link serialization (`src/lib/urlState.ts`), live explainer copy (`src/lib/beamExplainer.ts`), and beam tracking trajectories (`src/lib/beamTracker.ts`) pure and covered by Vitest unit tests.
- **Verification**: Always pass `npm test`, `npm run lint` (`oxlint`, zero warnings/errors), and `npm run build` (`tsc -b && vite build`, `base: './'`) before committing.

## Anti-Slop Frontend Standard

Apply these standards to every UI, CSS, and layout change in this repository:

1. **Keyboard Focus Visibility (`:focus-visible`)**:
   - Never suppress focus outlines globally with `outline: none` without a visible `:focus-visible` replacement.
   - Every interactive control (buttons, preset chips, segmented controls, switches, sliders, links, drawer toggles) must render a high-contrast `2px solid` `:focus-visible` ring with `outline-offset: 2px` (or `4px` on range tracks) against the dark obsidian `#05070d` backdrop.
   - Ensure parent scroll containers include enough padding so focus outlines are never clipped.

2. **Reduced Motion Respect (`prefers-reduced-motion`)**:
   - Maintain an `@media (prefers-reduced-motion: reduce)` rule in `src/index.css` that disables non-essential transitions, hover transforms, and decorative animations.
   - Keep continuous animations (`Auto-Orbit`, `Track Phone`) opt-in (OFF by default) so initial load stays calm and at 0% idle GPU.

3. **Zero Decorative Badge & Label Clutter**:
   - Every chip, pill, and eyebrow label must earn its pixels by communicating state not already stated by the heading or subtitle.
   - Do not stack redundant decorative badges (e.g., repeating the product category next to the title or showing a default mode pill when nothing special is active). Reserve status badges for active warnings, modes, or real telemetry changes (`Grating Lobe Warning`, `Dual-Beam MU-MIMO`, `Chebyshev Taper Active`, `Beam Tracking`).
   - Keep right-panel control spacing tight and scannable while preserving concise 1-line plain-English helper subtitles and metric tooltips for non-RF visitors.

4. **Honest Overflow & Mobile Responsiveness**:
   - Zero horizontal page overflow (`scrollWidth <= innerWidth`) across desktop (`1440px`) and mobile (`375px` / `390px`).
   - Any horizontally scrollable strip (such as `.presets-bar` on mobile) must provide a clear visual overflow cue (e.g., right-edge fade mask + directional scroll indicator that hides once scrolled to the end) so items never appear abruptly clipped.
   - Mobile drawers must always include an unobstructed in-drawer close button and `Escape` dismissal.

5. **Restrained Scientific Instrument Aesthetic**:
   - Use translucent obsidian dark-glass surfaces with hairline borders, tabular numeric readouts (`font-variant-numeric: tabular-nums`), and high-contrast cyan/amber functional accents.
   - Avoid generic AI-slop tropes: no purple-on-dark UI themes, no glowing colored card outlines, no pulsing headline biscuit pills, no gradient text fills on headlines, no icon-stuffed bento boxes, and no over-nested cards.
