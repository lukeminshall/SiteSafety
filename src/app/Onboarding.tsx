import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { friendly } from '@/lib/backend'
import { useSession } from './session'

// First sign-in with no organisation: set one up, or join with an invite link.
export function Start({ onCreated }: { onCreated: () => void }) {
  const { rpc, name, email, signOut } = useSession()
  const [org, setOrg] = useState(''), [me, setMe] = useState(name), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true); setErr('')
    try { await rpc('create_org', { p_name: org, p_my_name: me, p_my_email: email }); onCreated() } catch (e) { setErr(friendly(e)) }
    setBusy(false)
  }
  return (
    <div className="center">
      <div className="card onboard">
        <div className="logo"><div className="logo-mark" aria-hidden="true" /><div><b>Site Safety</b><small>For healthcare construction</small></div></div>
        <h1>Set up your company</h1>
        <p className="muted">You will be the admin. Standard permit types, inspections, induction questions and toolbox talks are added for you, ready to use. Add your first site next.</p>
        <div className="field"><label htmlFor="o-org">Company name</label><input id="o-org" value={org} onChange={e => setOrg(e.target.value)} placeholder="Your company Ltd" /></div>
        <div className="field"><label htmlFor="o-me">Your name</label><input id="o-me" value={me} onChange={e => setMe(e.target.value)} /></div>
        {err && <div className="note n-bad">{err}</div>}
        <button className="btn pri" disabled={busy || org.trim().length < 2 || me.trim().length < 2} onClick={() => void create()}>Create company</button>
        <p className="muted small">Joining someone else's company? Open the invite link they sent you.</p>
        {signOut && <button className="btn sm" onClick={signOut}>Sign out</button>}
      </div>
    </div>
  )
}

export function Join() {
  const { code = '' } = useParams()
  const { rpc, name, email } = useSession()
  const nav = useNavigate()
  const [me, setMe] = useState(name), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const join = async () => {
    setBusy(true); setErr('')
    try {
      const org = await rpc<string>('accept_invite', { p_code: code, p_name: me, p_email: email })
      try { localStorage.setItem('sitesafety.org', org) } catch { /* private mode */ }
      nav('/', { replace: true }); location.reload()
    } catch (e) { setErr(friendly(e)); setBusy(false) }
  }
  return (
    <div className="center">
      <div className="card onboard">
        <div className="logo"><div className="logo-mark" aria-hidden="true" /><div><b>Site Safety</b><small>Invitation</small></div></div>
        <h1>Join the team</h1>
        <p className="muted">You have been invited to a company on Site Safety. Confirm your name as it should appear on permits and records.</p>
        <div className="field"><label htmlFor="j-me">Your name</label><input id="j-me" value={me} onChange={e => setMe(e.target.value)} /></div>
        {err && <div className="note n-bad">{err}</div>}
        <button className="btn pri" disabled={busy || me.trim().length < 2} onClick={() => void join()}>Join</button>
      </div>
    </div>
  )
}
