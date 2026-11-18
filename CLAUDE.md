# CLAUDE.md

Brief for any Claude Code session working on this repo. Read README.md for what the product does.

## Owner and context

Built by Minshall Group as a generic product: health and safety for construction work on healthcare sites. The demo contractor (Calder Build), sites and people are fictional. Keep it generic: no client branding in the code.

## Rules that matter

- **All writes go through Postgres functions** in `supabase/migrations`. Never grant insert, update or delete on tables to clients. New features add a function that checks `require_role` and enforces the rule, plus a test in `supabase/tests/db.test.mjs`.
- **Schema changes are new migration files** (`002_...sql`), never edits to `001_init.sql` once it has run in production. The demo database rebuilds itself when the SQL changes (it hashes the files).
- **Gate functions are public.** Anything `gate_*` is callable by anyone holding the token. Never return another worker's data from them.
- **Demo and live share one code path.** Do not add demo-only branches in views. If the demo needs data, add it to `supabase/demo.sql`.
- TypeScript is strict with `noUnusedLocals`. Run `npm run typecheck` and `npm run test:db` before committing.

## House style

- UK English. No em dashes anywhere, including code comments and UI copy: use a colon, a hyphen or a full stop.
- Copy is plain and direct, written for site managers and trades. Name things the way people on site do: permit, RAMS, CSCS card, toolbox talk.
- Single light and dark theme from the tokens in `src/styles.css`. Semantic colours (ok, warn, bad) are separate from the accent.
