import { useState } from 'react'
import { useOrg } from '@/app/session'
import { FATIGUE, actionOverdue, cardTone, dayDiff, dayLabel, fatigue, fullDate, hoursFor, openVisit, tm, when } from '@/lib/derive'
import { Empty, Field, Modal, PageHead, Pill } from '@/ui'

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
  // On site now but not briefed in the last 7 days.
  const recent = new Set(snap.briefings.filter(b => dayDiff(b.at) >= -7).flatMap(b => b.attendees.map(a => a.worker_id)))
  const unbriefed = snap.attendance.filter(a => !a.signed_out_at && inScope(a.site_id) && !recent.has(a.worker_id)).length
  return (
    <>
      <PageHead kicker={`Last 60 days · ${siteId === 'all' ? 'All sites' : site(siteId)?.name}`} title="Toolbox talks"
        stats={[{ label: 'Talks given', value: list.length }, { label: 'Attendances', value: list.reduce((n, b) => n + b.attendees.length, 0) }, { label: 'On site, not briefed this week', value: unbriefed, tone: 'warn' }]} />
      <div className="twocol">
        <ol className="talklog">
          {list.map(b => (
            <li key={b.id}>
              <time className="num">{dayLabel(b.at)}<br /><span className="muted">{tm(b.at)}</span></time>
              <div>
                <b className="ttl">{title(b.talk_id)}</b>
                <p className="muted small">{site(b.site_id)?.short_name} · given by {b.by_name} · <span className="mono">{b.ref}</span></p>
                <p className="faces">{b.attendees.map(a => <span key={a.worker_id} className="initials" title={a.name}>{a.name.split(' ').map(x => x[0]).slice(0, 2).join('')}</span>)}<span className="muted small">{b.attendees.length} attended</span></p>
              </div>
            </li>
          ))}
          {!list.length && <Empty>No talks recorded yet.</Empty>}
        </ol>
        {can.write && <aside className="inspector"><div className="needs">
          <p className="kicker">Deliver a talk now</p>
          <h2>Who is here</h2>
          <Field id="tb-site" label="Site"><select id="tb-site" value={s} onChange={e => { setS(e.target.value); setOff(new Set()) }}>{sites.map(x => <option key={x.id} value={x.id}>{x.short_name}</option>)}</select></Field>
          <Field id="tb-talk" label="Talk"><select id="tb-talk" value={talk} onChange={e => setTalk(e.target.value)}>{snap.talks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
          <div className="checks">
            {here.map(w => (
              <label className="check" key={w.id}><input type="checkbox" checked={!off.has(w.id)} onChange={e => setOff(o => { const n = new Set(o); if (e.target.checked) n.delete(w.id); else n.add(w.id); return n })} />
                <span>{w.name} <span className="muted">{w.trade}</span></span></label>
            ))}
            {!here.length && <Empty>Nobody is signed in at this site.</Empty>}
          </div>
          <button className="btn pri" disabled={!picked.length}
            onClick={() => void run('record_briefing', { p_site: s, p_talk: talk, p_workers: picked.map(w => w.id) }, 'Attendance recorded').then(() => setOff(new Set()))}>
            Record attendance for {picked.length}
          </button>
        </div></aside>}
      </div>
    </>
  )
}

// ---------- Workforce ----------
export function Workforce() {
  const { snap, inScope, site, siteId, run, can } = useOrg()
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
  const zoneName = (id: string | null) => (id ? snap.zones.find(z => z.id === id)?.name : undefined)
  const groups = snap.sites.filter(x => rows.some(r => r.visit!.site_id === x.id))
  return (
    <>
      <PageHead kicker={`${dayLabel(new Date())} · ${siteId === 'all' ? 'All sites' : site(siteId)?.name}`} title="Workforce"
        stats={[{ label: 'On site now', value: on.length }, { label: 'Over fatigue limits', value: on.filter(r => fatigue(r.h) === 'bad').length, tone: 'bad' },
          { label: 'Cards expired or expiring', value: rows.filter(r => cardTone(r.w) !== 'ok').length, tone: 'warn' }, { label: 'Companies', value: new Set(rows.map(r => r.w.company)).size }]}>
        <input className="search" aria-label="Search workers" placeholder="Search name, company or trade" value={q} onChange={e => setQ(e.target.value)} />
        <button className="btn pri" onClick={() => setRoll(true)}>Fire roll call</button>
      </PageHead>
      {groups.map(g => {
        const gr = rows.filter(r => r.visit!.site_id === g.id)
        return (
          <section key={g.id} className="sheet">
            <h2 className="sechead"><span className="dot" style={{ background: g.colour }} />{g.name} <span className="muted num">{gr.filter(r => r.open).length} on site</span></h2>
            <div className="tablewrap"><table>
              <thead><tr><th>Name</th><th>Working in</th><th>CSCS card</th><th>Hours, last 7 days</th><th>Signed in</th><th /></tr></thead>
              <tbody>{gr.map(({ w, visit, open, h }) => {
                const c = cardTone(w), f = fatigue(h), k = dayDiff(w.card_expiry)
                return (
                  <tr key={w.id} className={open ? '' : 'off'}>
                    <td><b>{w.name}</b><br /><span className="muted small">{w.trade}, {w.company}</span></td>
                    <td>{open ? (zoneName(open.zone_id) ?? <span className="muted">Not given</span>) : <span className="muted">Off site</span>}</td>
                    <td>{c === 'ok' ? <span className="muted small">Valid to {fullDate(w.card_expiry)}</span> : <Pill tone={c}>{c === 'bad' ? 'Expired' : `Expires in ${k} day${k === 1 ? '' : 's'}`}</Pill>}<br /><span className="muted mono" style={{ fontSize: 12 }}>{w.card_type.split(':')[0]} {w.card_no}</span></td>
                    <td><div className="hours"><div className="hbar"><span style={{ width: `${Math.min(100, (h.total / 72) * 100)}%`, background: `var(--${f})` }} /></div><span className="num">{h.total} h</span>{f === 'bad' && <Pill tone="bad">{h.longest > FATIGUE.shiftHours ? `Shift ${h.longest} h` : `Over ${FATIGUE.weekHours} h`}</Pill>}</div></td>
                    <td className="num">{open ? (dayDiff(open.signed_in_at) === 0 ? tm(open.signed_in_at) : dayLabel(open.signed_in_at)) : <span className="muted">-</span>}</td>
                    <td style={{ textAlign: 'right' }}>{can.write && (open
                      ? <button className="btn sm" onClick={() => void run('staff_sign_out', { p_attendance: open.id }, `${w.name} signed out`)}>Sign out</button>
                      : <button className="btn sm" disabled={c === 'bad' || !inducted(w.id, visit!.site_id)} title={c === 'bad' ? 'Card expired' : !inducted(w.id, visit!.site_id) ? 'Induction needed at the gate' : ''}
                          onClick={() => void run('staff_sign_in', { p_worker: w.id, p_site: visit!.site_id }, `${w.name} signed in`)}>Sign in</button>)}</td>
                  </tr>
                )
              })}</tbody>
            </table></div>
          </section>
        )
      })}
      {!rows.length && <Empty>Nobody yet. Workers appear here when they first sign in at the gate.</Empty>}
      {roll && <RollCall names={on.map(r => ({ id: r.w.id, name: r.w.name, sub: `${r.w.company}, ${site(r.open!.site_id)?.short_name}${r.open!.zone_id ? ', ' + (snap.zones.find(z => z.id === r.open!.zone_id)?.name ?? '') : ''}` }))} onClose={() => setRoll(false)} />}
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
  const all = snap.actions.filter(a => inScope(a.site_id))
  const open = all.filter(a => a.status === 'open').sort((a, b) => a.due_at.localeCompare(b.due_at))
  const buckets: [string, string, typeof open][] = [
    ['Overdue', 'bad', open.filter(actionOverdue)],
    ['Due today', 'warn', open.filter(a => !actionOverdue(a) && dayDiff(a.due_at) === 0)],
    ['This week', 'info', open.filter(a => dayDiff(a.due_at) > 0 && dayDiff(a.due_at) <= 7)],
    ['Later', 'info', open.filter(a => dayDiff(a.due_at) > 7)],
  ]
  const done = all.filter(a => a.status === 'done').sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''))
  return (
    <>
      <PageHead kicker={`${dayLabel(new Date())} · ${siteId === 'all' ? 'All sites' : site(siteId)?.name}`} title="Actions"
        stats={[{ label: 'Open', value: open.length }, { label: 'Overdue', value: buckets[0][2].length, tone: 'bad' }, { label: 'Due today', value: buckets[1][2].length, tone: 'warn' }, { label: 'Closed, 30 days', value: done.length }]}>
        {can.write && <button className="btn pri" onClick={() => setAdding(true)}>Add an action</button>}
      </PageHead>
      <div className="stack">
        {buckets.filter(([, , xs]) => xs.length).map(([label, tone, xs]) => (
          <section key={label}>
            <h2 className="sechead">{label} <span className="muted num">{xs.length}</span></h2>
            <ul className="punch">{xs.map(a => (
              <li key={a.id} className={`t-line-${tone}`}>
                {can.write ? <button className="tickbox" aria-label={`Mark ${a.ref} done`} onClick={() => void run('complete_action', { p_action: a.id }, `${a.ref} done`)} /> : <span className="tickbox" aria-hidden="true" />}
                <div><b>{a.title}</b><span className="muted small">{a.owner_name} · {site(a.site_id)?.short_name} · from <span className="mono">{a.source_ref}</span> · <span className="mono">{a.ref}</span></span></div>
                <span className={`due ${tone}`}>{actionOverdue(a) ? `Due ${dayLabel(a.due_at)}` : dayDiff(a.due_at) === 0 ? `By ${tm(a.due_at)}` : dayLabel(a.due_at)}</span>
              </li>
            ))}</ul>
          </section>
        ))}
        {!open.length && <Empty>Nothing open. Every action is closed.</Empty>}
        {done.length > 0 && <section>
          <h2 className="sechead">Closed recently <span className="muted num">{done.length}</span></h2>
          <ul className="punch done">{done.slice(0, 12).map(a => (
            <li key={a.id}><span className="tickbox on" aria-hidden="true">✓</span><div><s>{a.title}</s><span className="muted small">Closed by {a.done_by_name} {a.done_at ? when(a.done_at) : ''} · <span className="mono">{a.ref}</span></span></div><span /></li>
          ))}</ul>
        </section>}
      </div>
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
