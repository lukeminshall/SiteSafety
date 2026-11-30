import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { SignIn, SignedIn, SignedOut, useAuth, useUser, useClerk } from '@clerk/clerk-react'
import { DEMO_USER, LIVE, demoFiles, demoRpc, friendly, liveClient, liveFiles, liveRpc, type FileStore, type Rpc } from '@/lib/backend'
import type { OrgSummary, Site, Snapshot } from '@/lib/types'
import { useToast } from '@/ui'

// ---------- Session: who is using the app and how to reach the database ----------
interface Session { rpc: Rpc; files: FileStore; name: string; email: string | null; live: boolean; signOut?: () => void }
const SessionCtx = createContext<Session | null>(null)
export const useSession = () => { const s = useContext(SessionCtx); if (!s) throw new Error('no session'); return s }

export function Staff({ children }: { children: ReactNode }) {
  if (!LIVE) return <DemoSession>{children}</DemoSession>
  return (
    <>
      <SignedIn><LiveSession>{children}</LiveSession></SignedIn>
      <SignedOut>
        <div className="signin">
          <div className="logo"><div className="logo-mark" aria-hidden="true" /><div><b>Site Safety</b><small>For healthcare construction</small></div></div>
          <SignIn routing="hash" />
        </div>
      </SignedOut>
    </>
  )
}

function DemoSession({ children }: { children: ReactNode }) {
  const value = useMemo<Session>(() => ({ rpc: demoRpc(DEMO_USER), files: demoFiles(DEMO_USER), name: 'Demo user', email: null, live: false }), [])
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>
}

function LiveSession({ children }: { children: ReactNode }) {
  const { getToken } = useAuth(), { user } = useUser(), { signOut } = useClerk()
  const value = useMemo<Session>(() => {
    const client = liveClient(() => getToken())
    return {
    rpc: liveRpc(client),
    files: liveFiles(client),
    name: user?.fullName || user?.firstName || '',
    email: user?.primaryEmailAddress?.emailAddress ?? null,
    live: true,
    signOut: () => { void signOut() },
  }}, [getToken, user, signOut])
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>
}

// ---------- Organisation: the snapshot every screen works from ----------
interface Org {
  orgs: OrgSummary[]; snap: Snapshot; refresh: () => Promise<void>
  run: <T = unknown>(fn: string, args: Record<string, unknown>, done?: string) => Promise<T | undefined>
  siteId: string; setSiteId: (id: string) => void; inScope: (siteId: string) => boolean
  site: (id: string) => Site | undefined; switchOrg: (id: string) => void
  can: { write: boolean; manage: boolean; admin: boolean }
}
const OrgCtx = createContext<Org | null>(null)
export const useOrg = () => { const o = useContext(OrgCtx); if (!o) throw new Error('no org'); return o }

const ORG_KEY = 'sitesafety.org', SITE_KEY = 'sitesafety.site'
const store = { get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } } }

export function OrgProvider({ children, empty }: { children: ReactNode; empty: (reload: () => void) => ReactNode }) {
  const { rpc, live } = useSession()
  const toast = useToast()
  const [orgs, setOrgs] = useState<OrgSummary[] | null>(null)
  const [orgId, setOrgId] = useState<string | null>(store.get(ORG_KEY))
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [err, setErr] = useState('')
  const [siteId, setSite] = useState(store.get(SITE_KEY) || 'all')

  const loadOrgs = useCallback(async () => {
    try { setOrgs(await rpc<OrgSummary[]>('my_orgs')) } catch (e) { setErr(friendly(e)) }
  }, [rpc])
  useEffect(() => { void loadOrgs() }, [loadOrgs])

  const current = orgs && (orgs.find(o => o.id === orgId) ?? orgs[0])
  const refresh = useCallback(async () => {
    if (!current) return
    try { setSnap(await rpc<Snapshot>('org_snapshot', { p_org: current.id })); setErr('') } catch (e) { setErr(friendly(e)) }
  }, [rpc, current?.id]) // re-run only when the organisation changes
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { const t = window.setInterval(() => { if (!document.hidden) void refresh() }, 30000); return () => window.clearInterval(t) }, [refresh])

  const run = useCallback(async <T,>(fn: string, args: Record<string, unknown>, done?: string) => {
    try {
      const r = await rpc<T>(fn, args)
      await refresh()
      if (done) toast(done)
      // Send any alerts the change queued (infection control, MRI, RIDDOR).
      if (live) void fetch('/api/send-notifications', { method: 'POST' }).catch(() => undefined)
      return r
    } catch (e) { toast(friendly(e)); return undefined }
  }, [rpc, refresh, toast, live])

  if (err && !snap) return <div className="center"><div className="note n-bad">{err}</div></div>
  if (!orgs) return <Loading />
  if (orgs.length === 0) return <>{empty(() => { void loadOrgs() })}</>
  if (!snap) return <Loading />

  const valid = siteId === 'all' || snap.sites.some(s => s.id === siteId)
  const sid = valid ? siteId : 'all'
  const role = snap.me.role
  const value: Org = {
    orgs, snap, refresh, run, siteId: sid,
    setSiteId: id => { setSite(id); store.set(SITE_KEY, id) },
    inScope: s => sid === 'all' || s === sid,
    site: id => snap.sites.find(s => s.id === id),
    switchOrg: id => { setOrgId(id); store.set(ORG_KEY, id); setSnap(null) },
    can: { write: ['admin', 'manager', 'supervisor'].includes(role), manage: ['admin', 'manager'].includes(role), admin: role === 'admin' },
  }
  return <OrgCtx.Provider value={value}>{children}</OrgCtx.Provider>
}

export function Loading({ text = 'Loading' }: { text?: string }) {
  return <div className="center"><div className="loading"><span className="spinner" aria-hidden="true" />{text}</div></div>
}
