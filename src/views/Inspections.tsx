import { useState } from 'react'
import { useOrg } from '@/app/session'
import { dayLabel, dueList, when } from '@/lib/derive'
import type { InspectionResult, InspectionTemplate, Site } from '@/lib/types'
import { Empty, Pill, SiteTag } from '@/ui'

export function Inspections() {
  const { snap, inScope, site, can } = useOrg()
  const [running, setRunning] = useState<{ tpl: InspectionTemplate; site: Site } | null>(null)
  if (running) return <Run tpl={running.tpl} site={running.site} onDone={() => setRunning(null)} />
  const due = dueList(snap).filter(x => inScope(x.site.id))
  const done = snap.recent_inspections.filter(i => inScope(i.site_id)).slice(0, 15)
  const tplName = (id: string) => snap.inspection_templates.find(t => t.id === id)?.name ?? 'Inspection'
  return (
    <>
      <div className="head"><div><h1>Inspections</h1><p>Checklists set by site type, at the frequency the law or the client requires. A failed item creates an action with an owner and a due date.</p></div></div>
      <div className="card">
        <div className="card-h"><h2>Schedule</h2></div>
        <div className="tablewrap"><table>
          <thead><tr><th>Inspection</th><th>Site</th><th>Frequency</th><th>Last done</th><th>Status</th><th /></tr></thead>
          <tbody>{due.map(x => (
            <tr key={x.site.id + x.tpl.id}>
              <td><b>{x.tpl.name}</b><br /><span className="muted small">{x.tpl.basis}</span></td>
              <td><SiteTag site={x.site} /></td>
              <td>{x.tpl.every_days === 1 ? 'Daily' : `Every ${x.tpl.every_days} days`}</td>
              <td className="num">{x.last ? `${when(x.last.at)} by ${x.last.by_name}` : 'Never'}</td>
              <td>{x.state === 'overdue' ? <Pill tone="bad">Overdue</Pill> : x.state === 'due' ? <Pill tone="warn">Due today</Pill> : <Pill tone="ok">Next {dayLabel(x.due)}</Pill>}</td>
              <td style={{ textAlign: 'right' }}>{can.write && <button className={`btn sm ${x.state !== 'ok' ? 'pri' : ''}`} onClick={() => { setRunning({ tpl: x.tpl, site: x.site }); window.scrollTo(0, 0) }}>Start</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {!due.length && <Empty>No inspections apply yet. Add a site in Settings.</Empty>}
      </div>
      <div className="card">
        <div className="card-h"><h2>Completed, last 30 days</h2></div>
        <div className="tablewrap"><table>
          <thead><tr><th>Ref</th><th>Inspection</th><th>Site</th><th>When</th><th>Result</th></tr></thead>
          <tbody>{done.map(i => {
            const f = i.results.filter(r => r.r === 'fail').length, n = i.results.filter(r => r.r !== 'na').length
            return <tr key={i.id}><td className="mono">{i.ref}</td><td>{tplName(i.template_id)}</td><td><SiteTag site={site(i.site_id)} /></td><td className="num">{when(i.at)}, {i.by_name}</td>
              <td>{f ? <Pill tone="bad">{n - f} of {n} passed</Pill> : <Pill tone="ok">{n} of {n} passed</Pill>}</td></tr>
          })}</tbody>
        </table></div>
        {!done.length && <Empty>None yet.</Empty>}
      </div>
    </>
  )
}

function Run({ tpl, site, onDone }: { tpl: InspectionTemplate; site: Site; onDone: () => void }) {
  const { run } = useOrg()
  const [res, setRes] = useState<(Partial<InspectionResult>)[]>(tpl.items.map(() => ({ note: '' })))
  const [busy, setBusy] = useState(false)
  const answered = res.filter(r => r.r).length
  const missingNote = res.some(r => r.r === 'fail' && (r.note ?? '').trim().length < 3)
  const set = (i: number, v: Partial<InspectionResult>) => setRes(rs => rs.map((r, j) => (j === i ? { ...r, ...v } : r)))
  const submit = async () => {
    setBusy(true)
    const fails = res.filter(r => r.r === 'fail').length
    const ref = await run<string>('submit_inspection', { p_site: site.id, p_template: tpl.id, p_results: res.map(r => ({ r: r.r, note: r.note ?? '' })) },
      fails ? `${fails} action${fails > 1 ? 's' : ''} raised` : 'Inspection saved')
    setBusy(false); if (ref) onDone()
  }
  return (
    <>
      <div className="head"><div><p className="mono muted">{site.name}</p><h1>{tpl.name}</h1><p>{tpl.basis}</p></div><button className="btn" onClick={onDone}>Cancel</button></div>
      <div className="card">
        {tpl.items.map((item, i) => (
          <div className="irow" key={i}>
            <div>
              <b>{item}</b>
              {res[i].r === 'fail' && <div className="field" style={{ marginTop: 8 }}><label htmlFor={`in-${i}`}>What is wrong? This becomes an action.</label><input id={`in-${i}`} value={res[i].note} onChange={e => set(i, { note: e.target.value })} placeholder="Describe the fault" /></div>}
            </div>
            <div className="seg" role="group" aria-label={`Result for ${item}`}>
              {(['pass', 'fail', 'na'] as const).map(k => <button key={k} className={k} aria-pressed={res[i].r === k} onClick={() => set(i, { r: k })}>{k === 'na' ? 'N/A' : k[0].toUpperCase() + k.slice(1)}</button>)}
            </div>
          </div>
        ))}
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 14 }}>
          <span className="muted num">{answered} of {tpl.items.length} answered{missingNote ? '. Describe each failed item.' : ''}</span>
          <button className="btn pri" disabled={busy || answered < tpl.items.length || missingNote} onClick={() => void submit()}>Submit inspection</button>
        </div>
      </div>
    </>
  )
}
