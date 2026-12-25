import { useMemo } from 'react'
import type { PatternCutSample } from '../lib/phasedArray'

interface PolarPatternChartProps {
  azimuthCut: PatternCutSample[]
  elevationCut: PatternCutSample[]
  steerAzimuthDeg: number
  steerElevationDeg: number
  dualBeam: boolean
  beam2AzimuthDeg: number
}

const MIN_DB = -40
const VIEW_W = 300
const VIEW_H = 186
const CX = 150
const CY = 160
const MAX_R = 132

function dbToRadius(db: number): number {
  const clamped = Math.max(MIN_DB, Math.min(0, db))
  const norm = (clamped - MIN_DB) / (0 - MIN_DB)
  return norm * MAX_R
}

function polarToSvg(angleDeg: number, radius: number): [number, number] {
  // 0 deg points straight up (boresight +Z), -90 deg left, +90 deg right
  const rad = (angleDeg * Math.PI) / 180
  const x = CX + radius * Math.sin(rad)
  const y = CY - radius * Math.cos(rad)
  return [x, y]
}

function buildCutPath(samples: PatternCutSample[]): string {
  if (samples.length === 0) return ''
  const parts: string[] = []
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    const r = dbToRadius(s.dbGain)
    const [x, y] = polarToSvg(s.angleDeg, r)
    parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`)
  }
  return parts.join(' ')
}

function buildClosedFillPath(samples: PatternCutSample[]): string {
  const line = buildCutPath(samples)
  if (!line) return ''
  return `${line} L${CX},${CY} Z`
}

export function PolarPatternChart({
  azimuthCut,
  elevationCut,
  steerAzimuthDeg,
  steerElevationDeg,
  dualBeam,
  beam2AzimuthDeg,
}: PolarPatternChartProps) {
  const azLinePath = useMemo(() => buildCutPath(azimuthCut), [azimuthCut])
  const azFillPath = useMemo(() => buildClosedFillPath(azimuthCut), [azimuthCut])
  const elLinePath = useMemo(() => buildCutPath(elevationCut), [elevationCut])

  const dbRings = [0, -10, -20, -30]
  const angleTicks = [-90, -60, -30, 0, 30, 60, 90]
  const r3db = dbToRadius(-3)

  const [steer1X, steer1Y] = polarToSvg(steerAzimuthDeg, MAX_R + 5)
  const [steer2X, steer2Y] = polarToSvg(beam2AzimuthDeg, MAX_R + 5)

  const azLabel = Math.round(steerAzimuthDeg)
  const elLabel = Math.round(steerElevationDeg)

  return (
    <div className="polar-card">
      <div className="polar-header">
        <span className="section-label">2D Polar Radiation Cut</span>
        <div className="polar-legend">
          <span className="legend-item">
            <span className="legend-swatch swatch-az" />
            Az {azLabel > 0 ? `+${azLabel}°` : `${azLabel}°`}
          </span>
          <span className="legend-item">
            <span className="legend-swatch swatch-el" />
            El {elLabel > 0 ? `+${elLabel}°` : `${elLabel}°`}
          </span>
        </div>
      </div>

      <svg
        className="polar-svg"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label="Synchronized 2D Azimuth and Elevation polar radiation pattern cut"
      >
        <defs>
          <radialGradient id="azGlowFill" cx="50%" cy="100%" r="100%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.06" />
            <stop offset="65%" stopColor="#22d3ee" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.34" />
          </radialGradient>
        </defs>

        {/* Concentric dB semicircle rings */}
        {dbRings.map((db) => {
          const r = dbToRadius(db)
          return (
            <g key={db}>
              <path
                d={`M ${CX - r} ${CY} A ${r} ${r} 0 0 1 ${CX + r} ${CY}`}
                fill="none"
                stroke={db === 0 ? 'rgba(148, 179, 214, 0.28)' : 'rgba(148, 179, 214, 0.14)'}
                strokeWidth={db === 0 ? 1 : 0.75}
              />
              {db !== 0 && (
                <text
                  x={CX + 3}
                  y={CY - r + 10}
                  className="polar-ring-label"
                >
                  {db} dB
                </text>
              )}
            </g>
          )
        })}

        {/* -3 dB HPBW reference dashed arc */}
        <path
          d={`M ${CX - r3db} ${CY} A ${r3db} ${r3db} 0 0 1 ${CX + r3db} ${CY}`}
          fill="none"
          stroke="rgba(251, 191, 36, 0.25)"
          strokeDasharray="3 3"
          strokeWidth={0.8}
        />

        {/* Radial angle spokes */}
        {angleTicks.map((deg) => {
          const [x2, y2] = polarToSvg(deg, MAX_R)
          const [lx, ly] = polarToSvg(deg, MAX_R + 13)
          return (
            <g key={deg}>
              <line
                x1={CX}
                y1={CY}
                x2={x2}
                y2={y2}
                stroke={deg === 0 ? 'rgba(148, 179, 214, 0.28)' : 'rgba(148, 179, 214, 0.12)'}
                strokeWidth={deg === 0 ? 1 : 0.7}
              />
              <text
                x={lx}
                y={ly + 3}
                textAnchor="middle"
                className="polar-angle-label"
              >
                {deg === 0 ? '0°' : `${deg > 0 ? '+' : ''}${deg}°`}
              </text>
            </g>
          )
        })}

        {/* Baseline */}
        <line
          x1={CX - MAX_R}
          y1={CY}
          x2={CX + MAX_R}
          y2={CY}
          stroke="rgba(148, 179, 214, 0.24)"
          strokeWidth={1}
        />

        {/* Steering target ray(s) */}
        <line
          x1={CX}
          y1={CY}
          x2={steer1X}
          y2={steer1Y}
          stroke="rgba(34, 211, 238, 0.45)"
          strokeDasharray="2.5 2.5"
          strokeWidth={1}
        />
        {dualBeam && (
          <line
            x1={CX}
            y1={CY}
            x2={steer2X}
            y2={steer2Y}
            stroke="rgba(251, 191, 36, 0.55)"
            strokeDasharray="2.5 2.5"
            strokeWidth={1}
          />
        )}

        {/* Elevation cut curve (amber) */}
        <path
          d={elLinePath}
          fill="none"
          stroke="#f59e0b"
          strokeWidth={1.35}
          strokeOpacity={0.82}
          strokeLinejoin="round"
        />

        {/* Azimuth cut filled lobe + stroke (electric cyan) */}
        <path d={azFillPath} fill="url(#azGlowFill)" />
        <path
          d={azLinePath}
          fill="none"
          stroke="#22d3ee"
          strokeWidth={1.75}
          strokeLinejoin="round"
        />

        {/* Origin marker */}
        <circle cx={CX} cy={CY} r={2.5} fill="#e2e8f0" />
      </svg>
    </div>
  )
}
