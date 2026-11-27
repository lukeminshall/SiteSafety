-- Demo data: a fictional principal contractor with three healthcare sites.
-- Loaded only by the in-browser demo and the tests, never by a real project.
-- Times are relative to now() so the demo always looks like a working day.
create or replace function public.seed_demo(p_org uuid, p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare
  ldc uuid; ngh uuid; rcc uuid; w record; d int; h numeric; wid uuid; pt record; pid uuid;
  today timestamptz := date_trunc('day', now());
begin
  ldc := public.upsert_site_raw(p_org, 'Leeds Diagnostic Centre', 'Leeds', 'build',
    'Two-storey modular imaging centre: MRI, CT and X-ray. Principal contractor under CDM 2015.',
    'Dan Whitaker', 'Superstructure and M&E first fix', 46, '#2B6190',
    array['Ground floor MRI suite','Ground floor CT','First floor plant','Roof plant deck','Main switch room','External works']);
  ngh := public.upsert_site_raw(p_org, 'Northgate General: Ward 7 refurbishment', 'Northgate', 'live',
    'Full ward refurbishment beside occupied wards. Sealed hoarding, negative pressure and a fixed debris route.',
    'Priya Shah', 'Partitions and second fix', 62, '#2C774B',
    array['Ward 7 enclosure','Ward 6 corridor ceiling void','Plant room B','Debris route and lift 3']);
  rcc := public.upsert_site_raw(p_org, 'Riverside Clinic: MRI replacement', 'Riverside', 'both',
    'Magnet swap and RF cage rebuild inside a working outpatient clinic. Patients in the next room all day.',
    'Tom Ellery', 'Magnet delivery and ramp-up week', 78, '#9C6206',
    array['MRI scan room','Control room','Equipment room','Delivery route and car park']);

  -- Site plans, on a 100 by 60 drawing grid
  perform public.demo_plan(ldc, '[
    {"name":"Ground floor MRI suite","x":3,"y":4,"w":30,"h":28,"kind":"mri"},
    {"name":"Ground floor CT","x":33,"y":4,"w":21,"h":28,"kind":"room"},
    {"name":"Main switch room","x":54,"y":4,"w":15,"h":12,"kind":"plant"},
    {"name":"First floor plant","x":54,"y":16,"w":15,"h":16,"kind":"plant"},
    {"name":"Roof plant deck","x":72,"y":4,"w":25,"h":28,"kind":"plant"},
    {"name":"External works","x":3,"y":37,"w":94,"h":19,"kind":"external"}]');
  perform public.demo_plan(ngh, '[
    {"name":"Ward 7 enclosure","x":3,"y":4,"w":58,"h":30,"kind":"room"},
    {"name":"Ward 6 corridor ceiling void","x":3,"y":36,"w":58,"h":7,"kind":"route"},
    {"name":"Ward 6 (occupied)","x":3,"y":45,"w":58,"h":11,"kind":"clinical"},
    {"name":"Plant room B","x":65,"y":4,"w":32,"h":16,"kind":"plant"},
    {"name":"Debris route and lift 3","x":65,"y":24,"w":32,"h":32,"kind":"route"}]');
  perform public.demo_plan(rcc, '[
    {"name":"Waiting area (occupied)","x":3,"y":4,"w":28,"h":32,"kind":"clinical"},
    {"name":"MRI scan room","x":33,"y":4,"w":32,"h":32,"kind":"mri"},
    {"name":"Control room","x":67,"y":4,"w":30,"h":15,"kind":"room"},
    {"name":"Equipment room","x":67,"y":21,"w":30,"h":15,"kind":"plant"},
    {"name":"Delivery route and car park","x":3,"y":40,"w":94,"h":16,"kind":"external"}]');

  -- The demo user signs every role on every site, so the whole chain can be tried.
  insert into public.approvers (org_id, site_id, role, user_id, display_name)
  select p_org, s, r, p_user, n from (values
    (ldc,'Site manager','Dan Whitaker'),(ngh,'Site manager','Priya Shah'),(rcc,'Site manager','Tom Ellery'),
    (ngh,'Trust IPC','Claire Dunn, IPC nurse'),(rcc,'Trust IPC','Claire Dunn, IPC nurse'),
    (ngh,'Trust estates','Mark Oduya, estates AE'),(rcc,'Trust estates','Mark Oduya, estates AE'),
    (ngh,'AP (MGPS)','Gary Fenwick, AP (MGPS)'),
    (ldc,'MR safety expert','Dr Ravi Patel, MRSE'),(rcc,'MR safety expert','Dr Ravi Patel, MRSE')) v(s, r, n);

  -- Workers: site, name, company, trade, card, expiry offset (days), on site now, hours per day for the last 6 days
  for w in select * from (values
    (ldc,'Dan Whitaker','Calder Build','Site manager','Black: Manager',540,true,array[10,10,10,10,9,0],'Ground floor CT'),
    (ldc,'Kieran Booth','Pennine Scaffolding','Scaffolder','Blue: Skilled',86,true,array[9,9,9,9,8,5],'Roof plant deck'),
    (ldc,'Marek Nowak','Apex Dryline','Dryliner','Blue: Skilled',6,true,array[10,10,11,10,10,6],'Ground floor MRI suite'),
    (ldc,'Lewis Hart','Harrow Electrical','Electrician','Gold: Supervisor',258,true,array[11,12,12,11,12,6],'Main switch room'),
    (ldc,'Sam Okafor','Northern M&E','Pipefitter','Blue: Skilled',17,true,array[9,9,8,9,9,0],'First floor plant'),
    (ldc,'Joe Fielding','Calder Build','Labourer','Green: Labourer',-7,false,array[8,8,8,8,8,0],'External works'),
    (ngh,'Priya Shah','Calder Build','Site manager','Black: Manager',790,true,array[10,10,10,10,9,0],'Ward 7 enclosure'),
    (ngh,'Gemma Lyons','Apex Dryline','Ceiling fixer','Blue: Skilled',183,true,array[9,9,9,9,9,0],'Ward 7 enclosure'),
    (ngh,'Adrian Popescu','Harrow Electrical','Electrician','Blue: Skilled',318,true,array[9,10,9,9,9,0],'Ward 6 corridor ceiling void'),
    (ngh,'Ruth Kemp','CleanRoute Services','Labourer','Green: Labourer',225,true,array[7,7,7,7,7,0],'Debris route and lift 3'),
    (rcc,'Tom Ellery','Calder Build','Site manager','Black: Manager',661,true,array[11,11,12,11,11,0],'Control room'),
    (rcc,'Callum Reid','MagTech Install Services','MRI engineer','Gold: Supervisor',130,true,array[12,13,12,12,11,8],'MRI scan room'),
    (rcc,'Hannah Moss','Shieldwell RF','RF shielding installer','Blue: Skilled',52,true,array[10,10,10,10,10,0],'MRI scan room'),
    (rcc,'Owen Price','Northern M&E','HVAC engineer','Blue: Skilled',25,false,array[9,9,9,9,0,0],'Equipment room')
  ) v(site, name, company, trade, card, exp, onsite, hrs, zone) loop
    insert into public.workers (org_id, name, company, trade, card_type, card_no, card_expiry, mobile)
    values (p_org, w.name, w.company, w.trade, w.card, (10000000 + floor(random() * 89999999))::bigint::text, current_date + w.exp, null)
    returning id into wid;
    insert into public.inductions (org_id, site_id, worker_id, at, health_declared, rams_ref, signature)
    values (p_org, w.site, wid, now() - interval '40 days', w.site <> ldc,
            coalesce((select ref from public.rams where org_id = p_org and trade = w.trade limit 1), 'RAMS-001'), w.name);
    for d in 1..6 loop
      h := w.hrs[d];
      if h > 0 then
        insert into public.attendance (org_id, site_id, worker_id, signed_in_at, signed_out_at)
        values (p_org, w.site, wid, today - make_interval(days => 7 - d) + interval '7 hours',
                today - make_interval(days => 7 - d) + interval '7 hours' + make_interval(mins => (h * 60)::int));
      end if;
    end loop;
    if w.onsite then
      insert into public.attendance (org_id, site_id, worker_id, signed_in_at, zone_id)
      values (p_org, w.site, wid, now() - interval '90 minutes' - make_interval(mins => (random() * 240)::int),
              (select id from public.zones where site_id = w.site and name = w.zone));
    end if;
  end loop;

  -- Permits
  perform public.demo_permit(p_org, rcc, 'hot', 'MRI scan room', 'Brazing RF cage seams on the north wall', 'Hannah Moss', 'live', 99, 3);
  perform public.demo_permit(p_org, ldc, 'height', 'Roof plant deck', 'Cladding fixings from the MEWP on the east elevation', 'Kieran Booth', 'live', 99, 0);
  perform public.demo_permit(p_org, ngh, 'clinical', 'Ward 6 corridor ceiling void', 'Pull new data cabling through the corridor void outside the hoarding', 'Adrian Popescu', 'pending', 1, 5);
  perform public.demo_permit(p_org, ldc, 'elec', 'Main switch room', 'Isolate DB-2 to connect the new sub-main', 'Lewis Hart', 'pending', 0, 2);
  perform public.demo_permit(p_org, rcc, 'mri', 'MRI scan room', 'Shim and cold-head checks after ramp-up', 'Callum Reid', 'pending', 1, 4);
  perform public.demo_permit(p_org, ngh, 'height', 'Ward 7 enclosure', 'Ceiling grid from podium steps, bays 3 to 6', 'Gemma Lyons', 'live', 99, 8);
  perform public.demo_permit(p_org, ngh, 'medgas', 'Plant room B', 'Oxygen isolation to Ward 7 for new terminal units', 'Gemma Lyons', 'closed', 99, 0);
  -- The working-at-height permit at Leeds runs out soon, to show the expiry warning.
  update public.permits set valid_to = now() + interval '36 minutes' where org_id = p_org and site_id = ldc and status = 'live';

  -- Inspections (some overdue, some due today, some fine)
  perform public.demo_inspection(p_org, ldc, 'scaffold', 'Dan Whitaker', 8, array[5]);
  perform public.demo_inspection(p_org, ldc, 'weekly', 'Dan Whitaker', 5, array[4]);
  perform public.demo_inspection(p_org, ngh, 'weekly', 'Priya Shah', 6, '{}');
  perform public.demo_inspection(p_org, ngh, 'icra', 'Priya Shah', 1, array[2]);
  perform public.demo_inspection(p_org, ngh, 'fire', 'Priya Shah', 0, '{}');
  perform public.demo_inspection(p_org, rcc, 'weekly', 'Tom Ellery', 9, array[6]);
  perform public.demo_inspection(p_org, rcc, 'icra', 'Tom Ellery', 0, '{}');
  perform public.demo_inspection(p_org, rcc, 'fire', 'Tom Ellery', 1, '{}');
  perform public.demo_inspection(p_org, rcc, 'mri', 'Tom Ellery', 1, '{}');

  -- Incidents and observations across the last 12 weeks
  perform public.demo_incident(p_org, rcc, 'MRI safety', 'Steel tape measure found in a tool bag at the Zone 4 line during screening. Stopped at the detector, not taken in.', 'Callum Reid', 1, 'Investigating', 'MR safety expert notified');
  perform public.demo_incident(p_org, ngh, 'Infection control breach', 'Hoarding door left propped open for about 10 minutes while a trolley came through. Negative pressure dropped to 1 Pa.', 'Ruth Kemp', 3, 'Closed', 'Trust IPC notified');
  perform public.demo_incident(p_org, ldc, 'Near miss', 'Unsecured fitting dropped from the first floor edge into the exclusion zone. Nobody below.', 'Kieran Booth', 4, 'Closed', null);
  perform public.demo_incident(p_org, ldc, 'Injury', 'Cut to the left hand from a board edge. First aid given, returned to work.', 'Marek Nowak', 9, 'Closed', null);
  perform public.demo_incident(p_org, ngh, 'Unsafe condition', 'Trailing lead across the debris route by lift 3.', 'Priya Shah', 12, 'Closed', null);
  perform public.demo_incident(p_org, rcc, 'Positive observation', 'Shieldwell team reconciled the tool register without prompting and found a missing driver before entry.', 'Tom Ellery', 2, 'Closed', null);
  perform public.demo_incident(p_org, ldc, 'Positive observation', 'Harrow Electrical set up a clear exclusion zone and signage before lifting the switchboard.', 'Dan Whitaker', 6, 'Closed', null);
  update public.incidents set zone = 'MRI scan room' where org_id = p_org and site_id = rcc and type = 'MRI safety';
  update public.incidents set zone = 'Ward 7 enclosure' where org_id = p_org and site_id = ngh and type = 'Infection control breach';
  for d in 14..80 by 3 loop
    perform public.demo_incident(p_org, (array[ldc, ngh, rcc])[1 + d % 3],
      (array['Positive observation','Positive observation','Unsafe condition','Positive observation','Near miss'])[1 + d % 5],
      'Earlier report kept for the trend chart.', 'Site team', d, 'Closed', null);
  end loop;

  -- Actions
  insert into public.actions (org_id, site_id, ref, title, source_ref, owner_name, due_at, status, done_at) values
  (p_org, rcc, public.next_ref(p_org,'ACT'), 'Brief all trades on tool screening at the Zone 4 line', 'INC', 'Tom Ellery', today + interval '17 hours', 'open', null),
  (p_org, ngh, public.next_ref(p_org,'ACT'), 'Fit an auto-closer and alarm to the hoarding door', 'INC', 'Priya Shah', today - interval '7 hours', 'open', null),
  (p_org, ldc, public.next_ref(p_org,'ACT'), 'Edge protection mesh to first floor slab edge', 'INC', 'Kieran Booth', today - interval '31 hours', 'done', now() - interval '1 day'),
  (p_org, ldc, public.next_ref(p_org,'ACT'), 'Clear boards blocking the stair core', 'INS', 'Marek Nowak', today + interval '36 hours', 'open', null),
  (p_org, rcc, public.next_ref(p_org,'ACT'), 'Replace out-of-date first aid kit in the control room', 'INS', 'Tom Ellery', today - interval '4 days' + interval '17 hours', 'open', null),
  (p_org, ngh, public.next_ref(p_org,'ACT'), 'Recalibrate the pressure gauge on the Ward 7 hoarding', 'INS', 'Priya Shah', today + interval '2 days 12 hours', 'open', null);

  -- Toolbox talks
  insert into public.briefings (org_id, site_id, ref, talk_id, by_name, at, attendees)
  select p_org, b.site, public.next_ref(p_org, 'TBT'), (select id from public.talks where org_id = p_org and key = b.talk), b.by, today - make_interval(days => b.ago) + interval '7 hours 30 minutes',
         (select jsonb_agg(jsonb_build_object('worker_id', id, 'name', name)) from public.workers where org_id = p_org and name = any(b.names))
  from (values
    (rcc, 'hot', 'Tom Ellery', 7, array['Hannah Moss','Callum Reid']),
    (ldc, 'manual', 'Dan Whitaker', 3, array['Kieran Booth','Marek Nowak','Lewis Hart','Sam Okafor','Joe Fielding']),
    (ngh, 'ipc', 'Priya Shah', 2, array['Gemma Lyons','Adrian Popescu','Ruth Kemp']),
    (rcc, 'magnet', 'Tom Ellery', 1, array['Callum Reid','Hannah Moss','Owen Price'])) b(site, talk, by, ago, names);

  delete from public.events where org_id = p_org;
  -- The feed reads as the last few hours, whatever time the demo is opened.
  insert into public.events (org_id, site_id, at, text) values
  (p_org, ldc, now() - interval '5 hours', 'Working at height permit issued to Kieran Booth'),
  (p_org, rcc, now() - interval '4 hours 50 minutes', 'Infection control hoarding check completed: 6 of 6 passed'),
  (p_org, ngh, now() - interval '4 hours 40 minutes', 'Fire safety check completed: 4 of 4 passed'),
  (p_org, ngh, now() - interval '4 hours 15 minutes', 'Working at height permit issued to Gemma Lyons'),
  (p_org, rcc, now() - interval '2 hours', 'Hot work permit issued to Hannah Moss'),
  (p_org, ngh, now() - interval '40 minutes', 'Live clinical area access approved by Priya Shah. Waiting for Trust IPC'),
  (p_org, rcc, now() - interval '12 minutes', 'MRI zone screening log: 6 people and 41 tools checked in');
end $$;

create or replace function public.demo_plan(p_site uuid, p_zones jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare z jsonb; o uuid := public.site_org(p_site);
begin
  for z in select * from jsonb_array_elements(p_zones) loop
    insert into public.zones (org_id, site_id, name, x, y, w, h, kind)
    values (o, p_site, z->>'name', (z->>'x')::numeric, (z->>'y')::numeric, (z->>'w')::numeric, (z->>'h')::numeric, z->>'kind')
    on conflict (site_id, name) do update set x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, kind = excluded.kind;
  end loop;
end $$;

create or replace function public.upsert_site_raw(p_org uuid, p_name text, p_short text, p_kind text, p_summary text,
  p_manager text, p_phase text, p_progress int, p_colour text, p_zones text[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  insert into public.sites (org_id, name, short_name, kind, summary, manager_name, phase, progress, colour)
  values (p_org, p_name, p_short, p_kind, p_summary, p_manager, p_phase, p_progress, p_colour) returning id into s;
  insert into public.zones (org_id, site_id, name) select p_org, s, unnest(p_zones);
  return s;
end $$;

create or replace function public.demo_permit(p_org uuid, p_site uuid, p_key text, p_zone text, p_desc text, p_holder text,
  p_status text, p_signed int, p_hours_left int) returns void
language plpgsql security definer set search_path = public as $$
declare t public.permit_types; s public.sites; roles text[]; pid uuid; i int := 0; r text; n int;
begin
  select * into t from public.permit_types where org_id = p_org and key = p_key;
  select * into s from public.sites where id = p_site;
  roles := array['Site manager'] || t.base_roles || (case when s.kind <> 'build' then t.live_roles else '{}'::text[] end);
  n := array_length(t.controls, 1);
  insert into public.permits (org_id, site_id, ref, type_id, zone, description, holder_name, status, controls_done, valid_from, valid_to, raised_by_name, raised_at, closed_at, closed_note)
  values (p_org, p_site, public.next_ref(p_org, 'PTW'), t.id, p_zone, p_desc, p_holder, p_status,
          case when p_status = 'pending' and p_signed = 0 then (select array_agg(g <= 2) from generate_series(1, n) g) else array_fill(true, array[n]) end,
          case when p_status = 'pending' then null when p_status = 'closed' then now() - interval '1 day 2 hours' else now() - interval '2 hours' end,
          case when p_status = 'pending' then null when p_status = 'closed' then now() - interval '22 hours' else now() + make_interval(hours => p_hours_left) end,
          s.manager_name, now() - interval '3 hours',
          case when p_status = 'closed' then now() - interval '22 hours' end,
          case when p_status = 'closed' then 'Work complete, area safe' end)
  returning id into pid;
  foreach r in array roles loop
    i := i + 1;
    insert into public.permit_approvals (org_id, site_id, permit_id, step, role, signed_by_name, signed_at)
    values (p_org, p_site, pid, i, r,
            case when i <= p_signed then coalesce((select display_name from public.approvers where site_id = p_site and role = r limit 1), s.manager_name) end,
            case when i <= p_signed then now() - interval '150 minutes' + make_interval(mins => i * 10) end);
  end loop;
end $$;

create or replace function public.demo_inspection(p_org uuid, p_site uuid, p_key text, p_by text, p_days_ago int, p_fails int[]) returns void
language plpgsql security definer set search_path = public as $$
declare t public.inspection_templates;
begin
  select * into t from public.inspection_templates where org_id = p_org and key = p_key;
  insert into public.inspections (org_id, site_id, ref, template_id, by_name, at, results)
  select p_org, p_site, public.next_ref(p_org, 'INS'), t.id, p_by,
         least(now() - interval '30 minutes', date_trunc('day', now()) - make_interval(days => p_days_ago) + interval '7 hours 15 minutes'),
         jsonb_agg(jsonb_build_object('item', it, 'r', case when ord = any(p_fails) then 'fail' else 'pass' end,
                   'note', case when ord = any(p_fails) then 'Fault found and recorded' else '' end) order by ord)
  from unnest(t.items) with ordinality as x(it, ord);
end $$;

create or replace function public.demo_incident(p_org uuid, p_site uuid, p_type text, p_desc text, p_by text, p_days_ago int, p_status text, p_notify text) returns void
language sql security definer set search_path = public as $$
  insert into public.incidents (org_id, site_id, ref, type, description, notify, status, reported_by_name, at)
  values (p_org, p_site, public.next_ref(p_org, 'INC'), p_type, p_desc, p_notify, p_status, p_by,
          least(now() - interval '1 hour', date_trunc('day', now()) - make_interval(days => p_days_ago) + interval '10 hours'))
$$;
