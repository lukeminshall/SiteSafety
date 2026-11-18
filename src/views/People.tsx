import { useState } from 'react'
import { useOrg } from '@/app/session'
import { FATIGUE, actionOverdue, cardTone, dayDiff, dayLabel, fatigue, fullDate, hoursFor, openVisit, tm, when } from '@/lib/derive'
import { Empty, Field, Modal, Pill, SiteTag } from '@/ui'

// ---------- Toolbox talks ----------
export function Talks() {
  const { snap, inScope, site, siteId, run, can } = useOrg()
  const sites = snap.sites.filter(s => s.active)
  const [s, setS] = useState(siteId !== 'all' ? siteId : sites[0]?.id ?? '')
  const [talk, setTalk] = useState(snap.talks[0]?.id ?? '')
  const here = snap.attendance.filter(a => a.site_id === s && !a.signed_out_at).map(a => snap.workers.find(w => w.id === a.worker_id)!).filter(Boolean)
  const [off, setOff] = useState<Set<string>>(new Set())
  const picked = here.filter(w => !off.has(w.id))
  const list = snap.briefings.filter(b => inScope(b.site_id))
  const title = (id: string) => snap.talks.find(t => t.id === id)?.title
  return (
    <>
      <div className="head"><div><h1>Toolbox talks</h1><p>Deliver a talk, tick who attended from the live register, and every name gets a dated record.</p></div></div>
      <div className="grid split">
        <div className="card">
          <div className="card-h"><h2>Delivered, last 60 days</h2></div>
          <div className="tablewrap"><table>
            <thead><tr><th>Ref</th><th>Talk</th><th>Site</th><th>When</th><th>Attended</th></tr></thead>
            <tbody>{list.map(b => (
              <tr key={b.id}><td className="mono">{b.ref}</td><td><b>{title(b.talk_id)}</b><br /><span className="muted small">{b.attendees.map(a => a.name).join(', ')}</span></td>
                <td><SiteTag site={site(b.site_id)} /></td><td className="num">{when(b.at)}<br /><span className="muted small">{b.by_name}</span></td><td className="num">{b.attendees.length}</td></tr>
            ))}</tbody>
          </table></div>
          {!list.length && <Empty>No talks recorded yet.</Empty>}
        </div>
        {can.write && <div className="card">
          <h2 style={{ marginBottom: 12 }}>Deliver a talk now</h2>
          <Field id="tb-site" label="Site"><select id="tb-site" value={s} onChange={e => { setS(e.target.value); setOff(new Set()) }}>{sites.map(x => <option key={x.id} value={x.id}>{x.short_name}</option>)}</select></Field>
          <div style={{ height: 10 }} />
          <Field id="tb-talk" label="Talk"><select id="tb-talk" value={talk} onChange={e => setTalk(e.target.value)}>{snap.talks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
          <p className="lbl" style={{ margin: '12px 0 6px' }}>Attendees on site now</p>
          <div className="checks">
            {here.map(w => (
              <label className="check" key={w.id}><input type="checkbox" checked={!off.has(w.id)} onChange={e => setOff(o => { const n = new Set(o); if (e.target.checked) n.delete(w.id); else n.add(w.id); return n })} />
                <span>{w.name} <span className="muted">{w.trade}</span></span></label>
            ))}
            {!here.length && <Empty>Nobody is signed in at this site.</Empty>}
          </div>
          <button className="btn pri" style={{ marginTop: 12 }} disabled={!picked.length}
            onClick={() => void run('record_briefing', { p_site: s, p_talk: talk, p_workers: picked.map(w => w.id) }, 'Attendance recorded').then(() => setOff(new Set()))}>
            Record attendance ({picked.length})
          </button>
        </div>}
      </div>
    </>
  )
}

// ---------- Workforce ----------
export function Workforce() {
  const { snap, inScope, site, run, can } = useOrg()
  const [roll, setRoll] = useState(false)
  const [q, setQ] = useState('')
  // A worker belongs to the site of their latest visit.
  const latest = (id: string) => snap.attendance.find(a => a.worker_id === id)
  const rows = snap.workers
    .map(w => ({ w, visit: latest(w.id), open: openVisit(w.id, snap.attendance), h: hoursFor(w.id, snap.attendance) }))
    .filter(r => r.visit && inScope(r.visit.site_id))
    .filter(r => !q || (r.w.name + ' ' + r.w.company + ' ' + r.w.trade).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(!!b.open) - Number(!!a.open) || a.w.name.localeCompare(b.w.name))
  const on = rows.filter(r => r.open)
  const inducted = (wid: string, sid: string) => snap.inductions.some(i => i.worker_id === wid && i.site_id === sid)
  return (
    <>
      <div className="head">
        <div><h1>Workforce</h1><p>The live site register for the fire roll call, CSCS card status, and hours worked, so fatigue limits are seen before they are passed. Limits: {FATIGUE.weekHours} hours in 7 days and {FATIGUE.shiftHours} hours in a shift.</p></div>
        <button className="btn" onClick={() => setRoll(true)}>Fire roll call</button>
      </div>
      <div className="tiles">
        <div className="tile"><div className="v">{on.length}</div><div className="l">On site now</div></div>
        <div className={`tile ${rows.some(r => cardTone(r.w) !== 'ok') ? 'warn' : 'ok'}`}><div className="v">{rows.filter(r => cardTone(r.w) !== 'ok').length}</div><div className="l">Cards expired or expiring</div></div>
        <div className={`tile ${on.some(r => fatigue(r.h) === 'bad') ? 'bad' : 'ok'}`}><div className="v">{on.filter(r => fatigue(r.h) === 'bad').length}</div><div className="l">On site and over fatigue limits</div></div>
        <div className="tile"><div className="v">{new Set(rows.map(r => r.w.company)).size}</div><div className="l">Companies</div></div>
      </div>
      <div className="card">
        <div className="card-h"><h2>Register</h2><input className="search" aria-label="Search workers" placeholder="Search name, company or trade" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="tablewrap"><table>
          <thead><tr><th>Name</th><th>Site</th><th>CSCS card</th><th>Hours, last 7 days</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map(({ w, visit, open, h }) => {
            const c = cardTone(w), f = fatigue(h), k = dayDiff(w.card_expiry)
            return (
              <tr key={w.id}>
                <td><b>{w.name}</b><br /><span className="muted small">{w.trade}, {w.company}</span></td>
                <td><SiteTag site={site(visit!.site_id)} /></td>
                <td><Pill tone={c}>{c === 'bad' ? 'Expired' : c === 'warn' ? `Expires in ${k} day${k === 1 ? '' : 's'}` : 'Valid'}</Pill><br /><span className="muted mono" style={{ fontSize: 12 }}>{w.card_type.split(':')[0]} {w.card_no}, to {fullDate(w.card_expiry)}</span></td>
                <td><div className="hours"><div className="hbar"><span style={{ width: `${Math.min(100, (h.total / 72) * 100)}%`, background: `var(--${f})` }} /></div><span className="num">{h.total} h</span>{f === 'bad' && <Pill tone="bad">{h.longest > FATIGUE.shiftHours ? `Shift ${h.longest} h` : `Over ${FATIGUE.weekHours} h`}</Pill>}</div></td>
                <td>{open ? <Pill tone="ok">On site since {dayDiff(open.signed_in_at) === 0 ? tm(open.signed_in_at) : dayLabel(open.signed_in_at)}</Pill> : <Pill tone="mute">Off site</Pill>}</td>
                <td style={{ textAlign: 'right' }}>{can.write && (open
                  ? <button className="btn sm" onClick={() => void run('staff_sign_out', { p_attendance: open.id }, `${w.name} signed out`)}>Sign out</button>
                  : <button className="btn sm" disabled={c === 'bad' || !inducted(w.id, visit!.site_id)} title={c === 'bad' ? 'Card expired' : !inducted(w.id, visit!.site_id) ? 'Induction needed at the gate' : ''}
                      onClick={() => void run('staff_sign_in', { p_worker: w.id, p_site: visit!.site_id }, `${w.name} signed in`)}>Sign in</button>)}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
        {!rows.length && <Empty>Nobody yet. Workers appear here when they first sign in at the gate.</Empty>}
      </div>
      {roll && <RollCall names={on.map(r => ({ id: r.w.id, name: r.w.name, sub: `${r.w.company}, ${site(r.open!.site_id)?.short_name}` }))} onClose={() => setRoll(false)} />}
    </>
  )
}

function RollCall({ names, onClose }: { names: { id: string; name: string; sub: string }[]; onClose: () => void }) {
  const [ok, setOk] = useState<Set<string>>(new Set())
  const left = names.length - ok.size
  return (
    <Modal title="Fire roll call" kicker={`${names.length} on the register at ${tm(new Date())}`} onClose={onClose}>
      <p className="muted">Tick people off at the assembly point. Anyone left unticked is who the fire service needs to know about.</p>
      <div className="checks">{names.map(n => (
        <label className="check" key={n.id}><input type="checkbox" checked={ok.has(n.id)} onChange={e => setOk(o => { const x = new Set(o); if (e.target.checked) x.add(n.id); else x.delete(n.id); return x })} />
          <span><b>{n.name}</b> <span className="muted">{n.sub}</span></span></label>
      ))}</div>
      <div className={`note ${left ? 'n-warn' : 'n-ok'}`}>{left ? `${ok.size} accounted for, ${left} not yet accounted for` : `All ${names.length} accounted for`}</div>
    </Modal>
  )
}

// ---------- Actions ----------
export function Actions() {
  const { snap, inScope, site, run, can, siteId } = useOrg()
  const [adding, setAdding] = useState(false)
  const list = snap.actions.filter(a => inScope(a.site_id)).sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || a.due_at.localeCompare(b.due_at))
  return (
    <>
      <div className="head">
        <div><h1>Actions</h1><p>Every failed inspection item and every incident becomes an action with one owner and a date. Nothing closes without someone saying it is done.</p></div>
        {can.write && <button className="btn pri" onClick={() => setAdding(true)}>Add an action</button>}
      </div>
      <div className="card"><div className="tablewrap"><table>
        <thead><tr><th>Ref</th><th>Action</th><th>Site</th><th>From</th><th>Owner</th><th>Due</th><th /></tr></thead>
        <tbody>{list.map(a => {
          const od = actionOverdue(a), today = dayDiff(a.due_at) === 0
          return (
            <tr key={a.id}>
              <td className="mono">{a.ref}</td>
              <td style={{ minWidth: 240 }}>{a.status === 'done' ? <s className="muted">{a.title}</s> : <b>{a.title}</b>}{a.done_by_name && <><br /><span className="muted small">Done by {a.done_by_name} {a.done_at ? when(a.done_at) : ''}</span></>}</td>
              <td><SiteTag site={site(a.site_id)} /></td>
              <td className="mono">{a.source_ref}</td>
              <td>{a.owner_name}</td>
              <td className="num">{a.status === 'done' ? <Pill tone="mute">Done</Pill> : od ? <Pill tone="bad">Overdue, {dayLabel(a.due_at)}</Pill> : <Pill tone={today ? 'warn' : 'info'}>{today ? `Today ${tm(a.due_at)}` : dayLabel(a.due_at)}</Pill>}</td>
              <td style={{ textAlign: 'right' }}>{a.status === 'open' && can.write && <button className="btn sm" onClick={() => void run('complete_action', { p_action: a.id }, `${a.ref} done`)}>Mark done</button>}</td>
            </tr>
          )
        })}</tbody>
      </table></div>{!list.length && <Empty>No actions.</Empty>}</div>
      {adding && <AddAction defaultSite={siteId} onClose={() => setAdding(false)} />}
    </>
  )
}

function AddAction({ defaultSite, onClose }: { defaultSite: string; onClose: () => void }) {
  const { snap, run } = useOrg()
  const sites = snap.sites.filter(s => s.active)
  const [s, setS] = useState(defaultSite !== 'all' ? defaultSite : sites[0]?.id ?? '')
  const [title, setTitle] = useState(''), [owner, setOwner] = useState(''), [due, setDue] = useState(() => new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10))
  return (
    <Modal title="Add an action" onClose={onClose}>
      <Field id="aa-title" label="What needs doing"><input id="aa-title" value={title} onChange={e => setTitle(e.target.value)} /></Field>
      <div className="fgrid">
        <Field id="aa-site" label="Site"><select id="aa-site" value={s} onChange={e => setS(e.target.value)}>{sites.map(x => <option key={x.id} value={x.id}>{x.short_name}</option>)}</select></Field>
        <Field id="aa-owner" label="Owner"><input id="aa-owner" value={owner} onChange={e => setOwner(e.target.value)} placeholder={snap.sites.find(x => x.id === s)?.manager_name ?? ''} /></Field>
        <Field id="aa-due" label="Due"><input id="aa-due" type="date" value={due} onChange={e => setDue(e.target.value)} /></Field>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn pri" disabled={title.trim().length < 3} onClick={() => void run('add_action', { p_site: s, p_title: title, p_owner: owner || snap.sites.find(x => x.id === s)?.manager_name || '', p_due: new Date(due + 'T17:00:00').toISOString() }, 'Action added').then(r => { if (r) onClose() })}>Add action</button></div>
    </Modal>
  )
}
