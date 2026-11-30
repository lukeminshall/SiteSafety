-- 005: drawings in file storage.
-- Drawing files live in the private Supabase Storage bucket "drawings", not in
-- the database. Each drawing keeps the page image shown in the app and, when it
-- came from a PDF, the original file:
--     <org id>/<site id>/<drawing id>/page-<n>.<ext>
--     <org id>/<site id>/<drawing id>/original-<n>.pdf
-- Storage rules follow the database: anyone who can see the site can view its
-- drawings; admins and managers of the organisation upload and delete them.
-- Inline images from 003 and 004 still display (drawing_image) until replaced.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('drawings', 'drawings', false, 52428800, array['image/png','image/jpeg','image/webp','image/svg+xml','application/pdf'])
on conflict (id) do nothing;

alter table public.site_drawings alter column image drop not null;
alter table public.site_drawings add column image_path text, add column source_path text, add column source_name text;
alter table public.site_drawings add constraint site_drawings_has_image check (image is not null or image_path is not null);

-- Text to uuid, or null when it is not one, so a malformed path is simply refused.
create or replace function public.try_uuid(p text) returns uuid
language plpgsql immutable as $$
begin return p::uuid; exception when others then return null; end $$;

-- Storage rules for the drawings bucket.
create policy drawings_files_read on storage.objects for select to authenticated
  using (bucket_id = 'drawings' and public.can_see_site(public.try_uuid((storage.foldername(name))[2])));
create policy drawings_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'drawings'
    and coalesce(public.my_role(public.try_uuid((storage.foldername(name))[1])) in ('admin','manager'), false)
    and public.site_org(public.try_uuid((storage.foldername(name))[2])) = public.try_uuid((storage.foldername(name))[1])
    and name !~ '\.\.');
create policy drawings_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'drawings' and coalesce(public.my_role(public.try_uuid((storage.foldername(name))[1])) in ('admin','manager'), false));

-- A file path is only accepted under this drawing's own folder.
create or replace function public.check_drawing_path(p_org uuid, p_site uuid, p_drawing uuid, p_path text) returns void
language plpgsql immutable as $$
begin
  if p_path is null then return; end if;
  if p_path !~ ('^' || p_org || '/' || p_site || '/' || p_drawing || '/[A-Za-z0-9._-]+$') or p_path ~ '\.\.' then
    raise exception 'drawing-path';
  end if;
end $$;

drop function public.add_drawing(uuid,text,text,numeric);

-- The app makes the drawing id, uploads the files under it, then records it here.
create or replace function public.add_drawing(p_id uuid, p_site uuid, p_name text, p_image_path text, p_source_path text, p_source_name text, p_h numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid := public.site_org(p_site);
begin
  perform public.require_role(o, array['admin','manager']);
  if p_image_path is null then raise exception 'drawing-format'; end if;
  perform public.check_drawing_path(o, p_site, p_id, p_image_path);
  perform public.check_drawing_path(o, p_site, p_id, p_source_path);
  if p_h < 10 or p_h > 300 then raise exception 'bad-plan'; end if;
  insert into public.site_drawings (id, org_id, site_id, name, sort, image_path, source_path, source_name, plan_h)
  values (p_id, o, p_site, trim(p_name), coalesce((select max(sort) + 1 from public.site_drawings where site_id = p_site), 0),
          p_image_path, p_source_path, nullif(trim(coalesce(p_source_name, '')), ''), p_h);
  perform public.log_event(o, p_site, 'Drawing added: ' || trim(p_name));
  return p_id;
end $$;

-- Swap in a new page image (and original). Returns the old paths so the app can
-- delete the old files.
create or replace function public.set_drawing_file(p_drawing uuid, p_image_path text, p_source_path text, p_source_name text, p_h numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.site_drawings;
begin
  select * into d from public.site_drawings where id = p_drawing;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(d.org_id, array['admin','manager']);
  if p_image_path is null then raise exception 'drawing-format'; end if;
  perform public.check_drawing_path(d.org_id, d.site_id, d.id, p_image_path);
  perform public.check_drawing_path(d.org_id, d.site_id, d.id, p_source_path);
  if p_h < 10 or p_h > 300 then raise exception 'bad-plan'; end if;
  update public.site_drawings set image = null, image_path = p_image_path, source_path = p_source_path,
    source_name = nullif(trim(coalesce(p_source_name, '')), ''), plan_h = p_h, updated_at = now() where id = p_drawing;
  perform public.log_event(d.org_id, d.site_id, 'Drawing replaced: ' || d.name);
  return jsonb_build_object('image_path', d.image_path, 'source_path', d.source_path);
end $$;

-- Removing a floor returns its file paths so the app can delete the files too.
drop function public.delete_drawing(uuid);
create or replace function public.delete_drawing(p_drawing uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.site_drawings;
begin
  select * into d from public.site_drawings where id = p_drawing;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(d.org_id, array['admin','manager']);
  update public.zones set drawing_id = null, x = null, y = null, w = null, h = null where drawing_id = p_drawing;
  delete from public.site_drawings where id = p_drawing;
  perform public.log_event(d.org_id, d.site_id, 'Drawing removed: ' || d.name);
  return jsonb_build_object('image_path', d.image_path, 'source_path', d.source_path);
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
                 'image_path', d.image_path, 'source_path', d.source_path, 'source_name', d.source_name,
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
  foreach f in array array['add_drawing(uuid,uuid,text,text,text,text,numeric)','set_drawing_file(uuid,text,text,text,numeric)','delete_drawing(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
