# Event platform

Next.js + TypeScript, PostgreSQL via Prisma. Mobile-first web app (installable PWA planned in Step 5B).

## Run it locally (Windows or anywhere)

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env`. Put your local Postgres URL in **both** `DATABASE_URL` and `DIRECT_URL`, and set `TICKET_SECRET` (the command to make one is in the file).
3. First-time database setup (these create the committed migrations):
   - `npx prisma migrate dev --name init`
   - `npm run db:checks` (adds the integrity-rules migration), then `npx prisma migrate dev`
   - `npm run db:seed` (adds the event types)
4. `npm run dev` and open http://localhost:3000

If you set the project up before Step 5A: delete the old `prisma/migrations` folder, run `npx prisma migrate reset --force`, then do step 3. This wipes your local test data (names changed, so the old tables cannot be migrated).

## Upgrading to Step 6 (ticket list, free time picker, cover photos)

No data is lost:

1. `npm install` (adds `@vercel/blob`).
2. `npx prisma migrate dev --name ticket_catalogue_and_covers`
3. `npm run db:seed` (adds the standard ticket types).
4. Optional: `BLOB_READ_WRITE_TOKEN` in `.env` for cover photos. Without it, photos are saved under `public/uploads` while you develop.

Old tickets keep their names. New events choose ticket types from the standard list.

## Upgrading from Step 5A to 5B

Ticket secrets changed shape (the QR now carries a derived credential and only hashes are stored), so old test tickets cannot be migrated:

1. Add `TICKET_SECRET` to `.env`.
2. `npx prisma migrate reset --force` (wipes local test data), then `npx prisma migrate dev --name credentials`.
3. `npm run dev`. Sign up again and make new tickets.

## Trying the installable app and offline scanner

The service worker only runs in a production build, so use:

    npm run build
    npm start

then open it over https (a dev tunnel or your Vercel URL) and follow `docs/DEVICE_TESTING.md`.

## Tests

1. Create a second, empty database for tests: `CREATE DATABASE events_test;`
2. Copy `.env.test.example` to `.env.test` and set `TEST_DATABASE_URL`. The name must contain "test": the tests wipe it.
3. `npm test`

`npm test` also runs the scanner engine tests, which need no database. The tests cover simultaneous registrations for the last ticket, duplicate registrations, invitation limits, approvals, check-in races, offline reconciliation, tenant isolation, event/series rules, and the database's own integrity rules.

## Deploying to Vercel

See `DEPLOY_VERCEL.md`.

## Docker (paused)

The Dockerfile and `docker-compose.yml` still work but are not the deployment path for now. The migrate step needs committed migrations; set `ALLOW_DB_PUSH=1` only for a throwaway local database.

## What exists

- Organizer signup/login with server-side sessions (revocable), several organizations per user, and an explicit active organization
- Events (single, tour, multi-day, recurring), ticket types, invite links with atomic limits and expiry, public pages, guest registration, approvals, tickets with QR codes
- Installable app (manifest, service worker) whose scanner starts offline; guest list saved on the phone as hashes only, deleted at expiry and at logout; every scan shown as pending, confirmed or changed after sync
- Three separate ticket identifiers: a private link secret (stored hashed), a QR credential (derived, never stored), and a printed code (not a secret)
- Organizers can copy a fresh ticket link for any guest (to send on WhatsApp) until email delivery arrives
- Rate limiting backed by Upstash Redis (in-memory fallback locally)
- Standard ticket-type list (searchable), with organizers able to suggest new types
- Event times typed in the event's own time zone, any hour and minute; doors set separately
- Cover photos on events, shown on event pages, lists and tickets
- Plan and requirements for the App Store and Google Play: `docs/MOBILE_APPS.md`
