import type { Action, Attendance, Inspection, InspectionTemplate, Permit, PermitApproval, Site, Snapshot, Worker } from './types'

// ---------- Dates ----------
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')
export const d = (s: string | Date) => (s instanceof Date ? s : new Date(s))
export const tm = (s: string | Date) => { const x = d(s); return pad(x.getHours()) + ':' + pad(x.getMinutes()) }
export const dayLabel = (s: string | Date) => { const x = d(s); return DAYS[x.getDay()] + ' ' + x.getDate() + ' ' + MONTHS[x.getMonth()] }
export const fullDate = (s: string | Date) => { const x = d(s); return x.getDate() + ' ' + MONTHS[x.getMonth()] + ' ' + x.getFullYear() }
export const dayDiff = (s: string | Date, now = new Date()) => {
  const a = new Date(d(s)); a.setHours(0, 0, 0, 0); const b = new Date(now); b.setHours(0, 0, 0, 0)
  return Math.round((a.getTime() - b.getTime()) / 864e5)
}
export const when = (s: string | Date) => { const k = dayDiff(s); return k === 0 ? 'Today ' + tm(s) : k === -1 ? 'Yesterday ' + tm(s) : dayLabel(s) }
export const minsTo = (s: string | Date) => Math.round((d(s).getTime() - Date.now()) / 6e4)

// ---------- Workforce ----------
export type Tone = 'ok' | 'warn' | 'bad'
export const FATIGUE = { weekHours: 60, shiftHours: 12, warnHours: 54 }

export function hoursFor(workerId: string, attendance: Attendance[]) {
  const since = Date.now() - 7 * 864e5
  let total = 0, longest = 0
  for (const a of attendance) {
    if (a.worker_id !== workerId) continue
    const start = d(a.signed_in_at).getTime(), end = a.signed_out_at ? d(a.signed_out_at).getTime() : Date.now()
    longest = Math.max(longest, (end - start) / 36e5)
    total += Math.max(0, end - Math.max(start, since)) / 36e5
  }
  return { total: Math.round(total), longest: Math.round(longest * 10) / 10 }
}
export function fatigue(h: { total: number; longest: number }): Tone {
  return h.total > FATIGUE.weekHours || h.longest > FATIGUE.shiftHours ? 'bad' : h.total > FATIGUE.warnHours ? 'warn' : 'ok'
}
export function cardTone(w: Worker): Tone { const k = dayDiff(w.card_expiry); return k < 0 ? 'bad' : k <= 30 ? 'warn' : 'ok' }
export function openVisit(workerId: string, attendance: Attendance[]) { return attendance.find(a => a.worker_id === workerId && !a.signed_out_at) }

// ---------- Permits ----------
export type Stage = 'awaiting' | 'ready' | 'live' | 'closed'
export function approvalsFor(p: Permit, all: PermitApproval[]) { return all.filter(a => a.permit_id === p.id).sort((a, b) => a.step - b.step) }
export function nextStep(p: Permit, all: PermitApproval[]) { return approvalsFor(p, all).find(a => !a.signed_at) }
export function stage(p: Permit, all: PermitApproval[]): Stage {
  if (p.status === 'live') return 'live'
  if (p.status === 'closed' || p.status === 'cancelled') return 'closed'
  return nextStep(p, all) ? 'awaiting' : 'ready'
}
export function canSign(snap: Snapshot, siteId: string, role: string) {
  return snap.me.approver_for.some(a => a.site_id === siteId && a.role === role) || (role === 'Site manager' && ['admin', 'manager'].includes(snap.me.role))
}

// ---------- Inspections ----------
export interface Due { tpl: InspectionTemplate; site: Site; last?: Inspection; due: Date; state: 'overdue' | 'due' | 'ok' }
export function dueList(snap: Snapshot): Due[] {
  const out: Due[] = []
  for (const site of snap.sites.filter(s => s.active)) {
    for (const tpl of snap.inspection_templates.filter(t => t.site_kinds.includes(site.kind))) {
      const last = snap.inspections.find(i => i.site_id === site.id && i.template_id === tpl.id)
      const due = last ? new Date(d(last.at).getTime() + tpl.every_days * 864e5) : new Date()
      const k = dayDiff(due)
      out.push({ tpl, site, last, due, state: k < 0 ? 'overdue' : k === 0 ? 'due' : 'ok' })
    }
  }
  return out.sort((a, b) => a.due.getTime() - b.due.getTime())
}

export const actionOverdue = (a: Action) => a.status === 'open' && d(a.due_at).getTime() < Date.now()

// ---------- Alerts ----------
export interface Alert { tone: 'bad' | 'warn' | 'info'; title: string; detail: string; to: string }
export function alerts(snap: Snapshot, inScope: (siteId: string) => boolean): Alert[] {
  const A: Alert[] = []
  const site = (id: string) => snap.sites.find(s => s.id === id)
  const lastSite = (w: Worker) => snap.attendance.find(a => a.worker_id === w.id)?.site_id
  for (const w of snap.workers) {
    const sid = lastSite(w); if (!sid || !inScope(sid)) continue
    const k = dayDiff(w.card_expiry), on = !!openVisit(w.id, snap.attendance)
    if (k < 0 && on) A.push({ tone: 'bad', title: `${w.name}: CSCS card expired ${fullDate(w.card_expiry)}`, detail: `${w.company}. On site now: remove until renewed.`, to: 'workforce' })
    else if (k >= 0 && k <= 30) A.push({ tone: 'warn', title: `${w.name}: CSCS card expires in ${k} day${k === 1 ? '' : 's'}`, detail: `${w.company}, ${w.trade}. Ask for proof of renewal.`, to: 'workforce' })
    if (on) { const h = hoursFor(w.id, snap.attendance); if (fatigue(h) === 'bad') A.push({ tone: 'bad', title: `${w.name}: fatigue limit passed`, detail: `${h.total} hours in 7 days, longest shift ${h.longest} hours. Limits are ${FATIGUE.weekHours} and ${FATIGUE.shiftHours} hours.`, to: 'workforce' }) }
  }
  for (const p of snap.permits.filter(p => inScope(p.site_id))) {
    const t = snap.permit_types.find(x => x.id === p.type_id)
    if (p.status === 'live' && p.valid_to) { const m = minsTo(p.valid_to); if (m <= 60) A.push({ tone: m < 0 ? 'bad' : 'warn', title: `${p.ref} ${t?.label ?? 'Permit'} ${m < 0 ? 'has expired' : `expires in ${m} min`}`, detail: `${p.zone}, ${site(p.site_id)?.short_name}. Close it or extend it.`, to: 'permits' }) }
    const n = nextStep(p, snap.permit_approvals)
    if (p.status === 'pending' && n) A.push({ tone: 'info', title: `${p.ref} waiting for ${n.role}`, detail: `${t?.label}: ${p.description}`, to: 'permits' })
  }
  for (const x of dueList(snap).filter(x => inScope(x.site.id) && x.state !== 'ok')) {
    A.push({ tone: x.state === 'overdue' ? 'bad' : 'warn', title: `${x.tpl.name} ${x.state === 'overdue' ? 'overdue' : 'due today'}`, detail: `${x.site.short_name}. Last done ${x.last ? when(x.last.at) : 'never'}.`, to: 'inspections' })
  }
  for (const a of snap.actions.filter(a => inScope(a.site_id) && actionOverdue(a))) A.push({ tone: 'bad', title: `${a.ref} overdue: ${a.title}`, detail: `Owner ${a.owner_name}, due ${when(a.due_at)}.`, to: 'actions' })
  const order = { bad: 0, warn: 1, info: 2 }
  return A.sort((a, b) => order[a.tone] - order[b.tone])
}
