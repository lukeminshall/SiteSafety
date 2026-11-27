import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useOrg } from '@/app/session'
import { when } from '@/lib/derive'
import type { IncidentType } from '@/lib/types'
import { Empty, Field, Modal, Pill, SiteTag } from '@/ui'

export const TYPES: IncidentType[] = ['Near miss', 'Injury', 'Dangerous occurrence', 'Infection control breach', 'MRI safety', 'Unsafe condition', 'Positive observation']
const tone = (t: IncidentType) => t === 'Positive observation' ? 'ok' : t === 'Injury' || t === 'Dangerous occurrence' ? 'bad' : t === 'Near miss' || t === 'Unsafe condition' ? 'warn' : 'acc'

export function Incidents() {
  const { snap, inScope, site, can, run } = useOrg()
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState(params.get('new') === '1' && can.write)
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }) }, [params, setParams])
  const list = snap.incidents.filter(i => inScope(i.site_id))
  return (
    <>
      <div className="head">
        <div><h1>Incidents and observations</h1></div>
        {can.write && <button className="btn pri" onClick={() => setCreating(true)}>Report something</button>}
      </div>
      <div className="tiles">
        <div className="tile"><div className="v">{list.filter(i => i.type === 'Positive observation').length}</div><div className="l">Positive observations</div></div>
        <div className="tile"><div className="v">{list.filter(i => i.type === 'Near miss' || i.type === 'Unsafe condition').length}</div><div className="l">Near misses and unsafe conditions</div></div>
        <div className="tile"><div className="v">{list.filter(i => i.type === 'Infection control breach' || i.type === 'MRI safety').length}</div><div className="l">Clinical safety events</div></div>
        <div className={`tile ${list.some(i => i.riddor) ? 'bad' : 'ok'}`}><div className="v">{list.filter(i => i.riddor).length}</div><div className="l">RIDDOR reportable</div></div>
      </div>
      <div className="card"><div className="tablewrap"><table>
        <thead><tr><th>Ref</th><th>Type</th><th>What happened</th><th>Site</th><th>When</th><th>Status</th></tr></thead>
        <tbody>{list.map(i => (
          <tr key={i.id}>
            <td className="mono">{i.ref}</td>
            <td><Pill tone={tone(i.type)}>{i.type}</Pill>{i.riddor && <><br /><Pill tone="bad">RIDDOR</Pill></>}</td>
            <td style={{ minWidth: 280 }}>{i.zone && <b className="zonelabel">{i.zone}</b>}{i.description}{(i.riddor_reason || i.notify) && <><br /><span className="muted small">{[i.riddor_reason, i.notify].filter(Boolean).join('. ')}</span></>}</td>
            <td><SiteTag site={site(i.site_id)} /></td>
            <td className="num" style={{ whiteSpace: 'nowrap' }}>{when(i.at)}<br /><span className="muted small">{i.reported_by_name}</span></td>
            <td>{i.status === 'Closed' ? <Pill tone="mute">Closed</Pill> : can.manage
              ? <select className="btn sm" aria-label={`Status of ${i.ref}`} value={i.status} onChange={e => void run('set_incident_status', { p_incident: i.id, p_status: e.target.value }, `${i.ref} updated`)}>
                  <option>Open</option><option>Investigating</option><option>Closed</option></select>
              : <Pill tone="warn">{i.status}</Pill>}</td>
          </tr>
        ))}</tbody>
      </table></div>{!list.length && <Empty>Nothing reported yet.</Empty>}</div>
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
