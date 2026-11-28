import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useOrg } from '@/app/session'
import { tm, when } from '@/lib/derive'
import type { IncidentType } from '@/lib/types'
import { Empty, Field, Modal, PageHead, Pill } from '@/ui'

export const TYPES: IncidentType[] = ['Near miss', 'Injury', 'Dangerous occurrence', 'Infection control breach', 'MRI safety', 'Unsafe condition', 'Positive observation']
const tone = (t: IncidentType) => t === 'Positive observation' ? 'ok' : t === 'Injury' || t === 'Dangerous occurrence' ? 'bad' : t === 'Near miss' || t === 'Unsafe condition' ? 'warn' : 'acc'

const SHORT: Record<IncidentType, string> = { 'Near miss': 'NM', Injury: 'INJ', 'Dangerous occurrence': 'DO', 'Infection control breach': 'IPC', 'MRI safety': 'MRI', 'Unsafe condition': 'UC', 'Positive observation': 'OBS' }

export function Incidents() {
  const { snap, inScope, site, siteId, can, run } = useOrg()
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState(params.get('new') === '1' && can.write)
  const [filter, setFilter] = useState<'all' | 'open' | 'riddor'>('all')
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }) }, [params, setParams])
  const all = snap.incidents.filter(i => inScope(i.site_id))
  const list = all.filter(i => filter === 'all' || (filter === 'open' ? i.status !== 'Closed' : i.riddor))
  // Group the log by day, newest first.
  const days: [string, typeof list][] = []
  for (const i of list) { const k = when(i.at).replace(/ \d\d:\d\d$/, ''); const g = days.find(d => d[0] === k); if (g) g[1].push(i); else days.push([k, [i]]) }

  return (
    <>
      <PageHead kicker={`Last 90 days · ${siteId === 'all' ? 'All sites' : site(siteId)?.name}`} title="Incidents and observations"
        stats={[{ label: 'Open', value: all.filter(i => i.status !== 'Closed').length, tone: 'warn' }, { label: 'Near misses', value: all.filter(i => i.type === 'Near miss' || i.type === 'Unsafe condition').length },
          { label: 'Good practice', value: all.filter(i => i.type === 'Positive observation').length }, { label: 'RIDDOR', value: all.filter(i => i.riddor).length, tone: 'bad' }]}>
        {can.write && <button className="btn pri" onClick={() => setCreating(true)}>Report something</button>}
      </PageHead>
      <div className="seg filters" role="group" aria-label="Show">
        {([['all', 'Everything'], ['open', 'Open only'], ['riddor', 'RIDDOR']] as const).map(([k, l]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <div className="daylog">
        {days.map(([day, items]) => (
          <section key={day}>
            <h2 className="sechead">{day}</h2>
            <ul>{items.map(i => (
              <li key={i.id} className={`entry e-${tone(i.type)}`}>
                <span className="code">{SHORT[i.type]}</span>
                <div className="body">
                  <p className="what"><b>{i.type}</b>{i.zone && <> in {i.zone}</>}{siteId === 'all' && <>, {site(i.site_id)?.short_name}</>}{i.riddor && <> <Pill tone="bad">RIDDOR</Pill></>}</p>
                  <p>{i.description}</p>
                  {(i.riddor_reason || i.notify) && <p className="alertline">{[i.riddor_reason, i.notify].filter(Boolean).join('. ')}</p>}
                  <p className="muted small">{i.reported_by_name} · {tm(i.at)} · <span className="mono">{i.ref}</span></p>
                </div>
                <div className="state">{i.status === 'Closed' ? <Pill tone="mute">Closed</Pill> : can.manage
                  ? <select className="btn sm" aria-label={`Status of ${i.ref}`} value={i.status} onChange={e => void run('set_incident_status', { p_incident: i.id, p_status: e.target.value }, `${i.ref} updated`)}>
                      <option>Open</option><option>Investigating</option><option>Closed</option></select>
                  : <Pill tone="warn">{i.status}</Pill>}</div>
              </li>
            ))}</ul>
          </section>
        ))}
        {!list.length && <Empty>Nothing to show.</Empty>}
      </div>
      {creating && <Report onClose={() => setCreating(false)} />}
    </>
  )
}

export function Report({ onClose, siteId: presetSite, zone: presetZone }: { onClose: () => void; siteId?: string; zone?: string }) {
  const { snap, siteId: scope, run } = useOrg()
  const siteId = presetSite ?? scope
  const sites = snap.sites.filter(s => s.active)
  const [s, setS] = useState(siteId !== 'all' ? siteId : sites[0]?.id ?? '')
  const [type, setType] = useState<IncidentType>('Near miss')
  const [desc, setDesc] = useState('')
  const [zone, setZone] = useState(presetZone ?? '')
  const [spec, setSpec] = useState(false), [over7, setOver7] = useState(false)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    const ref = await run<string>('report_incident', { p_site: s, p_type: type, p_description: desc, p_specified: spec, p_over7: over7, p_zone: zone || null }, 'Report submitted')
    setBusy(false); if (ref) onClose()
  }
  return (
    <Modal title="Report something" onClose={onClose}>
      <div className="fgrid">
        <Field id="ni-site" label="Site"><select id="ni-site" value={s} onChange={e => setS(e.target.value)}>{sites.map(x => <option key={x.id} value={x.id}>{x.short_name}</option>)}</select></Field>
        <Field id="ni-zone" label="Where"><select id="ni-zone" value={zone} onChange={e => setZone(e.target.value)}><option value="">Not in a particular zone</option>{snap.zones.filter(z => z.site_id === s).map(z => <option key={z.id}>{z.name}</option>)}</select></Field>
        <Field id="ni-type" label="What kind of report"><select id="ni-type" value={type} onChange={e => setType(e.target.value as IncidentType)}>{TYPES.map(t => <option key={t}>{t}</option>)}</select></Field>
      </div>
      <Field id="ni-desc" label="What happened or what did you see?"><textarea id="ni-desc" value={desc} onChange={e => setDesc(e.target.value)} placeholder="Where, what, and what you did about it" /></Field>
      {type === 'Injury' && <>
        <p className="lbl">RIDDOR screening</p>
        <div className="checks">
          <label className="check"><input type="checkbox" checked={spec} onChange={e => setSpec(e.target.checked)} /><span>Specified injury: fracture (not fingers, thumbs or toes), amputation, loss of sight, serious burn, crush to the head or torso, or loss of consciousness</span></label>
          <label className="check"><input type="checkbox" checked={over7} onChange={e => setOver7(e.target.checked)} /><span>Likely to be off work or on light duties for more than 7 days</span></label>
        </div>
        <div className={`note ${spec || over7 ? 'n-bad' : 'n-info'}`}>{spec ? 'RIDDOR reportable: specified injury. Report to HSE without delay and within 10 days.' : over7 ? 'RIDDOR reportable: over-7-day incapacitation. Report to HSE within 15 days.' : 'Not RIDDOR reportable on these answers. Recorded in the accident book.'}</div>
      </>}
      {type === 'Dangerous occurrence' && <div className="note n-bad">Dangerous occurrences are RIDDOR reportable. The site manager is alerted and the report must reach HSE without delay.</div>}
      {type === 'Infection control breach' && <div className="note n-warn">The client's infection prevention team is alerted when you submit. Keep the area closed until they reply.</div>}
      {type === 'MRI safety' && <div className="note n-warn">The MR safety expert is alerted when you submit. Do not enter Zone 4 until cleared.</div>}
      {type === 'Positive observation' && <div className="note n-ok">Good practice is recorded and shown on the site feed.</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy || desc.trim().length < 5} onClick={() => void save()}>Submit report</button></div>
    </Modal>
  )
}
