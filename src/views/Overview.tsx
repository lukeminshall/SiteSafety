import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useOrg } from '@/app/session'
import { actionOverdue, alerts, dayDiff, dayLabel, minsTo, nextStep, stage, tm, when } from '@/lib/derive'
import type { Site } from '@/lib/types'
import { Empty, Pill } from '@/ui'
import { NewPermit, PermitModal } from './Permits'
import { Report } from './Incidents'
import { CODE, FloorTabs, PlanKey, SitePlan, zoneStates } from './SitePlan'
import { drawingsFor } from '@/lib/drawings'

export const KIND = { build: 'New build', live: 'Live clinical', both: 'Build in a live setting' } as const

export function Overview() {
  const { snap, siteId, site } = useOrg()
  const sites = snap.sites.filter(s => s.active)
  if (!sites.length) return (
    <div className="card blank"><h1>Set up your first site</h1><p className="muted">Add a site to get its plan, gate QR code, permits and inspections.</p><Link className="btn pri" to="/settings">Add a site</Link></div>
  )
  if (siteId === 'all' && sites.length > 1) return <AllSites sites={sites} />
  const current = siteId === 'all' ? sites[0] : site(siteId) ?? sites[0]
  // Keyed by site, so a zone picked on one site never carries over to another.
  return <SiteBoard key={current.id} site={current} />
}

// ---------- One site: the plan is the page ----------
function SiteBoard({ site }: { site: Site }) {
  const { snap, can } = useOrg()
  const [zoneId, setZoneId] = useState<string | null>(null)
  const floors = drawingsFor(snap, site.id)
  // Open on the floor with the most going on.
  const [floorId, setFloorId] = useState<string | undefined>(() => {
    const busy = (id: string) => zoneStates(site.id)(snap).filter(z => z.zone.drawing_id === id).reduce((n, z) => n + z.people + z.live.length * 3 + z.pending.length * 2 + z.incidents * 3, 0)
    return [...floors].sort((a, b) => busy(b.id) - busy(a.id) || a.sort - b.sort)[0]?.id
  })
  const floor = floors.find(f => f.id === floorId) ?? floors[0]
  // Areas with people or permits that are not on any drawing still need to be seen.
  const offDrawing = zoneStates(site.id)(snap).filter(z => !z.zone.drawing_id && z.people + z.live.length + z.pending.length + z.incidents > 0)
  const selectZone = (id: string | null) => {
    setZoneId(id)
    const z = snap.zones.find(x => x.id === id)
    if (z?.drawing_id && z.drawing_id !== floor?.id) setFloorId(z.drawing_id)
  }
  const [permit, setPermit] = useState<string | null>(null)
  const [raise, setRaise] = useState<string | null | false>(false)
  const [report, setReport] = useState<string | null | false>(false)
  const here = (sid: string) => sid === site.id
  const onSite = snap.attendance.filter(a => !a.signed_out_at && here(a.site_id)).length
  const live = snap.permits.filter(p => here(p.site_id) && p.status === 'live').length
  const toSign = snap.permits.filter(p => here(p.site_id) && stage(p, snap.permit_approvals) === 'awaiting').length
  const overdue = snap.actions.filter(a => here(a.site_id) && actionOverdue(a)).length
  const zone = snap.zones.find(z => z.id === zoneId)

  return (
    <>
      <header className="board-head">
        <div>
          <p className="kicker">{dayLabel(new Date())} · {KIND[site.kind]}</p>
          <h1>{site.name}</h1>
          <p className="meta">{site.phase}{site.manager_name ? <> · Site manager {site.manager_name}</> : null}</p>
        </div>
        <dl className="stats">
          <div><dt>On site</dt><dd className="num">{onSite}</dd></div>
          <div><dt>Live permits</dt><dd className="num">{live}</dd></div>
          <div className={toSign ? 'warn' : ''}><dt>To sign</dt><dd className="num">{toSign}</dd></div>
          <div className={overdue ? 'bad' : ''}><dt>Overdue actions</dt><dd className="num">{overdue}</dd></div>
        </dl>
      </header>

      <div className="board-main">
        <section className="plan-wrap" aria-label="Site plan">
          <FloorTabs site={site} current={floor?.id} onChange={id => { setFloorId(id); setZoneId(null) }} />
          <SitePlan key={floor?.id} site={site} drawing={floor} selected={zoneId} onSelect={selectZone} />
          {offDrawing.length > 0 && (
            <p className="offdrawing small">Not on a drawing: {offDrawing.map((z, i) => <span key={z.zone.id}>{i > 0 && ', '}<button className="linkish" onClick={() => setZoneId(z.zone.id)}>{z.zone.name}</button> ({z.people} here)</span>)}</p>
          )}
          <PlanKey />
        </section>
        <aside className="inspector">
          {zone ? (
            <ZonePanel siteId={site.id} zoneId={zone.id} onClose={() => setZoneId(null)} onPermit={setPermit}
              onRaise={can.write ? () => setRaise(zone.name) : undefined} onReport={can.write ? () => setReport(zone.name) : undefined} />
          ) : (
            <NeedsYou siteId={site.id} onPermit={setPermit} />
          )}
        </aside>
      </div>

      <section className="today">
        <h2>Today on site</h2>
        <ol className="timeline">
          {snap.events.filter(e => e.site_id === site.id).slice(0, 12).map(e => (
            <li key={e.id}><time className="num">{dayDiff(e.at) === 0 ? tm(e.at) : dayLabel(e.at)}</time><span>{e.text}</span></li>
          ))}
        </ol>
      </section>

      {permit && <PermitModal permit={snap.permits.find(p => p.id === permit)} onClose={() => setPermit(null)} />}
      {raise !== false && <NewPermit siteId={site.id} zone={raise ?? undefined} onClose={() => setRaise(false)} onCreated={id => { setRaise(false); setPermit(id) }} />}
      {report !== false && <Report siteId={site.id} zone={report ?? undefined} onClose={() => setReport(false)} />}
    </>
  )
}

function ZonePanel({ siteId, zoneId, onClose, onPermit, onRaise, onReport }: { siteId: string; zoneId: string; onClose: () => void; onPermit: (id: string) => void; onRaise?: () => void; onReport?: () => void }) {
  const { snap } = useOrg()
  const st = zoneStates(siteId)(snap).find(z => z.zone.id === zoneId)
  if (!st) return null
  const { zone, live, pending } = st
  const type = (id: string) => snap.permit_types.find(t => t.id === id)
  const people = snap.attendance.filter(a => a.site_id === siteId && !a.signed_out_at && a.zone_id === zoneId)
    .map(a => ({ a, w: snap.workers.find(w => w.id === a.worker_id) })).filter(x => x.w)
  const reports = snap.incidents.filter(i => i.site_id === siteId && i.zone === zone.name && i.status !== 'Closed')
  return (
    <div className="zonepanel">
      <div className="zp-head">
        <div><p className="kicker">{snap.drawings.find(d => d.id === zone.drawing_id)?.name ?? 'Not on a drawing'}</p><h2>{zone.name}</h2></div>
        <button className="x" onClick={onClose} aria-label="Back to the site">×</button>
      </div>
      {zone.kind === 'clinical' && <p className="note n-ok">Occupied by patients. No work here without a live clinical area permit.</p>}
      {zone.kind === 'mri' && <p className="note n-info">MRI Zone 4. The magnet is always on: nothing ferrous past the line.</p>}

      <h3>Permits</h3>
      {live.length + pending.length === 0 && <Empty>No permits in this area.</Empty>}
      <ul className="plist">
        {live.map(p => { const m = p.valid_to ? minsTo(p.valid_to) : 0; return (
          <li key={p.id}><button onClick={() => onPermit(p.id)}>
            <span className={`code ${type(p.type_id)?.key === 'hot' ? 'hot' : 'live'}`}>{CODE[type(p.type_id)?.key ?? ''] ?? 'PTW'}</span>
            <span><b>{type(p.type_id)?.label}</b><br /><span className="muted small">{p.ref} · {p.holder_name}</span></span>
            <span className={`until ${m <= 60 ? 'ending' : ''}`}>{m < 0 ? 'Expired' : `to ${p.valid_to ? tm(p.valid_to) : ''}`}</span>
          </button></li>) })}
        {pending.map(p => (
          <li key={p.id}><button onClick={() => onPermit(p.id)}>
            <span className="code wait">{CODE[type(p.type_id)?.key ?? ''] ?? 'PTW'}</span>
            <span><b>{type(p.type_id)?.label}</b><br /><span className="muted small">{p.ref} · waiting for {nextStep(p, snap.permit_approvals)?.role ?? 'issue'}</span></span>
            <span className="until">Sign</span>
          </button></li>))}
      </ul>

      <h3>People here <span className="muted num">{people.length}</span></h3>
      {people.length === 0 ? <Empty>Nobody signed in to this area.</Empty> : (
        <ul className="peoplelist">{people.map(({ a, w }) => (
          <li key={a.id}><span className="initials">{w!.name.split(' ').map(x => x[0]).slice(0, 2).join('')}</span><span><b>{w!.name}</b><br /><span className="muted small">{w!.trade}, {w!.company}</span></span><time className="num muted small">{tm(a.signed_in_at)}</time></li>
        ))}</ul>
      )}

      {reports.length > 0 && <>
        <h3>Open reports</h3>
        <ul className="reportlist">{reports.map(i => <li key={i.id}><Pill tone={i.type === 'Injury' ? 'bad' : 'warn'}>{i.type}</Pill><p>{i.description}</p><span className="muted small">{i.ref} · {when(i.at)}</span></li>)}</ul>
      </>}

      {(onRaise || onReport) && <div className="zp-actions">
        {onRaise && <button className="btn pri" onClick={onRaise}>Permit for this area</button>}
        {onReport && <button className="btn" onClick={onReport}>Report something here</button>}
      </div>}
    </div>
  )
}

function NeedsYou({ siteId, onPermit }: { siteId: string; onPermit: (id: string) => void }) {
  const { snap } = useOrg()
  const list = alerts(snap, s => s === siteId)
  const toSign = snap.permits.filter(p => p.site_id === siteId && p.status === 'pending')
  return (
    <div className="needs">
      <p className="kicker">Before the end of the shift</p>
      <h2>{list.length ? `${list.length} thing${list.length === 1 ? '' : 's'} need${list.length === 1 ? 's' : ''} you` : 'Nothing needs you'}</h2>
      <p className="muted small">Select an area on the drawing to see what is happening there.</p>
      <ul className="needlist">
        {list.slice(0, 9).map((a, i) => {
          const permit = a.to === 'permits' ? toSign.find(p => a.title.startsWith(p.ref)) ?? snap.permits.find(p => a.title.startsWith(p.ref)) : undefined
          const body = <><i className={`t-${a.tone}`} /><span><b>{a.title}</b><br /><span className="muted small">{a.detail}</span></span></>
          return <li key={i}>{permit ? <button onClick={() => onPermit(permit.id)}>{body}</button> : <Link to={'/' + a.to}>{body}</Link>}</li>
        })}
      </ul>
      {list.length > 9 && <Link className="more" to="/actions">{list.length - 9} more</Link>}
    </div>
  )
}

// ---------- Every site at once ----------
function AllSites({ sites }: { sites: Site[] }) {
  const { snap, setSiteId } = useOrg()
  const list = alerts(snap, () => true)
  const total = snap.attendance.filter(a => !a.signed_out_at).length
  return (
    <>
      <header className="board-head">
        <div>
          <p className="kicker">{dayLabel(new Date())} · {snap.org.name}</p>
          <h1>All sites</h1>
          <p className="meta">{total} people on {sites.length} sites. Choose a site to open its plan.</p>
        </div>
      </header>
      <div className="sitegrid">
        {sites.map(s => {
          const n = snap.attendance.filter(a => a.site_id === s.id && !a.signed_out_at).length
          const lv = snap.permits.filter(p => p.site_id === s.id && p.status === 'live').length
          const sign = snap.permits.filter(p => p.site_id === s.id && stage(p, snap.permit_approvals) === 'awaiting').length
          return (
            <button key={s.id} className="sitetile" onClick={() => setSiteId(s.id)} style={{ ['--site' as string]: s.colour }}>
              <span className="st-head"><b>{s.short_name}</b><span className="muted small">{KIND[s.kind]}</span></span>
              {(() => { const fl = drawingsFor(snap, s.id); return <>
                <SitePlan site={s} drawing={fl[0]} compact />
                {fl.length > 1 && <span className="muted small">{fl.length} floors: {fl.map(f => f.name).join(', ')}</span>}
              </> })()}
              <span className="st-foot"><span><b className="num">{n}</b> on site</span><span><b className="num">{lv}</b> live</span><span className={sign ? 'warn' : ''}><b className="num">{sign}</b> to sign</span></span>
            </button>
          )
        })}
      </div>
      <section className="allneeds">
        <h2>Needs someone today</h2>
        <ul className="needlist wide">
          {list.slice(0, 14).map((a, i) => <li key={i}><Link to={'/' + a.to}><i className={`t-${a.tone}`} /><span><b>{a.title}</b><br /><span className="muted small">{a.detail}</span></span></Link></li>)}
        </ul>
      </section>
    </>
  )
}
