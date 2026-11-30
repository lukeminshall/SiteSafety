/* Database tests: schema, row level security and workflow rules, run in
   in-memory Postgres (PGlite) with stand-ins for Supabase's auth.jwt().
   Run: npm run test:db   Every line should start with PASS. */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const file = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const db = new PGlite();
await db.exec(file('../local.sql'));
for (const m of ['001_init.sql', '002_site_plan.sql', '003_site_drawings.sql', '004_drawings_per_floor.sql', '005_drawing_storage.sql']) await db.exec(file('../migrations/' + m));
await db.exec(file('../demo.sql'));

let fails = 0;
const ok = (name, cond) => { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const as = async (sub, sql, params) => {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [sub ? JSON.stringify({ sub }) : '{}']);
  await db.exec(sub ? 'set role authenticated' : 'set role anon');
  try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
};
const one = async (sub, sql, params) => (await as(sub, sql, params)).rows[0];
const throws = async (sub, sql, params, msg) => { try { await as(sub, sql, params); return false; } catch (e) { return msg ? String(e.message).includes(msg) : true; } };

// --- Organisation setup ---------------------------------------------------
const org = (await one('u_admin', `select public.create_org('Calder Build', 'Ann Admin') as id`)).id;
ok('admin creates an organisation', !!org);
ok('anon cannot create an organisation', await throws(null, `select public.create_org('X','Y')`));
await db.query(`select public.seed_demo($1, 'u_admin')`, [org]);
const otherOrg = (await one('u_other', `select public.create_org('Other Co', 'Olly Other') as id`)).id;

const snap = async (sub, o = org) => (await one(sub, `select public.org_snapshot($1) as s`, [o])).s;
const s1 = await snap('u_admin');
ok('snapshot has three demo sites', s1.sites.length === 3);
ok('snapshot has permit types and templates', s1.permit_types.length === 6 && s1.inspection_templates.length === 5);
ok('outsider sees nothing of another org', (await snap('u_other')).sites.length === 0 && (await snap('u_other')).workers.length === 0);
ok('outsider cannot read tables directly', (await as('u_other', `select * from public.workers where org_id = $1`, [org])).rows.length === 0);
ok('anon cannot read tables', await throws(null, `select * from public.workers`));
ok('clients cannot write tables directly', await throws('u_admin', `update public.sites set name = 'x' where org_id = $1`, [org]));

const ldc = s1.sites.find(s => s.short_name === 'Leeds');
const ngh = s1.sites.find(s => s.short_name === 'Northgate');

// --- Invites and roles ----------------------------------------------------
const code = (await one('u_admin', `select public.create_invite($1, 'supervisor', 'Site supervisor') as c`, [org])).c;
ok('non-admin cannot create invites', await throws('u_other', `select public.create_invite($1, 'admin')`, [org]));
await as('u_sup', `select public.accept_invite($1, 'Sid Super')`, [code]);
ok('invite makes a supervisor', (await snap('u_sup')).me.role === 'supervisor');
ok('invite cannot be reused', await throws('u_x', `select public.accept_invite($1, 'Xavier X')`, [code], 'invite-invalid'));
const code2 = (await one('u_admin', `select public.create_invite($1, 'approver', 'Trust IPC') as c`, [org])).c;
await as('u_ipc', `select public.accept_invite($1, 'Claire Dunn')`, [code2]);
await as('u_admin', `select public.set_approver($1, 'Trust IPC', 'u_ipc', 'Claire Dunn, IPC nurse')`, [ngh.id]);
const ipcSnap = await snap('u_ipc');
ok('approver sees only assigned sites', ipcSnap.sites.length === 1 && ipcSnap.sites[0].id === ngh.id);
ok('approver sees no workers or incidents', ipcSnap.workers.length === 0 && ipcSnap.incidents.length === 0);
ok('approver sees permits on their site only', ipcSnap.permits.length > 0 && ipcSnap.permits.every(p => p.site_id === ngh.id));
ok('supervisor cannot add a site', await throws('u_sup', `select public.upsert_site($1, null, 'New', 'New', 'build', '', '', '', 0, null, null)`, [org], 'not-allowed'));

// --- Permit chain ---------------------------------------------------------
const clinical = s1.permit_types.find(t => t.key === 'clinical');
const pid = (await one('u_sup', `select public.raise_permit($1, $2, 'Ward 7 enclosure', 'Core two holes through the corridor wall', 'Gemma Lyons') as id`, [ngh.id, clinical.id])).id;
let ap = (await as('u_admin', `select role from public.permit_approvals where permit_id = $1 order by step`, [pid])).rows.map(r => r.role);
ok('clinical permit on a live site needs site manager then Trust IPC', JSON.stringify(ap) === JSON.stringify(['Site manager', 'Trust IPC']));
ok('cannot approve before controls are ticked', await throws('u_admin', `select public.approve_permit($1)`, [pid], 'controls-incomplete'));
for (let i = 1; i <= clinical.controls.length; i++) await as('u_sup', `select public.set_permit_control($1, $2, true)`, [pid, i]);
ok('IPC cannot sign before the site manager', await throws('u_ipc', `select public.approve_permit($1)`, [pid], 'not-your-step'));
ok('supervisor cannot sign as site manager', await throws('u_sup', `select public.approve_permit($1)`, [pid], 'not-your-step'));
await as('u_admin', `select public.approve_permit($1)`, [pid]);
ok('cannot issue with approvals outstanding', await throws('u_sup', `select public.issue_permit($1)`, [pid], 'approvals-incomplete'));
await as('u_ipc', `select public.approve_permit($1)`, [pid]);
const signed = (await as('u_admin', `select signed_by_name from public.permit_approvals where permit_id = $1 order by step`, [pid])).rows.map(r => r.signed_by_name);
ok('IPC signs under their approver name', signed[1] === 'Claire Dunn, IPC nurse');
ok('approver cannot issue a permit', await throws('u_ipc', `select public.issue_permit($1)`, [pid], 'not-allowed'));
await as('u_sup', `select public.issue_permit($1)`, [pid]);
const live = await one('u_admin', `select status, extract(epoch from valid_to - valid_from)::int as secs from public.permits where id = $1`, [pid]);
ok('issued permit is live for the type maximum', live.status === 'live' && live.secs === 6 * 3600);
ok('controls lock once live', await throws('u_sup', `select public.set_permit_control($1, 1, false)`, [pid], 'permit-not-pending'));
await as('u_sup', `select public.close_permit($1, 'Done')`, [pid]);
ok('permit closes', (await one('u_admin', `select status from public.permits where id = $1`, [pid])).status === 'closed');
const hot = s1.permit_types.find(t => t.key === 'hot');
const hp = (await one('u_sup', `select public.raise_permit($1, $2, 'Roof plant deck', 'Cut and weld bracket supports', 'Lewis Hart') as id`, [ldc.id, hot.id])).id;
ap = (await as('u_admin', `select role from public.permit_approvals where permit_id = $1 order by step`, [hp])).rows.map(r => r.role);
ok('hot work on a new build needs only the site manager', JSON.stringify(ap) === JSON.stringify(['Site manager']));

// --- Gate -----------------------------------------------------------------
const token = (await db.query(`select gate_token from public.sites where id = $1`, [ngh.id])).rows[0].gate_token;
const info = (await one(null, `select public.gate_info($1) as j`, [token])).j;
ok('gate info works for anon', info.site.kind === 'live' && info.questions.length >= 3);
ok('gate info does not leak answers', !JSON.stringify(info.questions).includes('"correct"'));
ok('bad token is refused', (await one(null, `select public.gate_info('nope') as j`)).j.error === 'gate-not-found');
const answers = {};
for (const q of info.questions) {
  for (let i = 0; i < q.options.length; i++) {
    const r = (await one(null, `select public.gate_check_answer($1, $2, $3) as j`, [token, q.id, i])).j;
    if (r.correct) { answers[q.id] = i; break; }
  }
}
const signIn = (extra = {}) => {
  const a = { name: 'Test Worker', company: 'Apex Dryline', trade: 'Dryliner', mobile: '', card_type: 'Blue: Skilled', card_no: '12345678', expiry: '2030-01-01', answers, health: true, rams: 'RAMS-002', sig: 'Test Worker', ...extra };
  return one(null, `select public.gate_sign_in($1,$2,$3,$4,$5,$6,$7,$8::date,$9::jsonb,$10,$11,$12) as j`,
    [token, a.name, a.company, a.trade, a.mobile, a.card_type, a.card_no, a.expiry, JSON.stringify(a.answers), a.health, a.rams, a.sig]).then(r => r.j);
};
ok('expired card refused at the gate', (await signIn({ expiry: '2020-01-01' })).error === 'card-expired');
ok('wrong induction answer refused', (await signIn({ answers: {} })).error === 'induction-incomplete');
ok('health declaration required on a live site', (await signIn({ health: false })).error === 'health-required');
ok('signature must match name', (await signIn({ sig: 'Someone' })).error === 'signature-mismatch');
const pass = await signIn();
ok('worker signs in and gets a pass', !!pass.pass_code && pass.inducted_before === false);
ok('card check says inducted next time', (await one(null, `select public.gate_check_card($1, '12345678') as j`, [token])).j.inducted === true);
const again = await signIn({ answers: null, sig: '', rams: null });
ok('returning worker skips induction and keeps the same pass', again.pass_code === pass.pass_code && again.inducted_before === true);
const rep = (await one(null, `select public.gate_report($1, $2, 'Unsafe condition', 'Trailing lead by lift 3 again') as j`, [token, pass.pass_code])).j;
ok('worker can report from their pass', /^INC-/.test(rep.ref));
ok('worker cannot report with a made-up pass', (await one(null, `select public.gate_report($1, 'fake', 'Near miss', 'Something') as j`, [token])).j.error === 'pass-not-found');
await one(null, `select public.gate_sign_out($1, $2) as j`, [token, pass.pass_code]);
ok('worker signs out', (await one(null, `select public.gate_status($1, $2) as j`, [token, pass.pass_code])).j.on_site === false);
ok('anon cannot call staff functions', await throws(null, `select public.org_snapshot($1)`, [org]));

// --- Inspections, incidents, actions, talks ------------------------------
const icra = s1.inspection_templates.find(t => t.key === 'icra');
const results = icra.items.map((_, i) => ({ r: i === 0 ? 'fail' : 'pass', note: i === 0 ? 'Gap at the soffit by bay 2' : '' }));
ok('failed item needs a note', await throws('u_sup', `select public.submit_inspection($1, $2, $3::jsonb)`, [ngh.id, icra.id, JSON.stringify(results.map(r => ({ ...r, note: '' })))], 'fail-needs-note'));
const insRef = (await one('u_sup', `select public.submit_inspection($1, $2, $3::jsonb) as r`, [ngh.id, icra.id, JSON.stringify(results)])).r;
ok('failed inspection item raises an action', (await as('u_admin', `select 1 from public.actions where source_ref = $1`, [insRef])).rows.length === 1);
const inc = (await one('u_sup', `select public.report_incident($1, 'Injury', 'Fell from podium steps, suspected wrist fracture', true, false) as r`, [ngh.id])).r;
const incRow = await one('u_admin', `select riddor, riddor_reason from public.incidents where ref = $1`, [inc]);
ok('specified injury flagged RIDDOR', incRow.riddor === true && /10 days/.test(incRow.riddor_reason));
const ipcInc = (await one('u_sup', `select public.report_incident($1, 'Infection control breach', 'Hoarding door propped open again') as r`, [ngh.id])).r;
ok('infection control breach queues a Trust IPC alert', (await db.query(`select 1 from public.notifications where subject like $1 and to_role = 'Trust IPC'`, [ipcInc + '%'])).rows.length === 1);
const anAction = (await db.query(`select id from public.actions where org_id = $1 and status = 'open' limit 1`, [org])).rows[0].id;
ok('outsiders cannot complete actions', await throws('u_other', `select public.complete_action($1)`, [anAction], 'not-allowed'));
ok('approvers cannot complete actions', await throws('u_ipc', `select public.complete_action($1)`, [anAction], 'not-allowed'));
const ws = (await snap('u_admin')).workers.filter(w => ['Gemma Lyons', 'Ruth Kemp'].includes(w.name)).map(w => w.id);
const talk = s1.talks[0];
const tb = (await one('u_sup', `select public.record_briefing($1, $2, $3::uuid[]) as r`, [ngh.id, talk.id, ws])).r;
ok('toolbox talk recorded with attendees', /^TBT-/.test(tb));
const exp = (await snap('u_admin')).workers.find(w => w.name === 'Joe Fielding');
ok('staff cannot sign in a worker with an expired card', await throws('u_sup', `select public.staff_sign_in($1, $2)`, [exp.id, ldc.id], 'card-expired'));
const s2 = await snap('u_admin');
ok('events record the activity', s2.events.length > 10);
ok('refs are sequential per org', s2.permits.every(p => /^PTW-\d{4}$/.test(p.ref)));
ok('other org snapshot is still empty of demo data', (await snap('u_other', otherOrg)).workers.length === 0);

// --- Site plans and zones ------------------------------------------------
const s3 = await snap('u_admin');
const rccSite = s3.sites.find(s => s.short_name === 'Riverside');
ok('demo zones have plan positions', s3.zones.filter(z => z.site_id === rccSite.id).every(z => z.w > 0 && z.h > 0));
ok('people on site are placed in zones', s3.attendance.filter(a => !a.signed_out_at && a.zone_id).length >= 8);
const rtoken = (await db.query(`select gate_token from public.sites where id = $1`, [rccSite.id])).rows[0].gate_token;
const rinfo = (await one(null, `select public.gate_info($1) as j`, [rtoken])).j;
ok('gate offers work zones but not occupied clinical areas', rinfo.zones.length > 0 && !rinfo.zones.some(z => /occupied/i.test(z.name)));
const rccGround = s3.drawings.find(d => d.site_id === rccSite.id);
ok('supervisor cannot mark areas', await throws('u_sup', `select public.set_drawing_areas($1, '[]'::jsonb)`, [rccGround.id], 'not-allowed'));
await as('u_admin', `select public.set_drawing_areas($1, $2::jsonb)`, [rccGround.id, JSON.stringify([{ name: 'Quench pipe route', x: 66, y: 37, w: 10, h: 2, kind: 'route' }])]);
ok('admin can add a zone to the plan', (await snap('u_admin')).zones.some(z => z.name === 'Quench pipe route'));
const zr = (await one('u_sup', `select public.report_incident($1, 'Near miss', 'Ladder footed on a wet floor', false, false, 'MRI scan room') as r`, [rccSite.id])).r;
ok('incidents can be pinned to a zone', (await one('u_admin', `select zone from public.incidents where ref = $1`, [zr])).zone === 'MRI scan room');

// --- Drawings per floor ---------------------------------------------------
let s4 = await snap('u_admin');
const ldcSite = s4.sites.find(x => x.short_name === 'Leeds');
const leedsFloors = s4.drawings.filter(d => d.site_id === ldcSite.id).sort((a, b) => a.sort - b.sort).map(d => d.name);
ok('Leeds has three floors in order', JSON.stringify(leedsFloors) === JSON.stringify(['Ground floor', 'First floor', 'Roof']));
ok('every placed demo area sits on a drawing of its own site', s4.zones.filter(z => z.w).every(z => s4.drawings.some(d => d.id === z.drawing_id && d.site_id === z.site_id)));
ok('snapshot leaves out site image data', s4.sites.every(x => !('plan_image' in x)));
// Drawing files: uploaded to the storage bucket, then recorded.
const fl = '11111111-2222-4333-8444-555555555555';
const folder = `${org}/${rccSite.id}/${fl}`;
const upload = (sub, path) => as(sub, `insert into storage.objects (bucket_id, name, demo_data) values ('drawings', $1, 'data:image/jpeg;base64,AAAA')`, [path]);
await upload('u_admin', `${folder}/page-1.jpg`);
await upload('u_admin', `${folder}/original-1.pdf`);
ok('admin can upload drawing files', (await db.query(`select count(*)::int n from storage.objects where name like $1`, [folder + '%'])).rows[0].n === 2);
ok('supervisor cannot upload drawing files', await throws('u_sup', `insert into storage.objects (bucket_id, name) values ('drawings', $1)`, [`${folder}/x.jpg`]));
ok('outsider cannot upload into another company', await throws('u_other', `insert into storage.objects (bucket_id, name) values ('drawings', $1)`, [`${folder}/x.jpg`]));
const otherSite = (await one('u_other', `select public.upsert_site($1, null, 'Other site', 'Other', 'build', '', '', '', 0, null, null) as id`, [otherOrg])).id;
ok('a site from another company cannot be used in the path', await throws('u_admin', `insert into storage.objects (bucket_id, name) values ('drawings', $1)`, [`${org}/${otherSite}/${fl}/x.jpg`]));
ok('a malformed path is refused', await throws('u_admin', `insert into storage.objects (bucket_id, name) values ('drawings', 'not-a-uuid/x/y.jpg')`));
ok('a path outside the drawing folder is refused', await throws('u_admin', `select public.add_drawing($1, $2, 'X', $3, null, null, 60)`, [fl, rccSite.id, `${org}/${rccSite.id}/other/page.jpg`], 'drawing-path'));
ok('supervisor cannot add a floor', await throws('u_sup', `select public.add_drawing($1, $2, 'X', $3, null, null, 60)`, [fl, rccSite.id, `${folder}/page-1.jpg`], 'not-allowed'));
await as('u_admin', `select public.add_drawing($1, $2, 'Level 01', $3, $4, 'Level 01 GA.pdf', 70.7)`, [fl, rccSite.id, `${folder}/page-1.jpg`, `${folder}/original-1.pdf`]);
s4 = await snap('u_admin');
const f1 = s4.drawings.find(d => d.id === fl);
ok('a floor is recorded with its file paths and original name', f1.image_path.endsWith('page-1.jpg') && f1.source_path.endsWith('original-1.pdf') && f1.source_name === 'Level 01 GA.pdf' && f1.image === null);
ok('staff can read the site drawing files', (await as('u_sup', `select name from storage.objects where name like $1`, [folder + '%'])).rows.length === 2);
ok('a signatory for another site cannot read them', (await as('u_ipc', `select name from storage.objects where name like $1`, [folder + '%'])).rows.length === 0);
ok('outsiders cannot read them', (await as('u_other', `select name from storage.objects where name like $1`, [folder + '%'])).rows.length === 0);
await upload('u_admin', `${folder}/page-2.jpg`);
const old = (await one('u_admin', `select public.set_drawing_file($1, $2, null, null, 66) as o`, [fl, `${folder}/page-2.jpg`])).o;
ok('replacing a drawing returns the old files to delete', old.image_path.endsWith('page-1.jpg') && old.source_path.endsWith('original-1.pdf'));
ok('supervisor cannot delete drawing files', (await as('u_sup', `delete from storage.objects where name = $1 returning name`, [`${folder}/page-1.jpg`])).rows.length === 0);
ok('admin can delete the old files', (await as('u_admin', `delete from storage.objects where name = any($1) returning name`, [[`${folder}/page-1.jpg`, `${folder}/original-1.pdf`]])).rows.length === 2);
// Inline drawings from before file storage still display.
const legacy = (await db.query(`insert into public.site_drawings (org_id, site_id, name, image, plan_h) values ($1, $2, 'Old inline', 'data:image/png;base64,AAAA', 60) returning id`, [org, rccSite.id])).rows[0].id;
ok('older inline drawings still display', (await one('u_admin', `select public.drawing_image($1) as i`, [legacy])).i === 'data:image/png;base64,AAAA');
ok('outsiders cannot read an inline drawing', (await one('u_other', `select public.drawing_image($1) as i`, [legacy])).i === null);
await db.query(`delete from public.site_drawings where id = $1`, [legacy]);
await as('u_admin', `select public.set_drawing_areas($1, $2::jsonb)`, [fl, JSON.stringify([{ name: 'Quench pipe route', x: 10, y: 10, w: 20, h: 5, kind: 'route' }, { name: 'Level 01 corridor', x: 30, y: 30, w: 40, h: 6, kind: 'route' }])]);
s4 = await snap('u_admin');
ok('an area named after a zone on another floor moves to this floor', s4.zones.find(z => z.name === 'Quench pipe route').drawing_id === fl);
ok('a new area name creates a zone on this floor', s4.zones.find(z => z.name === 'Level 01 corridor')?.drawing_id === fl);
await as('u_admin', `select public.update_drawing($1, 'Level 01 (MRI plant)', null, null, 5)`, [fl]);
s4 = await snap('u_admin');
ok('a floor can be renamed and reordered without touching its file', s4.drawings.find(d => d.id === fl).name === 'Level 01 (MRI plant)' && s4.drawings.find(d => d.id === fl).sort === 5 && s4.drawings.find(d => d.id === fl).image_path.endsWith('page-2.jpg'));
const rinfo2 = (await one(null, `select public.gate_info($1) as j`, [rtoken])).j;
ok('the gate groups areas by floor', rinfo2.zones.some(z => z.name === 'Level 01 corridor' && z.floor === 'Level 01 (MRI plant)'));
const gone = (await one('u_admin', `select public.delete_drawing($1) as g`, [fl])).g;
ok('removing a floor returns its files to delete', gone.image_path.endsWith('page-2.jpg'));
s4 = await snap('u_admin');
ok('removing a floor keeps its zones but takes them off the drawing', !s4.drawings.some(d => d.id === fl) && s4.zones.find(z => z.name === 'Level 01 corridor').w === null && s4.zones.find(z => z.name === 'Level 01 corridor').drawing_id === null);
const mri = s4.zones.find(z => z.name === 'MRI scan room' && z.site_id === rccSite.id);
await as('u_admin', `select public.clear_zone_area($1)`, [mri.id]);
ok('an area can be taken off its drawing and the zone kept', (await snap('u_admin')).zones.find(z => z.id === mri.id).drawing_id === null);

console.log(fails ? `\n${fails} FAILED` : '\nAll passed');
process.exit(fails ? 1 : 0);
