// Sends queued safety alerts (infection control, MRI safety, RIDDOR) by email.
// The database writes alerts to public.notifications; this function delivers them.
// Called by the app straight after a report (POST, no secret needed: it can only
// send alerts that are already queued) and by the Vercel cron as a backstop.
import { createClient } from '@supabase/supabase-js'

export default async function handler(req, res) {
  const cron = req.method === 'GET'
  if (cron && process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'unauthorised' })
  }
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY, resend = process.env.RESEND_API_KEY
  if (!url || !key || !resend) return res.status(200).json({ sent: 0, note: 'Email alerts not configured' })

  const db = createClient(url, key, { auth: { persistSession: false } })
  const { data: queue, error } = await db.from('notifications').select('*').is('sent_at', null).order('created_at').limit(50)
  if (error) return res.status(500).json({ error: error.message })

  let sent = 0
  for (const n of queue ?? []) {
    // Recipients: signatories with an email for this site and role. With none, the org's admins.
    let { data: to } = await db.from('approvers').select('email').eq('site_id', n.site_id).eq('role', n.to_role).not('email', 'is', null)
    let emails = (to ?? []).map(r => r.email).filter(Boolean)
    if (!emails.length) {
      const { data: admins } = await db.from('members').select('email').eq('org_id', n.org_id).in('role', ['admin', 'manager']).not('email', 'is', null)
      emails = (admins ?? []).map(r => r.email).filter(Boolean)
    }
    if (!emails.length) { await db.from('notifications').update({ error: 'No recipient with an email address' }).eq('id', n.id); continue }
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resend}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.ALERT_FROM || 'Site Safety <alerts@example.com>', to: emails, subject: n.subject, text: `${n.body}\n\nSent for the ${n.to_role} by Site Safety.` }),
    })
    if (r.ok) { await db.from('notifications').update({ sent_at: new Date().toISOString(), error: null }).eq('id', n.id); sent++ }
    else await db.from('notifications').update({ error: `Email failed: ${r.status}` }).eq('id', n.id)
  }
  return res.status(200).json({ sent })
}
