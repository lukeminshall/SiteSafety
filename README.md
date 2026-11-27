# Site Safety

Health and safety for construction work on healthcare sites: new builds, refurbishments beside occupied wards, and MRI installs inside working clinics.

- **Live site plan:** the home screen is a drawing of each site. Zones show live permits, permits waiting for sign-off, who is working there and open reports. Select a zone to see everything happening in it and act on it. Workers choose their zone at the gate, so the plan and the fire roll call show where people are.
- **Gate sign-in:** workers scan a QR at the gate. No app, no account. First visit: CSCS card check, site induction with a short test, a health declaration on live clinical sites, and RAMS sign-off. Returning workers are in within seconds. Their phone becomes their site pass, and they can report hazards from it.
- **Permits to work:** hot work, working at height, electrical isolation, live clinical area access, MRI Zone 4 access and medical gas isolation. Each has controls that must be ticked and an approval chain. On live clinical sites the client's people sign too (IPC, estates, MR safety expert, AP (MGPS)), and they see only permits on their sites.
- **Inspections:** scaffold, weekly safety, infection control hoarding, fire safety in occupied buildings and MRI zone checks, at the frequency each requires. A failed item creates an action.
- **Incidents and observations:** RIDDOR screening, automatic email alerts to the client's IPC team or MR safety expert, and an investigation action for every report.
- **Toolbox talks, workforce and actions:** attendance from the live register, card expiry and fatigue (60 hours in 7 days, 12-hour shifts), fire roll call, and one owner and due date per action.

## Run it

```bash
npm install
npm run dev       # http://localhost:5173
npm run test:db   # database tests (schema, security, workflow) in PGlite
npm run build     # type-check and build to dist/
```

With no environment variables set, the app runs as a **full demo in the browser**: the real database schema runs in PGlite (Postgres compiled to WebAssembly), seeded with a fictional contractor and three sites, and kept in IndexedDB. The demo user can sign every role, so the whole permit chain can be tried. "Reset demo data" in the sidebar starts again. Gate links such as `/g/<token>` work in the same browser.

## Go live

1. **Supabase:** create a project (region London). In the SQL editor run `supabase/migrations/001_init.sql`. Do not run `local.sql` or `demo.sql` there.
2. **Clerk:** create an application. Enable *Integrations, Supabase*, then in Supabase add Clerk under *Authentication, Third-party auth*. This is the same setup as the Minshall portal and Straight Talking.
3. **Vercel:** import the repository and set:

| Variable | Where it is used |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | The app (public) |
| `VITE_CLERK_PUBLISHABLE_KEY` | The app (public) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `api/send-notifications.js` only (server) |
| `RESEND_API_KEY`, `ALERT_FROM` | Email alerts |
| `CRON_SECRET` | Protects the daily cron run of the alert sender |

4. Sign up, create your company (standard permit types, inspections, induction questions, RAMS list and talks are added), add a site, print its gate QR poster, and invite the team from Settings.

The app switches to live mode only when all three `VITE_` variables are set.

## How it is built

- Vite, React and TypeScript (strict). React Router. One stylesheet, `src/styles.css`, themed from tokens at the top, with light and dark modes.
- **Every read and write is a Postgres function.** Tables are read-only to clients, and row level security decides what each person sees. Writes go through `security definer` functions that check the caller's role and enforce the rules: controls before approval, steps in order, all signatures before issue, an expired card refused at the gate. The app loads one snapshot per organisation (`org_snapshot`) and works out alerts, fatigue and due dates from it (`src/lib/derive.ts`).
- The same functions run against Supabase (live) or PGlite (demo), through `src/lib/backend.ts`. So the demo is the product, not a mock-up.
- Workers never log in. The gate uses `gate_*` functions keyed by each site's secret token. Replacing the code in Settings stops old posters working.
- Alerts: incident functions queue rows in `notifications`, and `api/send-notifications.js` emails them through Resend, to the site's signatory for that role or to the organisation's admins.

## Backlog

- Live CSCS card check through the CSCS Smart Check service (currently the card is self-entered and checked for expiry).
- Editors for permit types, inspection templates, induction questions and RAMS (seeded defaults are used today).
- Photo uploads on incidents and failed inspection items (Supabase Storage).
- SMS alerts to workers on site (emergency, closure) using the mobile captured at the gate.
- Offline support for poor signal: queue gate sign-ins and inspections and sync later.
- Reports and export: RIDDOR form pack, monthly safety statistics, permit register, and per-client audit pack.
- Biometric sign-in only after a DPIA, if a customer needs it.
