import { Fragment } from 'react'
import { ChevronRight, House, Router, Server, Spline, Split, Cable, type LucideIcon } from 'lucide-react'
import { Badge, type Tone } from '@/components/ui'
import { cn } from '@/lib/cn'
import { dbm } from '@/lib/format'
import type { FaultLevel } from '@/lib/fiber'
import type { Olt, Ont, OntStatus, Splitter } from '@/types'

/**
 * The six hops light travels through, from the central office to the home.
 * Shared by the network-wide strip and the per-home path so both tell the same story.
 */
export type HopKey = 'olt' | 'feeder' | 'splitter' | 'drop' | 'ont' | 'home'

export const HOPS: Array<{ key: HopKey; label: string; plain: string; icon: LucideIcon }> = [
  { key: 'olt', label: 'OLT', plain: 'Central office. Sends the light.', icon: Server },
  { key: 'feeder', label: 'Street cabinet', plain: '1:4 feeder splitter on the street.', icon: Cable },
  { key: 'splitter', label: 'Splitter', plain: '1:8 splitter, one fiber per home.', icon: Split },
  { key: 'drop', label: 'Drop cable', plain: 'Fiber from the splitter into the unit.', icon: Spline },
  { key: 'ont', label: 'ONT · fiber modem', plain: 'Turns light into internet in the home.', icon: Router },
  { key: 'home', label: 'Wi‑Fi & smart home', plain: 'Router, hub and devices.', icon: House },
]

/** Hop where each fault level sits. */
const FAULT_HOP: Record<FaultLevel, HopKey> = {
  feeder: 'feeder',
  splitter: 'splitter',
  drop: 'drop',
  'no-response': 'ont',
}

export interface HopSummary {
  count: string
  problems: number
  tone: Tone
  problemLabel: string
}

/** Network-wide strip: what each hop is, how many there are, and how many problems sit there right now. */
export function FiberPathStrip({ summary }: { summary: Record<HopKey, HopSummary> }) {
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:flex xl:items-stretch xl:gap-0">
      {HOPS.map((hop, i) => {
        const s = summary[hop.key]
        const bad = s.problems > 0
        return (
          <Fragment key={hop.key}>
            {i > 0 && (
              <li aria-hidden className="hidden shrink-0 items-center px-1 xl:flex">
                <ChevronRight className="size-4 text-fg-4" />
              </li>
            )}
            <li
              className={cn(
                'flex min-w-0 flex-1 flex-col gap-2 rounded-lg border p-3',
                bad ? (s.tone === 'critical' ? 'border-critical-line bg-critical-soft' : s.tone === 'warning' ? 'border-warning-line bg-warning-soft' : 'border-border-strong bg-surface-2') : 'border-border bg-surface',
              )}
            >
              <div className="flex items-center gap-2">
                <hop.icon className={cn('size-4 shrink-0', bad && s.tone === 'critical' ? 'text-critical-fg' : bad && s.tone === 'warning' ? 'text-warning-fg' : 'text-fg-3')} />
                <span className="min-w-0 text-[13px] leading-4 font-semibold text-fg">{hop.label}</span>
              </div>
              <p className="text-xs leading-4 text-fg-3">{hop.plain}</p>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-1">
                <span className="text-xs text-fg-2 tabular">{s.count}</span>
                {bad ? (
                  <Badge tone={s.tone} className="tabular">
                    {s.problems} {s.problemLabel}
                  </Badge>
                ) : (
                  <Badge tone="good" dot>
                    OK
                  </Badge>
                )}
              </div>
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}

type HopState = 'ok' | 'fault' | 'warn' | 'unknown' | 'dark'

const STATE_BADGE: Record<HopState, { tone: Tone; label: string }> = {
  ok: { tone: 'good', label: 'Light OK' },
  fault: { tone: 'critical', label: 'Break here' },
  warn: { tone: 'warning', label: 'Weak light' },
  unknown: { tone: 'neutral', label: 'Not responding' },
  dark: { tone: 'neutral', label: 'No light' },
}

/** One home's path, top to bottom, with the hop where light stops marked. */
export function OntPath({
  ont,
  status,
  rx,
  olt,
  feeder,
  splitter,
  faultLevel,
}: {
  ont: Ont
  status: OntStatus
  rx: number | null
  olt?: Olt
  feeder?: Splitter
  splitter?: Splitter
  faultLevel?: FaultLevel
}) {
  // Where the light stops for this home. LOS without a located fault (e.g. the demo home mid-scenario) sits on the drop.
  const level: FaultLevel | undefined = faultLevel ?? (status === 'los' ? 'drop' : status === 'offline' ? 'no-response' : undefined)
  const breakIndex = level ? HOPS.findIndex((h) => h.key === FAULT_HOP[level]) : -1

  const stateOf = (i: number): HopState => {
    if (breakIndex === -1) return status === 'degraded' && HOPS[i].key === 'ont' ? 'warn' : 'ok'
    if (i < breakIndex) return 'ok'
    if (i === breakIndex) return level === 'no-response' ? 'unknown' : 'fault'
    return 'dark'
  }

  const detail: Record<HopKey, string> = {
    olt: olt ? `${olt.name} · ${olt.location}` : '—',
    feeder: feeder ? `${feeder.name} · ${feeder.cabinet}` : '—',
    splitter: splitter ? `${splitter.name} · ${splitter.ratio} · ${splitter.cabinet}` : '—',
    drop: `Into ${ont.unit}`,
    ont: `${ont.serial} · Rx ${dbm(rx)}`,
    home: ont.smartHome ? 'Smart-home hub (LTE backup)' : 'Resident router',
  }

  return (
    <ol className="relative">
      {HOPS.map((hop, i) => {
        const state = stateOf(i)
        const badge = STATE_BADGE[state]
        // The segment below a hop takes the color of the hop it leads to: lit, broken, or dark.
        const next = i < HOPS.length - 1 ? stateOf(i + 1) : null
        const line = next === 'ok' || next === 'warn' ? 'bg-good' : next === 'fault' ? 'bg-critical' : 'bg-border-strong'
        return (
          <li key={hop.key} className="relative flex gap-3 pb-4 last:pb-0">
            {next && <span aria-hidden className={cn('absolute top-8 bottom-0 left-[15px] w-0.5', line)} />}
            <span
              className={cn(
                'relative z-[1] flex size-8 shrink-0 items-center justify-center rounded-lg border',
                state === 'fault' ? 'border-critical-line bg-critical-soft text-critical-fg' : state === 'warn' ? 'border-warning-line bg-warning-soft text-warning-fg' : state === 'ok' ? 'border-good-line bg-good-soft text-good-fg' : 'border-border bg-surface-2 text-fg-4',
              )}
            >
              <hop.icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className={cn('text-[13px] font-medium', state === 'dark' ? 'text-fg-3' : 'text-fg')}>{hop.label}</span>
                <Badge tone={badge.tone} dot>
                  {badge.label}
                </Badge>
              </div>
              <div className="truncate text-xs text-fg-3">{detail[hop.key]}</div>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
