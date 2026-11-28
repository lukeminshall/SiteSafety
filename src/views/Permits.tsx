import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useOrg } from '@/app/session'
import { approvalsFor, canSign, dayLabel, minsTo, nextStep, stage, tm, when, type Stage } from '@/lib/derive'
import type { Permit } from '@/lib/types'
import { Empty, Field, Modal, PageHead, Pill } from '@/ui'
import { CODE } from './SitePlan'

const COLS: [Stage, string][] = [['awaiting', 'Waiting for sign-off'], ['ready', 'Ready to issue'], ['live', 'Live'], ['closed', 'Closed, last 7 days']]

export function Permits() {
  const { snap, inScope, siteId, site, can } = useOrg()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(params.get('new') === '1' && can.write)
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }) }, [params, setParams])
  const list = snap.permits.filter(p => inScope(p.site_id))
  const type = (id: string) => snap.permit_types.find(t => t.id === id)
  const by = (k: Stage) => list.filter(p => stage(p, snap.permit_approvals) === k)
  const mineToSign = by('awaiting').filter(p => { const n = nextStep(p, snap.permit_approvals); return n && canSign(snap, p.site_id, n.role) }).length
  const ending = by('live').filter(p => p.valid_to && minsTo(p.valid_to) <= 60).length

  return (
    <>
      <PageHead kicker={`${dayLabel(new Date())} · ${siteId === 'all' ? 'All sites' : site(siteId)?.name}`} title="Permits to work"
        stats={[{ label: 'Live', value: by('live').length }, { label: 'Yours to sign', value: mineToSign, tone: 'warn' }, { label: 'Ready to issue', value: by('ready').length }, { label: 'Ending within the hour', value: ending, tone: 'bad' }]}>
        {can.write && <button className="btn pri" onClick={() => setCreating(true)}>Request a permit</button>}
      </PageHead>
      <div className="board">
        {COLS.map(([k, label]) => {
          const items = by(k)
          return (
            <section className="col" key={k} aria-label={label}>
              <h2 className={`colhead c-${k}`}><span>{label}</span><span className="num">{items.length}</span></h2>
              {items.length ? items.map(p => {
                const t = type(p.type_id), n = nextStep(p, snap.permit_approvals), m = p.valid_to ? minsTo(p.valid_to) : 0
                const mine = n && canSign(snap, p.site_id, n.role)
                return (
                  <button className={`pcard s-${k}`} key={p.id} onClick={() => setOpen(p.id)}>
                    <span className="pc-top"><span className={`code ${k === 'live' ? (t?.key === 'hot' ? 'hot' : 'live') : k === 'awaiting' ? 'wait' : ''}`}>{CODE[t?.key ?? ''] ?? 'PTW'}</span><span><b>{t?.label}</b><br /><span className="mono muted">{p.ref}</span></span></span>
                    <span className="ttl">{p.description}</span>
                    <span className="meta">{p.zone}{siteId === 'all' ? `, ${site(p.site_id)?.short_name}` : ''} · {p.holder_name}</span>
                    {k === 'awaiting' && n && <span className="meta">Waiting for <b>{n.role}</b>{mine ? <> <span className="you">yours to sign</span></> : null}</span>}
                    {k === 'ready' && <span className="meta">Signed off. Issue it when work is ready to start.</span>}
                    {k === 'live' && p.valid_to && <TimeLeft from={p.valid_from} to={p.valid_to} mins={m} />}
                    {k === 'closed' && <span className="meta">{p.status === 'cancelled' ? 'Rejected' : 'Closed'} {when(p.closed_at || p.raised_at)}</span>}
                  </button>
                )
              }) : <Empty>None</Empty>}
            </section>
          )
        })}
      </div>
      {open && <PermitModal permit={snap.permits.find(p => p.id === open)!} onClose={() => setOpen(null)} />}
      {creating && <NewPermit onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setOpen(id) }} />}
    </>
  )
}

export function PermitModal({ permit: p, onClose }: { permit?: Permit; onClose: () => void }) {
  const { snap, run, site, can } = useOrg()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // Ticks show at once; the server confirms in the background.
  const [ticks, setTicks] = useState<Record<number, boolean>>({})
  if (!p) return null
  const done = p.controls_done.map((v, i) => ticks[i] ?? v)
  const tick = (i: number, v: boolean) => {
    setTicks(x => ({ ...x, [i]: v }))
    void run('set_permit_control', { p_permit: p.id, p_index: i + 1, p_done: v }).then(() => setTicks(x => { const y = { ...x }; delete y[i]; return y }))
  }
  const t = snap.permit_types.find(x => x.id === p.type_id)!
  const st = stage(p, snap.permit_approvals), chain = approvalsFor(p, snap.permit_approvals), n = nextStep(p, snap.permit_approvals)
  const mine = !!n && canSign(snap, p.site_id, n.role)
  const allControls = done.every(Boolean)
  const editControls = st === 'awaiting' && (can.write || mine)
  const clash = snap.permits.filter(o => o.id !== p.id && o.site_id === p.site_id && o.zone === p.zone && o.status === 'live')
  const holder = (role: string) => snap.approvers.filter(a => a.site_id === p.site_id && a.role === role).map(a => a.display_name).join(' or ')
  const act = async (fn: string, args: Record<string, unknown>, done?: string, close = false) => {
    setBusy(true); await run(fn, { p_permit: p.id, ...args }, done); setBusy(false); if (close) onClose()
  }
  const statusPill = { awaiting: <Pill tone="warn">Awaiting {n?.role}</Pill>, ready: <Pill tone="info">Ready to issue</Pill>, live: <Pill tone="ok">Live</Pill>, closed: <Pill tone="mute">{p.status === 'cancelled' ? 'Rejected' : 'Closed'}</Pill> }[st]

  return (
    <Modal kicker={`${p.ref} · ${site(p.site_id)?.short_name}`} title={`${t.label}: ${p.description}`} onClose={onClose}>
      <div className="fgrid">
        <div><p className="lbl">Location</p><p>{p.zone}</p></div>
        <div><p className="lbl">Permit holder</p><p>{p.holder_name}</p></div>
        <div><p className="lbl">Status</p><p>{statusPill}</p></div>
        <div><p className="lbl">Valid</p><p className="num">{p.valid_from && p.valid_to ? `${when(p.valid_from)} to ${tm(p.valid_to)}` : `Up to ${t.max_hours} hours once issued`}</p></div>
      </div>
      {clash.length > 0 && st !== 'closed' && <div className="note n-warn">{clash.map(c => c.ref).join(', ')} is live in the same location. Agree the sequence with its holder before issuing.</div>}
      {p.closed_note && <div className="note n-info">{p.status === 'cancelled' ? 'Rejected' : 'Closed'}: {p.closed_note}</div>}
      <div>
        <p className="lbl" style={{ marginBottom: 6 }}>Controls in place</p>
        <div className="checks">
          {t.controls.map((c, i) => (
            <label className="check" key={i}>
              <input type="checkbox" checked={done[i]} disabled={!editControls || busy} onChange={e => tick(i, e.target.checked)} />
              <span>{c}</span>
            </label>
          ))}
        </div>
      </div>
      <div>
        <p className="lbl" style={{ marginBottom: 4 }}>Approval chain</p>
        <div className="chain">
          {chain.map(c => (
            <div className="step" key={c.id}>
              <span className={`tick ${c.signed_at ? 'done' : c === n ? 'next' : ''}`}>{c.signed_at ? '✓' : c.step}</span>
              <div><b>{c.role}</b><br /><span className="muted small">{c.signed_at ? `Signed by ${c.signed_by_name} at ${tm(c.signed_at)}, ${when(c.signed_at).replace(/ \d\d:\d\d$/, '')}` : holder(c.role) || (c.role === 'Site manager' ? 'Site manager or an admin' : 'No signatory set up yet: add one in Settings')}</span></div>
              <span />
            </div>
          ))}
        </div>
      </div>
      {(st === 'awaiting' && (mine || can.manage)) || st === 'live' ? (
        <Field id="pm-note" label={st === 'live' ? 'Closing note (optional)' : 'Reason, if rejecting'}><input id="pm-note" value={note} onChange={e => setNote(e.target.value)} /></Field>
      ) : null}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {st === 'awaiting' && (mine || can.manage) && <button className="btn danger" disabled={busy} onClick={() => void act('reject_permit', { p_note: note }, `${p.ref} rejected`, true)}>Reject</button>}
        {st === 'awaiting' && mine && <button className="btn pri" disabled={busy || !allControls} title={allControls ? '' : 'Tick every control first'} onClick={() => void act('approve_permit', {}, `${p.ref} approved`)}>Approve as {n?.role}</button>}
        {st === 'ready' && can.write && <button className="btn pri" disabled={busy} onClick={() => void act('issue_permit', {}, `${p.ref} is live`)}>Issue to {p.holder_name}</button>}
        {st === 'live' && can.manage && <button className="btn" disabled={busy} onClick={() => void act('extend_permit', { p_hours: 2 }, `${p.ref} extended`)}>Extend 2 hours</button>}
        {st === 'live' && can.write && <button className="btn pri" disabled={busy} onClick={() => void act('close_permit', { p_note: note || 'Work complete, area safe' }, `${p.ref} closed`, true)}>Close: work complete, area safe</button>}
      </div>
      {st === 'awaiting' && mine && !allControls && <p className="muted small" style={{ textAlign: 'right' }}>Every control must be ticked before anyone can approve.</p>}
      {st === 'awaiting' && !mine && <p className="muted small" style={{ textAlign: 'right' }}>Waiting for {n?.role}. Only the assigned signatory can approve this step.</p>}
    </Modal>
  )
}

export function NewPermit({ onClose, onCreated, siteId: presetSite, zone: presetZone }: { onClose: () => void; onCreated: (id: string) => void; siteId?: string; zone?: string }) {
  const { snap, siteId: scope, run } = useOrg()
  const siteId = presetSite ?? scope
  const sites = snap.sites.filter(s => s.active)
  const [s, setS] = useState(siteId !== 'all' ? siteId : sites[0]?.id ?? '')
  const types = snap.permit_types.filter(t => t.active)
  const [ty, setTy] = useState(types[0]?.id ?? '')
  const zones = snap.zones.filter(z => z.site_id === s)
  const [zone, setZone] = useState(presetZone ?? '')
  const onSite = useMemo(() => snap.workers.filter(w => snap.attendance.some(a => a.worker_id === w.id && a.site_id === s && !a.signed_out_at)), [snap, s])
  const [holder, setHolder] = useState('')
  const [desc, setDesc] = useState('')
  const [busy, setBusy] = useState(false)
  const z = zone || zones[0]?.name || ''
  const h = holder || onSite[0]?.name || ''
  const site = snap.sites.find(x => x.id === s), t = types.find(x => x.id === ty)
  const chain = t && site ? ['Site manager', ...t.base_roles, ...(site.kind !== 'build' ? t.live_roles : [])] : []
  const clash = snap.permits.filter(p => p.site_id === s && p.zone === z && p.status === 'live')
  const save = async () => {
    setBusy(true)
    const id = await run<string>('raise_permit', { p_site: s, p_type: ty, p_zone: z, p_description: desc, p_holder: h }, 'Sent for approval')
    setBusy(false); if (id) onCreated(id)
  }
  if (!sites.length) return <Modal title="Request a permit" onClose={onClose}><p>Add a site in Settings first.</p></Modal>
  return (
    <Modal title="Request a permit" onClose={onClose}>
      <div className="fgrid">
        <Field id="np-site" label="Site"><select id="np-site" value={s} onChange={e => { setS(e.target.value); setZone(''); setHolder('') }}>{sites.map(x => <option key={x.id} value={x.id}>{x.short_name}</option>)}</select></Field>
        <Field id="np-type" label="Permit type"><select id="np-type" value={ty} onChange={e => setTy(e.target.value)}>{types.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
        <Field id="np-zone" label="Location">{zones.length ? <select id="np-zone" value={z} onChange={e => setZone(e.target.value)}>{zones.map(x => <option key={x.id}>{x.name}</option>)}</select> : <input id="np-zone" value={zone} onChange={e => setZone(e.target.value)} placeholder="Where on site" />}</Field>
        <Field id="np-holder" label="Permit holder">{onSite.length ? <select id="np-holder" value={h} onChange={e => setHolder(e.target.value)}>{onSite.map(w => <option key={w.id}>{w.name}</option>)}</select> : <input id="np-holder" value={holder} onChange={e => setHolder(e.target.value)} placeholder="Nobody signed in: type a name" />}</Field>
      </div>
      <Field id="np-desc" label="What work, exactly"><input id="np-desc" value={desc} onChange={e => setDesc(e.target.value)} placeholder="For example: core drill two holes through the plant room wall" /></Field>
      {t && <div className="note n-info">Sign-off needed from: <b>{chain.join(' then ')}</b>.{site?.kind !== 'build' && t.live_roles.length ? ' The client signs as well because this is a live clinical site.' : ''} Valid for up to {t.max_hours} hours once issued.</div>}
      {clash.length > 0 && <div className="note n-warn">{clash.map(c => c.ref).join(', ')} is already live in {z}.</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy || desc.trim().length < 5} onClick={() => void save()}>Send for approval</button></div>
    </Modal>
  )
}

// How much of the permit's validity is left, as a bar and in words.
function TimeLeft({ from, to, mins }: { from: string | null; to: string; mins: number }) {
  const start = from ? new Date(from).getTime() : Date.now(), end = new Date(to).getTime()
  const left = Math.max(0, Math.min(1, (end - Date.now()) / Math.max(1, end - start)))
  const tone = mins < 0 ? 'bad' : mins <= 60 ? 'warn' : ''
  const words = mins < 0 ? 'Expired' : mins < 60 ? `${mins} min left` : `${Math.floor(mins / 60)} h ${mins % 60} min left`
  return (
    <div>
      <div className="row small" style={{ justifyContent: 'space-between', marginBottom: 4 }}><span className="muted">Until {tm(to)}</span><b className={tone ? `pill p-${tone}` : 'num'}>{words}</b></div>
      <div className={`clockbar ${tone}`}><span style={{ width: `${left * 100}%` }} /></div>
    </div>
  )
}
