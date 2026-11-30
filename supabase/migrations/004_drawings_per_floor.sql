-- 004: a drawing per floor.
-- A site has any number of drawings (ground floor, level 02, roof...), each with
-- its own image and proportions. Every marked area belongs to one drawing. The
-- single drawing from 003 becomes the site's first drawing, called Ground floor.
-- Images are left out of the snapshot (they can be megabytes) and fetched once
-- per version with drawing_image().

create table public.site_drawings (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs(id) on delete cascade,
  site_id    uuid not null references public.sites(id) on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 60),
  sort       int not null default 0,
  image      text not null,
  plan_h     numeric not null check (plan_h between 10 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index site_drawings_site_idx on public.site_drawings (site_id, sort);
alter table public.zones add column drawing_id uuid references public.site_drawings(id) on delete set null;

-- Areas are now always placed on a drawing, so the single-drawing functions go.
drop function public.set_site_plan(uuid,int,int,jsonb);
drop function public.set_site_drawing(uuid,text,numeric);

-- Carry 003's drawings across.
insert into public.site_drawings (org_id, site_id, name, sort, image, plan_h)
select org_id, id, 'Ground floor', 0, plan_image, plan_h from public.sites where plan_image is not null;
update public.zones z set drawing_id = d.id from public.site_drawings d where d.site_id = z.site_id and z.w is not null;
update public.sites set plan_image = null;

alter table public.site_drawings enable row level security;
revoke all on public.site_drawings from anon, authenticated;
grant select on public.site_drawings to authenticated;
create policy site_drawings_read on public.site_drawings for select using (public.can_see_site(site_id));

create or replace function public.check_drawing_image(p_image text) returns void
language plpgsql immutable as $$
begin
  if p_image is null then raise exception 'drawing-format'; end if;
  if length(p_image) > 4200000 then raise exception 'drawing-too-large'; end if;
  if not (p_image ~ '^data:image/(png|jpeg|webp|svg\+xml);base64,' or p_image ~ '^https://' or p_image ~ '^/plans/') then
    raise exception 'drawing-format';
  end if;
end $$;

create or replace function public.add_drawing(p_site uuid, p_name text, p_image text, p_h numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site); d uuid;
begin
  perform public.require_role(o, array['admin','manager']);
  perform public.check_drawing_image(p_image);
  if p_h < 10 or p_h > 300 then raise exception 'bad-plan'; end if;
  insert into public.site_drawings (org_id, site_id, name, sort, image, plan_h)
  values (o, p_site, trim(p_name), coalesce((select max(sort) + 1 from public.site_drawings where site_id = p_site), 0), p_image, p_h)
  returning id into d;
  perform public.log_event(o, p_site, 'Drawing added: ' || trim(p_name));
  return d;
end $$;

-- Rename, replace the image, or move up and down. Nulls leave a field as it is.
create or replace function public.update_drawing(p_drawing uuid, p_name text, p_image text, p_h numeric, p_sort int) returns void
language plpgsql security definer set search_path = public as $$
declare d public.site_drawings;
begin
  select * into d from public.site_drawings where id = p_drawing;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(d.org_id, array['admin','manager']);
  if p_image is not null then perform public.check_drawing_image(p_image); end if;
  if p_h is not null and (p_h < 10 or p_h > 300) then raise exception 'bad-plan'; end if;
  update public.site_drawings set
    name = coalesce(nullif(trim(p_name), ''), name), image = coalesce(p_image, image), plan_h = coalesce(p_h, plan_h),
    sort = coalesce(p_sort, sort), updated_at = case when p_image is not null then now() else updated_at end
  where id = p_drawing;
end $$;

-- Remove a floor. Its areas come off the drawing; the zones themselves stay.
create or replace function public.delete_drawing(p_drawing uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d public.site_drawings;
begin
  select * into d from public.site_drawings where id = p_drawing;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(d.org_id, array['admin','manager']);
  update public.zones set drawing_id = null, x = null, y = null, w = null, h = null where drawing_id = p_drawing;
  delete from public.site_drawings where id = p_drawing;
  perform public.log_event(d.org_id, d.site_id, 'Drawing removed: ' || d.name);
end $$;

-- Mark areas on one drawing. Zones are matched by name within the site; an
-- area named after a zone on another floor moves it to this one.
create or replace function public.set_drawing_areas(p_drawing uuid, p_zones jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare d public.site_drawings; z jsonb;
begin
  select * into d from public.site_drawings where id = p_drawing;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(d.org_id, array['admin','manager']);
  for z in select * from jsonb_array_elements(p_zones) loop
    if length(trim(coalesce(z->>'name', ''))) < 2 then raise exception 'name-required'; end if;
    insert into public.zones (org_id, site_id, name, x, y, w, h, kind, drawing_id)
    values (d.org_id, d.site_id, trim(z->>'name'), (z->>'x')::numeric, (z->>'y')::numeric, (z->>'w')::numeric, (z->>'h')::numeric, coalesce(z->>'kind', 'room'), d.id)
    on conflict (site_id, name) do update set x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, kind = excluded.kind, drawing_id = excluded.drawing_id;
  end loop;
end $$;

create or replace function public.drawing_image(p_drawing uuid) returns text
language sql stable security invoker set search_path = public as $$
  select image from public.site_drawings where id = p_drawing
$$;

create or replace function public.clear_zone_area(p_zone uuid) returns void
language plpgsql security definer set search_path = public as $$
declare z public.zones;
begin
  select * into z from public.zones where id = p_zone;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(z.org_id, array['admin','manager']);
  update public.zones set x = null, y = null, w = null, h = null, drawing_id = null where id = p_zone;
end $$;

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
    'zones', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'floor', d.name) order by d.sort nulls last, z.name)
                  from public.zones z left join public.site_drawings d on d.id = z.drawing_id
                  where z.site_id = s.id and z.kind <> 'clinical'), '[]'),
    'rams', coalesce((select jsonb_agg(jsonb_build_object('ref', r.ref, 'title', r.title, 'trade', r.trade, 'revision', r.revision) order by r.trade)
                  from public.rams r where r.org_id = s.org_id), '[]')
  );
end $$;

create or replace function public.org_snapshot(p_org uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'now', now(),
    'org', (select to_jsonb(o) from public.orgs o where o.id = p_org),
    'me', jsonb_build_object('user_id', public.uid(), 'role', public.my_role(p_org), 'name', public.my_name(p_org),
            'approver_for', coalesce((select jsonb_agg(jsonb_build_object('site_id', site_id, 'role', role)) from public.approvers where org_id = p_org and user_id = public.uid()), '[]')),
    'sites', coalesce((select jsonb_agg(to_jsonb(s) - 'plan_image' order by s.created_at) from public.sites s where s.org_id = p_org), '[]'),
    -- Drawings without their image data, which is fetched once per version with drawing_image().
    'drawings', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'site_id', d.site_id, 'name', d.name, 'sort', d.sort, 'plan_h', d.plan_h, 'updated_at', d.updated_at,
                 'image', case when d.image like 'data:%' then null else d.image end) order by d.site_id, d.sort, d.created_at)
                 from public.site_drawings d where d.org_id = p_org), '[]'),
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

do $$
declare f text;
begin
  foreach f in array array['add_drawing(uuid,text,text,numeric)','update_drawing(uuid,text,text,numeric,int)','delete_drawing(uuid)',
    'set_drawing_areas(uuid,jsonb)','drawing_image(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
