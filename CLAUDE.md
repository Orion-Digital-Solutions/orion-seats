# Orion Seats

Internal event-booking app for Orion employees (Orion tenant only). People browse L&D and Impact Team events and reserve one seat per event. Team members manage their own team's events, and the super admin manages everything, including accounts.

Source of truth:
- `docs/reference/plan.md`: architecture, API, build phases, acceptance checklist.
- `docs/reference/orion-seats-artifact.html`: the visual and copy reference. Port it; do not redesign it.

If this file and the plan disagree, the plan wins. Fix this file to match.

## Stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 15, App Router, TypeScript, `output: 'standalone'`; pages and API in one container |
| Hosting | Azure Container Apps (East US), multi-stage Dockerfile, Node 26 alpine (runtime: plain Alpine + the node binary, ~190 MB), port 3000 |
| Auth | Auth.js v5 + Microsoft Entra ID provider, single tenant. Dev-only credentials provider behind `DEV_LOGIN=true` |
| Storage | Azure Blob Storage, private container `seats`, JSON blobs. `@azure/storage-blob` + `@azure/identity` (`DefaultAzureCredential`: managed identity in Azure, `az login` locally). Azurite when `STORAGE_EMULATOR=true` |
| Validation | Zod, with the same schemas on client and server |
| Client data | TanStack Query, 15-second polling paused when the tab is hidden, plus a refetch after each action |
| Styling | Plain CSS with variables ported from the artifact. No Tailwind or CSS framework. Fonts Outfit and Inter via `next/font` |
| Tests | Vitest (logic, permissions, storage), Playwright (key flows) |
| CI/CD | GitHub Actions: `ci.yml` on PRs (lint, test, build, no Azure access); `deploy.yml` on push to `main` (`production` environment, OIDC `azure/login`, image tagged with the commit SHA) |
| Time | Dates `YYYY-MM-DD`, times `HH:mm`, interpreted in `APP_TIMEZONE` (Africa/Cairo) on the server |

## Deployment

Container images live in GitHub Container Registry (ghcr.io), not Azure Container Registry. The workflow pushes with GITHUB_TOKEN; the Container App pulls with a read-only token stored as a Container Apps secret. No AcrPull or AcrPush roles.

## Folder layout

```text
CLAUDE.md
docs/reference/            artifact HTML and plan (read-only references)
src/app/
  (app)/page.tsx           home: banner, chips, events
  welcome/page.tsx         first-use page
  admin/users/page.tsx     super admin only
  api/                     route handlers (see the API table in plan.md); api/health is the public probe
src/components/            EventCard, SeatDots, EventDialog, Organizer (toggle + context), OrganizerPanel, Chips, Toast,
                           WelcomeClient, AdminUsers
src/auth.config.ts         edge-safe Auth.js config (Entra provider, middleware gate, jwt/session)
src/auth.ts                Auth.js instance, signIn hook, dev login provider
src/middleware.ts          signed-out pages → /signin, signed-out /api → 401; per-request nonce CSP
src/lib/
  users.ts                 provisionUser (first login), getUser (30 s cache), markOnboarded
  admin.ts                 listAccounts, inviteAccount, cancelInvite, changeRole, removeUser (last-super-admin guard)
  http.ts                  requireUser(), requirePageUser() (→ /welcome until onboarded), route() error mapping
  dev-login.ts             DEV_LOGIN rules and dev identities
  events.ts                getHomeData, createEvent, updateEvent, deleteEvent (rules + can())
  errors.ts                HttpError (status, message, optional headers such as Retry-After)
  log.ts                   structured JSON logs (ids only; emails redacted)
  rate-limit.ts            per-user in-memory limits: booking 10/10 s, writes 30/min (per instance)
  entra-signin.ts          tenant check + first-login provisioning for Microsoft sign-in
  export.ts                attendee CSV for the events a user may manage (BOM, CRLF, formula-safe cells)
  api-client.ts            browser fetch helper: api(), ApiError, SignedOutError
  bookings.ts              bookSeat (reservations → bookings, rollback), cancelSeat, removeAttendee
  reservations.ts          keep reservations/{uid} in step on event delete / re-time
  overlap.ts               overlaps(), findClash(): shared by server and client
  paths.ts                 blob paths and id patterns
  storage.ts               blob client, getJson, putJson, updateJson (ETag loop), listJson, deleteBlob
  permissions.ts           can(user, action, event?)
  time.ts                  Cairo-time helpers, relative labels
  schemas.ts               Zod schemas
src/styles/globals.css     tokens and card styles from the artifact
public/                    logo-light.png, logo-dark.png (wordmark fallback if missing)
scripts/screenshots.ts     app vs artifact screenshots, light and dark (Playwright)
scripts/seed-dev.ts        sample events, bookings and reservations into Azurite (STORAGE_EMULATOR only)
scripts/repair-reservations.ts  rebuild reservations/* from bookings/* (dry run unless --apply)
tests/                     unit (Vitest + Azurite), e2e (Playwright acceptance suite), support (shared Azurite starter)
scripts/e2e.ts             runs Playwright against a production build with its own Azurite and app
scripts/smoke-container.sh image smoke test (health, non-root, signed-out 401), used by CI
docker-compose.yml         Azurite for local development
infra/                     Bicep / az CLI, run once by hand
Dockerfile
```

## Commands

- `npm run dev` / `npm run build` / `npm start`
- `npm run typecheck`, `npm run lint`
- Local sign-in without Entra: set `DEV_LOGIN=true` (with `STORAGE_EMULATOR=true`) and use the role buttons on `/signin`.
- `STORAGE_EMULATOR=true npm run seed:dev -- --reset`: load the sample events into Azurite.
- `npm run repair:reservations [-- --apply]`: compare (and fix) reservations against bookings, for whatever storage the env points to.
- `npm run test:e2e [-- --grep <name>]`: build, then the Playwright acceptance suite (own in-memory Azurite and app on free ports; no Docker). One-time: `npx playwright install chromium`.
- `sh scripts/smoke-container.sh [image]`: container smoke test (needs Docker).
- `npm test`: Vitest. Starts its own in-memory Azurite on a free port with a random key; no Docker needed.
- Local storage for `npm run dev`: `docker compose up azurite` or `npm run storage:dev`, with `STORAGE_EMULATOR=true` (copy `.env.example` to `.env.local`).
- `docker build -t orion-seats:local .`: the production image. Run it with `STORAGE_EMULATOR=true` and an `AZURITE_CONNECTION_STRING` that reaches Azurite from the container.
- `az bicep build --file infra/main.bicep` / `az bicep lint --file infra/main.bicep`: check the templates (deploying is in `docs/deploy.md`).
- `npm run screenshots`: with Azurite seeded and the app running on :3000 with `DEV_LOGIN=true` (it signs in as the dev regular user), writes app and artifact PNGs to `screenshots/` (git-ignored) for side-by-side comparison. Run it after any UI change.

## Roles and permissions

Four roles, stored in `users/{oid}.json` and not in Entra: `super_admin`, `ld`, `impact`, `user`.

| Action | `user` | `ld` | `impact` | `super_admin` |
| --- | --- | --- | --- | --- |
| View events and rosters | Yes | Yes | Yes | Yes |
| Reserve and cancel own seat | Yes | Yes | Yes | Yes |
| Create event | No | L&D only | Impact only | Any team |
| Edit or delete event | No | L&D only | Impact only | Any event |
| Remove an attendee | No | L&D only | Impact only | Any event |
| Download attendee CSV | No | L&D events only | Impact events only | All events |
| See Organizer tools panel | No | Yes | Yes | Yes |
| Create accounts, assign roles | No | No | No | Yes |

Rules that follow:
- A member creating an event gets their own team; the server forces it. In the form, the Organizer dropdown is locked to their team, and only the super admin can choose either.
- Only a super admin can change an event's team, even through a hand-edited request.
- The last remaining super admin cannot be demoted or deleted.
- Organizer stats and CSV cover only the events the user may manage.
- The role is read from the user blob on each request (30-second in-memory cache). The session carries only `oid` and `email`.

## Blob data model

All blobs live in the private container `seats`. Lists come from listing blobs by prefix, with no index files.

| Path | Contents | Written by |
| --- | --- | --- |
| `users/{oid}.json` | `oid`, `email`, `name`, `role`, `onboarded`, `createdAt`, `lastLoginAt` | first login, super admin, welcome page |
| `invites/{sha256(email)}.json` | `email`, `role`, `createdBy`, `createdAt`; deleted once claimed | super admin |
| `events/{id}.json` | `id`, `title`, `team` (`ld` \| `impact`), `date`, `start`, `end`, `host`, `room`, `capacity`, `description`, `open`, `createdBy`, `createdAt`, `updatedAt` | L&D, Impact, super admin |
| `bookings/{eventId}.json` | `{ "attendees": [{ "uid", "name", "at" }] }` in booking order | booking API only |
| `reservations/{uid}.json` | `{ "items": [{ "eventId", "date", "start", "end" }] }`: one person's seats | booking API only |

- **First login:** if there is no user blob, use the invite's role if an invite exists (then delete the invite), else `super_admin` if the email is in `SUPER_ADMIN_EMAILS`, else `user`. Create the blob with `ifNoneMatch: '*'` and `onboarded: false`. If the user blob exists, update `lastLoginAt` and `name` only. `SUPER_ADMIN_EMAILS` applies only when a user record is first created.
- Emails are trimmed and lower-cased before matching or hashing. The invite file name is the SHA-256 hex of the normalised email (`inviteKey()` in `src/lib/users.ts`).
- **Bookings are the truth.** `reservations/*` is derived from them and can be rebuilt by a repair script.
- **Booking order:** (1) `updateJson` on `reservations/{uid}.json`, which returns 409 naming the clashing event if the new event overlaps one the user holds (same date and `startA < endB && startB < endA`; back-to-back is allowed); (2) `updateJson` on `bookings/{eventId}.json`, which refuses when the event is full, closed, past or already booked; (3) if step 2 fails, roll back step 1. Cancel and remove-attendee do the reverse: bookings first, then reservations.
- Deleting an event deletes its bookings blob and removes it from each attendee's reservations. On read, a bookings blob without an event counts as orphaned and is cleaned up.
- Lowering capacity below current bookings removes nobody; it only blocks new bookings.
- Field limits: title 100, host and room 80, description 400, capacity 1 to 500. End time is required and must be after the start.

## Rules

1. **All authorization runs on the server through `can(user, action, event?)`** in `src/lib/permissions.ts`. Every route handler runs `requireUser()` (401), then `can(...)` (403), then Zod validation (400), in that order: a forbidden request never reaches validation. Business rules live in `src/lib/*.ts` service functions that take the user and call `can()` themselves; route files stay thin. The UI calls `can()` only to decide what to show; hiding a button never counts as protection. Every cell of the permission table has a Vitest test.
2. **Every write to a shared blob goes through `updateJson(path, mutate)` with ETag conditions.** Use `ifMatch: etag` to update, or `ifNoneMatch: '*'` when the blob does not exist yet. On 412, re-read and retry up to 5 times with a jittered pause. After 5 failures, return 503 "Many people are booking right now, try again". Never check capacity, overlap or membership against values the client sent; check them inside the mutate function against the blob just read. Never use a blind `putJson` on `bookings/*`, `reservations/*`, or a `users/*` blob that already exists.
3. **The UI must match the artifact's CSS tokens and copy.** Port the `:root` variables exactly, for light and dark (`prefers-color-scheme` plus `data-theme`):
   - Colors: navy `#011B3C`, accent `#184C7E` light / `#70E9FF` dark, orange `#F4A261` buttons, jade `#0D9488` for "yours", team RGB `--team-ld` and `--team-impact`, `--spec-l`.
   - Components: the team cover gradients and glow, `.session` card styling, and the `spectrum(ratio)` function (`hsl(130·(1−r), 72%, 44%)`).
   - Seats: dots up to 80 seats and a progress bar above 80, with the you-dot in jade with a ring.
   - Copy, word for word: "Orion Seats" / "What's happening at Orion", the tagline, "Plenty of seats … Full", chips "All events / L&D / Impact Team / My seats", "You have N upcoming seats", "Find something to join", "Reserve a seat", "Cancel my seat", "N of M seats left", "Full", "Registration closed", "See who's going", "Show past events (N)", "N attended", "Confirm delete" / "Confirm remove" (4-second two-step), the dialog fields and the lowered-seats hint, toasts and empty states.
   - Use typographic apostrophes (’) as the artifact does.
   - Intentional differences, from plan.md: buttons appear by permission; the Demo bookings feature is dropped; End time is required; Reserve is disabled with "Clashes with <title>"; artifact copy that refers to claude.ai or "editors of this page" is reworded for this app.
4. **Never store secrets in code.** That includes client secrets, `AUTH_SECRET`, storage keys, connection strings for real accounts, and email addresses (including the bootstrap admin). Read them from environment variables at runtime. `.env*` stays git-ignored, and `.env.example` holds placeholders only. Production secrets live as Container Apps secrets, and GitHub holds only the non-secret tenant, subscription and client IDs. Storage uses managed identity, never account keys.

Hardening (Phase 9):
- Security headers: static ones in `next.config.ts` (`headers()`); the CSP with a per-request nonce in `src/middleware.ts`. Keep scripts free of inline code that lacks the nonce.
- Rate limits are per instance and only protect storage from bursts; correctness always comes from the ETag checks.
- Log with `log.info|warn|error(msg, { ids })` from `src/lib/log.ts`, never `console.*`, and never names, emails or request bodies.

Also:
- Render all text escaped; descriptions are plain text only.
- Booking is always a server call; the client never writes to storage.
- "Past" and "happening now" are computed on the server in `APP_TIMEZONE`.
- Work phase by phase as in plan.md. Start each phase in Plan mode, and keep each phase runnable before moving on.
