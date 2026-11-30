import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { LIVE, demoRpc, liveRpc, type Rpc } from '@/lib/backend'
import { tm } from '@/lib/derive'
import type { GateInfo, GatePass, GateStatus } from '@/lib/types'
import { Qr } from '@/ui'

// The page a worker reaches by scanning the QR at the site gate. No account and
// no app: it talks only to the gate_* functions, keyed by the site's token.
const CARD_TYPES = ['Green: Labourer', 'Blue: Skilled', 'Gold: Supervisor', 'Black: Manager', 'White: Professionally qualified', 'Red: Trainee or temporary']
const REPORT_TYPES = ['Near miss', 'Unsafe condition', 'Infection control breach', 'MRI safety', 'Positive observation']
const ERR: Record<string, string> = {
  'gate-not-found': 'This QR code is not active. Ask the site manager for the current one.',
  'name-required': 'Enter your first name and surname.',
  'card-number-invalid': 'Check the card number. It is 6 to 12 digits on the back of your card.',
  'card-expiry-required': 'Enter the expiry date from your card.',
  'card-expired': 'This card has expired, so you cannot sign in. Please see the site manager.',
  'health-required': 'You must confirm the health declaration to work near patients.',
  'induction-incomplete': 'The induction answers were not all right. Please go through it again.',
  'rams-required': 'Choose the method statement for your work.',
  'signature-mismatch': 'Type your name exactly as above to sign.',
  'pass-not-found': 'We could not find your sign-in. Scan the gate QR again.',
  'tell-site-manager': 'For an injury or a dangerous occurrence, tell the site manager straight away.',
}
const msg = (e: string) => ERR[e] ?? 'Something went wrong. Please try again or see the site manager.'
const passKey = (t: string) => `sitesafety.pass.${t}`
const store = { get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } }, set: (k: string, v: string | null) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k) } catch { /* private mode */ } } }

type Step = 'start' | 'card' | 'you' | 'quiz' | 'health' | 'rams' | 'pass' | 'out'

export function GatePage() {
  const { token = '' } = useParams()
  const rpc: Rpc = useMemo(() => (LIVE ? liveRpc() : demoRpc(null)), [])
  const [info, setInfo] = useState<GateInfo | null>(null)
  const [step, setStep] = useState<Step>('start')
  const [status, setStatus] = useState<GateStatus | null>(null)
  const [pass, setPass] = useState<string | null>(store.get(passKey(token)))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ cardType: 'Blue: Skilled', cardNo: '', expiry: '', name: '', company: '', trade: '', mobile: '', health: [false, false, false], rams: '', ramsOk: false, sig: '', zone: '' })
  const [inducted, setInducted] = useState(false)
  const [q, setQ] = useState(0), [picked, setPicked] = useState<number | null>(null), [why, setWhy] = useState(''), [right, setRight] = useState(false)
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [result, setResult] = useState<GatePass | null>(null)

  useEffect(() => { void rpc<GateInfo>('gate_info', { p_token: token }).then(setInfo, () => setInfo({ error: 'gate-not-found' } as GateInfo)) }, [rpc, token])
  useEffect(() => {
    if (!pass) return
    void rpc<GateStatus>('gate_status', { p_token: token, p_pass: pass }).then(s => { if (!s.error && s.on_site) { setStatus(s); setStep('pass') } else { store.set(passKey(token), null); setPass(null) } })
  }, [rpc, token, pass])

  if (!info) return <Frame><p className="muted">Loading the site…</p></Frame>
  if (info.error) return <Frame><h2>Gate not found</h2><div className="note n-bad">{msg(info.error)}</div></Frame>
  const live = info.site.kind !== 'build'
  const trades = Array.from(new Set(info.rams.map(r => r.trade)))
  const flow: Step[] = ['card', 'you', ...(inducted ? [] : ['quiz' as Step]), ...(live ? ['health' as Step] : []), ...(inducted ? [] : ['rams' as Step])]
  const idx = flow.indexOf(step)
  const next = () => { setErr(''); const n = flow[idx + 1]; if (n) setStep(n); else void submit() }
  const set = (k: keyof typeof f, v: unknown) => setF(x => ({ ...x, [k]: v }))

  const checkCard = async () => {
    if (!/^\d{6,12}$/.test(f.cardNo.replace(/\s/g, ''))) return setErr(msg('card-number-invalid'))
    if (!f.expiry) return setErr(msg('card-expiry-required'))
    if (new Date(f.expiry + 'T23:59:59') < new Date()) return setErr(msg('card-expired'))
    setBusy(true)
    const r = await rpc<{ inducted: boolean }>('gate_check_card', { p_token: token, p_card_no: f.cardNo }).catch(() => ({ inducted: false }))
    setBusy(false); setInducted(r.inducted); setErr('')
    setStep('you')
  }
  const answer = async (i: number) => {
    if (right) return
    const question = info.questions[q]
    setPicked(i)
    const r = await rpc<{ correct: boolean; why: string }>('gate_check_answer', { p_token: token, p_question: question.id, p_answer: i })
    setWhy(r.why); setRight(r.correct)
    if (r.correct) setAnswers(a => ({ ...a, [question.id]: i }))
  }
  const nextQuestion = () => { if (q < info.questions.length - 1) { setQ(q + 1); setPicked(null); setRight(false); setWhy('') } else next() }
  const submit = async () => {
    setBusy(true); setErr('')
    const r = await rpc<GatePass>('gate_sign_in', {
      p_token: token, p_name: f.name, p_company: f.company, p_trade: f.trade, p_mobile: f.mobile, p_card_type: f.cardType, p_card_no: f.cardNo,
      p_card_expiry: f.expiry, p_answers: answers, p_health: live ? f.health.every(Boolean) : false, p_rams_ref: f.rams || null, p_signature: f.sig, p_zone: f.zone || null,
    }).catch(() => ({ error: 'failed' }) as GatePass)
    setBusy(false)
    if (r.error) { setErr(msg(r.error)); if (r.error === 'induction-incomplete') { setQ(0); setPicked(null); setRight(false); setAnswers({}); setStep('quiz') } return }
    store.set(passKey(token), r.pass_code); setPass(r.pass_code); setResult(r)
    setStatus({ on_site: true, name: r.name, company: r.company, trade: r.trade, site: r.site, signed_in_at: r.signed_in_at, signed_out_at: null })
    setStep('pass')
  }
  const signOut = async () => {
    if (!pass) return
    setBusy(true); await rpc('gate_sign_out', { p_token: token, p_pass: pass }); setBusy(false)
    store.set(passKey(token), null); setPass(null); setStep('out')
  }

  const bar = idx >= 0 && <div className="steps" aria-hidden="true">{flow.map((s, i) => <span key={s} className={i <= idx ? 'on' : ''} />)}</div>
  const error = err && <div className="note n-bad" role="alert">{err}</div>

  return (
    <Frame site={info.site.name} org={info.org}>
      {bar}
      {step === 'start' && <>
        <h1>Sign in to {info.site.short_name}</h1>
        <p className="muted">{info.org} site{info.site.manager_name ? `. Site manager: ${info.site.manager_name}` : ''}.</p>
        <div className="note n-info">First time here? You will do a short site induction on your phone. It takes about four minutes. After that, signing in takes seconds.</div>
        <button className="btn pri big" onClick={() => setStep('card')}>Start</button>
      </>}

      {step === 'card' && <>
        <h2>Your CSCS card</h2>
        <div className="field"><label htmlFor="g-type">Card type</label><select id="g-type" value={f.cardType} onChange={e => set('cardType', e.target.value)}>{CARD_TYPES.map(c => <option key={c}>{c}</option>)}</select></div>
        <div className="field"><label htmlFor="g-no">Card number</label><input id="g-no" className="mono" inputMode="numeric" autoComplete="off" value={f.cardNo} onChange={e => set('cardNo', e.target.value)} /></div>
        <div className="field"><label htmlFor="g-exp">Expiry date</label><input id="g-exp" type="date" value={f.expiry} onChange={e => set('expiry', e.target.value)} /></div>
        {error}
        <button className="btn pri big" disabled={busy} onClick={() => void checkCard()}>Continue</button>
      </>}

      {step === 'you' && <>
        <h2>{inducted ? 'Welcome back' : 'About you'}</h2>
        {inducted && <p className="muted">You are already inducted on this site. Check your details and you are in.</p>}
        <div className="field"><label htmlFor="g-name">Full name, as on your card</label><input id="g-name" autoComplete="name" value={f.name} onChange={e => set('name', e.target.value)} /></div>
        <div className="field"><label htmlFor="g-co">Company</label><input id="g-co" autoComplete="organization" value={f.company} onChange={e => set('company', e.target.value)} /></div>
        <div className="field"><label htmlFor="g-trade">Trade</label><input id="g-trade" list="g-trades" value={f.trade} onChange={e => set('trade', e.target.value)} /><datalist id="g-trades">{trades.map(t => <option key={t} value={t} />)}</datalist></div>
        {info.zones.length > 0 && <div className="field"><label htmlFor="g-zone">Where are you working today?</label><select id="g-zone" value={f.zone} onChange={e => set('zone', e.target.value)}><option value="">Choose your area</option>{Array.from(new Set(info.zones.map(z => z.floor ?? ''))).map(fl => { const opts = info.zones.filter(z => (z.floor ?? '') === fl).map(z => <option key={z.id} value={z.id}>{z.name}</option>); return fl ? <optgroup key={fl} label={fl}>{opts}</optgroup> : opts })}</select></div>}
        <div className="field"><label htmlFor="g-mob">Mobile, for emergency and site alerts</label><input id="g-mob" type="tel" autoComplete="tel" value={f.mobile} onChange={e => set('mobile', e.target.value)} /></div>
        {error}
        <button className="btn pri big" disabled={busy} onClick={() => {
          if (f.name.trim().split(/\s+/).length < 2) return setErr(msg('name-required'))
          if (f.company.trim().length < 2 || f.trade.trim().length < 2) return setErr('Enter your company and trade.')
          if (info.zones.length > 0 && !f.zone) return setErr('Choose the area you are working in, so you are counted there in an emergency.')
          if (!f.rams) set('rams', info.rams.find(r => r.trade.toLowerCase() === f.trade.trim().toLowerCase())?.ref ?? '')
          next()
        }}>{flow[idx + 1] ? 'Continue' : 'Sign in'}</button>
      </>}

      {step === 'quiz' && <>
        <h2>Site induction</h2>
        {q === 0 && <><p className="lbl">The rules on this site</p><ul className="rules">{info.rules.map(r => <li key={r}>{r}</li>)}</ul></>}
        <p className="lbl" style={{ marginTop: 6 }}>Question {q + 1} of {info.questions.length}</p>
        <p style={{ fontWeight: 600 }}>{info.questions[q].question}</p>
        <div>{info.questions[q].options.map((o, i) => <button key={i} className={`qbtn ${picked === i ? (right ? 'right' : 'wrong') : ''}`} onClick={() => void answer(i)}>{o}</button>)}</div>
        {picked !== null && why && <div className={`note ${right ? 'n-ok' : 'n-bad'}`}>{right ? 'Correct. ' : 'Not quite. Try again. '}{right ? why : ''}</div>}
        <button className="btn pri big" disabled={!right} onClick={nextQuestion}>{q < info.questions.length - 1 ? 'Next question' : 'Finish induction'}</button>
      </>}

      {step === 'health' && <>
        <h2>Health declaration</h2>
        <p className="muted">You are working near patients. Tick each one to confirm for today.</p>
        <div className="checks">{['No diarrhoea or vomiting in the last 48 hours', 'No fever, rash or flu-like symptoms today', 'I will use hand gel at the hoarding entrance and exit'].map((t, i) => (
          <label className="check" key={i}><input type="checkbox" checked={f.health[i]} onChange={e => set('health', f.health.map((h, j) => (j === i ? e.target.checked : h)))} /><span>{t}</span></label>
        ))}</div>
        <p className="muted small">If you cannot tick these, do not come in. Call {info.site.manager_name ?? 'the site manager'} instead.</p>
        {error}
        <button className="btn pri big" disabled={busy} onClick={() => (f.health.every(Boolean) ? next() : setErr(msg('health-required')))}>{flow[idx + 1] ? 'Confirm' : 'Confirm and sign in'}</button>
      </>}

      {step === 'rams' && <>
        <h2>Method statement</h2>
        <div className="field"><label htmlFor="g-rams">The RAMS for your work today</label><select id="g-rams" value={f.rams} onChange={e => set('rams', e.target.value)}><option value="">Choose</option>{info.rams.map(r => <option key={r.ref} value={r.ref}>{r.ref}: {r.title}</option>)}</select></div>
        {f.rams && <div className="card" style={{ padding: 12 }}>{(() => { const r = info.rams.find(x => x.ref === f.rams)!; return <><p className="mono">{r.ref} revision {r.revision}</p><p style={{ fontWeight: 600 }}>{r.title}</p></> })()}</div>}
        <label className="check"><input type="checkbox" checked={f.ramsOk} onChange={e => set('ramsOk', e.target.checked)} /><span>I have read this RAMS, understand it, and will work to it</span></label>
        <div className="field"><label htmlFor="g-sig">Type your name to sign</label><input id="g-sig" value={f.sig} placeholder={f.name} onChange={e => set('sig', e.target.value)} /></div>
        {error}
        <button className="btn pri big" disabled={busy} onClick={() => {
          if (!f.rams) return setErr(msg('rams-required'))
          if (!f.ramsOk) return setErr('Tick to confirm you have read the RAMS.')
          if (f.sig.trim().toLowerCase() !== f.name.trim().toLowerCase()) return setErr(msg('signature-mismatch'))
          next()
        }}>Sign and enter site</button>
      </>}

      {step === 'pass' && status && pass && <PassView token={token} pass={pass} status={status} rpc={rpc} cardDays={result?.card_days_left} onSignOut={() => void signOut()} busy={busy} />}

      {step === 'out' && <>
        <h2>Signed out</h2>
        <div className="note n-ok">You are off the site register. Travel safely.</div>
        <button className="btn big" onClick={() => { setStep('start'); setF(x => ({ ...x, health: [false, false, false], ramsOk: false, sig: '' })) }}>Sign in again</button>
      </>}
    </Frame>
  )
}

function PassView({ token, pass, status, rpc, cardDays, onSignOut, busy }: { token: string; pass: string; status: GateStatus; rpc: Rpc; cardDays?: number; onSignOut: () => void; busy: boolean }) {
  const [reporting, setReporting] = useState(false)
  const [type, setType] = useState(REPORT_TYPES[0]), [desc, setDesc] = useState(''), [done, setDone] = useState(''), [err, setErr] = useState('')
  const send = async () => {
    const r = await rpc<{ ref?: string; error?: string }>('gate_report', { p_token: token, p_pass: pass, p_type: type, p_description: desc })
    if (r.error) return setErr(msg(r.error))
    setDone(`Thank you. Report ${r.ref} has gone to the site manager.`); setDesc(''); setReporting(false); setErr('')
  }
  return (
    <>
      <div className="pass">
        <span className="pill p-ok">On site since {tm(status.signed_in_at)}</span>
        <h2>{status.name}</h2>
        <p className="muted small">{status.trade}, {status.company}</p>
        <Qr text={`sitesafety:${pass}`} size={150} label="Your site pass" />
        <p className="small">{status.site}<br />Show this if asked. Scan out when you leave.</p>
      </div>
      {cardDays !== undefined && cardDays <= 30 && <div className="note n-warn">Your CSCS card expires in {cardDays} day{cardDays === 1 ? '' : 's'}. Renew it now so you are not turned away.</div>}
      {done && <div className="note n-ok">{done}</div>}
      {reporting ? (
        <div className="card" style={{ padding: 14, display: 'grid', gap: 10 }}>
          <h3>Report something</h3>
          <div className="field"><label htmlFor="r-type">What kind</label><select id="r-type" value={type} onChange={e => setType(e.target.value)}>{REPORT_TYPES.map(t => <option key={t}>{t}</option>)}</select></div>
          <div className="field"><label htmlFor="r-desc">What did you see, and where?</label><textarea id="r-desc" value={desc} onChange={e => setDesc(e.target.value)} /></div>
          <p className="muted small">Someone hurt, or something dangerous? Tell the site manager in person straight away as well.</p>
          {err && <div className="note n-bad">{err}</div>}
          <div className="row"><button className="btn" onClick={() => setReporting(false)}>Cancel</button><button className="btn pri" disabled={desc.trim().length < 5} onClick={() => void send()}>Send report</button></div>
        </div>
      ) : <button className="btn big" onClick={() => setReporting(true)}>Report something</button>}
      <button className="btn pri big" disabled={busy} onClick={onSignOut}>Sign out of site</button>
    </>
  )
}

function Frame({ children, site, org }: { children: React.ReactNode; site?: string; org?: string }) {
  return (
    <div className="gatepage">
      <header><div className="logo-mark" aria-hidden="true" /><div><b>{site ?? 'Site Safety'}</b>{org && <small>{org}</small>}</div></header>
      <main className="gatecard">{children}</main>
      <footer className="muted small">{LIVE ? 'Your details are used for site safety and the fire roll call only.' : 'Demo: data stays in this browser.'}</footer>
    </div>
  )
}
