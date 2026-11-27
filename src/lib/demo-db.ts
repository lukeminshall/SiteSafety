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

export async function demoCall<T>(sub: string | null, fn: string, args: Record<string, unknown>): Promise<T> {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('bad function name')
  const run = async () => {
    const db = await getDb()
    const keys = Object.keys(args)
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
    const params = keys.map(k => { const v = args[k]; return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v })
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [sub ? JSON.stringify({ sub }) : '{}'])
    await db.exec(sub ? 'set role authenticated' : 'set role anon')
    try {
      const res = await db.query<{ r: T }>(sql, params)
      return res.rows[0]?.r as T
    } finally {
      await db.exec('reset role')
    }
  }
  // One connection, so calls run one at a time.
  const p = queue.then(run, run)
  queue = p.catch(() => undefined)
  return p
}

export async function resetDemo() {
  const db = await getDb()
  await db.close()
  dbp = null
  await new Promise<void>(resolve => { const r = indexedDB.deleteDatabase('/pglite/' + NAME); r.onsuccess = r.onerror = r.onblocked = () => resolve() })
}
