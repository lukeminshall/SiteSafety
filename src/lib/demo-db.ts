// The in-browser demo database. Runs the real migration in PGlite and keeps it
// in IndexedDB, so the demo behaves exactly like the live app and survives a
// reload. Loaded only in demo mode (dynamic import from backend.ts).
import type { PGlite } from '@electric-sql/pglite'
import local from '../../supabase/local.sql?raw'
import demo from '../../supabase/demo.sql?raw'
import { DEMO_USER } from './backend'

// Every migration, in file-name order, exactly as Supabase runs them.
const files = import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const migration = Object.keys(files).sort().map(k => files[k]).join('\n')

// A new schema or demo script gets a fresh database rather than a broken one.
function hash(s: string) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i); return (h >>> 0).toString(36) }
const NAME = 'sitesafety-demo-' + hash(local + migration + demo)

let dbp: Promise<PGlite> | null = null
let queue: Promise<unknown> = Promise.resolve()

async function open(): Promise<PGlite> {
  const { PGlite } = await import('@electric-sql/pglite')
  let db: PGlite
  try { db = new PGlite('idb://' + NAME); await db.waitReady } catch { db = new PGlite(); await db.waitReady }
  const ready = await db.query<{ t: string | null }>(`select to_regclass('public.orgs')::text as t`)
  if (!ready.rows[0].t) await seed(db)
  return db
}

async function seed(db: PGlite) {
  await db.exec(local)
  await db.exec(migration)
  await db.exec(demo)
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: DEMO_USER })])
  const org = await db.query<{ id: string }>(`select public.create_org('Calder Build', 'Demo user') as id`)
  await db.query(`select public.seed_demo($1, $2)`, [org.rows[0].id, DEMO_USER])
}

function getDb() { if (!dbp) dbp = open(); return dbp }

// Run a query as a given user (or anon), one at a time on the single connection.
function asUser<T>(sub: string | null, fn: (db: PGlite) => Promise<T>): Promise<T> {
  const run = async () => {
    const db = await getDb()
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [sub ? JSON.stringify({ sub }) : '{}'])
    await db.exec(sub ? 'set role authenticated' : 'set role anon')
    try { return await fn(db) } finally { await db.exec('reset role') }
  }
  const p = queue.then(run, run)
  queue = p.catch(() => undefined)
  return p
}

export async function demoCall<T>(sub: string | null, fn: string, args: Record<string, unknown>): Promise<T> {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('bad function name')
  const keys = Object.keys(args)
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
  const params = keys.map(k => { const v = args[k]; return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v })
  return asUser(sub, async db => (await db.query<{ r: T }>(sql, params)).rows[0]?.r as T)
}

// The demo's file storage: the storage.objects stand-in, under the same rules as the real bucket.
const toDataUrl = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b) })
export async function demoPutFile(sub: string, path: string, file: Blob) {
  const data = await toDataUrl(file)
  try { await asUser(sub, db => db.query(`insert into storage.objects (bucket_id, name, demo_data) values ('drawings', $1, $2)`, [path, data])) }
  catch (e) { throw new Error('upload-failed: ' + (e instanceof Error ? e.message : '')) }
}
export async function demoFileUrl(sub: string, path: string): Promise<string> {
  const r = await asUser(sub, db => db.query<{ d: string }>(`select demo_data as d from storage.objects where bucket_id = 'drawings' and name = $1`, [path]))
  if (!r.rows[0]) throw new Error('file-not-found')
  return r.rows[0].d
}
export async function demoRemoveFiles(sub: string, paths: string[]) {
  if (paths.length) await asUser(sub, db => db.query(`delete from storage.objects where bucket_id = 'drawings' and name = any($1)`, [paths]))
}

export async function resetDemo() {
  const db = await getDb()
  await db.close()
  dbp = null
  await new Promise<void>(resolve => { const r = indexedDB.deleteDatabase('/pglite/' + NAME); r.onsuccess = r.onerror = r.onblocked = () => resolve() })
}
