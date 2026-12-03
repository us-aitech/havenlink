import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight, Cable, Crosshair, House, PhoneCall, SignalLow, Split, TicketPlus, type LucideIcon } from 'lucide-react'
import { Badge, Button, type Tone } from '@/components/ui'
import { AssigneeChip, PriorityBadge } from '@/components/ops/WoParts'
import { cn } from '@/lib/cn'
import { FAULT_DISPATCH, FAULT_LEVEL_LABEL, workOrderForFault, type FaultLevel, type FiberFault } from '@/lib/fiber'
import { dbm } from '@/lib/format'
import { isOpen } from '@/lib/workflows'
import { bestTechnicianFor } from '@/sim/engine'
import { useStore } from '@/store/useStore'
import type { Ont, Splitter } from '@/types'
import { RX_THRESHOLD } from './NetUtils'

export const LEVEL_TONE: Record<FaultLevel, Tone> = {
  feeder: 'critical',
  splitter: 'critical',
  drop: 'warning',
  'no-response': 'neutral',
}

export const LEVEL_ICON: Record<FaultLevel, LucideIcon> = {
  feeder: Cable,
  splitter: Split,
  drop: House,
  'no-response': PhoneCall,
}

export const FAULT_RULES: Array<{ level: FaultLevel; when: string; then: string }> = [
  { level: 'feeder', when: 'Every splitter under one street cabinet dark at once', then: 'Street cable upstream of the cabinet. P1 emergency.' },
  { level: 'splitter', when: 'Every home on one 1:8 splitter dark, other splitters lit', then: 'The splitter or the fiber feeding it. P1 emergency.' },
  { level: 'drop', when: 'One home dark, neighbors on the same splitter still lit', then: 'Drop cable or in-home fiber. P2 trouble call.' },
  { level: 'no-response', when: 'ONT stopped answering with no loss-of-signal alarm', then: 'Most likely power. Call the resident before a truck roll.' },
]

function unitsLabel(n: number) {
  return `${n} home${n === 1 ? '' : 's'}`
}

function faultTitle(f: FiberFault): string {
  const n = f.onts.length
  if (f.level === 'feeder') return `${f.splitter.cabinet} · ${unitsLabel(n)} without light`
  if (f.level === 'splitter') return `${f.splitter.name} at ${f.splitter.cabinet} · ${unitsLabel(n)} without light`
  return f.onts[0]?.unit ?? '—'
}

export function faultEvidence(f: FiberFault, splitters: Splitter[]): string {
  if (f.level === 'feeder') {
    const count = splitters.filter((s) => s.parentId === f.splitter.id).length
    return `All ${count} splitters under ${f.splitter.name} lost light at the same time.`
  }
  if (f.level === 'splitter') {
    return f.ambiguous
      ? `Every home on ${f.splitter.name} is dark. It is the only splitter on its feeder, so the street cable can't be ruled out.`
      : `Every home on ${f.splitter.name} is dark while ${unitsLabel(f.litNeighbors)} on the other splitters in ${f.splitter.cabinet} still have light.`
  }
  if (f.level === 'drop') {
    const base = f.ambiguous
      ? `No lit neighbor on ${f.splitter.name}, so the splitter port can't be ruled out.`
      : `${unitsLabel(f.litNeighbors)} on ${f.splitter.name} still have light, so the network is fine up to the splitter port.`
    return f.darkSiblings > 0 ? `${base} ${unitsLabel(f.darkSiblings)} on the same splitter also dark.` : base
  }
  return 'The ONT stopped answering without a loss-of-signal alarm. Fiber state unknown; the usual cause is power at the home.'
}

export function faultNextStep(f: FiberFault): string {
  if (f.level === 'feeder') return `Send a splicing crew to the street cable feeding ${f.splitter.cabinet}. OTDR from the cabinet toward the OLT.`
  if (f.level === 'splitter') return `Inspect ${f.splitter.cabinet}: test light at the splitter input, then the splitter itself.`
  if (f.level === 'drop') return `Measure light at the ${f.splitter.cabinet} port. Light there → drop cable or inside the home. No light → splitter port.`
  return 'Ask the resident to check the ONT power cord and outlet. Send a truck only if the ONT is powered and its LOS light is on.'
}

function RowShell({ tint, children, actions }: { tint?: boolean; children: ReactNode; actions: ReactNode }) {
  return (
    <li className={cn('flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-start', tint && 'bg-critical-soft')}>
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 lg:flex-col lg:items-end">{actions}</div>
    </li>
  )
}

function WorkOrderActions({ woId }: { woId: string }) {
  const navigate = useNavigate()
  const wo = useStore((s) => s.ops.workOrders.find((w) => w.id === woId))
  const tech = useStore((s) => s.ops.technicians.find((t) => t.id === wo?.assigneeId))
  if (!wo) return null
  return (
    <>
      <div className="flex items-center gap-2">
        <PriorityBadge priority={wo.priority} />
        <span className="font-mono text-xs text-fg-2">{wo.number}</span>
      </div>
      <AssigneeChip tech={tech} />
      <Button variant="secondary" size="sm" iconRight={ArrowRight} onClick={() => navigate(`/ops/work-orders?id=${wo.id}`)}>
        Open {wo.number}
      </Button>
    </>
  )
}

export function FaultRow({ fault, onShow }: { fault: FiberFault; onShow: (f: FiberFault) => void }) {
  const splitters = useStore((s) => s.ops.splitters)
  const property = useStore((s) => s.ops.properties.find((p) => p.id === fault.propertyId))
  const workOrders = useStore((s) => s.ops.workOrders)
  const createWorkOrder = useStore((s) => s.createWorkOrder)
  const wo = workOrderForFault(fault, workOrders, splitters)
  const ont = fault.onts[0]
  const Icon = LEVEL_ICON[fault.level]
  const shared = fault.level === 'feeder' || fault.level === 'splitter'

  const dispatch = () => {
    const plan = FAULT_DISPATCH[fault.level]
    const best = plan.type === 'support' ? null : bestTechnicianFor(useStore.getState(), plan.type)
    const title =
      fault.level === 'feeder'
        ? `Feeder cut — ${fault.splitter.name} · ${unitsLabel(fault.onts.length)} down`
        : fault.level === 'splitter'
          ? `Splitter outage — ${fault.splitter.name} · ${unitsLabel(fault.onts.length)} down`
          : fault.level === 'drop'
            ? `No fiber signal — ${ont?.unit}`
            : `ONT not responding — ${ont?.unit}`
    createWorkOrder({
      type: plan.type,
      priority: plan.priority,
      title,
      description: `${faultEvidence(fault, splitters)} ${faultNextStep(fault)}`,
      propertyId: fault.propertyId,
      unit: shared ? undefined : ont?.unit,
      ontId: shared ? undefined : ont?.id,
      splitterId: shared ? fault.splitter.id : undefined,
      source: 'Auto-detect',
      incident: plan.incident,
      assigneeId: best?.id ?? null,
    })
  }

  const dispatchLabel = fault.level === 'no-response' ? 'Contact resident' : shared ? 'Dispatch crew' : 'Open trouble call'

  return (
    <RowShell
      tint={shared}
      actions={
        <>
          {wo ? (
            <WorkOrderActions woId={wo.id} />
          ) : (
            <Button variant={shared ? 'danger' : 'secondary'} size="sm" icon={fault.level === 'no-response' ? PhoneCall : TicketPlus} onClick={dispatch}>
              {dispatchLabel}
            </Button>
          )}
          <Button variant="ghost" size="sm" icon={Crosshair} onClick={() => onShow(fault)}>
            {shared ? 'Show on map' : 'Show path'}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={LEVEL_TONE[fault.level]} icon={Icon}>
          {FAULT_LEVEL_LABEL[fault.level]}
        </Badge>
        {fault.ambiguous && <Badge tone="neutral">Low confidence</Badge>}
        {ont?.isDemoHome && !shared && <Badge tone="accent">Demo home</Badge>}
      </div>
      <div className="mt-2 text-[13px] font-semibold text-fg">{faultTitle(fault)}</div>
      <div className="text-xs text-fg-3">
        {property?.name ?? fault.propertyId}
        {!shared && ` · ${fault.splitter.name} · ${fault.splitter.cabinet}`}
      </div>
      <p className="mt-2 max-w-3xl text-[13px] text-fg-2">{faultEvidence(fault, splitters)}</p>
      <p className="mt-1 max-w-3xl text-[13px] text-fg">
        <span className="font-medium">Next step: </span>
        {faultNextStep(fault)}
      </p>
    </RowShell>
  )
}

/** Light reaches the ONT but below the receive threshold: usually a dirty connector or a tight bend. */
export function LowLightRow({ ont, onShow }: { ont: Ont; onShow: (o: Ont) => void }) {
  const property = useStore((s) => s.ops.properties.find((p) => p.id === ont.propertyId))
  const splitter = useStore((s) => s.ops.splitters.find((x) => x.id === ont.splitterId))
  const wo = useStore((s) => s.ops.workOrders.find((w) => isOpen(w) && w.ontId === ont.id))
  const createWorkOrder = useStore((s) => s.createWorkOrder)

  const open = () => {
    const best = bestTechnicianFor(useStore.getState(), 'trouble')
    createWorkOrder({
      type: 'trouble',
      priority: 'P2',
      title: `Low light level — ${ont.unit}`,
      description: `Rx ${dbm(ont.rxPowerDbm)} at ONT ${ont.serial}, below the ${RX_THRESHOLD} dBm threshold. Clean and inspect connectors at the ONT and ${splitter?.cabinet ?? 'splitter'} port, check the drop for tight bends, re-test.`,
      propertyId: ont.propertyId,
      unit: ont.unit,
      ontId: ont.id,
      source: 'Auto-detect',
      incident: 'signal-degradation',
      assigneeId: best?.id ?? null,
    })
  }

  return (
    <RowShell
      actions={
        <>
          {wo ? (
            <WorkOrderActions woId={wo.id} />
          ) : (
            <Button variant="secondary" size="sm" icon={TicketPlus} onClick={open}>
              Open trouble call
            </Button>
          )}
          <Button variant="ghost" size="sm" icon={Crosshair} onClick={() => onShow(ont)}>
            Show path
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="warning" icon={SignalLow}>
          Weak light
        </Badge>
        {ont.isDemoHome && <Badge tone="accent">Demo home</Badge>}
      </div>
      <div className="mt-2 text-[13px] font-semibold text-fg">{ont.unit}</div>
      <div className="text-xs text-fg-3">
        {property?.name ?? ont.propertyId}
        {splitter && ` · ${splitter.name} · ${splitter.cabinet}`}
      </div>
      <p className="mt-2 max-w-3xl text-[13px] text-fg-2">
        Light reaches the ONT at {dbm(ont.rxPowerDbm)}, below the {RX_THRESHOLD} dBm minimum. Internet works but can drop.
      </p>
      <p className="mt-1 max-w-3xl text-[13px] text-fg">
        <span className="font-medium">Next step: </span>
        Clean the connectors at the ONT and the splitter port, check the drop for tight bends, then re-test.
      </p>
    </RowShell>
  )
}
