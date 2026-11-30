// Shapes returned by public.org_snapshot(). Timestamps arrive as ISO strings.
export type Role = 'admin' | 'manager' | 'supervisor' | 'approver' | 'viewer'
export type SiteKind = 'build' | 'live' | 'both'

export interface OrgSummary { id: string; name: string; role: Role }

export interface Site {
  id: string; org_id: string; name: string; short_name: string; kind: SiteKind; summary: string | null
  manager_name: string | null; phase: string | null; progress: number; colour: string; gate_token: string; active: boolean
  plan_w: number; plan_h: number
}
export interface Drawing {
  id: string; site_id: string; name: string; sort: number; plan_h: number; updated_at: string
  image: string | null            // a public URL (the demo drawings) or null
  image_path: string | null       // the page image in the drawings bucket
  source_path: string | null      // the original PDF, when there was one
  source_name: string | null
}
export type ZoneKind = 'room' | 'clinical' | 'mri' | 'plant' | 'external' | 'route'
export interface Zone { id: string; site_id: string; name: string; x: number | null; y: number | null; w: number | null; h: number | null; kind: ZoneKind; drawing_id: string | null }
export interface Approver { id: string; site_id: string; role: string; user_id: string; display_name: string; email: string | null }
export interface Member { org_id: string; user_id: string; name: string; email: string | null; role: Role }
export interface Invite { code: string; role: Role; label: string | null; expires_at: string }
export interface PermitType { id: string; key: string; label: string; max_hours: number; controls: string[]; base_roles: string[]; live_roles: string[]; active: boolean }
export type PermitStatus = 'pending' | 'live' | 'closed' | 'cancelled'
export interface Permit {
  id: string; site_id: string; ref: string; type_id: string; zone: string; description: string; holder_name: string
  status: PermitStatus; controls_done: boolean[]; valid_from: string | null; valid_to: string | null
  raised_by_name: string | null; raised_at: string; closed_at: string | null; closed_note: string | null
}
export interface PermitApproval { id: string; permit_id: string; site_id: string; step: number; role: string; signed_by: string | null; signed_by_name: string | null; signed_at: string | null }
export interface Worker { id: string; name: string; company: string; trade: string; mobile: string | null; card_type: string; card_no: string; card_expiry: string }
export interface Attendance { id: string; site_id: string; worker_id: string; signed_in_at: string; signed_out_at: string | null; zone_id: string | null }
export interface Induction { worker_id: string; site_id: string; at: string }
export interface InspectionTemplate { id: string; key: string; name: string; basis: string | null; every_days: number; site_kinds: SiteKind[]; items: string[] }
export interface InspectionResult { item: string; r: 'pass' | 'fail' | 'na'; note: string }
export interface Inspection { id: string; site_id: string; ref: string; template_id: string; by_name: string; at: string; results: InspectionResult[] }
export type IncidentType = 'Near miss' | 'Injury' | 'Dangerous occurrence' | 'Infection control breach' | 'MRI safety' | 'Unsafe condition' | 'Positive observation'
export interface Incident {
  id: string; site_id: string; ref: string; type: IncidentType; description: string; riddor: boolean; riddor_reason: string | null
  notify: string | null; status: 'Open' | 'Investigating' | 'Closed'; reported_by_name: string; at: string; zone: string | null
}
export interface IncidentWeek { site_id: string; week: string; obs: number; inc: number }
export interface Action { id: string; site_id: string; ref: string; title: string; source_ref: string | null; owner_name: string; due_at: string; status: 'open' | 'done'; done_at: string | null; done_by_name: string | null }
export interface Talk { id: string; key: string; title: string }
export interface Briefing { id: string; site_id: string; ref: string; talk_id: string; by_name: string; at: string; attendees: { worker_id: string; name: string }[] }
export interface EventRow { id: number; site_id: string | null; at: string; text: string }

export interface Snapshot {
  now: string
  org: { id: string; name: string }
  me: { user_id: string; role: Role; name: string; approver_for: { site_id: string; role: string }[] }
  sites: Site[]; drawings: Drawing[]; zones: Zone[]; approvers: Approver[]; members: Member[]; invites: Invite[]
  permit_types: PermitType[]; permits: Permit[]; permit_approvals: PermitApproval[]
  workers: Worker[]; inductions: Induction[]; attendance: Attendance[]
  inspection_templates: InspectionTemplate[]; inspections: Inspection[]; recent_inspections: Inspection[]
  incidents: Incident[]; incident_weeks: IncidentWeek[]; actions: Action[]
  talks: Talk[]; briefings: Briefing[]; events: EventRow[]
}

// Gate (public) shapes
export interface GateInfo {
  error?: string
  site: { name: string; short_name: string; kind: SiteKind; manager_name: string | null }
  org: string
  rules: string[]
  questions: { id: string; question: string; options: string[] }[]
  zones: { id: string; name: string; floor: string | null }[]
  rams: { ref: string; title: string; trade: string; revision: string }[]
}
export interface GatePass { error?: string; pass_code: string; signed_in_at: string; name: string; company: string; trade: string; site: string; inducted_before: boolean; card_days_left: number }
export interface GateStatus { error?: string; on_site: boolean; name: string; company: string; trade: string; site: string; signed_in_at: string; signed_out_at: string | null }
