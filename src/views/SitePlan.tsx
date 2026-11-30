import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useOrg } from '@/app/session'
import { minsTo, nextStep, tm } from '@/lib/derive'
import type { Drawing, Permit, Site, Zone } from '@/lib/types'
import { drawingsFor, useDrawingImage } from '@/lib/drawings'
import { ZoomFrame } from '@/ui/Zoom'

// Short codes as they appear on a permit board in the site office.
export const CODE: Record<string, string> = { hot: 'HW', height: 'WAH', elec: 'EI', clinical: 'LCA', mri: 'MRI', medgas: 'MGPS' }

export interface ZoneState { zone: Zone; live: Permit[]; pending: Permit[]; people: number; incidents: number }

export function zoneStates(siteId: string): (snap: ReturnType<typeof useOrg>['snap']) => ZoneState[] {
  return snap => snap.zones.filter(z => z.site_id === siteId).map(zone => ({
    zone,
    live: snap.permits.filter(p => p.site_id === siteId && p.zone === zone.name && p.status === 'live'),
    pending: snap.permits.filter(p => p.site_id === siteId && p.zone === zone.name && p.status === 'pending'),
    people: snap.attendance.filter(a => a.site_id === siteId && !a.signed_out_at && a.zone_id === zone.id).length,
    incidents: snap.incidents.filter(i => i.site_id === siteId && i.zone === zone.name && i.status !== 'Closed').length,
  }))
}

// One floor's drawing, with what is happening pinned to each marked area.
export function SitePlan({ site, drawing, selected, onSelect, compact = false }: { site: Site; drawing?: Drawing; selected?: string | null; onSelect?: (zoneId: string | null) => void; compact?: boolean }) {
  const { snap, can } = useOrg()
  const image = useDrawingImage(drawing)
  const all = zoneStates(site.id)(snap)
  const states = all.filter(s => drawing && s.zone.drawing_id === drawing.id && s.zone.w)
  const typeKey = (p: Permit) => snap.permit_types.find(t => t.id === p.type_id)?.key ?? ''
  const W = 100, H = Number(drawing?.plan_h) || 60
  const pos = (z: Zone): CSSProperties => ({ left: `${(Number(z.x) / W) * 100}%`, top: `${(Number(z.y) / H) * 100}%`, width: `${(Number(z.w) / W) * 100}%`, height: `${(Number(z.h) / H) * 100}%` })

  if (!drawing) return compact ? <div className="nodrawing compact">No drawing yet</div> : (
    <div className="nodrawing">
      <b>No site drawing yet</b>
      <p className="muted">Upload the floor plans and mark the areas on them. Permits, people and reports then show where they are.</p>
      {can.manage && <Link className="btn pri" to="/settings">Add a drawing</Link>}
      <AreaList states={all} onSelect={onSelect} />
    </div>
  )

  const area = (
      <div className="drawing-area" style={{ aspectRatio: `${W} / ${H}` }}>
        {image ? <img src={image} alt={`${drawing.name}, ${site.name}`} draggable={false} /> : <span className="loadingdrawing">Loading drawing</span>}
        {states.map(({ zone, live, pending, people, incidents }) => {
          const hot = live.some(p => typeKey(p) === 'hot')
          const busy = live.length + pending.length + people + incidents > 0
          const cls = ['area', live.length ? (hot ? 'is-hot' : 'is-live') : '', selected === zone.id ? 'sel' : ''].join(' ')
          const Tag = onSelect ? 'button' : 'div'
          return (
            <Tag key={zone.id} className={cls} style={pos(zone)} onClick={onSelect ? () => onSelect(selected === zone.id ? null : zone.id) : undefined}
              aria-label={onSelect ? `${zone.name}: ${people} people, ${live.length} live permits, ${pending.length} waiting` : undefined}>
              {(busy || selected === zone.id) && (
                <span className="pin">
                  {!compact && (selected === zone.id || live.length + pending.length > 0) && <span className="pin-name">{zone.name}</span>}
                  {!compact && live.map(p => { const m = p.valid_to ? minsTo(p.valid_to) : 0; return <span key={p.id} className={`ptag live ${typeKey(p) === 'hot' ? 'hot' : ''} ${m <= 60 ? 'ending' : ''}`}>{CODE[typeKey(p)] ?? 'PTW'} <em>to {p.valid_to ? tm(p.valid_to) : ''}</em></span> })}
                  {!compact && pending.map(p => <span key={p.id} className="ptag wait">{CODE[typeKey(p)] ?? 'PTW'} <em>{nextStep(p, snap.permit_approvals)?.role ?? 'issue'}</em></span>)}
                  {compact && live.length > 0 && <span className={`ptag live ${hot ? 'hot' : ''}`}>{live.length}</span>}
                  {people > 0 && <span className="headcount" title={`${people} signed in here`}><Person />{people}</span>}
                  {incidents > 0 && <span className="flag" title={`${incidents} open report${incidents > 1 ? 's' : ''}`}>!</span>}
                </span>
              )}
            </Tag>
          )
        })}
      </div>
  )
  // The full view zooms and pans; the small all-sites thumbnails do not.
  return <div className={`drawing ${compact ? 'compact' : ''}`}>{compact ? area : <ZoomFrame aspect={`${W} / ${H}`}>{area}</ZoomFrame>}</div>
}

function Person() {
  return <svg viewBox="0 0 12 14" aria-hidden="true"><circle cx="6" cy="3.4" r="2.6" /><path d="M1 13.5c0-3.3 2.2-5.5 5-5.5s5 2.2 5 5.5z" /></svg>
}

// Without a drawing, the same information as a list of areas.
function AreaList({ states, onSelect }: { states: ZoneState[]; onSelect?: (id: string | null) => void }) {
  if (!states.length) return null
  return (
    <ul className="arealist">{states.map(({ zone, live, pending, people }) => (
      <li key={zone.id}><button onClick={() => onSelect?.(zone.id)}><b>{zone.name}</b><span className="muted small">{live.length} live · {pending.length} waiting · {people} here</span></button></li>
    ))}</ul>
  )
}

export function PlanKey() {
  return (
    <div className="plankey" aria-label="Key">
      <span><i className="ptag live">HW</i>Live permit, with end time</span>
      <span><i className="ptag wait">EI</i>Waiting for sign-off, and who signs</span>
      <span><i className="headcount"><Person />2</i>People working there</span>
      <span><i className="flag">!</i>Open report</span>
      <span className="muted">Select an area for detail</span>
    </div>
  )
}

// Floor tabs, each with what is happening on that floor, so activity elsewhere is never hidden.
export function FloorTabs({ site, current, onChange }: { site: Site; current?: string; onChange: (id: string) => void }) {
  const { snap } = useOrg()
  const floors = drawingsFor(snap, site.id)
  if (floors.length < 2) return null
  const states = zoneStates(site.id)(snap)
  return (
    <div className="floortabs" role="tablist" aria-label="Floors">
      {floors.map(d => {
        const zs = states.filter(s => s.zone.drawing_id === d.id)
        const people = zs.reduce((n, s) => n + s.people, 0), live = zs.reduce((n, s) => n + s.live.length, 0)
        const wait = zs.reduce((n, s) => n + s.pending.length, 0), flags = zs.reduce((n, s) => n + s.incidents, 0)
        return (
          <button key={d.id} role="tab" aria-selected={d.id === current} onClick={() => onChange(d.id)}>
            <b>{d.name}</b>
            <span className="fcounts">
              <span title="People">{people} here</span>
              {live > 0 && <span className="c-live" title="Live permits">{live} live</span>}
              {wait > 0 && <span className="c-wait" title="Waiting for sign-off">{wait} to sign</span>}
              {flags > 0 && <span className="c-flag" title="Open reports">{flags} !</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
