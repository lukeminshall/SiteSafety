import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Two modes, one code path. Every read and write is a Postgres function call:
//  - live: Supabase, with the Clerk session token for signed-in staff
//  - demo: the same SQL running in the browser on PGlite (no accounts needed)
const URL_ = import.meta.env.VITE_SUPABASE_URL
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY
export const CLERK_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY
export const LIVE = Boolean(URL_ && ANON && CLERK_KEY)

export type Rpc = <T>(fn: string, args?: Record<string, unknown>) => Promise<T>

export const DEMO_USER = 'demo-user'

// Drawing files: Supabase Storage when live, the in-browser stand-in in the demo.
export interface FileStore {
  put: (path: string, file: Blob) => Promise<void>
  url: (path: string, downloadAs?: string) => Promise<string>
  remove: (paths: string[]) => Promise<void>
}
const BUCKET = 'drawings'

export function liveClient(getToken?: () => Promise<string | null>): SupabaseClient {
  return createClient(URL_ as string, ANON as string, {
    auth: { persistSession: false },
    ...(getToken ? { accessToken: async () => (await getToken()) ?? '' } : {}),
  })
}

export function liveRpc(client: SupabaseClient = liveClient()): Rpc {
  return async <T,>(fn: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await client.rpc(fn, args)
    if (error) throw new Error(error.message)
    return data as T
  }
}

export function liveFiles(client: SupabaseClient): FileStore {
  // Signed links last an hour; reuse them for 50 minutes.
  const links = new Map<string, { url: string; until: number }>()
  return {
    put: async (path, file) => {
      const { error } = await client.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false })
      if (error) throw new Error('upload-failed: ' + error.message)
    },
    url: async (path, downloadAs) => {
      const key = path + '|' + (downloadAs ?? ''), hit = links.get(key)
      if (hit && hit.until > Date.now()) return hit.url
      const { data, error } = await client.storage.from(BUCKET).createSignedUrl(path, 3600, downloadAs ? { download: downloadAs } : undefined)
      if (error || !data) throw new Error('file-not-found')
      links.set(key, { url: data.signedUrl, until: Date.now() + 50 * 60000 })
      return data.signedUrl
    },
    remove: async paths => { if (paths.length) await client.storage.from(BUCKET).remove(paths) },
  }
}

export function demoRpc(sub: string | null): Rpc {
  return async <T,>(fn: string, args: Record<string, unknown> = {}) => {
    const { demoCall } = await import('./demo-db')
    return demoCall<T>(sub, fn, args)
  }
}

export function demoFiles(sub: string): FileStore {
  return {
    put: async (path, file) => { const m = await import('./demo-db'); await m.demoPutFile(sub, path, file) },
    url: async path => { const m = await import('./demo-db'); return m.demoFileUrl(sub, path) },
    remove: async paths => { const m = await import('./demo-db'); await m.demoRemoveFiles(sub, paths) },
  }
}

// Turn database error codes into words a site manager understands.
const MESSAGES: Record<string, string> = {
  'not-signed-in': 'Please sign in again.',
  'not-allowed': 'Your role does not allow that.',
  'not-your-step': 'This step is for a different signatory.',
  'controls-incomplete': 'Tick every control before approving.',
  'approvals-incomplete': 'Every signatory must approve before the permit is issued.',
  'permit-not-pending': 'This permit is no longer waiting for approval.',
  'permit-not-live': 'This permit is not live.',
  'description-required': 'Describe what happened or what the work is.',
  'holder-required': 'Choose who holds the permit.',
  'fail-needs-note': 'Say what is wrong for each failed item.',
  'results-incomplete': 'Answer every item.',
  'name-required': 'Enter a name.',
  'title-required': 'Enter a title.',
  'invite-invalid': 'This invite link has been used or has expired. Ask for a new one.',
  'already-member': 'You are already a member of this organisation.',
  'card-expired': 'This CSCS card has expired.',
  'induction-required': 'This person needs to do the site induction at the gate first.',
  'already-on-site': 'Already signed in on a site.',
  'no-attendees': 'Tick at least one attendee.',
  'cannot-demote-self': 'You cannot change your own role.',
  'cannot-remove-self': 'You cannot remove yourself.',
  'not-a-member': 'That person is not a member yet. Invite them first.',
  'bad-hours': 'Extend by 1 to 4 hours.',
  'upload-failed': 'The drawing could not be uploaded. Check your connection and try again.',
  'file-not-found': 'That file could not be found.',
  'drawing-path': 'The drawing could not be saved. Please try again.',
  'drawing-too-large': 'That drawing is too large. Try a smaller file.',
}
export function friendly(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  const key = Object.keys(MESSAGES).find(k => m.includes(k))
  return key ? MESSAGES[key] : 'Something went wrong. Please try again.'
}
