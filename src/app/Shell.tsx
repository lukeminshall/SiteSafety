import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useOrg, useSession } from './session'
import { actionOverdue, dayLabel, dueList, stage, tm } from '@/lib/derive'

export function Shell() {
  const { snap, siteId, setSiteId, inScope, orgs, switchOrg, can } = useOrg()
  const { live, name, signOut } = useSession()
  const approverOnly = snap.me.role === 'approver'
  const counts: Record<string, number> = {
    permits: snap.permits.filter(p => inScope(p.site_id) && stage(p, snap.permit_approvals) === 'awaiting').length,
    inspections: dueList(snap).filter(d => inScope(d.site.id) && d.state === 'overdue').length,
    incidents: snap.incidents.filter(i => inScope(i.site_id) && i.status !== 'Closed').length,
    actions: snap.actions.filter(a => inScope(a.site_id) && actionOverdue(a)).length,
  }
  const nav: [string, string][] = approverOnly
    ? [['permits', 'Permits to work']]
    : [['', 'Overview'], ['permits', 'Permits to work'], ['inspections', 'Inspections'], ['incidents', 'Incidents and observations'],
       ['talks', 'Toolbox talks'], ['workforce', 'Workforce'], ['actions', 'Actions'], ...(can.manage ? [['settings', 'Settings'] as [string, string]] : [])]
  const sites = snap.sites.filter(s => s.active)

  return (
    <div className="app">
      <aside className="rail">
        <div className="logo"><div className="logo-mark" aria-hidden="true" /><div><b>Site Safety</b><small>{snap.org.name}</small></div></div>
        <nav className="nav" aria-label="Modules">
          {nav.map(([to, label]) => (
            <NavLink key={to} to={'/' + to} end={to === ''}>
              <span>{label}</span>{counts[to] ? <span className="count num" title="Needs attention">{counts[to]}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="rail-foot">
          {orgs.length > 1 && (
            <select className="btn sm" aria-label="Organisation" value={snap.org.id} onChange={e => switchOrg(e.target.value)}>
              {orgs.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          )}
          {!live && <DemoNote />}
          <div className="whoami"><i aria-hidden="true">{initials(name || snap.me.name)}</i><span>{name || snap.me.name}<br /><small>{snap.me.role === 'approver' ? 'Client signatory' : snap.me.role}</small></span></div>
          {signOut && <button className="btn sm" onClick={signOut}>Sign out</button>}
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <div className="sites" role="group" aria-label="Site">
            {sites.length > 1 && <button className="chipbtn" aria-pressed={siteId === 'all'} onClick={() => setSiteId('all')}>All sites</button>}
            {sites.map(s => (
              <button key={s.id} className="chipbtn" aria-pressed={siteId === s.id || sites.length === 1} onClick={() => setSiteId(s.id)}>
                <span className="dot" style={{ background: s.colour }} />{s.short_name}
              </button>
            ))}
          </div>
          <Clock />
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  )
}

function DemoNote() {
  const reset = async () => {
    const { resetDemo } = await import('@/lib/demo-db')
    await resetDemo()
    location.reload()
  }
  return (
    <div className="demo-tag">
      <b>Demo</b>
      <span>Sample data, kept in this browser. You can sign every role, so try a permit end to end.</span>
      <button className="btn sm" onClick={() => void reset()}>Reset demo data</button>
    </div>
  )
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('')

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 15000); return () => window.clearInterval(t) }, [])
  return <div className="clock"><span className="live">Live</span><span>{dayLabel(now)}</span><b className="num">{tm(now)}</b></div>
}
