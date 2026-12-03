import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { CircleCheck, Network } from 'lucide-react'
import { Badge, Card, CardHeader, EmptyState, PageHeader, ProgressBar, Stat, StatusDot, type Tone } from '@/components/ui'
import { FiberPathStrip, type HopKey, type HopSummary } from '@/components/ops/FiberPath'
import { FAULT_RULES, FaultRow, LEVEL_ICON, LEVEL_TONE, LowLightRow } from '@/components/ops/NetFaults'
import { NetOntDrawer } from '@/components/ops/NetOntDrawer'
import { NetTopology, NetTopologyLegend } from '@/components/ops/NetTopology'
import { DEMO_PROPERTY_ID } from '@/data/seed'
import { cn } from '@/lib/cn'
import { FAULT_LEVEL_LABEL, locateFiberFaults, type FaultLevel, type FiberFault } from '@/lib/fiber'
import { num, pct } from '@/lib/format'
import { usePartner } from '@/lib/hooks'
import { useStore } from '@/store/useStore'
import type { Ont, OntStatus } from '@/types'

function plural(n: number, one: string, many: string) {
  return n === 1 ? one : many
}

function scrollToId(id: string) {
  window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

export default function OpsNetwork() {
  const [params, setParams] = useSearchParams()
  const propertyParam = params.get('property')
  const ontId = params.get('ont')
  const partner = usePartner()
  const olts = useStore((s) => s.ops.olts)
  const properties = useStore((s) => s.ops.properties)
  const splitters = useStore((s) => s.ops.splitters)
  const onts = useStore((s) => s.ops.onts)

  const setParam = (key: string, value: string | null) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: key !== 'ont' || !value },
    )
  }

  const faults = useMemo(() => locateFiberFaults(splitters, onts), [splitters, onts])
  const lowLight = useMemo(() => onts.filter((o) => o.status === 'degraded').sort((a, b) => (a.rxPowerDbm ?? 0) - (b.rxPowerDbm ?? 0)), [onts])

  const counts = useMemo(() => {
    const c: Record<OntStatus, number> = { online: 0, degraded: 0, los: 0, offline: 0 }
    for (const o of onts) c[o.status] += 1
    return c
  }, [onts])

  const byLevel = useMemo(() => {
    const c: Record<FaultLevel, number> = { feeder: 0, splitter: 0, drop: 0, 'no-response': 0 }
    for (const f of faults) c[f.level] += 1
    return c
  }, [faults])

  const issuesByProperty = useMemo(() => {
    const m = new Map<string, number>()
    for (const o of onts) if (o.status !== 'online') m.set(o.propertyId, (m.get(o.propertyId) ?? 0) + 1)
    return m
  }, [onts])

  // The map opens on the property with the worst shared outage, else the demo property.
  const propertyId = properties.some((p) => p.id === propertyParam)
    ? (propertyParam as string)
    : (faults.find((f) => f.level === 'feeder' || f.level === 'splitter')?.propertyId ?? DEMO_PROPERTY_ID)

  const showProperty = (pid: string) => {
    setParam('property', pid)
    scrollToId('map')
  }
  const showOnt = (o: Ont) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('property', o.propertyId)
      next.set('ont', o.id)
      return next
    })
  }
  const showFault = (f: FiberFault) => {
    if ((f.level === 'feeder' || f.level === 'splitter') || !f.onts[0]) showProperty(f.propertyId)
    else showOnt(f.onts[0])
  }

  const feeders = splitters.filter((s) => !s.parentId)
  const secondaries = splitters.filter((s) => s.parentId)
  const smartHomes = onts.filter((o) => o.smartHome).length
  const withLight = counts.online + counts.degraded
  const share = onts.length ? withLight / onts.length : 0
  const shared = byLevel.feeder + byLevel.splitter
  const problemCount = faults.length + lowLight.length
  const homesDown = counts.los + counts.offline

  const summary: Record<HopKey, HopSummary> = {
    olt: { count: `${olts.length} OLTs`, problems: 0, tone: 'good', problemLabel: '' },
    feeder: { count: `${feeders.length} cabinets`, problems: byLevel.feeder, tone: 'critical', problemLabel: plural(byLevel.feeder, 'cut', 'cuts') },
    splitter: { count: `${secondaries.length} splitters`, problems: byLevel.splitter, tone: 'critical', problemLabel: plural(byLevel.splitter, 'outage', 'outages') },
    drop: { count: `${num(onts.length)} drops`, problems: byLevel.drop, tone: 'warning', problemLabel: plural(byLevel.drop, 'cut', 'cuts') },
    ont: {
      count: `${num(onts.length)} ONTs`,
      problems: byLevel['no-response'] + lowLight.length,
      tone: lowLight.length ? 'warning' : 'neutral',
      problemLabel: plural(byLevel['no-response'] + lowLight.length, 'issue', 'issues'),
    },
    home: { count: `${num(smartHomes)} smart homes`, problems: homesDown, tone: shared ? 'critical' : 'warning', problemLabel: 'offline' },
  }

  const header: { tone: Tone; text: string } = shared
    ? { tone: 'critical', text: `${shared} fiber ${plural(shared, 'outage', 'outages')} · ${homesDown} homes offline` }
    : problemCount
      ? { tone: 'warning', text: `${problemCount} ${plural(problemCount, 'problem', 'problems')} to check` }
      : { tone: 'good', text: 'Light reaching every home' }

  const mapProperty = properties.find((p) => p.id === propertyId)
  const mapOnts = onts.filter((o) => o.propertyId === propertyId)
  const mapOnline = mapOnts.filter((o) => o.status === 'online').length

  return (
    <>
      <PageHeader
        title="Fiber & ONTs"
        subtitle={`Light leaves the central office and travels by fiber to the ONT, the fiber modem in each home. This page shows where it stops. ${num(onts.length)} homes on ${partner.name} fiber.`}
        actions={
          <span className="inline-flex items-center gap-2 text-[13px] text-fg-2">
            <StatusDot tone={header.tone} pulse={header.tone === 'critical'} />
            {header.text}
          </span>
        }
      />

      <Card className="mb-6">
        <CardHeader title="How a home is connected" subtitle="The path light takes, left to right, and how many problems sit at each step right now" />
        <div className="mt-4">
          <FiberPathStrip summary={summary} />
        </div>
      </Card>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Homes with light" value={pct(share, 1)} tone={share < 0.95 ? 'critical' : share < 0.99 ? 'warning' : 'neutral'} hint={`${num(withLight)} of ${num(onts.length)}`} />
        <Stat label="No light (LOS)" value={counts.los} tone={counts.los ? 'critical' : 'neutral'} hint="ONT is on, no light arriving" />
        <Stat label="Weak light" value={counts.degraded} tone={counts.degraded ? 'warning' : 'neutral'} hint="Below −27 dBm, can drop" />
        <Stat label="Not responding" value={counts.offline} hint="No LOS alarm, likely power" />
      </div>

      <Card padded={false} className="mb-6">
        <div className="px-5 pt-5">
          <CardHeader
            title="What needs attention"
            subtitle={problemCount ? `${problemCount} ${plural(problemCount, 'problem', 'problems')}, worst first. Each one is located to a step of the path above.` : 'Nothing to fix right now'}
            action={
              problemCount ? (
                <div className="hidden flex-wrap justify-end gap-1.5 sm:flex">
                  {shared > 0 && <Badge tone="critical">{shared} outage{shared > 1 ? 's' : ''}</Badge>}
                  {byLevel.drop > 0 && <Badge tone="warning">{byLevel.drop} drop</Badge>}
                  {lowLight.length > 0 && <Badge tone="warning">{lowLight.length} weak light</Badge>}
                  {byLevel['no-response'] > 0 && <Badge tone="neutral">{byLevel['no-response']} not responding</Badge>}
                </div>
              ) : undefined
            }
          />
        </div>
        {problemCount ? (
          <ul className="max-h-[560px] divide-y divide-border overflow-y-auto border-t border-border">
            {faults
              .filter((f) => f.level !== 'no-response')
              .map((f) => (
                <FaultRow key={f.id} fault={f} onShow={showFault} />
              ))}
            {lowLight.map((o) => (
              <LowLightRow key={o.id} ont={o} onShow={showOnt} />
            ))}
            {faults
              .filter((f) => f.level === 'no-response')
              .map((f) => (
                <FaultRow key={f.id} fault={f} onShow={showFault} />
              ))}
          </ul>
        ) : (
          <div className="border-t border-border">
            <EmptyState icon={CircleCheck} title="Light is reaching every home" message="No cuts, weak light or unresponsive ONTs across the network." />
          </div>
        )}
        <details className="group border-t border-border px-5 py-3">
          <summary className="cursor-pointer text-[13px] font-medium text-fg-2 select-none hover:text-fg">How is the fault located?</summary>
          <p className="mt-2 text-xs text-fg-3">Each ONT is compared with its neighbors on the same splitter and street cabinet. Only light / no light is needed.</p>
          <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {FAULT_RULES.map((r) => {
              const Icon = LEVEL_ICON[r.level]
              const tone = LEVEL_TONE[r.level]
              return (
                <li key={r.level} className="flex gap-2.5 rounded-lg bg-surface-2 p-3">
                  <Icon className={cn('mt-0.5 size-4 shrink-0', tone === 'critical' ? 'text-critical-fg' : tone === 'warning' ? 'text-warning-fg' : 'text-fg-3')} />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-fg">{FAULT_LEVEL_LABEL[r.level]}</div>
                    <div className="text-xs text-fg-3">{r.when}</div>
                    <div className="mt-0.5 text-xs text-fg-2">{r.then}</div>
                  </div>
                </li>
              )
            })}
          </ul>
        </details>
      </Card>

      <div id="map" className="mb-6 scroll-mt-20">
        <Card padded={false}>
          <div className="flex flex-col gap-3 px-5 pt-5 pb-4">
            <CardHeader title="Network map" subtitle="Pick a property. Each square is one home's ONT; select it to see that home's full connection path." />
            <div className="flex flex-wrap gap-1.5">
              {properties.map((p) => {
                const issues = issuesByProperty.get(p.id) ?? 0
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setParam('property', p.id)}
                    aria-pressed={p.id === propertyId}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors',
                      p.id === propertyId ? 'border-accent-line bg-accent-soft text-accent-fg' : 'border-border text-fg-2 hover:border-border-strong hover:text-fg',
                    )}
                  >
                    {p.name}
                    {issues > 0 && <span className="font-medium text-critical-fg tabular">· {issues}</span>}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="flex flex-col gap-2 border-y border-border bg-surface-2 px-5 py-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="text-xs text-fg-2 tabular">
              <span className="font-medium text-fg">{mapProperty?.name}</span>
              <span className="text-fg-4"> · </span>
              {mapOnts.length} homes
              <span className="text-fg-4"> · </span>
              {pct(mapOnts.length ? mapOnline / mapOnts.length : 0, 1)} online
            </div>
            <NetTopologyLegend />
          </div>
          <div className="overflow-x-auto p-5">
            {mapProperty ? <NetTopology propertyId={propertyId} selectedOntId={ontId} onSelectOnt={(id) => setParam('ont', id)} /> : <EmptyState icon={Network} title="Property not found" />}
          </div>
        </Card>
      </div>

      <Card padded={false}>
        <div className="px-5 pt-5">
          <CardHeader title="Central office equipment" subtitle="OLTs send the light. Capacity and health of each one." />
        </div>
        <ul className="grid grid-cols-1 divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
          {olts.map((olt) => {
            const served = properties.filter((p) => p.oltId === olt.id)
            const ids = new Set(served.map((p) => p.id))
            const behind = onts.filter((o) => ids.has(o.propertyId))
            const lit = behind.filter((o) => o.status === 'online' || o.status === 'degraded').length
            const down = behind.length - lit
            const utilization = olt.usedPorts / olt.ponPorts
            return (
              <li key={olt.id} className="flex flex-col gap-3 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-[13px] font-semibold text-fg">{olt.name}</div>
                    <div className="truncate text-xs text-fg-3">{olt.location}</div>
                  </div>
                  {down ? (
                    <Badge tone="warning" dot>
                      {down} offline
                    </Badge>
                  ) : (
                    <Badge tone="good" dot>
                      Healthy
                    </Badge>
                  )}
                </div>
                <div className="text-xs text-fg-2 tabular">
                  {num(behind.length)} homes · {served.length} properties
                </div>
                <div>
                  <div className="mb-1.5 flex items-baseline justify-between text-xs">
                    <span className="text-fg-3">PON ports in use</span>
                    <span className="text-fg-2 tabular">
                      {olt.usedPorts} of {olt.ponPorts}
                    </span>
                  </div>
                  <ProgressBar value={utilization} tone={utilization > 0.8 ? 'warning' : 'accent'} />
                </div>
              </li>
            )
          })}
        </ul>
      </Card>

      <NetOntDrawer key={ontId ?? 'none'} ontId={ontId} onClose={() => setParam('ont', null)} />
    </>
  )
}
