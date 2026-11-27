-- 002: site plans.
-- Each site gets a plan: zones carry a position and size on a drawing grid
-- (plan_w by plan_h units) and a kind that decides how they are drawn.
-- Workers say which zone they are working in at the gate, so the plan and the
-- fire roll call show where people are. Incidents can be pinned to a zone.

alter table public.sites add column plan_w int not null default 100, add column plan_h int not null default 60;
alter table public.zones
  add column x numeric, add column y numeric, add column w numeric, add column h numeric,
  add column kind text not null default 'room' check (kind in ('room','clinical','mri','plant','external','route'));
alter table public.attendance add column zone_id uuid references public.zones(id) on delete set null;
alter table public.incidents add column zone text;

-- Lay out a site's plan. Zones are matched by name; new names are added.
create or replace function public.set_site_plan(p_site uuid, p_w int, p_h int, p_zones jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site); z jsonb;
begin
  perform public.require_role(o, array['admin','manager']);
  if p_w < 10 or p_h < 10 then raise exception 'bad-plan'; end if;
  update public.sites set plan_w = p_w, plan_h = p_h where id = p_site;
  for z in select * from jsonb_array_elements(p_zones) loop
    insert into public.zones (org_id, site_id, name, x, y, w, h, kind)
    values (o, p_site, trim(z->>'name'), (z->>'x')::numeric, (z->>'y')::numeric, (z->>'w')::numeric, (z->>'h')::numeric, coalesce(z->>'kind', 'room'))
    on conflict (site_id, name) do update set x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, kind = excluded.kind;
  end loop;
end $$;

-- Staff move someone to another zone (or record where they are).
create or replace function public.set_worker_zone(p_attendance uuid, p_zone uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.attendance;
begin
  select * into a from public.attendance where id = p_attendance;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(a.org_id, array['admin','manager','supervisor']);
  if p_zone is not null and not exists (select 1 from public.zones where id = p_zone and site_id = a.site_id) then raise exception 'not-found'; end if;
  update public.attendance set zone_id = p_zone where id = p_attendance;
end $$;

drop function public.gate_sign_in(text,text,text,text,text,text,text,date,jsonb,boolean,text,text);
drop function public.report_incident(uuid,text,text,boolean,boolean);
drop function public.gate_report(text,text,text,text);
drop function public._create_incident(uuid,uuid,text,text,boolean,boolean,text,text);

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
    'zones', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name) order by z.name)
                  from public.zones z where z.site_id = s.id and z.kind <> 'clinical'), '[]'),
    'rams', coalesce((select jsonb_agg(jsonb_build_object('ref', r.ref, 'title', r.title, 'trade', r.trade, 'revision', r.revision) order by r.trade)
                  from public.rams r where r.org_id = s.org_id), '[]')
  );
end $$;

create or replace function public.gate_sign_in(
  p_token text, p_name text, p_company text, p_trade text, p_mobile text,
  p_card_type text, p_card_no text, p_card_expiry date,
  p_answers jsonb, p_health boolean, p_rams_ref text, p_signature text,
  p_zone uuid default null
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

  if p_zone is not null and not exists (select 1 from public.zones where id = p_zone and site_id = s.id) then
    return jsonb_build_object('error', 'zone-not-found');
  end if;
  select * into a from public.attendance where worker_id = w.id and site_id = s.id and signed_out_at is null;
  if found then
    if p_zone is not null then update public.attendance set zone_id = p_zone where id = a.id returning * into a; end if;
  else
    update public.attendance set signed_out_at = now() where worker_id = w.id and signed_out_at is null;
    insert into public.attendance (org_id, site_id, worker_id, zone_id) values (s.org_id, s.id, w.id, p_zone) returning * into a;
    perform public.log_event(s.org_id, s.id, w.name || ' (' || w.company || ') ' || case when inducted then 'signed in' else 'inducted and signed in' end);
  end if;

  return jsonb_build_object('pass_code', a.pass_code, 'signed_in_at', a.signed_in_at, 'name', w.name, 'company', w.company,
    'trade', w.trade, 'site', s.name, 'inducted_before', inducted,
    'card_days_left', p_card_expiry - current_date);
end $$;

create or replace function public._create_incident(p_org uuid, p_site uuid, p_type text, p_description text,
  p_specified boolean, p_over7 boolean, p_by text, p_by_name text, p_zone text default null) returns text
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
  insert into public.incidents (org_id, site_id, ref, type, description, riddor, riddor_reason, notify, status, reported_by, reported_by_name, zone)
  values (p_org, p_site, ref, p_type, trim(p_description), riddor, reason, notify,
          case when p_type = 'Positive observation' then 'Closed' else 'Open' end, p_by, p_by_name, nullif(trim(p_zone), ''));
  if p_type <> 'Positive observation' then
    insert into public.actions (org_id, site_id, ref, title, source_ref, owner_name, due_at)
    values (p_org, p_site, public.next_ref(p_org, 'ACT'), 'Investigate ' || ref || ': ' || left(trim(p_description), 80), ref,
            coalesce(s.manager_name, 'Site manager'),
            case when riddor or p_type = 'Injury' then date_trunc('day', now()) + interval '17 hours' else date_trunc('day', now()) + interval '2 days 17 hours' end);
  end if;
  perform public.log_event(p_org, p_site, ref || ' ' || lower(p_type) || ' reported by ' || p_by_name || coalesce('. ' || notify, ''));
  return ref;
end $$;

create or replace function public.report_incident(p_site uuid, p_type text, p_description text, p_specified boolean default false, p_over7 boolean default false, p_zone text default null) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site);
begin
  perform public.require_role(o, array['admin','manager','supervisor']);
  return public._create_incident(o, p_site, p_type, p_description, p_specified, p_over7, public.uid(), public.my_name(o), p_zone);
end $$;

create or replace function public.gate_report(p_token text, p_pass text, p_type text, p_description text, p_zone text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.sites; a public.attendance; nm text;
begin
  select * into s from public.sites where gate_token = p_token and active;
  if not found then return jsonb_build_object('error', 'gate-not-found'); end if;
  select * into a from public.attendance where pass_code = p_pass and site_id = s.id and signed_in_at > now() - interval '24 hours';
  if not found then return jsonb_build_object('error', 'pass-not-found'); end if;
  if p_type in ('Injury','Dangerous occurrence') then return jsonb_build_object('error', 'tell-site-manager'); end if;
  select name into nm from public.workers where id = a.worker_id;
  return jsonb_build_object('ref', public._create_incident(s.org_id, s.id, p_type, p_description, false, false, null, nm, p_zone));
end $$;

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
    'attendance', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'site_id', a.site_id, 'worker_id', a.worker_id, 'signed_in_at', a.signed_in_at, 'signed_out_at', a.signed_out_at, 'zone_id', a.zone_id) order by a.signed_in_at desc)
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

revoke execute on function public._create_incident(uuid,uuid,text,text,boolean,boolean,text,text,text) from public, anon, authenticated;
revoke execute on function public.set_site_plan(uuid,int,int,jsonb) from public, anon;
grant execute on function public.set_site_plan(uuid,int,int,jsonb) to authenticated;
revoke execute on function public.set_worker_zone(uuid,uuid) from public, anon;
grant execute on function public.set_worker_zone(uuid,uuid) to authenticated;
revoke execute on function public.report_incident(uuid,text,text,boolean,boolean,text) from public, anon;
grant execute on function public.report_incident(uuid,text,text,boolean,boolean,text) to authenticated;
grant execute on function public.gate_sign_in(text,text,text,text,text,text,text,date,jsonb,boolean,text,text,uuid) to anon, authenticated;
grant execute on function public.gate_report(text,text,text,text,text) to anon, authenticated;
