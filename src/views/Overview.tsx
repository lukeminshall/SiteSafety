import { Link } from 'react-router-dom'
import { useOrg } from '@/app/session'
import { actionOverdue, alerts, dayDiff, dueList, fullDate, stage, tm } from '@/lib/derive'
import { Empty, Pill } from '@/ui'

export function Overview() {
  const { snap, inScope, siteId, site } = useOrg()
  const scopeName = siteId === 'all' ? 'All sites' : site(siteId)?.name
  const onSite = snap.attendance.filter(a => !a.signed_out_at && inScope(a.site_id)).length
  const live = snap.permits.filter(p => inScope(p.site_id) && p.status === 'live').length
  const awaiting = snap.permits.filter(p => inScope(p.site_id) && stage(p, snap.permit_approvals) === 'awaiting').length
  const open = snap.actions.filter(a => inScope(a.site_id) && a.status === 'open')
  const overdue = open.filter(actionOverdue).length
  const inc30 = snap.incidents.filter(i => inScope(i.site_id) && i.type !== 'Positive observation' && dayDiff(i.at) >= -30).length
  const insDue = dueList(snap).filter(x => inScope(x.site.id) && x.state !== 'ok').length
  const list = alerts(snap, inScope)
  const sites = snap.sites.filter(s => s.active && inScope(s.id))
  const many = siteId === 'all' && sites.length > 1

  return (
    <>
      <div className="head">
        <div><p className="mono">{fullDate(new Date())} · Site safety board</p><h1>{scopeName}</h1><p>Who is on site, what is live, and what needs someone's attention before the end of the shift.</p></div>
        <div className="row"><Link className="btn" to="/incidents?new=1">Report something</Link><Link className="btn pri" to="/permits?new=1">Request a permit</Link></div>
      </div>

      <div className="tiles">
        <Tile v={onSite} l="People on site now" />
        <Tile v={live} l="Live permits" />
        <Tile v={awaiting} l="Permits awaiting sign-off" tone={awaiting ? 'warn' : undefined} />
        <Tile v={insDue} l="Inspections due or overdue" tone={insDue ? 'warn' : 'ok'} />
        <Tile v={open.length} l={`Open actions${overdue ? `, ${overdue} overdue` : ''}`} tone={overdue ? 'bad' : undefined} />
        <Tile v={inc30} l="Incidents, last 30 days" />
      </div>

      <div className="grid split">
        <div className="card">
          <div className="card-h"><h2>Needs attention</h2><span className="muted small">{list.length} item{list.length === 1 ? '' : 's'}</span></div>
          <div className="alerts">
            {list.length ? list.slice(0, 25).map((a, i) => (
              <div className="alert" key={i}>
                <span className="bar" style={{ background: `var(--${a.tone})` }} />
                <div><div className="t">{a.title}</div><div className="s">{a.detail}</div></div>
                <Link className="btn sm" to={'/' + a.to}>Open</Link>
              </div>
            )) : <Empty>Nothing needs attention. Good shift so far.</Empty>}
          </div>
        </div>
        <div className="card">
          <div className="card-h"><h2>Live on site</h2><span className="muted small">Updates every 30 seconds</span></div>
          <div className="feed">
            {snap.events.filter(e => !e.site_id || inScope(e.site_id)).slice(0, 20).map(e => (
              <div key={e.id}><time>{dayDiff(e.at) === 0 ? tm(e.at) : `${new Date(e.at).getDate()}/${new Date(e.at).getMonth() + 1}`}</time>
                <span>{many && e.site_id ? <b>{site(e.site_id)?.short_name} </b> : null}{e.text}</span></div>
            ))}
          </div>
        </div>
      </div>

      <Trend />

      {sites.length === 0
        ? <div className="card"><h2>Set up your first site</h2><p className="muted" style={{ margin: '6px 0 12px' }}>Add a site to get its gate QR code, permits and inspections.</p><Link className="btn pri" to="/settings">Add a site</Link></div>
        : <div className={`grid ${many ? 'g3' : ''}`}>{sites.map(s => {
          const n = snap.attendance.filter(a => a.site_id === s.id && !a.signed_out_at).length
          const pl = snap.permits.filter(p => p.site_id === s.id && p.status === 'live').length
          const a = snap.actions.filter(x => x.site_id === s.id && x.status === 'open').length
          return (
            <div className="card sitecard" key={s.id} style={{ ['--site' as string]: s.colour }}>
              <div className="row" style={{ justifyContent: 'space-between' }}><h3>{s.name}</h3><Pill tone={s.kind === 'build' ? 'info' : s.kind === 'live' ? 'ok' : 'warn'}>{KIND[s.kind]}</Pill></div>
              {s.summary && <p className="muted small">{s.summary}</p>}
              <div><div className="row small" style={{ justifyContent: 'space-between' }}><span>{s.phase}</span><span className="num">{s.progress}%</span></div><div className="progress"><span style={{ width: `${s.progress}%` }} /></div></div>
              <div className="kv"><div><b>{n}</b><span>On site</span></div><div><b>{pl}</b><span>Live permits</span></div><div><b>{a}</b><span>Open actions</span></div></div>
              {s.manager_name && <p className="muted small">Site manager: {s.manager_name}</p>}
            </div>
          )
        })}</div>}
    </>
  )
}

export const KIND = { build: 'New build', live: 'Live clinical', both: 'Build in a live setting' } as const

function Tile({ v, l, tone }: { v: number; l: string; tone?: 'ok' | 'warn' | 'bad' }) {
  return <div className={`tile ${tone ?? ''}`}><div className="v">{v}</div><div className="l">{l}</div></div>
}

function Trend() {
  const { snap, inScope } = useOrg()
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 77)
  const obs = Array(12).fill(0), inc = Array(12).fill(0)
  for (const w of snap.incident_weeks.filter(w => inScope(w.site_id))) {
    const i = Math.round((new Date(w.week).getTime() - start.getTime()) / (7 * 864e5))
    if (i >= 0 && i < 12) { obs[i] += w.obs; inc[i] += w.inc }
  }
  const max = Math.max(4, Math.ceil(Math.max(...obs, ...inc) / 4) * 4)
  const W = 560, H = 190, L = 28, B = 22, T = 8, cw = (W - L) / 12, y = (v: number) => T + (H - T - B) * (1 - v / max)
  const totalO = obs.reduce((a, b) => a + b, 0), totalI = inc.reduce((a, b) => a + b, 0)
  return (
    <div className="card">
      <div className="card-h">
        <div><h2>Reporting culture</h2><p className="muted small">Observations, unsafe conditions and near misses raised against incidents, last 12 weeks. More reports per incident is the healthy direction.</p></div>
        <Pill tone="ok">{totalI ? (totalO / totalI).toFixed(1) : totalO} reports per incident</Pill>
      </div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Weekly reports and incidents">
        {[0, 1, 2, 3, 4].map(k => { const t = (max / 4) * k; return <g key={k}><line className="gridl" x1={L} x2={W} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{t}</text></g> })}
        {obs.map((v, i) => {
          const x = L + i * cw + cw * 0.18, bw = cw * 0.3
          return (
            <g key={i}>
              <rect x={x} y={y(v)} width={bw} height={y(0) - y(v)} rx="2" fill="var(--brand)"><title>{`${v} reports`}</title></rect>
              <rect x={x + bw + 2} y={y(inc[i])} width={bw} height={y(0) - y(inc[i])} rx="2" fill="var(--accent)"><title>{`${inc[i]} incidents`}</title></rect>
              {(i % 2 === 1 || i === 11) && <text x={L + i * cw + cw / 2} y={H - 6} textAnchor="middle">{i === 11 ? 'This wk' : `${11 - i} wks ago`}</text>}
            </g>
          )
        })}
      </svg>
      <div className="legend"><span><i style={{ background: 'var(--brand)' }} />Observations and near misses</span><span><i style={{ background: 'var(--accent)' }} />Incidents</span></div>
    </div>
  )
}
