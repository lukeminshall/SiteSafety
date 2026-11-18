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

export function liveRpc(getToken?: () => Promise<string | null>): Rpc {
  const client: SupabaseClient = createClient(URL_ as string, ANON as string, {
    auth: { persistSession: false },
    ...(getToken ? { accessToken: async () => (await getToken()) ?? '' } : {}),
  })
  return async <T,>(fn: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await client.rpc(fn, args)
    if (error) throw new Error(error.message)
    return data as T
  }
}

export function demoRpc(sub: string | null): Rpc {
  return async <T,>(fn: string, args: Record<string, unknown> = {}) => {
    const { demoCall } = await import('./demo-db')
    return demoCall<T>(sub, fn, args)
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
}
export function friendly(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  const key = Object.keys(MESSAGES).find(k => m.includes(k))
  return key ? MESSAGES[key] : 'Something went wrong. Please try again.'
}
