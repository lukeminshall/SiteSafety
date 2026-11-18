-- Site Safety: initial schema.
-- Health and safety for construction work on healthcare sites: gate sign-in and
-- induction, permits to work with approval chains, inspections, incidents,
-- toolbox talks, workforce and actions.
--
-- Access model
--   anon           Workers at the gate. They never log in. They reach only the
--                  gate_* functions, and only with a site's secret gate token.
--   authenticated  Clerk users (Supabase third-party auth). auth.jwt()->>'sub' is
--                  the Clerk user id. What they see depends on their membership:
--                    admin, manager, supervisor, viewer  -> the whole organisation
--                    approver -> only permits on sites they are assigned to
--                  (for client-side signatories such as a trust IPC nurse).
--   Tables are read-only to clients. Every write goes through a function below,
--   which checks the caller's role and enforces the workflow rules.

-- Random hex tokens from the built-in gen_random_uuid() (122 random bits each),
-- so no extension is needed.
create or replace function public.random_hex(p_len int) returns text
language sql volatile as $$
  select left(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), p_len)
$$;

-- ===========================================================================
-- Tables
-- ===========================================================================
create table public.orgs (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) between 2 and 120),
  created_at timestamptz not null default now()
);

create table public.members (
  org_id     uuid not null references public.orgs(id) on delete cascade,
  user_id    text not null,
  name       text not null,
  email      text,
  role       text not null check (role in ('admin','manager','supervisor','approver','viewer')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table public.invites (
  code       text primary key default public.random_hex(18),
  org_id     uuid not null references public.orgs(id) on delete cascade,
  role       text not null check (role in ('admin','manager','supervisor','approver','viewer')),
  label      text,
  created_by text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_by    text,
  used_at    timestamptz
);

create table public.sites (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.orgs(id) on delete cascade,
  name         text not null,
  short_name   text not null,
  kind         text not null check (kind in ('build','live','both')),
  summary      text,
  manager_name text,
  phase        text,
  progress     int not null default 0 check (progress between 0 and 100),
  colour       text not null default '#2B6190',
  gate_token   text not null unique default public.random_hex(24),
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table public.zones (
  id      uuid primary key default gen_random_uuid(),
  org_id  uuid not null references public.orgs(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  name    text not null,
  unique (site_id, name)
);

-- Who may sign each role in a permit's approval chain, per site.
create table public.approvers (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.orgs(id) on delete cascade,
  site_id      uuid not null references public.sites(id) on delete cascade,
  role         text not null,
  user_id      text not null,
  display_name text not null,
  email        text,
  unique (site_id, role, user_id)
);

create table public.permit_types (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs(id) on delete cascade,
  key        text not null,
  label      text not null,
  max_hours  int not null default 10 check (max_hours between 1 and 24),
  controls   text[] not null,
  base_roles text[] not null default '{}',   -- extra signatories on every site
  live_roles text[] not null default '{}',   -- extra signatories on live clinical sites
  active     boolean not null default true,
  unique (org_id, key)
);

create table public.permits (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.orgs(id) on delete cascade,
  site_id        uuid not null references public.sites(id) on delete cascade,
  ref            text not null,
  type_id        uuid not null references public.permit_types(id),
  zone           text not null,
  description    text not null,
  holder_name    text not null,
  status         text not null default 'pending' check (status in ('pending','live','closed','cancelled')),
  controls_done  boolean[] not null,
  valid_from     timestamptz,
  valid_to       timestamptz,
  raised_by      text,
  raised_by_name text,
  raised_at      timestamptz not null default now(),
  closed_at      timestamptz,
  closed_note    text,
  unique (org_id, ref)
);
create index permits_site_status_idx on public.permits (site_id, status);

create table public.permit_approvals (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.orgs(id) on delete cascade,
  site_id        uuid not null references public.sites(id) on delete cascade,
  permit_id      uuid not null references public.permits(id) on delete cascade,
  step           int not null,
  role           text not null,
  signed_by      text,
  signed_by_name text,
  signed_at      timestamptz,
  unique (permit_id, step)
);

create table public.workers (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  name        text not null,
  company     text not null,
  trade       text not null,
  mobile      text,
  card_type   text not null,
  card_no     text not null,
  card_expiry date not null,
  created_at  timestamptz not null default now(),
  unique (org_id, card_no)
);

create table public.inductions (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.orgs(id) on delete cascade,
  site_id         uuid not null references public.sites(id) on delete cascade,
  worker_id       uuid not null references public.workers(id) on delete cascade,
  at              timestamptz not null default now(),
  health_declared boolean not null default false,
  rams_ref        text,
  signature       text
);
create index inductions_worker_site_idx on public.inductions (worker_id, site_id, at desc);

create table public.attendance (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.orgs(id) on delete cascade,
  site_id       uuid not null references public.sites(id) on delete cascade,
  worker_id     uuid not null references public.workers(id) on delete cascade,
  signed_in_at  timestamptz not null default now(),
  signed_out_at timestamptz,
  pass_code     text not null unique default public.random_hex(16)
);
create index attendance_site_open_idx on public.attendance (site_id) where signed_out_at is null;
create index attendance_worker_idx on public.attendance (worker_id, signed_in_at desc);

create table public.inspection_templates (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs(id) on delete cascade,
  key        text not null,
  name       text not null,
  basis      text,
  every_days int not null check (every_days between 1 and 365),
  site_kinds text[] not null,
  items      text[] not null,
  active     boolean not null default true,
  unique (org_id, key)
);

create table public.inspections (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  site_id     uuid not null references public.sites(id) on delete cascade,
  ref         text not null,
  template_id uuid not null references public.inspection_templates(id),
  by_user     text,
  by_name     text not null,
  at          timestamptz not null default now(),
  results     jsonb not null
);

create table public.incidents (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.orgs(id) on delete cascade,
  site_id          uuid not null references public.sites(id) on delete cascade,
  ref              text not null,
  type             text not null check (type in ('Near miss','Injury','Dangerous occurrence','Infection control breach','MRI safety','Unsafe condition','Positive observation')),
  description      text not null,
  riddor           boolean not null default false,
  riddor_reason    text,
  notify           text,
  status           text not null default 'Open' check (status in ('Open','Investigating','Closed')),
  reported_by      text,
  reported_by_name text not null,
  at               timestamptz not null default now()
);

create table public.actions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.orgs(id) on delete cascade,
  site_id      uuid not null references public.sites(id) on delete cascade,
  ref          text not null,
  title        text not null,
  source_ref   text,
  owner_name   text not null,
  due_at       timestamptz not null,
  status       text not null default 'open' check (status in ('open','done')),
  done_at      timestamptz,
  done_by_name text,
  created_at   timestamptz not null default now()
);

create table public.talks (
  id     uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  key    text not null,
  title  text not null,
  body   text,
  unique (org_id, key)
);

create table public.briefings (
  id        uuid primary key default gen_random_uuid(),
  org_id    uuid not null references public.orgs(id) on delete cascade,
  site_id   uuid not null references public.sites(id) on delete cascade,
  ref       text not null,
  talk_id   uuid not null references public.talks(id),
  by_name   text not null,
  at        timestamptz not null default now(),
  attendees jsonb not null default '[]'   -- [{worker_id, name}]
);

create table public.induction_questions (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs(id) on delete cascade,
  site_kinds text[] not null,
  question   text not null,
  options    text[] not null,
  correct    int not null,
  why        text,
  sort       int not null default 0
);

create table public.site_rules (
  org_id uuid not null references public.orgs(id) on delete cascade,
  kind   text not null check (kind in ('build','live','both')),
  rules  text[] not null,
  primary key (org_id, kind)
);

create table public.rams (
  id       uuid primary key default gen_random_uuid(),
  org_id   uuid not null references public.orgs(id) on delete cascade,
  ref      text not null,
  title    text not null,
  trade    text not null,
  revision text not null default 'A',
  unique (org_id, ref)
);

create table public.events (
  id      bigint generated always as identity primary key,
  org_id  uuid not null references public.orgs(id) on delete cascade,
  site_id uuid references public.sites(id) on delete cascade,
  at      timestamptz not null default now(),
  text    text not null
);
create index events_org_at_idx on public.events (org_id, at desc);

create table public.counters (
  org_id uuid not null references public.orgs(id) on delete cascade,
  prefix text not null,
  n      int not null default 0,
  primary key (org_id, prefix)
);

-- Outbox for email alerts; sent by api/send-notifications.js on a schedule.
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs(id) on delete cascade,
  site_id    uuid references public.sites(id) on delete cascade,
  to_role    text not null,
  subject    text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  error      text
);
create index notifications_unsent_idx on public.notifications (created_at) where sent_at is null;

-- ===========================================================================
-- Helpers
-- ===========================================================================
create or replace function public.uid() returns text
language sql stable as $$ select nullif(auth.jwt()->>'sub', '') $$;

create or replace function public.my_role(p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from public.members where org_id = p_org and user_id = public.uid()
$$;

create or replace function public.is_staff(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role(p_org) in ('admin','manager','supervisor','viewer'), false)
$$;

create or replace function public.can_see_site(p_site uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.sites s
    where s.id = p_site
      and (public.is_staff(s.org_id)
           or exists (select 1 from public.approvers a where a.site_id = s.id and a.user_id = public.uid()
                      and public.my_role(s.org_id) is not null))
  )
$$;

create or replace function public.require_role(p_org uuid, p_roles text[]) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text := public.my_role(p_org);
begin
  if public.uid() is null then raise exception 'not-signed-in'; end if;
  if r is null or not (r = any(p_roles)) then raise exception 'not-allowed'; end if;
  return r;
end $$;

create or replace function public.my_name(p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select name from public.members where org_id = p_org and user_id = public.uid()
$$;

create or replace function public.next_ref(p_org uuid, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  insert into public.counters (org_id, prefix, n) values (p_org, p_prefix, 1)
  on conflict (org_id, prefix) do update set n = public.counters.n + 1
  returning n into v;
  return p_prefix || '-' || lpad(v::text, 4, '0');
end $$;

create or replace function public.log_event(p_org uuid, p_site uuid, p_text text) returns void
language sql security definer set search_path = public as $$
  insert into public.events (org_id, site_id, text) values (p_org, p_site, p_text)
$$;

create or replace function public.site_org(p_site uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select org_id from public.sites where id = p_site
$$;

-- ===========================================================================
-- Organisation setup
-- ===========================================================================
create or replace function public.seed_defaults(p_org uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.permit_types (org_id, key, label, max_hours, controls, base_roles, live_roles) values
  (p_org,'hot','Hot work',8,array['Fire extinguisher at the point of work','Combustibles cleared or covered within 10 m','Detector heads covered under an estates-agreed isolation','Fire watch for 60 minutes after work stops'],'{}',array['Trust estates']),
  (p_org,'height','Working at height',10,array['MEWP or scaffold inspected and tagged','Exclusion zone set up below','Rescue plan briefed to the team','Harness and lanyard checked where required'],'{}','{}'),
  (p_org,'elec','Electrical isolation',10,array['Isolation point locked off and tagged','Proved dead with an approved voltage indicator','Isolation key held by the authorised person','Adjacent live circuits identified and marked'],'{}',array['Trust estates']),
  (p_org,'clinical','Live clinical area access',6,array['ICRA category agreed with infection prevention','Ward or department manager told the time and route','Sealed enclosure and portable HEPA unit in place','Route avoids patient areas or is escorted','Area cleaned and signed back on completion'],array['Trust IPC'],'{}'),
  (p_org,'mri','MRI Zone 4 access',4,array['Everyone screened on the MR safety form','Every tool checked with the ferrous detector and logged','MR-conditional equipment only past the Zone 4 line','Tool register reconciled on exit'],array['MR safety expert'],'{}'),
  (p_org,'medgas','Medical gas isolation',4,array['Isolation planned and agreed with clinical teams','Alternative supply in place for affected beds','Authorised person (MGPS) present for isolation','Purge and gas identity test before reinstatement'],array['AP (MGPS)'],'{}');

  insert into public.inspection_templates (org_id, key, name, basis, every_days, site_kinds, items) values
  (p_org,'scaffold','Scaffold inspection','Work at Height Regulations 2005: before first use and every 7 days',7,array['build'],array['Scaffold tag in date and signed','Base plates and sole boards sound','Guardrails and toe boards complete','Boarded platforms with no trip gaps','Ties in place and undamaged','Loading bay gates closed']),
  (p_org,'weekly','Weekly site safety inspection','Principal contractor duty under CDM 2015',7,array['build','live','both'],array['Welfare clean, heated and stocked','Fire points complete and accessible','Access routes clear and lit','Housekeeping and waste segregation','PPE worn correctly','First aid kit in date and logged','Emergency plan and contacts displayed']),
  (p_org,'icra','Infection control hoarding check','Agreed with the trust infection prevention team: daily',1,array['live','both'],array['Hoarding sealed floor to soffit','Negative pressure in range (target 5 Pa or more)','Tacky mats changed at the entrance','Debris bagged, covered and on the agreed route','Portable HEPA unit running','Door closers and seals working']),
  (p_org,'fire','Fire safety in an occupied building','Fire strategy for works in occupied healthcare premises',1,array['live','both'],array['Escape routes unobstructed','Compartment breaches sealed at end of shift','Hot work permits closed and fire watch complete','Detector covers removed when work stops']),
  (p_org,'mri','MRI zone safety check','Site MR safety rules agreed with the MR safety expert',1,array['both'],array['Zone 3 and 4 signage in place','Ferrous detector tested and working','Tool register reconciled','Quench pipe route unobstructed','Oxygen depletion alarm tested']);

  insert into public.talks (org_id, key, title) values
  (p_org,'occupied','Working in occupied healthcare buildings'),
  (p_org,'magnet','MRI magnet safety: the field is always on'),
  (p_org,'ipc','Hand hygiene and infection control on site'),
  (p_org,'dust','Silica and plaster dust: RPE and extraction'),
  (p_org,'hot','Hot work and fire watch in hospitals'),
  (p_org,'manual','Manual handling of boards and plant');

  insert into public.induction_questions (org_id, site_kinds, question, options, correct, why, sort) values
  (p_org,array['build','live','both'],'The fire alarm sounds. Where do you go?',array['Back to the welfare cabin for your things','The assembly point on the site plan','Stay at your work area until told'],1,'Go straight to the assembly point and wait for the roll call.',1),
  (p_org,array['build'],'A scaffold board is in your way. Can you move it?',array['Yes, if you put it back after','Only if the site manager says so','No. Only a competent scaffolder alters a scaffold'],2,'Only a competent scaffolder can alter a scaffold. Report it instead.',2),
  (p_org,array['build','both'],'The scanner is switched off. Can you take a steel tool into the magnet room?',array['Yes, the magnet is off','No. The magnet is always on','Yes, if you hold it tightly'],1,'An MRI magnet stays live even when the scanner is off. Steel becomes a projectile.',3),
  (p_org,array['live','both'],'You need to lift a ceiling tile outside the hoarding. What comes first?',array['A live clinical area permit with infection control sign-off','Ask a nurse if it is quiet','Do it early before the ward is busy'],0,'Any work outside the enclosure needs a live clinical area permit signed by the trust IPC team.',4),
  (p_org,array['live'],'A patient asks you for directions inside the hospital. What do you do?',array['Walk them there through the works area','Point them to a member of hospital staff','Ignore them'],1,'Stay in the works area and send patients to hospital staff.',5);

  insert into public.site_rules (org_id, kind, rules) values
  (p_org,'build',array['Hard hat, hi-vis, boots and gloves at all times past the gate','Sign in and out every time at the gate QR','No work at height, hot work or isolation without a live permit','Report every near miss: it takes under a minute on your phone']),
  (p_org,'live',array['You are working beside patients: stay inside the hoarding and on the agreed route','Keep the hoarding door shut and change tacky mats as you go','No work outside the enclosure without a live clinical area permit','Do not come to site with diarrhoea, vomiting or a fever in the last 48 hours']),
  (p_org,'both',array['The MRI magnet is always on. Nothing ferrous past the Zone 4 line','Every tool is screened and logged in and out','Patients are next door: keep noise and dust inside the enclosure','No hot work, isolation or Zone 4 access without a live permit']);

  insert into public.rams (org_id, ref, title, trade, revision) values
  (p_org,'RAMS-001','General labour and housekeeping','Labourer','A'),
  (p_org,'RAMS-002','Metal stud partitions and boarding','Dryliner','A'),
  (p_org,'RAMS-003','Suspended ceilings in occupied buildings','Ceiling fixer','A'),
  (p_org,'RAMS-004','Containment, cabling and terminations','Electrician','A'),
  (p_org,'RAMS-005','Pipework install and pressure testing','Pipefitter','A'),
  (p_org,'RAMS-006','Ductwork and air handling','HVAC engineer','A'),
  (p_org,'RAMS-007','Erect, alter and dismantle tube and fitting','Scaffolder','A'),
  (p_org,'RAMS-008','Magnet install, ramp-up and shimming','MRI engineer','A'),
  (p_org,'RAMS-009','RF shielding install and testing','RF shielding installer','A'),
  (p_org,'RAMS-010','Supervision and site management','Site manager','A');
end $$;

create or replace function public.create_org(p_name text, p_my_name text, p_my_email text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  if public.uid() is null then raise exception 'not-signed-in'; end if;
  if length(trim(coalesce(p_my_name, ''))) < 2 then raise exception 'name-required'; end if;
  insert into public.orgs (name) values (trim(p_name)) returning id into o;
  insert into public.members (org_id, user_id, name, email, role) values (o, public.uid(), trim(p_my_name), p_my_email, 'admin');
  perform public.seed_defaults(o);
  return o;
end $$;

create or replace function public.create_invite(p_org uuid, p_role text, p_label text default null) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  perform public.require_role(p_org, array['admin']);
  insert into public.invites (org_id, role, label, created_by) values (p_org, p_role, p_label, public.uid()) returning code into c;
  return c;
end $$;

create or replace function public.revoke_invite(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.invites;
begin
  select * into i from public.invites where code = p_code;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(i.org_id, array['admin']);
  delete from public.invites where code = p_code;
end $$;

create or replace function public.accept_invite(p_code text, p_name text, p_email text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare i public.invites;
begin
  if public.uid() is null then raise exception 'not-signed-in'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'name-required'; end if;
  select * into i from public.invites where code = p_code for update;
  if not found or i.used_at is not null or i.expires_at < now() then raise exception 'invite-invalid'; end if;
  if exists (select 1 from public.members where org_id = i.org_id and user_id = public.uid()) then
    raise exception 'already-member';
  end if;
  insert into public.members (org_id, user_id, name, email, role) values (i.org_id, public.uid(), trim(p_name), p_email, i.role);
  update public.invites set used_by = public.uid(), used_at = now() where code = p_code;
  return i.org_id;
end $$;

create or replace function public.set_member_role(p_org uuid, p_user text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role(p_org, array['admin']);
  if p_user = public.uid() and p_role <> 'admin' then raise exception 'cannot-demote-self'; end if;
  if p_role = 'remove' then
    if p_user = public.uid() then raise exception 'cannot-remove-self'; end if;
    delete from public.approvers where org_id = p_org and user_id = p_user;
    delete from public.members where org_id = p_org and user_id = p_user;
  else
    update public.members set role = p_role where org_id = p_org and user_id = p_user;
  end if;
end $$;

create or replace function public.upsert_site(
  p_org uuid, p_id uuid, p_name text, p_short text, p_kind text, p_summary text,
  p_manager text, p_phase text, p_progress int, p_colour text, p_zones text[]
) returns uuid
language plpgsql security definer set search_path = public as $$
declare s uuid := p_id; z text;
begin
  perform public.require_role(p_org, array['admin','manager']);
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'name-required'; end if;
  if s is null then
    insert into public.sites (org_id, name, short_name, kind, summary, manager_name, phase, progress, colour)
    values (p_org, trim(p_name), coalesce(nullif(trim(p_short), ''), trim(p_name)), p_kind, p_summary, p_manager, p_phase, coalesce(p_progress, 0), coalesce(p_colour, '#2B6190'))
    returning id into s;
    perform public.log_event(p_org, s, 'Site set up: ' || trim(p_name));
  else
    update public.sites set name = trim(p_name), short_name = coalesce(nullif(trim(p_short), ''), trim(p_name)), kind = p_kind,
      summary = p_summary, manager_name = p_manager, phase = p_phase, progress = coalesce(p_progress, 0), colour = coalesce(p_colour, colour)
    where id = s and org_id = p_org;
    if not found then raise exception 'not-found'; end if;
  end if;
  if p_zones is not null then
    delete from public.zones where site_id = s and not (name = any(p_zones));
    foreach z in array p_zones loop
      if length(trim(z)) > 0 then
        insert into public.zones (org_id, site_id, name) values (p_org, s, trim(z)) on conflict do nothing;
      end if;
    end loop;
  end if;
  return s;
end $$;

create or replace function public.archive_site(p_site uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role(public.site_org(p_site), array['admin']);
  update public.sites set active = p_active where id = p_site;
end $$;

create or replace function public.reset_gate_token(p_site uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text := public.random_hex(24);
begin
  perform public.require_role(public.site_org(p_site), array['admin','manager']);
  update public.sites set gate_token = t where id = p_site;
  perform public.log_event(public.site_org(p_site), p_site, 'Gate QR code replaced. Old printed codes no longer work');
  return t;
end $$;

create or replace function public.set_approver(p_site uuid, p_role text, p_user text, p_display text, p_email text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site); a uuid;
begin
  perform public.require_role(o, array['admin','manager']);
  if not exists (select 1 from public.members where org_id = o and user_id = p_user) then raise exception 'not-a-member'; end if;
  insert into public.approvers (org_id, site_id, role, user_id, display_name, email)
  values (o, p_site, p_role, p_user, p_display, p_email)
  on conflict (site_id, role, user_id) do update set display_name = excluded.display_name, email = excluded.email
  returning id into a;
  return a;
end $$;

create or replace function public.remove_approver(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select org_id into o from public.approvers where id = p_id;
  if o is null then raise exception 'not-found'; end if;
  perform public.require_role(o, array['admin','manager']);
  delete from public.approvers where id = p_id;
end $$;

-- ===========================================================================
-- Permits to work
-- ===========================================================================
create or replace function public.raise_permit(p_site uuid, p_type uuid, p_zone text, p_description text, p_holder text) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site); s public.sites; t public.permit_types; pid uuid; r text; roles text[]; i int := 0;
begin
  perform public.require_role(o, array['admin','manager','supervisor']);
  select * into s from public.sites where id = p_site;
  select * into t from public.permit_types where id = p_type and org_id = o and active;
  if not found then raise exception 'permit-type-not-found'; end if;
  if length(trim(coalesce(p_description, ''))) < 5 then raise exception 'description-required'; end if;
  if length(trim(coalesce(p_holder, ''))) < 2 then raise exception 'holder-required'; end if;
  roles := array['Site manager'] || t.base_roles || (case when s.kind <> 'build' then t.live_roles else '{}'::text[] end);
  insert into public.permits (org_id, site_id, ref, type_id, zone, description, holder_name, controls_done, raised_by, raised_by_name)
  values (o, p_site, public.next_ref(o, 'PTW'), p_type, p_zone, trim(p_description), trim(p_holder),
          array_fill(false, array[array_length(t.controls, 1)]), public.uid(), public.my_name(o))
  returning id into pid;
  foreach r in array roles loop
    i := i + 1;
    insert into public.permit_approvals (org_id, site_id, permit_id, step, role) values (o, p_site, pid, i, r);
  end loop;
  perform public.log_event(o, p_site, (select ref from public.permits where id = pid) || ' ' || t.label || ' requested for ' || trim(p_holder));
  return pid;
end $$;

-- Who can sign a given step: an assigned approver for that site and role.
-- An organisation admin or manager may also sign the Site manager step.
create or replace function public.can_sign(p_site uuid, p_role text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.approvers a where a.site_id = p_site and a.role = p_role and a.user_id = public.uid()
                 and public.my_role(a.org_id) is not null)
      or (p_role = 'Site manager' and coalesce(public.my_role(public.site_org(p_site)) in ('admin','manager'), false))
$$;

create or replace function public.set_permit_control(p_permit uuid, p_index int, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p public.permits; nxt text;
begin
  select * into p from public.permits where id = p_permit for update;
  if not found then raise exception 'not-found'; end if;
  select role into nxt from public.permit_approvals where permit_id = p_permit and signed_at is null order by step limit 1;
  if not (coalesce(public.my_role(p.org_id) in ('admin','manager','supervisor'), false) or (nxt is not null and public.can_sign(p.site_id, nxt))) then
    raise exception 'not-allowed';
  end if;
  if p.status <> 'pending' then raise exception 'permit-not-pending'; end if;
  if p_index < 1 or p_index > array_length(p.controls_done, 1) then raise exception 'bad-index'; end if;
  update public.permits set controls_done[p_index] = p_done where id = p_permit;
end $$;

create or replace function public.approve_permit(p_permit uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p public.permits; a public.permit_approvals; nm text;
begin
  select * into p from public.permits where id = p_permit for update;
  if not found then raise exception 'not-found'; end if;
  if p.status <> 'pending' then raise exception 'permit-not-pending'; end if;
  select * into a from public.permit_approvals where permit_id = p_permit and signed_at is null order by step limit 1;
  if not found then raise exception 'already-approved'; end if;
  if not public.can_sign(p.site_id, a.role) then raise exception 'not-your-step'; end if;
  if false = any(p.controls_done) then raise exception 'controls-incomplete'; end if;
  nm := coalesce((select display_name from public.approvers where site_id = p.site_id and role = a.role and user_id = public.uid() limit 1), public.my_name(p.org_id));
  update public.permit_approvals set signed_by = public.uid(), signed_by_name = nm, signed_at = now() where id = a.id;
  perform public.log_event(p.org_id, p.site_id, p.ref || ' approved by ' || nm || ' (' || a.role || ')');
end $$;

create or replace function public.reject_permit(p_permit uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare p public.permits; nxt text;
begin
  select * into p from public.permits where id = p_permit for update;
  if not found then raise exception 'not-found'; end if;
  if p.status <> 'pending' then raise exception 'permit-not-pending'; end if;
  select role into nxt from public.permit_approvals where permit_id = p_permit and signed_at is null order by step limit 1;
  if not (coalesce(public.my_role(p.org_id) in ('admin','manager'), false) or (nxt is not null and public.can_sign(p.site_id, nxt))) then
    raise exception 'not-allowed';
  end if;
  update public.permits set status = 'cancelled', closed_at = now(), closed_note = p_note where id = p_permit;
  perform public.log_event(p.org_id, p.site_id, p.ref || ' rejected by ' || coalesce(public.my_name(p.org_id), 'approver') || coalesce(': ' || nullif(trim(p_note), ''), ''));
end $$;

create or replace function public.issue_permit(p_permit uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p public.permits; h int;
begin
  select * into p from public.permits where id = p_permit for update;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(p.org_id, array['admin','manager','supervisor']);
  if p.status <> 'pending' then raise exception 'permit-not-pending'; end if;
  if exists (select 1 from public.permit_approvals where permit_id = p_permit and signed_at is null) then raise exception 'approvals-incomplete'; end if;
  select max_hours into h from public.permit_types where id = p.type_id;
  update public.permits set status = 'live', valid_from = now(), valid_to = now() + make_interval(hours => h) where id = p_permit;
  perform public.log_event(p.org_id, p.site_id, p.ref || ' issued to ' || p.holder_name || ' for ' || h || ' hours');
end $$;

create or replace function public.extend_permit(p_permit uuid, p_hours int) returns void
language plpgsql security definer set search_path = public as $$
declare p public.permits;
begin
  select * into p from public.permits where id = p_permit for update;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(p.org_id, array['admin','manager']);
  if p.status <> 'live' then raise exception 'permit-not-live'; end if;
  if p_hours < 1 or p_hours > 4 then raise exception 'bad-hours'; end if;
  update public.permits set valid_to = greatest(valid_to, now()) + make_interval(hours => p_hours) where id = p_permit;
  perform public.log_event(p.org_id, p.site_id, p.ref || ' extended by ' || p_hours || ' hours');
end $$;

create or replace function public.close_permit(p_permit uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare p public.permits;
begin
  select * into p from public.permits where id = p_permit for update;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(p.org_id, array['admin','manager','supervisor']);
  if p.status <> 'live' then raise exception 'permit-not-live'; end if;
  update public.permits set status = 'closed', closed_at = now(), closed_note = p_note where id = p_permit;
  perform public.log_event(p.org_id, p.site_id, p.ref || ' closed: work complete, area safe');
end $$;

-- ===========================================================================
-- Inspections, incidents, actions, talks
-- ===========================================================================
create or replace function public.submit_inspection(p_site uuid, p_template uuid, p_results jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site); t public.inspection_templates; s public.sites; ref text; r jsonb; fails int := 0; n int := 0; i int := 0;
begin
  perform public.require_role(o, array['admin','manager','supervisor']);
  select * into t from public.inspection_templates where id = p_template and org_id = o;
  if not found then raise exception 'template-not-found'; end if;
  select * into s from public.sites where id = p_site;
  if jsonb_array_length(p_results) <> array_length(t.items, 1) then raise exception 'results-incomplete'; end if;
  for r in select * from jsonb_array_elements(p_results) loop
    i := i + 1;
    if not (r->>'r' in ('pass','fail','na')) then raise exception 'results-incomplete'; end if;
    if r->>'r' = 'fail' and length(trim(coalesce(r->>'note', ''))) < 3 then raise exception 'fail-needs-note'; end if;
  end loop;
  ref := public.next_ref(o, 'INS');
  insert into public.inspections (org_id, site_id, ref, template_id, by_user, by_name, results)
  select o, p_site, ref, p_template, public.uid(), public.my_name(o),
         jsonb_agg(jsonb_build_object('item', t.items[x.ord], 'r', x.v->>'r', 'note', coalesce(x.v->>'note', '')) order by x.ord)
  from jsonb_array_elements(p_results) with ordinality as x(v, ord);
  i := 0;
  for r in select * from jsonb_array_elements(p_results) loop
    i := i + 1;
    if r->>'r' <> 'na' then n := n + 1; end if;
    if r->>'r' = 'fail' then
      fails := fails + 1;
      insert into public.actions (org_id, site_id, ref, title, source_ref, owner_name, due_at)
      values (o, p_site, public.next_ref(o, 'ACT'), t.items[i] || ': ' || trim(r->>'note'), ref, coalesce(s.manager_name, public.my_name(o)),
              date_trunc('day', now()) + interval '1 day 12 hours');
    end if;
  end loop;
  perform public.log_event(o, p_site, t.name || ' completed: ' || (n - fails) || ' of ' || n || ' passed' ||
    case when fails > 0 then ', ' || fails || ' action' || case when fails > 1 then 's' else '' end || ' raised' else '' end);
  return ref;
end $$;

-- Shared by staff reporting and worker reporting from the gate.
create or replace function public._create_incident(p_org uuid, p_site uuid, p_type text, p_description text,
  p_specified boolean, p_over7 boolean, p_by text, p_by_name text) returns text
language plpgsql security definer set search_path = public as $$
declare ref text; riddor boolean := false; reason text; notify text; s public.sites;
begin
  if length(trim(coalesce(p_description, ''))) < 5 then raise exception 'description-required'; end if;
  select * into s from public.sites where id = p_site;
  if p_type = 'Dangerous occurrence' then riddor := true; reason := 'Dangerous occurrence: report to HSE without delay';
  elsif p_type = 'Injury' and coalesce(p_specified, false) then riddor := true; reason := 'Specified injury: report to HSE without delay and within 10 days';
  elsif p_type = 'Injury' and coalesce(p_over7, false) then riddor := true; reason := 'Over-7-day incapacitation: report to HSE within 15 days';
  end if;
  ref := public.next_ref(p_org, 'INC');
  if p_type = 'Infection control breach' then
    notify := 'Trust IPC notified';
    insert into public.notifications (org_id, site_id, to_role, subject, body)
    values (p_org, p_site, 'Trust IPC', ref || ': infection control breach at ' || s.name, trim(p_description));
  elsif p_type = 'MRI safety' then
    notify := 'MR safety expert notified';
    insert into public.notifications (org_id, site_id, to_role, subject, body)
    values (p_org, p_site, 'MR safety expert', ref || ': MRI safety event at ' || s.name, trim(p_description));
  end if;
  if riddor then
    notify := concat_ws('. ', notify, 'Site manager alerted: RIDDOR');
    insert into public.notifications (org_id, site_id, to_role, subject, body)
    values (p_org, p_site, 'Site manager', ref || ': RIDDOR reportable at ' || s.name, reason || E'\n\n' || trim(p_description));
  end if;
  insert into public.incidents (org_id, site_id, ref, type, description, riddor, riddor_reason, notify, status, reported_by, reported_by_name)
  values (p_org, p_site, ref, p_type, trim(p_description), riddor, reason, notify,
          case when p_type = 'Positive observation' then 'Closed' else 'Open' end, p_by, p_by_name);
  if p_type <> 'Positive observation' then
    insert into public.actions (org_id, site_id, ref, title, source_ref, owner_name, due_at)
    values (p_org, p_site, public.next_ref(p_org, 'ACT'), 'Investigate ' || ref || ': ' || left(trim(p_description), 80), ref,
            coalesce(s.manager_name, 'Site manager'),
            case when riddor or p_type = 'Injury' then date_trunc('day', now()) + interval '17 hours' else date_trunc('day', now()) + interval '2 days 17 hours' end);
  end if;
  perform public.log_event(p_org, p_site, ref || ' ' || lower(p_type) || ' reported by ' || p_by_name || coalesce('. ' || notify, ''));
  return ref;
end $$;

create or replace function public.report_incident(p_site uuid, p_type text, p_description text, p_specified boolean default false, p_over7 boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site);
begin
  perform public.require_role(o, array['admin','manager','supervisor']);
  return public._create_incident(o, p_site, p_type, p_description, p_specified, p_over7, public.uid(), public.my_name(o));
end $$;

create or replace function public.set_incident_status(p_incident uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.incidents;
begin
  select * into i from public.incidents where id = p_incident;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(i.org_id, array['admin','manager']);
  update public.incidents set status = p_status where id = p_incident;
  perform public.log_event(i.org_id, i.site_id, i.ref || ' marked ' || lower(p_status));
end $$;

create or replace function public.add_action(p_site uuid, p_title text, p_owner text, p_due timestamptz) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site); ref text;
begin
  perform public.require_role(o, array['admin','manager','supervisor']);
  if length(trim(coalesce(p_title, ''))) < 3 then raise exception 'title-required'; end if;
  ref := public.next_ref(o, 'ACT');
  insert into public.actions (org_id, site_id, ref, title, source_ref, owner_name, due_at)
  values (o, p_site, ref, trim(p_title), 'Manual', coalesce(nullif(trim(p_owner), ''), public.my_name(o)), p_due);
  perform public.log_event(o, p_site, ref || ' raised: ' || trim(p_title));
  return ref;
end $$;

create or replace function public.complete_action(p_action uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.actions;
begin
  select * into a from public.actions where id = p_action for update;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(a.org_id, array['admin','manager','supervisor']);
  if a.status = 'done' then return; end if;
  update public.actions set status = 'done', done_at = now(), done_by_name = public.my_name(a.org_id) where id = p_action;
  perform public.log_event(a.org_id, a.site_id, a.ref || ' done: ' || a.title);
end $$;

create or replace function public.record_briefing(p_site uuid, p_talk uuid, p_workers uuid[]) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site); ref text; att jsonb; t text;
begin
  perform public.require_role(o, array['admin','manager','supervisor']);
  select title into t from public.talks where id = p_talk and org_id = o;
  if t is null then raise exception 'talk-not-found'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('worker_id', w.id, 'name', w.name) order by w.name), '[]') into att
  from public.workers w where w.org_id = o and w.id = any(p_workers);
  if jsonb_array_length(att) = 0 then raise exception 'no-attendees'; end if;
  ref := public.next_ref(o, 'TBT');
  insert into public.briefings (org_id, site_id, ref, talk_id, by_name, attendees) values (o, p_site, ref, p_talk, public.my_name(o), att);
  perform public.log_event(o, p_site, 'Toolbox talk delivered: ' || t || ' (' || jsonb_array_length(att) || ' attended)');
  return ref;
end $$;

-- Staff can sign people in and out from the register (e.g. a forgotten scan-out).
create or replace function public.staff_sign_out(p_attendance uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.attendance; nm text;
begin
  select * into a from public.attendance where id = p_attendance for update;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(a.org_id, array['admin','manager','supervisor']);
  if a.signed_out_at is not null then return; end if;
  update public.attendance set signed_out_at = now() where id = p_attendance;
  select name into nm from public.workers where id = a.worker_id;
  perform public.log_event(a.org_id, a.site_id, nm || ' signed out by ' || public.my_name(a.org_id));
end $$;

create or replace function public.staff_sign_in(p_worker uuid, p_site uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w public.workers; o uuid := public.site_org(p_site);
begin
  perform public.require_role(o, array['admin','manager','supervisor']);
  select * into w from public.workers where id = p_worker and org_id = o;
  if not found then raise exception 'not-found'; end if;
  if w.card_expiry < current_date then raise exception 'card-expired'; end if;
  if not exists (select 1 from public.inductions where worker_id = w.id and site_id = p_site and at > now() - interval '365 days') then
    raise exception 'induction-required';
  end if;
  if exists (select 1 from public.attendance where worker_id = w.id and signed_out_at is null) then raise exception 'already-on-site'; end if;
  insert into public.attendance (org_id, site_id, worker_id) values (o, p_site, w.id);
  perform public.log_event(o, p_site, w.name || ' signed in by ' || public.my_name(o));
end $$;

-- ===========================================================================
-- Gate: public functions for workers, keyed by the site's gate token
-- ===========================================================================
create or replace function public.gate_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.sites; o public.orgs;
begin
  select * into s from public.sites where gate_token = p_token and active;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  select * into o from public.orgs where id = s.org_id;
  return jsonb_build_object(
    'site', jsonb_build_object('name', s.name, 'short_name', s.short_name, 'kind', s.kind, 'manager_name', s.manager_name),
    'org', o.name,
    'rules', coalesce((select rules from public.site_rules where org_id = s.org_id and kind = s.kind), '{}'),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'options', q.options) order by q.sort)
                  from public.induction_questions q where q.org_id = s.org_id and s.kind = any(q.site_kinds)), '[]'),
    'rams', coalesce((select jsonb_agg(jsonb_build_object('ref', r.ref, 'title', r.title, 'trade', r.trade, 'revision', r.revision) order by r.trade)
                  from public.rams r where r.org_id = s.org_id), '[]')
  );
end $$;

-- Check one induction answer so the worker gets feedback as they go. The
-- server still re-checks every answer at sign-in.
create or replace function public.gate_check_answer(p_token text, p_question uuid, p_answer int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.sites; q public.induction_questions;
begin
  select * into s from public.sites where gate_token = p_token and active;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  select * into q from public.induction_questions where id = p_question and org_id = s.org_id;
  if not found then return jsonb_build_object('error', 'not-found'); end if;
  return jsonb_build_object('correct', q.correct = p_answer, 'why', q.why);
end $$;

create or replace function public.gate_sign_in(
  p_token text, p_name text, p_company text, p_trade text, p_mobile text,
  p_card_type text, p_card_no text, p_card_expiry date,
  p_answers jsonb, p_health boolean, p_rams_ref text, p_signature text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.sites; w public.workers; a public.attendance; inducted boolean; q record; card text := regexp_replace(coalesce(p_card_no, ''), '\s', '', 'g');
begin
  select * into s from public.sites where gate_token = p_token and active;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  if array_length(regexp_split_to_array(trim(coalesce(p_name, '')), '\s+'), 1) < 2 then return jsonb_build_object('error', 'name-required'); end if;
  if card !~ '^\d{6,12}$' then return jsonb_build_object('error', 'card-number-invalid'); end if;
  if p_card_expiry is null then return jsonb_build_object('error', 'card-expiry-required'); end if;
  if p_card_expiry < current_date then
    perform public.log_event(s.org_id, s.id, 'Gate refused ' || trim(p_name) || ': CSCS card expired');
    return jsonb_build_object('error', 'card-expired');
  end if;
  if s.kind <> 'build' and not coalesce(p_health, false) then return jsonb_build_object('error', 'health-required'); end if;

  select * into w from public.workers where org_id = s.org_id and card_no = card;
  inducted := found and exists (select 1 from public.inductions where worker_id = w.id and site_id = s.id and at > now() - interval '365 days');

  if not inducted then
    for q in select id, correct from public.induction_questions where org_id = s.org_id and s.kind = any(site_kinds) loop
      if p_answers is null or (p_answers->>(q.id::text)) is null or (p_answers->>(q.id::text))::int <> q.correct then
        return jsonb_build_object('error', 'induction-incomplete');
      end if;
    end loop;
    if not exists (select 1 from public.rams where org_id = s.org_id and ref = p_rams_ref) then return jsonb_build_object('error', 'rams-required'); end if;
    if lower(trim(coalesce(p_signature, ''))) <> lower(trim(p_name)) then return jsonb_build_object('error', 'signature-mismatch'); end if;
  end if;

  if w.id is null then
    insert into public.workers (org_id, name, company, trade, mobile, card_type, card_no, card_expiry)
    values (s.org_id, trim(p_name), trim(p_company), trim(p_trade), nullif(trim(p_mobile), ''), p_card_type, card, p_card_expiry)
    returning * into w;
  else
    update public.workers set name = trim(p_name), company = trim(p_company), trade = trim(p_trade),
      mobile = coalesce(nullif(trim(p_mobile), ''), mobile), card_type = p_card_type, card_expiry = p_card_expiry
    where id = w.id returning * into w;
  end if;

  if not inducted then
    insert into public.inductions (org_id, site_id, worker_id, health_declared, rams_ref, signature)
    values (s.org_id, s.id, w.id, coalesce(p_health, false), p_rams_ref, trim(p_signature));
  end if;

  select * into a from public.attendance where worker_id = w.id and site_id = s.id and signed_out_at is null;
  if not found then
    update public.attendance set signed_out_at = now() where worker_id = w.id and signed_out_at is null;
    insert into public.attendance (org_id, site_id, worker_id) values (s.org_id, s.id, w.id) returning * into a;
    perform public.log_event(s.org_id, s.id, w.name || ' (' || w.company || ') ' || case when inducted then 'signed in' else 'inducted and signed in' end);
  end if;

  return jsonb_build_object('pass_code', a.pass_code, 'signed_in_at', a.signed_in_at, 'name', w.name, 'company', w.company,
    'trade', w.trade, 'site', s.name, 'inducted_before', inducted,
    'card_days_left', p_card_expiry - current_date);
end $$;

-- Lets a returning worker skip the induction they have already done. Reveals
-- only whether this card has a current induction at this site, nothing else.
create or replace function public.gate_check_card(p_token text, p_card_no text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.sites; card text := regexp_replace(coalesce(p_card_no, ''), '\s', '', 'g');
begin
  select * into s from public.sites where gate_token = p_token and active;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  return jsonb_build_object('inducted', exists (
    select 1 from public.workers w join public.inductions i on i.worker_id = w.id
    where w.org_id = s.org_id and w.card_no = card and i.site_id = s.id and i.at > now() - interval '365 days'));
end $$;

create or replace function public.gate_status(p_token text, p_pass text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.sites; a public.attendance; w public.workers;
begin
  select * into s from public.sites where gate_token = p_token;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  select * into a from public.attendance where pass_code = p_pass and site_id = s.id;
  if not found then return jsonb_build_object('error', 'pass-not-found'); end if;
  select * into w from public.workers where id = a.worker_id;
  return jsonb_build_object('on_site', a.signed_out_at is null, 'name', w.name, 'company', w.company, 'trade', w.trade,
    'site', s.name, 'signed_in_at', a.signed_in_at, 'signed_out_at', a.signed_out_at);
end $$;

create or replace function public.gate_sign_out(p_token text, p_pass text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.sites; a public.attendance; nm text;
begin
  select * into s from public.sites where gate_token = p_token;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  select * into a from public.attendance where pass_code = p_pass and site_id = s.id for update;
  if not found then return jsonb_build_object('error', 'pass-not-found'); end if;
  if a.signed_out_at is null then
    update public.attendance set signed_out_at = now() where id = a.id returning * into a;
    select name into nm from public.workers where id = a.worker_id;
    perform public.log_event(s.org_id, s.id, nm || ' signed out');
  end if;
  return jsonb_build_object('signed_out_at', a.signed_out_at);
end $$;

create or replace function public.gate_report(p_token text, p_pass text, p_type text, p_description text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.sites; a public.attendance; nm text;
begin
  select * into s from public.sites where gate_token = p_token and active;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  select * into a from public.attendance where pass_code = p_pass and site_id = s.id and signed_in_at > now() - interval '24 hours';
  if not found then return jsonb_build_object('error', 'pass-not-found'); end if;
  if p_type in ('Injury','Dangerous occurrence') then return jsonb_build_object('error', 'tell-site-manager'); end if;
  select name into nm from public.workers where id = a.worker_id;
  return jsonb_build_object('ref', public._create_incident(s.org_id, s.id, p_type, p_description, false, false, null, nm));
end $$;

-- ===========================================================================
-- Reads: one snapshot of everything the signed-in user may see in an org.
-- SECURITY INVOKER, so row level security decides what is included.
-- ===========================================================================
create or replace function public.my_orgs() returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'role', m.role) order by o.name), '[]')
  from public.orgs o join public.members m on m.org_id = o.id and m.user_id = public.uid()
$$;

create or replace function public.org_snapshot(p_org uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'now', now(),
    'org', (select to_jsonb(o) from public.orgs o where o.id = p_org),
    'me', jsonb_build_object('user_id', public.uid(), 'role', public.my_role(p_org), 'name', public.my_name(p_org),
            'approver_for', coalesce((select jsonb_agg(jsonb_build_object('site_id', site_id, 'role', role)) from public.approvers where org_id = p_org and user_id = public.uid()), '[]')),
    'sites', coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at) from public.sites s where s.org_id = p_org), '[]'),
    'zones', coalesce((select jsonb_agg(to_jsonb(z) order by z.name) from public.zones z where z.org_id = p_org), '[]'),
    'approvers', coalesce((select jsonb_agg(to_jsonb(a)) from public.approvers a where a.org_id = p_org), '[]'),
    'members', coalesce((select jsonb_agg(to_jsonb(m) order by m.name) from public.members m where m.org_id = p_org), '[]'),
    'invites', coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at desc) from public.invites i where i.org_id = p_org and i.used_at is null and i.expires_at > now()), '[]'),
    'permit_types', coalesce((select jsonb_agg(to_jsonb(t) order by t.label) from public.permit_types t where t.org_id = p_org), '[]'),
    'permits', coalesce((select jsonb_agg(to_jsonb(p) order by p.raised_at desc) from public.permits p
                 where p.org_id = p_org and (p.status in ('pending','live') or p.closed_at > now() - interval '7 days')), '[]'),
    'permit_approvals', coalesce((select jsonb_agg(to_jsonb(a) order by a.step) from public.permit_approvals a join public.permits p on p.id = a.permit_id
                 where a.org_id = p_org and (p.status in ('pending','live') or p.closed_at > now() - interval '7 days')), '[]'),
    'workers', coalesce((select jsonb_agg(to_jsonb(w) order by w.name) from public.workers w where w.org_id = p_org), '[]'),
    'inductions', coalesce((select jsonb_agg(jsonb_build_object('worker_id', i.worker_id, 'site_id', i.site_id, 'at', i.at)) from public.inductions i
                 where i.org_id = p_org and i.at > now() - interval '365 days'), '[]'),
    'attendance', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'site_id', a.site_id, 'worker_id', a.worker_id, 'signed_in_at', a.signed_in_at, 'signed_out_at', a.signed_out_at) order by a.signed_in_at desc)
                 from public.attendance a where a.org_id = p_org and (a.signed_out_at is null or a.signed_in_at > now() - interval '8 days')), '[]'),
    'inspection_templates', coalesce((select jsonb_agg(to_jsonb(t) order by t.name) from public.inspection_templates t where t.org_id = p_org and t.active), '[]'),
    'inspections', coalesce((select jsonb_agg(to_jsonb(i) order by i.at desc) from (
                 select distinct on (site_id, template_id) * from public.inspections where org_id = p_org order by site_id, template_id, at desc) i), '[]'),
    'recent_inspections', coalesce((select jsonb_agg(to_jsonb(i) order by i.at desc) from (
                 select * from public.inspections where org_id = p_org and at > now() - interval '30 days' order by at desc limit 100) i), '[]'),
    'incidents', coalesce((select jsonb_agg(to_jsonb(i) order by i.at desc) from public.incidents i
                 where i.org_id = p_org and (i.status <> 'Closed' or i.at > now() - interval '90 days')), '[]'),
    'incident_weeks', coalesce((select jsonb_agg(jsonb_build_object('site_id', site_id, 'week', wk, 'obs', obs, 'inc', inc)) from (
                 select site_id, date_trunc('week', at) wk,
                        count(*) filter (where type in ('Positive observation','Unsafe condition','Near miss')) obs,
                        count(*) filter (where type not in ('Positive observation','Unsafe condition','Near miss')) inc
                 from public.incidents where org_id = p_org and at > date_trunc('week', now()) - interval '11 weeks'
                 group by site_id, wk) x), '[]'),
    'actions', coalesce((select jsonb_agg(to_jsonb(a) order by a.due_at) from public.actions a
                 where a.org_id = p_org and (a.status = 'open' or a.done_at > now() - interval '30 days')), '[]'),
    'talks', coalesce((select jsonb_agg(to_jsonb(t) order by t.title) from public.talks t where t.org_id = p_org), '[]'),
    'briefings', coalesce((select jsonb_agg(to_jsonb(b) order by b.at desc) from public.briefings b
                 where b.org_id = p_org and b.at > now() - interval '60 days'), '[]'),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.at desc, e.id desc) from (
                 select * from public.events where org_id = p_org order by at desc, id desc limit 80) e), '[]')
  )
$$;

-- ===========================================================================
-- Row level security
-- ===========================================================================
do $$
declare t text;
begin
  foreach t in array array['orgs','members','invites','sites','zones','approvers','permit_types','permits','permit_approvals',
    'workers','inductions','attendance','inspection_templates','inspections','incidents','actions','talks','briefings',
    'induction_questions','site_rules','rams','events','counters','notifications'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Reads only. Writes go through the functions above.
grant select on public.orgs, public.members, public.invites, public.sites, public.zones, public.approvers,
  public.permit_types, public.permits, public.permit_approvals, public.workers, public.inductions, public.attendance,
  public.inspection_templates, public.inspections, public.incidents, public.actions, public.talks, public.briefings,
  public.induction_questions, public.site_rules, public.rams, public.events to authenticated;

create policy orgs_read on public.orgs for select using (public.my_role(id) is not null);
create policy members_read on public.members for select using (public.is_staff(org_id) or user_id = public.uid());
create policy invites_read on public.invites for select using (public.my_role(org_id) = 'admin');
create policy sites_read on public.sites for select using (public.can_see_site(id));
create policy zones_read on public.zones for select using (public.can_see_site(site_id));
create policy approvers_read on public.approvers for select using (public.is_staff(org_id) or user_id = public.uid());
create policy permit_types_read on public.permit_types for select using (public.my_role(org_id) is not null);
create policy permits_read on public.permits for select using (public.can_see_site(site_id));
create policy permit_approvals_read on public.permit_approvals for select using (public.can_see_site(site_id));
create policy workers_read on public.workers for select using (public.is_staff(org_id));
create policy inductions_read on public.inductions for select using (public.is_staff(org_id));
create policy attendance_read on public.attendance for select using (public.is_staff(org_id));
create policy templates_read on public.inspection_templates for select using (public.is_staff(org_id));
create policy inspections_read on public.inspections for select using (public.is_staff(org_id));
create policy incidents_read on public.incidents for select using (public.is_staff(org_id));
create policy actions_read on public.actions for select using (public.is_staff(org_id));
create policy talks_read on public.talks for select using (public.is_staff(org_id));
create policy briefings_read on public.briefings for select using (public.is_staff(org_id));
create policy questions_read on public.induction_questions for select using (public.is_staff(org_id));
create policy rules_read on public.site_rules for select using (public.is_staff(org_id));
create policy rams_read on public.rams for select using (public.is_staff(org_id));
create policy events_read on public.events for select using (public.is_staff(org_id));
-- counters and notifications: no client access at all.

-- Function privileges: internal helpers are not callable by clients.
revoke execute on function public.seed_defaults(uuid) from public, anon, authenticated;
revoke execute on function public.next_ref(uuid, text) from public, anon, authenticated;
revoke execute on function public.log_event(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public._create_incident(uuid, uuid, text, text, boolean, boolean, text, text) from public, anon, authenticated;
-- Signed-in functions are not for anon.
do $$
declare f text;
begin
  foreach f in array array['create_org(text,text,text)','create_invite(uuid,text,text)','revoke_invite(text)','accept_invite(text,text,text)',
    'set_member_role(uuid,text,text)','upsert_site(uuid,uuid,text,text,text,text,text,text,int,text,text[])','archive_site(uuid,boolean)',
    'reset_gate_token(uuid)','set_approver(uuid,text,text,text,text)','remove_approver(uuid)','raise_permit(uuid,uuid,text,text,text)',
    'set_permit_control(uuid,int,boolean)','approve_permit(uuid)','reject_permit(uuid,text)','issue_permit(uuid)','extend_permit(uuid,int)',
    'close_permit(uuid,text)','submit_inspection(uuid,uuid,jsonb)','report_incident(uuid,text,text,boolean,boolean)',
    'set_incident_status(uuid,text)','add_action(uuid,text,text,timestamptz)','complete_action(uuid)','record_briefing(uuid,uuid,uuid[])',
    'staff_sign_out(uuid)','staff_sign_in(uuid,uuid)','my_orgs()','org_snapshot(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['gate_info(text)','gate_check_answer(text,uuid,int)','gate_check_card(text,text)','gate_status(text,text)',
    'gate_sign_out(text,text)','gate_report(text,text,text,text)',
    'gate_sign_in(text,text,text,text,text,text,text,date,jsonb,boolean,text,text)'] loop
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
