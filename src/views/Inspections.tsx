import { useState } from 'react'
import { useOrg } from '@/app/session'
import { dayLabel, dueList, when } from '@/lib/derive'
import type { InspectionResult, InspectionTemplate, Site } from '@/lib/types'
import { Empty, PageHead, SiteTag } from '@/ui'

export function Inspections() {
  const { snap, inScope, site, siteId, can } = useOrg()
  const [running, setRunning] = useState<{ tpl: InspectionTemplate; site: Site } | null>(null)
  if (running) return <Run tpl={running.tpl} site={running.site} onDone={() => setRunning(null)} />
  const due = dueList(snap).filter(x => inScope(x.site.id))
  const done = snap.recent_inspections.filter(i => inScope(i.site_id))
  const failed = done.reduce((n, i) => n + i.results.filter(r => r.r === 'fail').length, 0)
  const tplName = (id: string) => snap.inspection_templates.find(t => t.id === id)?.name ?? 'Inspection'
  const groups: [string, typeof due][] = [['Overdue', due.filter(x => x.state === 'overdue')], ['Due today', due.filter(x => x.state === 'due')], ['Coming up', due.filter(x => x.state === 'ok')]]
  const start = (x: (typeof due)[number]) => { setRunning({ tpl: x.tpl, site: x.site }); window.scrollTo(0, 0) }

  return (
    <>
      <PageHead kicker={`${dayLabel(new Date())} · ${siteId === 'all' ? 'All sites' : site(siteId)?.name}`} title="Inspections"
        stats={[{ label: 'Overdue', value: groups[0][1].length, tone: 'bad' }, { label: 'Due today', value: groups[1][1].length, tone: 'warn' }, { label: 'Done, 30 days', value: done.length }, { label: 'Items failed', value: failed, tone: 'warn' }]} />
      <div className="twocol">
        <div className="stack">
          {groups.filter(([, xs]) => xs.length).map(([label, xs]) => (
            <section key={label}>
              <h2 className="sechead">{label} <span className="muted num">{xs.length}</span></h2>
              <ul className="rows">{xs.map(x => (
                <li key={x.site.id + x.tpl.id} className={`r-${x.state}`}>
                  <i />
                  <div><b>{x.tpl.name}</b><span className="muted small">{x.tpl.basis}</span></div>
                  <div className="small"><SiteTag site={x.site} /><span className="muted">{x.tpl.every_days === 1 ? 'Daily' : `Every ${x.tpl.every_days} days`}</span></div>
                  <div className="small muted">{x.last ? <>Last {when(x.last.at)}<br />{x.last.by_name}</> : 'Never done'}{x.state === 'ok' && <><br />Next {dayLabel(x.due)}</>}</div>
                  <div>{can.write && <button className={`btn sm ${x.state !== 'ok' ? 'pri' : ''}`} onClick={() => start(x)}>Start</button>}</div>
                </li>
              ))}</ul>
            </section>
          ))}
          {!due.length && <Empty>No inspections apply yet. Add a site in Settings.</Empty>}
        </div>
        <aside className="inspector log-panel">
          <div className="needs">
            <p className="kicker">Last 30 days</p>
            <h2>Completed</h2>
            <ol className="donelog">{done.slice(0, 20).map(i => {
              const n = i.results.filter(r => r.r !== 'na').length, f = i.results.filter(r => r.r === 'fail').length
              return (
                <li key={i.id}>
                  <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><b>{tplName(i.template_id)}</b><span className={`score ${f ? 'bad' : 'ok'}`}>{n - f}/{n}</span></div>
                  <span className="cells" aria-label={`${n - f} of ${n} passed`}>{i.results.map((r, k) => <i key={k} className={r.r} title={`${r.item}: ${r.r}`} />)}</span>
                  <span className="muted small">{site(i.site_id)?.short_name} · {when(i.at)} · {i.by_name} · <span className="mono">{i.ref}</span></span>
                </li>
              )
            })}</ol>
            {!done.length && <Empty>None yet.</Empty>}
          </div>
        </aside>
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
      <PageHead kicker={site.name} title={tpl.name} meta={tpl.basis}><button className="btn" onClick={onDone}>Cancel</button></PageHead>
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
