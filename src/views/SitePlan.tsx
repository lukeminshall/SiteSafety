import type { CSSProperties } from 'react'
import { useOrg } from '@/app/session'
import { minsTo, nextStep, tm } from '@/lib/derive'
import type { Permit, Site, Zone } from '@/lib/types'

// Short codes as they appear on a permit board in the site office.
export const CODE: Record<string, string> = { hot: 'HW', height: 'WAH', elec: 'EI', clinical: 'LCA', mri: 'MRI', medgas: 'MGPS' }

export interface ZoneState {
  zone: Zone
  live: Permit[]
  pending: Permit[]
  people: number
  incidents: number
}

export function zoneStates(siteId: string): (snap: ReturnType<typeof useOrg>['snap']) => ZoneState[] {
  return snap => snap.zones.filter(z => z.site_id === siteId && z.w).map(zone => ({
    zone,
    live: snap.permits.filter(p => p.site_id === siteId && p.zone === zone.name && p.status === 'live'),
    pending: snap.permits.filter(p => p.site_id === siteId && p.zone === zone.name && p.status === 'pending'),
    people: snap.attendance.filter(a => a.site_id === siteId && !a.signed_out_at && a.zone_id === zone.id).length,
    incidents: snap.incidents.filter(i => i.site_id === siteId && i.zone === zone.name && i.status !== 'Closed').length,
  }))
}

const KIND_NOTE: Record<string, string> = { clinical: 'Occupied: patients', mri: 'Zone 4: magnet live', plant: 'Plant', external: 'External', route: 'Route', room: '' }

export function SitePlan({ site, selected, onSelect, compact = false }: { site: Site; selected?: string | null; onSelect?: (zoneId: string | null) => void; compact?: boolean }) {
  const { snap } = useOrg()
  const states = zoneStates(site.id)(snap)
  const typeKey = (p: Permit) => snap.permit_types.find(t => t.id === p.type_id)?.key ?? ''
  const W = site.plan_w || 100, H = site.plan_h || 60
  const pos = (z: Zone): CSSProperties => ({ left: `${(Number(z.x) / W) * 100}%`, top: `${(Number(z.y) / H) * 100}%`, width: `${(Number(z.w) / W) * 100}%`, height: `${(Number(z.h) / H) * 100}%` })
  const unplaced = snap.attendance.filter(a => a.site_id === site.id && !a.signed_out_at && !a.zone_id).length

  return (
    <div className={`plan ${compact ? 'compact' : ''}`}>
    <div className="plan-area" style={{ aspectRatio: `${W} / ${H}` }} onClick={e => { if (e.target === e.currentTarget) onSelect?.(null) }}>
      {states.map(({ zone, live, pending, people, incidents }) => {
        const hot = live.some(p => typeKey(p) === 'hot')
        const short = Number(zone.h) < 12, small = Number(zone.w) < 18 || Number(zone.h) < 14
        const cls = ['zone', `k-${zone.kind}`, live.length ? (hot ? 'is-hot' : 'is-live') : '', selected === zone.id ? 'sel' : '', short ? 'short' : '', small ? 'small' : ''].join(' ')
        const Tag = onSelect ? 'button' : 'div'
        return (
          <Tag key={zone.id} className={cls} style={pos(zone)} onClick={onSelect ? () => onSelect(selected === zone.id ? null : zone.id) : undefined}
            aria-label={onSelect ? `${zone.name}: ${people} people, ${live.length} live permits` : undefined}>
            <span className="zname">{zone.name}</span>
            {!compact && KIND_NOTE[zone.kind] && <span className="znote">{KIND_NOTE[zone.kind]}</span>}
            {zone.kind === 'mri' && <span className="magnet" aria-hidden="true" />}
            {!compact && (live.length > 0 || pending.length > 0) && (
              <span className="tags">
                {live.map(p => { const m = p.valid_to ? minsTo(p.valid_to) : 0; return <span key={p.id} className={`ptag live ${typeKey(p) === 'hot' ? 'hot' : ''} ${m <= 60 ? 'ending' : ''}`}>{CODE[typeKey(p)] ?? 'PTW'} <em>to {p.valid_to ? tm(p.valid_to) : ''}</em></span> })}
                {pending.map(p => <span key={p.id} className="ptag wait">{CODE[typeKey(p)] ?? 'PTW'} <em>{nextStep(p, snap.permit_approvals)?.role ?? 'issue'}</em></span>)}
              </span>
            )}
            {people > 0 && (
              <span className="people" title={`${people} signed in here`}>
                {Array.from({ length: Math.min(people, compact ? 4 : 6) }).map((_, i) => <i key={i} />)}
                <b className="num">{people}</b>
              </span>
            )}
            {incidents > 0 && <span className="warnflag" title={`${incidents} open report${incidents > 1 ? 's' : ''}`}>!</span>}
          </Tag>
        )
      })}
    </div>
      {!compact && (
        <div className="plan-foot" aria-hidden="true">
          <div className="north"><svg viewBox="0 0 24 30"><path d="M12 1 L20 24 L12 18 L4 24 Z" /></svg><b>N</b></div>
          <div><span>Scale</span><b>Not to scale</b></div>
          <div className="grow"><span>Project</span><b>{site.name}</b></div>
          <div><span>Drawing</span><b>Live site plan</b></div>
          <div><span>Status at</span><b className="num">{tm(new Date())}</b></div>
          {unplaced > 0 && <div><span>Not placed</span><b className="num">{unplaced} on site</b></div>}
        </div>
      )}
    </div>
  )
}

export function PlanKey() {
  return (
    <div className="plankey" aria-label="Plan key">
      <span><i className="sw live" />Live permit</span>
      <span><i className="sw hot" />Hot work live</span>
      <span><i className="sw wait" />Waiting for sign-off</span>
      <span><i className="sw clin" />Occupied by patients</span>
      <span><i className="sw mri" />MRI Zone 4</span>
      <span><i className="dotp" />Person signed in</span>
      <span><i className="flag">!</i>Open report</span>
    </div>
  )
}
