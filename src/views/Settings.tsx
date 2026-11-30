import { useRef, useState, type PointerEvent as RPE } from 'react'
import { Link } from 'react-router-dom'
import { useOrg, useSession } from '@/app/session'
import { friendly } from '@/lib/backend'
import type { Drawing, Role, Site, SiteKind, ZoneKind } from '@/lib/types'
import { drawingsFor, useDrawingImage } from '@/lib/drawings'
import { Empty, Field, Modal, PageHead, Pill, Qr, useToast } from '@/ui'
import { KIND } from './Overview'
import { ZoomFrame } from '@/ui/Zoom'

// Full link to a route, for QR codes and invites. Works with either router.
export const appUrl = (path: string) => import.meta.env.VITE_HASH_ROUTER ? `${location.href.split('#')[0]}#${path}` : `${location.origin}${path}`
export const gateUrl = (token: string) => appUrl(`/g/${token}`)
const ROLES: [Role, string][] = [['admin', 'Admin: everything, including team and settings'], ['manager', 'Manager: runs sites, signs as site manager'], ['supervisor', 'Supervisor: permits, inspections, reports'], ['viewer', 'Viewer: read only'], ['approver', 'Client signatory: sees and signs permits on assigned sites only']]

export function Settings() {
  const { snap, can } = useOrg()
  const [edit, setEdit] = useState<Site | 'new' | null>(null)
  const [qr, setQr] = useState<Site | null>(null)
  const [drawing, setDrawing] = useState<string | null>(null)
  return (
    <>
      <PageHead kicker={snap.org.name} title="Settings" meta="Sites, site drawings and gate QR codes, permit signatories and the team.">
        {can.manage && <button className="btn pri" onClick={() => setEdit('new')}>Add a site</button>}
      </PageHead>
      <div className="card">
        <div className="card-h"><h2>Sites</h2></div>
        <div className="tablewrap"><table>
          <thead><tr><th>Site</th><th>Type</th><th>Site manager</th><th>Locations</th><th /></tr></thead>
          <tbody>{snap.sites.map(s => (
            <tr key={s.id}>
              <td><span className="row" style={{ gap: 8 }}><span className="dot" style={{ background: s.colour }} /><b>{s.name}</b>{!s.active && <Pill tone="mute">Archived</Pill>}</span></td>
              <td>{KIND[s.kind]}</td><td>{s.manager_name}</td>
              <td className="small muted">{snap.zones.filter(z => z.site_id === s.id).map(z => z.name).join(', ')}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{can.manage && <><button className="btn sm" onClick={() => setDrawing(s.id)}>Drawings{(() => { const n = snap.drawings.filter(d => d.site_id === s.id).length; return n ? ` (${n})` : '' })()}</button> </>}<button className="btn sm" onClick={() => setQr(s)}>Gate QR</button> <button className="btn sm" onClick={() => setEdit(s)}>Edit</button></td>
            </tr>
          ))}</tbody>
        </table></div>
        {!snap.sites.length && <Empty>No sites yet. Add your first site to get its gate QR code.</Empty>}
      </div>
      <Signatories />
      {can.admin && <Team />}
      {edit && <SiteForm site={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {drawing && <Floors site={snap.sites.find(s => s.id === drawing)!} onClose={() => setDrawing(null)} />}
      {qr && <GateQr site={snap.sites.find(s => s.id === qr.id)!} onClose={() => setQr(null)} />}
    </>
  )
}

function SiteForm({ site, onClose }: { site: Site | null; onClose: () => void }) {
  const { snap, run, can } = useOrg()
  const [f, setF] = useState({
    name: site?.name ?? '', short: site?.short_name ?? '', kind: (site?.kind ?? 'build') as SiteKind, summary: site?.summary ?? '',
    manager: site?.manager_name ?? '', phase: site?.phase ?? '', progress: site?.progress ?? 0, colour: site?.colour ?? '#2B6190',
    zones: site ? snap.zones.filter(z => z.site_id === site.id).map(z => z.name).join('\n') : '',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: k === 'progress' ? Number(e.target.value) : e.target.value })
  const save = async () => {
    const id = await run<string>('upsert_site', { p_org: snap.org.id, p_id: site?.id ?? null, p_name: f.name, p_short: f.short, p_kind: f.kind, p_summary: f.summary,
      p_manager: f.manager, p_phase: f.phase, p_progress: f.progress, p_colour: f.colour, p_zones: f.zones.split('\n').map(z => z.trim()).filter(Boolean) }, site ? 'Site saved' : 'Site added')
    if (id) onClose()
  }
  return (
    <Modal title={site ? `Edit ${site.short_name}` : 'Add a site'} onClose={onClose} wide>
      <div className="fgrid">
        <Field id="sf-name" label="Site name"><input id="sf-name" value={f.name} onChange={set('name')} placeholder="Northgate General: Ward 7 refurbishment" /></Field>
        <Field id="sf-short" label="Short name" hint="Shown on chips and the gate"><input id="sf-short" value={f.short} onChange={set('short')} placeholder="Northgate" /></Field>
        <Field id="sf-kind" label="Type of site" hint="Decides the induction, health declaration, inspections and who signs permits">
          <select id="sf-kind" value={f.kind} onChange={set('kind')}><option value="build">New build</option><option value="live">Live clinical: working beside patients</option><option value="both">Build in a live setting, including MRI</option></select></Field>
        <Field id="sf-manager" label="Site manager"><input id="sf-manager" value={f.manager} onChange={set('manager')} /></Field>
        <Field id="sf-phase" label="Current phase"><input id="sf-phase" value={f.phase} onChange={set('phase')} /></Field>
        <Field id="sf-progress" label={`Progress: ${f.progress}%`}><input id="sf-progress" type="range" min={0} max={100} step={1} value={f.progress} onChange={set('progress')} /></Field>
      </div>
      <Field id="sf-summary" label="Summary"><input id="sf-summary" value={f.summary} onChange={set('summary')} /></Field>
      <div className="fgrid">
        <Field id="sf-zones" label="Locations on site, one per line" hint="Used for permits and clash warnings"><textarea id="sf-zones" value={f.zones} onChange={set('zones')} rows={5} /></Field>
        <Field id="sf-colour" label="Colour"><input id="sf-colour" type="color" value={f.colour} onChange={set('colour')} style={{ height: 42 }} /></Field>
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span>{site && can.admin && <button className="btn" onClick={() => void run('archive_site', { p_site: site.id, p_active: !site.active }, site.active ? 'Site archived' : 'Site restored').then(onClose)}>{site.active ? 'Archive site' : 'Restore site'}</button>}</span>
        <span className="row"><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={f.name.trim().length < 2} onClick={() => void save()}>Save</button></span>
      </div>
    </Modal>
  )
}

function GateQr({ site, onClose }: { site: Site; onClose: () => void }) {
  const { run, can } = useOrg()
  const toast = useToast()
  const url = gateUrl(site.gate_token)
  return (
    <Modal title={`Gate QR: ${site.short_name}`} onClose={onClose}>
      <div className="poster">
        <p className="lbl">Scan to sign in</p>
        <h2>{site.name}</h2>
        <Qr text={url} size={240} label={`QR code for the ${site.short_name} gate`} />
        <ol className="rules"><li>Scan with your phone camera</li><li>First visit: do the induction, about 4 minutes</li><li>Scan again to sign out when you leave</li></ol>
        <p className="mono small">{url}</p>
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span>{can.manage && <button className="btn danger" onClick={() => void run('reset_gate_token', { p_site: site.id }, 'New QR code made. Print and replace the old one.')}>Replace code</button>}</span>
        <span className="row">
          <button className="btn" onClick={() => { void navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => toast('Copy failed: select the link and copy it')) }}>Copy link</button>
          <Link className="btn" to={`/g/${site.gate_token}`}>Open the gate page</Link>
          <button className="btn pri" onClick={() => window.print()}>Print poster</button>
        </span>
      </div>
      <p className="muted small">Replacing the code stops the old poster working. Do it if a poster is photographed and shared off site.</p>
    </Modal>
  )
}

function Signatories() {
  const { snap, run, can } = useOrg()
  const [s, setS] = useState(snap.sites[0]?.id ?? '')
  const roles = Array.from(new Set(['Site manager', ...snap.permit_types.flatMap(t => [...t.base_roles, ...t.live_roles])]))
  const [role, setRole] = useState(roles[0])
  const [user, setUser] = useState('')
  const [display, setDisplay] = useState('')
  const [email, setEmail] = useState('')
  const list = snap.approvers.filter(a => a.site_id === s)
  const member = snap.members.find(m => m.user_id === user)
  if (!snap.sites.length) return null
  return (
    <div className="card">
      <div className="card-h"><div><h2>Permit signatories</h2><p className="muted small">Who signs each step of a permit's approval chain, per site. Client staff such as the IPC nurse join as a client signatory and only see permits on their sites. Admins and managers can always sign the site manager step.</p></div>
        <select className="btn" aria-label="Site" value={s} onChange={e => setS(e.target.value)}>{snap.sites.map(x => <option key={x.id} value={x.id}>{x.short_name}</option>)}</select></div>
      <div className="tablewrap"><table>
        <thead><tr><th>Role in the chain</th><th>Signs as</th><th>Alert email</th><th /></tr></thead>
        <tbody>{roles.map(r => {
          const rows = list.filter(a => a.role === r)
          return rows.length ? rows.map(a => (
            <tr key={a.id}><td><b>{r}</b></td><td>{a.display_name}</td><td className="small">{a.email ?? <span className="muted">None</span>}</td>
              <td style={{ textAlign: 'right' }}>{can.manage && <button className="btn sm" onClick={() => void run('remove_approver', { p_id: a.id }, 'Removed')}>Remove</button>}</td></tr>
          )) : <tr key={r}><td><b>{r}</b></td><td colSpan={3} className="muted">{r === 'Site manager' ? 'Admins and managers' : 'Nobody yet: permits needing this step will wait'}</td></tr>
        })}</tbody>
      </table></div>
      {can.manage && <div className="addrow">
        <Field id="ap-role" label="Role"><select id="ap-role" value={role} onChange={e => setRole(e.target.value)}>{roles.map(r => <option key={r}>{r}</option>)}</select></Field>
        <Field id="ap-user" label="Team member"><select id="ap-user" value={user} onChange={e => { setUser(e.target.value); const m = snap.members.find(x => x.user_id === e.target.value); setDisplay(m?.name ?? ''); setEmail(m?.email ?? '') }}>
          <option value="">Choose</option>{snap.members.map(m => <option key={m.user_id} value={m.user_id}>{m.name} ({m.role})</option>)}</select></Field>
        <Field id="ap-display" label="Signs as"><input id="ap-display" value={display} onChange={e => setDisplay(e.target.value)} placeholder="Claire Dunn, IPC nurse" /></Field>
        <Field id="ap-email" label="Alert email"><input id="ap-email" type="email" value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <button className="btn pri" disabled={!member || display.trim().length < 2} onClick={() => void run('set_approver', { p_site: s, p_role: role, p_user: user, p_display: display, p_email: email || null }, 'Signatory added').then(() => { setUser(''); setDisplay(''); setEmail('') })}>Add</button>
      </div>}
    </div>
  )
}

function Team() {
  const { snap, run } = useOrg()
  const toast = useToast()
  const [role, setRole] = useState<Role>('supervisor')
  const [label, setLabel] = useState('')
  const link = (code: string) => appUrl(`/join/${code}`)
  return (
    <div className="card">
      <div className="card-h"><div><h2>Team</h2><p className="muted small">Invite people with a link. They sign in, give their name, and join with the role you chose. Links last 14 days and work once.</p></div></div>
      <div className="tablewrap"><table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th /></tr></thead>
        <tbody>{snap.members.map(m => (
          <tr key={m.user_id}><td><b>{m.name}</b>{m.user_id === snap.me.user_id && <span className="muted"> (you)</span>}</td><td className="small">{m.email}</td>
            <td>{m.user_id === snap.me.user_id ? m.role : <select className="btn sm" aria-label={`Role for ${m.name}`} value={m.role} onChange={e => void run('set_member_role', { p_org: snap.org.id, p_user: m.user_id, p_role: e.target.value }, 'Role changed')}>
              {ROLES.map(([r]) => <option key={r} value={r}>{r}</option>)}</select>}</td>
            <td style={{ textAlign: 'right' }}>{m.user_id !== snap.me.user_id && <button className="btn sm danger" onClick={() => void run('set_member_role', { p_org: snap.org.id, p_user: m.user_id, p_role: 'remove' }, `${m.name} removed`)}>Remove</button>}</td></tr>
        ))}</tbody>
      </table></div>
      {snap.invites.length > 0 && <>
        <p className="lbl" style={{ margin: '14px 0 6px' }}>Open invites</p>
        <div className="checks">{snap.invites.map(i => (
          <div className="check" key={i.code} style={{ alignItems: 'center', justifyContent: 'space-between', cursor: 'default' }}>
            <span><b>{i.label || i.role}</b> <span className="muted">{i.role}</span><br /><span className="mono small">{link(i.code)}</span></span>
            <span className="row"><button className="btn sm" onClick={() => { void navigator.clipboard.writeText(link(i.code)).then(() => toast('Invite link copied'), () => toast('Copy failed')) }}>Copy</button>
              <button className="btn sm danger" onClick={() => void run('revoke_invite', { p_code: i.code }, 'Invite withdrawn')}>Withdraw</button></span>
          </div>
        ))}</div>
      </>}
      <div className="addrow">
        <Field id="iv-label" label="Who is it for"><input id="iv-label" value={label} onChange={e => setLabel(e.target.value)} placeholder="Claire Dunn, IPC nurse" /></Field>
        <Field id="iv-role" label="Role"><select id="iv-role" value={role} onChange={e => setRole(e.target.value as Role)}>{ROLES.map(([r, d]) => <option key={r} value={r}>{d}</option>)}</select></Field>
        <button className="btn pri" onClick={() => void run<string>('create_invite', { p_org: snap.org.id, p_role: role, p_label: label || null }, 'Invite created: copy the link below').then(() => setLabel(''))}>Create invite link</button>
      </div>
    </div>
  )
}

// ---------- Drawings: one per floor ----------
function Floors({ site, onClose }: { site: Site; onClose: () => void }) {
  const { snap, run } = useOrg()
  const { files } = useSession()
  const toast = useToast()
  // Download the original PDF exactly as uploaded.
  const original = async (d: Drawing) => {
    try {
      const url = await files.url(d.source_path!, d.source_name ?? 'drawing.pdf')
      const a = document.createElement('a'); a.href = url; a.download = d.source_name ?? 'drawing.pdf'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove()
    } catch (e) { toast(friendly(e)) }
  }
  const floors = drawingsFor(snap, site.id)
  const [editing, setEditing] = useState<Drawing | 'new' | null>(floors.length ? null : 'new')
  const [removing, setRemoving] = useState<string | null>(null)
  if (editing) return <DrawingEditor site={site} drawing={editing === 'new' ? null : editing} onClose={() => (floors.length || editing !== 'new' ? setEditing(null) : onClose())} />
  const move = async (i: number, by: number) => {
    const order = [...floors]; const [d] = order.splice(i, 1); order.splice(i + by, 0, d)
    for (let k = 0; k < order.length; k++) if (order[k].sort !== k) await run('update_drawing', { p_drawing: order[k].id, p_name: null, p_image: null, p_h: null, p_sort: k })
  }
  return (
    <Modal title={`Drawings: ${site.short_name}`} onClose={onClose}>
      <p className="muted small">One drawing per floor or level. The site view opens on the busiest floor, with a tab for each showing what is happening there.</p>
      <ol className="floorlist">{floors.map((d, i) => {
        const areas = snap.zones.filter(z => z.drawing_id === d.id).length
        return (
          <li key={d.id}>
            <Thumb drawing={d} />
            <div><b>{d.name}</b><span className="muted small">{areas} area{areas === 1 ? '' : 's'} marked</span>
              {d.source_path && <button className="linkish small" onClick={() => void original(d)}>Original: {d.source_name ?? 'drawing.pdf'}</button>}</div>
            <div className="row">
              <button className="btn sm" aria-label={`Move ${d.name} up`} disabled={i === 0} onClick={() => void move(i, -1)}>↑</button>
              <button className="btn sm" aria-label={`Move ${d.name} down`} disabled={i === floors.length - 1} onClick={() => void move(i, 1)}>↓</button>
              <button className="btn sm" onClick={() => setEditing(d)}>Edit</button>
              {removing === d.id
                ? <button className="btn sm danger" onClick={() => void run<{ image_path: string | null; source_path: string | null }>('delete_drawing', { p_drawing: d.id }, `${d.name} removed`).then(g => { setRemoving(null); if (g) void files.remove([g.image_path, g.source_path].filter((x): x is string => !!x)).catch(() => undefined) })}>Confirm remove</button>
                : <button className="btn sm danger" onClick={() => setRemoving(d.id)}>Remove</button>}
            </div>
          </li>
        )
      })}</ol>
      {removing && <p className="note n-warn">Removing a floor takes its areas off the drawing. The areas, and their permits and reports, are kept.</p>}
      <div className="row" style={{ justifyContent: 'space-between' }}><button className="btn" onClick={onClose}>Done</button><button className="btn pri" onClick={() => setEditing('new')}>Add a floor</button></div>
    </Modal>
  )
}

function Thumb({ drawing }: { drawing: Drawing }) {
  const url = useDrawingImage(drawing)
  return <span className="fl-thumb">{url && <img src={url} alt="" />}</span>
}

// ---------- One drawing: upload the floor plan and mark the areas on it ----------
interface Box { id?: string; name: string; kind: ZoneKind; x: number; y: number; w: number; h: number }
const AREA_KINDS: [ZoneKind, string][] = [['room', 'Work area'], ['clinical', 'Occupied by patients'], ['mri', 'MRI Zone 4'], ['plant', 'Plant'], ['route', 'Route or corridor'], ['external', 'External']]

function DrawingEditor({ site, drawing, onClose }: { site: Site; drawing: Drawing | null; onClose: () => void }) {
  const { snap, run } = useOrg()
  const { files } = useSession()
  const toast = useToast()
  const zones = snap.zones.filter(z => z.site_id === site.id)
  const current = useDrawingImage(drawing)
  const [name, setName] = useState(drawing?.name ?? (snap.drawings.some(d => d.site_id === site.id) ? '' : 'Ground floor'))
  // A new upload; null keeps the drawing's current image.
  const [image, setImage] = useState<string | null>(null)
  // What will be uploaded on save: the page image, and the original PDF if there was one.
  const [upload, setUpload] = useState<{ page: Blob; ext: string; source: File | null } | null>(null)
  const shown = image ?? current
  const [h, setH] = useState<number>(Number(drawing?.plan_h) || 60)
  const [boxes, setBoxes] = useState<Box[]>(zones.filter(z => drawing && z.drawing_id === drawing.id && z.w).map(z => ({ id: z.id, name: z.name, kind: z.kind, x: Number(z.x), y: Number(z.y), w: Number(z.w), h: Number(z.h) })))
  const [draft, setDraft] = useState<Box | null>(null)
  const [naming, setNaming] = useState<Box | null>(null)
  const [busy, setBusy] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)

  const [pdf, setPdf] = useState<{ doc: import('pdfjs-dist').PDFDocumentProxy; pages: number; page: number } | null>(null)
  const [reading, setReading] = useState('')
  const loadPdfPage = async (doc: import('pdfjs-dist').PDFDocumentProxy, n: number) => {
    setReading(`Reading page ${n}…`)
    try { const { pageToImage } = await import('@/lib/pdf'); const r = await pageToImage(doc, n); setImage(r.url); setH(Math.round(r.ratio * 1000) / 10); setUpload(u => ({ page: r.blob, ext: 'jpg', source: u?.source ?? null })) }
    catch { toast('That page could not be read. Try exporting it as an image.') }
    setReading('')
  }
  const pick = async (f?: File) => {
    if (!f) return
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      if (f.size > 50 * 1024 * 1024) return toast('That PDF is over 50 MB. Save just the drawing pages and try again.')
      setReading('Opening the PDF…')
      setUpload(null)
      try {
        const { openPdf } = await import('@/lib/pdf')
        const doc = await openPdf(f)
        setPdf({ doc, pages: doc.numPages, page: 1 })
        setUpload({ page: new Blob(), ext: 'jpg', source: f })
        await loadPdfPage(doc, 1)
      } catch { setReading(''); toast('That PDF could not be opened. It may be password protected.') }
      return
    }
    setPdf(null)
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type)) return toast('Use a PDF, or a PNG, JPG, WebP or SVG image.')
    if (f.size > 25 * 1024 * 1024) return toast('That image is over 25 MB. Export it at a lower resolution, or upload the PDF instead.')
    const url = URL.createObjectURL(f), img = new Image()
    img.onload = () => {
      setImage(url); setH(Math.round((img.naturalHeight / img.naturalWidth) * 1000) / 10 || 60)
      setUpload({ page: f, ext: ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' } as Record<string, string>)[f.type] ?? 'img', source: null })
    }
    img.src = url
  }
  const at = (e: RPE) => { const b = area.current!.getBoundingClientRect(); return { x: ((e.clientX - b.left) / b.width) * 100, y: ((e.clientY - b.top) / b.height) * h } }
  const down = (e: RPE) => { if (naming) return; start.current = at(e); (e.target as Element).setPointerCapture?.(e.pointerId) }
  const move = (e: RPE) => { if (!start.current) return; const p = at(e), s0 = start.current; setDraft({ name: '', kind: 'room', x: Math.min(s0.x, p.x), y: Math.min(s0.y, p.y), w: Math.abs(p.x - s0.x), h: Math.abs(p.y - s0.y) }) }
  const up = () => { start.current = null; if (draft && draft.w > 1.5 && draft.h > 1.5) setNaming(draft); setDraft(null) }
  const unplaced = zones.filter(z => !z.drawing_id && !boxes.some(b => b.id === z.id))
  const elsewhere = zones.filter(z => z.drawing_id && z.drawing_id !== drawing?.id && !boxes.some(b => b.id === z.id))

  const save = async () => {
    if (!shown) return toast('Upload the drawing first.')
    if (name.trim().length < 1) return toast('Name this floor, for example Ground floor or Level 02.')
    if (upload && !upload.page.size) return toast('The drawing is still being read. Try again in a moment.')
    setBusy(true)
    const id = drawing?.id ?? crypto.randomUUID()
    // Upload first, under this drawing's own folder, then record it.
    let paths: { page: string; source: string | null } | null = null
    if (upload) {
      const base = `${snap.org.id}/${site.id}/${id}`, n = Date.now().toString(36)
      try {
        paths = { page: `${base}/page-${n}.${upload.ext}`, source: upload.source ? `${base}/original-${n}.pdf` : null }
        await files.put(paths.page, upload.page)
        if (upload.source && paths.source) await files.put(paths.source, upload.source)
      } catch (e) { setBusy(false); return toast(friendly(e)) }
    }
    const sourceName = upload?.source?.name ?? null
    if (!drawing) {
      if (!paths) { setBusy(false); return toast('Upload the drawing first.') }
      const ok = await run<string>('add_drawing', { p_id: id, p_site: site.id, p_name: name, p_image_path: paths.page, p_source_path: paths.source, p_source_name: sourceName, p_h: h })
      if (!ok) { await files.remove([paths.page, paths.source].filter((x): x is string => !!x)); setBusy(false); return }
    } else {
      await run('update_drawing', { p_drawing: id, p_name: name, p_image: null, p_h: null, p_sort: null })
      if (paths) {
        const old = await run<{ image_path: string | null; source_path: string | null }>('set_drawing_file', { p_drawing: id, p_image_path: paths.page, p_source_path: paths.source, p_source_name: sourceName, p_h: h })
        if (old) await files.remove([old.image_path, old.source_path].filter((x): x is string => !!x)).catch(() => undefined)
      }
    }
    await run('set_drawing_areas', { p_drawing: id, p_zones: boxes.map(b => ({ name: b.name, kind: b.kind, x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.w.toFixed(2), h: +b.h.toFixed(2) })) })
    for (const z of zones.filter(z => drawing && z.drawing_id === drawing.id && !boxes.some(b => b.id === z.id))) await run('clear_zone_area', { p_zone: z.id })
    setBusy(false); toast('Drawing saved'); onClose()
  }

  return (
    <Modal title={drawing ? `${site.short_name}: ${drawing.name}` : `Add a floor: ${site.short_name}`} onClose={onClose} wide>
      <Field id="dw-name" label="Floor or level"><input id="dw-name" value={name} onChange={e => setName(e.target.value)} placeholder="For example: Ground floor, Level 02, Roof" /></Field>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <p className="muted small" style={{ maxWidth: '60ch' }}>Upload the floor plan as a PDF or an image, then drag a box over each area people work in. Zoom in to mark small rooms accurately. Permits, people and reports will show on the drawing in those areas.</p>
        <label className="btn"><input type="file" accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={e => { void pick(e.target.files?.[0]); e.target.value = '' }} />{shown ? 'Replace drawing' : 'Upload drawing'}</label>
      </div>
      {reading && <div className="note n-info">{reading}</div>}
      {pdf && pdf.pages > 1 && (
        <div className="row pdfpages"><span className="small">This PDF has {pdf.pages} pages. Use page</span>
          <select className="btn sm" aria-label="PDF page" value={pdf.page} onChange={e => { const n = Number(e.target.value); setPdf({ ...pdf, page: n }); void loadPdfPage(pdf.doc, n) }}>
            {Array.from({ length: pdf.pages }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
          <span className="muted small">Areas you have marked stay where they are.</span></div>
      )}
      {shown ? (
        <div className="editor">
          <ZoomFrame aspect={`100 / ${h}`} pan={false}>
          <div className="drawing-area editable" ref={area} style={{ aspectRatio: `100 / ${h}` }} onPointerDown={down} onPointerMove={move} onPointerUp={up}>
            <img src={shown} alt="Site drawing" draggable={false} />
            {[...boxes, ...(draft ? [draft] : []), ...(naming ? [naming] : [])].map((b, i) => (
              <div key={b.id ?? `n${i}`} className={`ebox k-${b.kind} ${b === draft || b === naming ? 'draft' : ''}`} style={{ left: `${b.x}%`, top: `${(b.y / h) * 100}%`, width: `${b.w}%`, height: `${(b.h / h) * 100}%` }}>
                {b !== draft && b !== naming && <span>{b.name}<button aria-label={`Remove ${b.name}`} onPointerDown={e => e.stopPropagation()} onClick={() => setBoxes(bs => bs.filter(x => x !== b))}>×</button></span>}
              </div>
            ))}
          </div>
          </ZoomFrame>
          {naming && <AreaName box={naming} free={[...unplaced, ...elsewhere].map(z => z.name)} onCancel={() => setNaming(null)}
            onSave={b => { const z = zones.find(z => z.name === b.name); setBoxes(bs => [...bs.filter(x => x.name !== b.name), { ...b, id: z?.id }]); setNaming(null) }} />}
          <p className="muted small">{boxes.length} area{boxes.length === 1 ? '' : 's'} marked.{unplaced.length ? ` Not on any drawing yet: ${unplaced.map(z => z.name).join(', ')}.` : ''}{elsewhere.length ? ` Naming an area after one on another floor moves it here.` : ''}</p>
        </div>
      ) : <div className="nodrawing"><b>No drawing yet</b><p className="muted">Upload the general arrangement drawing. A PDF from the architect is fine.</p></div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy || !shown} onClick={() => void save()}>Save drawing</button></div>
    </Modal>
  )
}

function AreaName({ box, free, onCancel, onSave }: { box: Box; free: string[]; onCancel: () => void; onSave: (b: Box) => void }) {
  const [name, setName] = useState(free[0] ?? '')
  const [kind, setKind] = useState<ZoneKind>('room')
  return (
    <div className="areaname">
      <Field id="an-name" label="Name this area"><input id="an-name" list="an-free" value={name} onChange={e => setName(e.target.value)} placeholder="For example: Plant room B" autoFocus /><datalist id="an-free">{free.map(f => <option key={f} value={f} />)}</datalist></Field>
      <Field id="an-kind" label="What kind of area"><select id="an-kind" value={kind} onChange={e => setKind(e.target.value as ZoneKind)}>{AREA_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <div className="row"><button className="btn" onClick={onCancel}>Cancel</button><button className="btn pri" disabled={name.trim().length < 2} onClick={() => onSave({ ...box, name: name.trim(), kind })}>Add area</button></div>
    </div>
  )
}
