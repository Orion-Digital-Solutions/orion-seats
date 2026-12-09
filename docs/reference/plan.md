# Orion Seats: Architecture and Build Plan

Dec 9, 2026 · @Farida

## Summary

Your six decisions hold together and cost very little to run: one Next.js container on Azure Container Apps, Microsoft Entra ID sign-in, and JSON files in Azure Blob Storage instead of a database. The rest of this doc turns them into a build order for Claude Code, with the Orion Seats artifact as the visual and functional reference.

| # | Your decision | How the plan implements it |
| --- | --- | --- |
| 1 | Next.js, frontend and backend in one container | Next.js App Router with `output: 'standalone'`; pages and route handlers ship in one Docker image on Azure Container Apps |
| 2 | Blob Storage, no database VM | One private container holding small JSON blobs; access through managed identity, no keys; ETag conditional writes replace database transactions |
| 3 | Azure app registry for login | Entra ID app registration (single tenant, Orion only) with Auth.js v5 in the app |
| 4 | Empty user store; first login creates the user | On first sign-in the app writes `users/{oid}.json` with role `user` and `onboarded: false` |
| 5 | Four roles, team-scoped event rights, super admin manages accounts | `super_admin`, `ld`, `impact`, `user`; one central permission function enforced on the server |
| 6 | Welcome page on first use | `/welcome` shown while `onboarded` is false, then never again |

Three refinements I recommend, all small:

- **Pre-provisioning.** Decision 4 says the store starts empty, and decision 5 says the super admin creates accounts. Both work if "create account" means the super admin adds an email and a role in advance; the person's first login then claims that record. People who sign in without one still become regular users.
- **First super admin.** An empty store has nobody to promote, so an environment variable `SUPER_ADMIN_EMAILS` names the bootstrap admin(s). Anyone listed there becomes `super_admin` at first login. The address is deployment configuration, never code or the repo: it is set on the Container App and read at runtime. It only matters when a user record is first created, so later role changes made in the app are never overwritten by it.
- **Roles live in the app, not in Entra.** Storing the role in the user blob means the super admin changes roles from the app's own screen with no IT ticket, and the change applies on the next request.

Two things stay as in the artifact: the app is internal only (Orion tenant), and seats are per event, with one booking per person per event. One thing differs: a person cannot hold seats in two events whose times overlap, and the server enforces it.

## Architecture

One Docker image holds the whole app, and the only outside dependencies are Microsoft Entra ID for sign-in and one Blob Storage container for data.

&#91;embedded content: architecture · 1 container, 2 Azure services\]

The browser only talks to the container. The container reaches Entra to sign people in and Blob Storage to read and write JSON, using its managed identity so there are no storage keys to store or rotate. Pages and API share one deployment, so there is no CORS, no second service and no separate backend to host.

## Blob Storage data model

Three kinds of JSON blob in one private container named `seats`. At roughly 120 employees and a few hundred events a year, listing blobs by prefix is fast enough; no index files are needed.

| Path | Contents | Written by |
| --- | --- | --- |
| `users/{oid}.json` | `oid`, `email`, `name`, `role`, `onboarded`, `createdAt`, `lastLoginAt` | first login, super admin, welcome page |
| `invites/{email-hash}.json` | `email`, `role`, `createdBy`, `createdAt`; deleted once claimed | super admin |
| `events/{id}.json` | `id`, `title`, `team` (`ld` or `impact`), `date`, `start`, `end`, `host`, `room`, `capacity`, `description`, `open`, `createdBy`, `createdAt`, `updatedAt` | L&D, Impact, super admin |
| `bookings/{eventId}.json` | `{ "attendees": [{ "uid", "name", "at" }] }` in booking order | any signed-in user, through the booking API only |
| `reservations/{uid}.json` | `{ "items": [{ "eventId", "date", "start", "end" }] }`: one person's seats, used for the overlap check and "My seats" | the booking API only |

Why bookings are one blob per event: the artifact stores one document per user, which forces a read of every user to count seats. One blob per event gives a single place to check capacity and a single ETag to guard it (see the concurrency section). Names are copied into the attendee entry so the roster renders without extra reads.

Field names match the artifact (`team`, `capacity`, `open`, `host`, `room`) so the UI logic ports across with little change. Dates stay as `YYYY-MM-DD` and times as `HH:mm`, interpreted in the Cairo time zone (Africa/Cairo, set by an APP\_TIMEZONE variable so daylight saving is handled) on the server for "past" and "happening now" checks.

Users who sign in are matched by Entra object id (`oid`). If an invite exists for their email, the invite's role is applied and the invite blob is deleted.

## Roles and permissions

Regular users can only browse and book; team members manage events of their own team only; the super admin manages everything including accounts. In the artifact, any editor sees every Edit and Delete button; here those buttons appear only when the permission function allows them for that event.

| Action | Regular user | L&D member | Impact member | Super admin |
| --- | --- | --- | --- | --- |
| View events and rosters | Yes | Yes | Yes | Yes |
| Reserve and cancel own seat | Yes | Yes | Yes | Yes |
| Create event | No | L&D events only | Impact events only | Any team |
| Edit or delete event | No | L&D events only | Impact events only | Any event |
| Remove an attendee | No | L&D events only | Impact events only | Any event |
| Download attendee CSV | No | L&D events only | Impact events only | All events |
| See Organizer tools panel | No | Yes | Yes | Yes |
| Create accounts, assign roles | No | No | No | Yes |

Rules that follow from this:

- The Organizer dropdown in the event form is locked to the member's own team; only the super admin can choose either.
- Editing an event cannot change its team unless the user is a super admin, so a member cannot hand an event to the other team.
- A super admin cannot demote or delete the last remaining super admin.
- All checks run on the server in one function, `can(user, action, event?)`. The UI calls the same function only to decide what to show; hiding a button is never the protection.
- Role is read from the user blob on each request (with a 30-second in-memory cache), so a role change takes effect almost immediately and a demoted user loses access without waiting for their token to expire.

## Sign-in, first login and welcome page

Sign-in uses an Entra ID app registration limited to the Orion tenant, so only Orion accounts can reach the app.

**Entra setup**

1. Register an app named "Orion Seats", supported account types: single tenant.
2. Add a Web redirect URI: `https://<app-url>/api/auth/callback/microsoft-entra-id` (plus `http://localhost:3000/...` for development).
3. Create a client secret; store it as a Container Apps secret. Delegated permissions needed: `openid`, `profile`, `email`, `User.Read`.
4. Set "Assignment required" off, since every Orion employee may sign in; the app's own roles do the gating.

**Login flow**

1. The user opens any page; middleware sends unauthenticated visitors to Microsoft sign-in.
2. After the callback, the Auth.js `signIn` hook looks up `users/{oid}.json`.
3. Not found: check `invites/{email-hash}.json`; if present use its role, else if the email is in `SUPER_ADMIN_EMAILS` use `super_admin`, else use `user`. Write the new user blob with `onboarded: false`. A conditional create (`ifNoneMatch: '*'`) prevents a duplicate if two tabs sign in at once.
4. Found: update `lastLoginAt` and refresh the name from the token.
5. The session carries only `oid` and `email`; role is loaded from the blob on each request.

**Welcome page**

`/welcome` is shown when `onboarded` is false, and every other route redirects there until it is dismissed. It greets the user by first name, explains in three short cards how booking works (find an event, reserve a seat, cancel any time), shows the color legend from the artifact (plenty of seats to full), and ends with one button, "Show me what's on". The button calls `POST /api/me/onboarded`, sets the flag, and goes to the home page. Styling uses the artifact's tokens so it feels like the same product.

## UI and feature parity with the artifact

The artifact is the visual source of truth. Save its HTML into the repo as `docs/reference/orion-seats-artifact.html` before starting, and tell Claude Code to port its CSS variables, card styling and logic rather than redesign them.

| Area | What the artifact does | Port as |
| --- | --- | --- |
| Theme | Light and dark from `prefers-color-scheme`; navy `#011B3C`, cyan `#70E9FF` accent in dark, `#184C7E` in light; orange `#F4A261` buttons; jade `#0D9488` for "yours" | The same CSS variables in `globals.css`; fonts Outfit and Inter via `next/font` |
| Header | Orion logo (light and dark variants), "Organizer tools" button | Logo assets in `public/`; button shown to L&D, Impact and super admin; user menu with name and sign out |
| Intro | Large "Orion Seats" title, "What's happening at Orion", tagline, seat-color legend | Server component, same copy |
| Status banner | "You have N upcoming seats" with next event, or "Find something to join" | Client component fed by my bookings |
| Filter chips | All events, L&D, Impact Team, My seats | Client state; chip colors from team tokens |
| Event card | Team cover strip with icon, date line with relative label (Today, Tomorrow, In N days, Happening now), title, host, room, seat count, description | One `EventCard` component; cover gradients and glow copied from the artifact CSS |
| Seat dots | One dot per seat up to 80, color from green to red by fill ratio, your dot in jade with a ring; a progress bar above 80 | `SeatDots` component, same `spectrum(ratio)` function |
| Footer row | "N of M seats left" in spectrum color, Reserve button in matching color, Cancel my seat, Full, Registration closed | Same states and copy |
| Roster | Expandable "See who's going" with avatar and name; "(you)" marker | Names from the booking entry; initials avatar, or the Graph photo later |
| Past events | Faded cards behind a "Show past events (N)" toggle, "N attended" | Same |
| Organizer panel | Stats (upcoming events, seats booked, seats open), Add an event, CSV download | Stats scoped to the events the user may manage; CSV built on the server and downloaded |
| Event dialog | Title, organizer, date, start, end, host, location, seats, description, registration open; hint when lowering seats below bookings | Native `<dialog>` form, same fields and hint |
| Destructive actions | Two-step "Confirm delete" and "Confirm remove" for 4 seconds | Same pattern, no modal |
| Toasts and empty states | Bottom toast; empty messages per filter | Same copy |
| Live updates | Realtime snapshots | Polling every 15 seconds plus refetch after each action (see below) |

What changes on purpose:

- Edit, Delete, Remove and Add are shown by permission, not to every editor.
- The Demo bookings feature is dropped; it only existed for the artifact preview.
- Booking is a server call; the client never writes storage directly.
- Reserve is disabled on an event that overlaps one you already hold, and the card says which one it clashes with. Back-to-back events (one ends when the next starts) are allowed.
- End time is required, where the artifact leaves it optional, because the overlap check needs it. The event form marks it required.
- Live updates use polling (TanStack Query, 15 seconds, paused when the tab is hidden). Realtime push would need another service, and for this audience polling is enough.

## API routes and server rules

Every route handler starts with `requireUser()` (401 if signed out), then `can(...)` (403 if not allowed), then validates input with Zod (400). Responses are JSON.

| Route | Method | Who | Purpose |
| --- | --- | --- | --- |
| `/api/me` | GET | any user | Current user, role, onboarded flag |
| `/api/me/onboarded` | POST | any user | Mark welcome page as seen |
| `/api/events` | GET | any user | All events with attendee lists and my bookings |
| `/api/events` | POST | L&D, Impact, super admin | Create event; team forced to the member's team |
| `/api/events/{id}` | PUT | team owner, super admin | Edit event |
| `/api/events/{id}` | DELETE | team owner, super admin | Delete event and its bookings blob |
| `/api/events/{id}/book` | POST | any user | Reserve a seat (409 if full, closed or overlapping another of your events) |
| `/api/events/{id}/book` | DELETE | any user | Cancel my seat |
| `/api/events/{id}/attendees/{uid}` | DELETE | team owner, super admin | Remove an attendee |
| `/api/export/attendees` | GET | team members, super admin | CSV, limited to events the user may manage |
| `/api/admin/users` | GET, POST | super admin | List users; create an invite with email and role |
| `/api/admin/users/{oid}` | PATCH, DELETE | super admin | Change role; remove user (frees their upcoming seats) |
| `/api/admin/invites/{key}` | DELETE | super admin | Cancel a pending invite |

Server rules that must hold regardless of what the client sends:

- Booking is refused when the event is past, when `open` is false, or when the user already holds a seat.
- Booking is refused when the event overlaps another seat the user holds: same date, and each event starts before the other ends. End time is required, so every event has a known duration. The check runs on the server against `reservations/{uid}.json`, never against what the client reports.
- Capacity is checked against the bookings blob inside the conditional write, never against a number the client sent.
- Lowering capacity below current bookings is allowed and removes nobody; it only blocks new bookings, as the artifact's dialog hint says.
- Deleting an event deletes its bookings blob in the same handler; if the second delete fails, the next read treats a bookings blob without an event as orphaned and cleans it up.
- Text fields are length-limited as in the artifact (title 100, host and location 80, description 400, seats 1 to 500).
- Rendered text is escaped; descriptions are plain text only.

## Booking concurrency with blob ETags

The risk without a database is two people taking the last seat at the same moment. Azure Blob Storage solves this with ETags: every blob has a version tag, and a write can say "only succeed if the tag is still the one I read". The artifact used a lock with retries; ETags are simpler and also work if Container Apps runs several replicas.

1. Read `bookings/{eventId}.json` and keep its ETag (if the blob does not exist yet, the condition is "does not exist").
2. Check the event is open and not past, the user is not already in the list, and attendees < capacity.
3. Write the updated list with `conditions: { ifMatch: etag }` (or `ifNoneMatch: '*'` for the first booking).
4. If storage answers 412 (someone else wrote first), repeat from step 1, up to 5 times with a short random pause.
5. After 5 failures return 503 "Many people are booking right now, try again", the same message the artifact shows.

Cancel and remove-attendee use the same read, change, conditional write loop. The same helper, `updateJson(path, mutate)`, is used for every blob that more than one person can change, and Claude Code should write it once with a unit test that simulates a 412.

### No overlapping bookings

Because bookings are stored per event, a person's seats are spread over many blobs. A small per-person blob, `reservations/{uid}.json`, makes the overlap check one read and one guarded write. Its ETag also acts as a per-person lock, so two parallel bookings by the same person cannot both pass.

1. Update `reservations/{uid}.json` with the conditional write: if any existing item is on the same date and overlaps the new event, stop with 409 and name the clashing event; otherwise add the new item.
2. Update `bookings/{eventId}.json` with the capacity loop above.
3. If step 2 refuses (full) or fails, remove the item added in step 1.

Cancel and remove-attendee do the reverse: take the person out of the bookings blob, then out of their reservations. Deleting an event removes it from each attendee's reservations; changing an event's date or time rewrites those items, and a clash created this way is not auto-cancelled. If the server stops between two steps, the two blobs can disagree; bookings are the truth, and a small repair script can rebuild every reservations blob from them.

## Tech stack and repo structure

| Layer | Choice | Reason |
| --- | --- | --- |
| Framework | Next.js 15, App Router, TypeScript, `output: 'standalone'` | One deployable, small image |
| Auth | Auth.js v5 with the Microsoft Entra ID provider | Roles stay under app control |
| Storage | `@azure/storage-blob` with `@azure/identity` (`DefaultAzureCredential`) | Managed identity in Azure, `az login` locally |
| Validation | Zod | Same schemas on client and server |
| Client data | TanStack Query | 15-second polling, optimistic updates |
| Styling | Plain CSS with variables ported from the artifact | Exact visual match, no framework to fight |
| Tests | Vitest for logic, Playwright for the key flows | Booking race, permissions, first login |
| Local storage | Azurite emulator | Develop with no Azure account |
| Container | Multi-stage Dockerfile, Node 26 alpine (current LTS; Node 20 reached end of life in April 2026) | Image under 200 MB |

```text
orion-seats/
  CLAUDE.md                  rules Claude Code reads every session
  docs/reference/            artifact HTML and this plan
  src/app/
    (app)/page.tsx           home: banner, chips, events
    welcome/page.tsx
    admin/users/page.tsx     super admin only
    api/                     route handlers from the API table
  src/components/            EventCard, SeatDots, EventDialog, OrganizerPanel, Chips, Toast
  src/lib/
    auth.ts                  Auth.js config and first-login hook
    storage.ts               blob client, getJson, updateJson (ETag loop)
    permissions.ts           can(user, action, event?)
    time.ts                  Cairo-time helpers, relative labels
    schemas.ts               Zod schemas
  src/styles/globals.css     tokens and card styles from the artifact
  tests/                     unit and e2e
  infra/                     Bicep or az CLI scripts
  Dockerfile
```

## Build phases with Claude Code prompts

Work in nine phases, each ending in something you can run and check before the next starts. Paste each prompt into Claude Code in the repo root; start every phase in Plan mode so you can read the plan first. Commit after each phase.

### Phase 0: Repo and rules

Create the repo, copy the artifact HTML into `docs/reference/`, save this plan beside it, and add a `CLAUDE.md`.

```text
Read docs/reference/orion-seats-artifact.html and docs/reference/plan.md fully.
Create CLAUDE.md summarizing: stack, folder layout, the four roles and the
permission table, the blob data model, and these rules: all authorization on
the server via can(); all blob writes to shared blobs via updateJson with ETag;
UI must match the artifact's CSS tokens and copy; never store secrets in code.
Do not write app code yet.
```

### Phase 1: Scaffold and static UI

Goal: the home page looks identical to the artifact, using hard-coded sample events.

```text
Scaffold Next.js 15 (App Router, TypeScript, no Tailwind). Port the artifact's
CSS variables, fonts (Outfit, Inter), light/dark theme, header, intro, legend,
filter chips, status banner, EventCard with team covers, SeatDots, past-events
toggle and roster. Use a local sample-data module with 6 events (both teams,
one full, one past, one with 100 seats). No auth or storage yet. Run it and
screenshot light and dark; compare against the artifact and fix differences.
```

### Phase 2: Storage layer

```text
Implement src/lib/storage.ts with @azure/storage-blob: getJson, putJson,
updateJson(path, mutate) with ifMatch/ifNoneMatch and a 412 retry loop (5
tries, jittered), listJson(prefix), deleteBlob. Use DefaultAzureCredential in
Azure and the Azurite connection string when STORAGE_EMULATOR=true. Add Vitest
tests, including two concurrent updateJson calls on one blob where neither
update is lost. Add docker-compose for Azurite.
```

### Phase 3: Sign-in and first login

```text
Add Auth.js v5 with Microsoft Entra ID (single tenant from env vars). In the
signIn callback: load users/{oid}.json; if missing, apply invite role, else
role super_admin if the email is in the SUPER_ADMIN_EMAILS environment
variable (comma-separated, read at runtime; never hard-code any address in
source, tests or docs, and put only a placeholder in .env.example), else role
'user'; create with ifNoneMatch '*'; set onboarded:false. Add requireUser()
and middleware that sends signed-out visitors to sign-in. Add a dev-only
credentials provider behind DEV_LOGIN=true so I can test all four roles
locally without Entra.
```

### Phase 4: Permissions and events API

```text
Implement permissions.ts with can(user, action, event?) matching the table in
CLAUDE.md, with Vitest tests for every cell. Implement GET/POST events and
PUT/DELETE events/{id} with Zod validation (end time required and after start): members may only create or edit
events of their own team, team cannot change unless super admin, deleting an
event deletes its bookings blob. Replace the sample data in the UI with API
data via TanStack Query (15-second polling).
```

### Phase 5: Booking

```text
Implement POST/DELETE /api/events/{id}/book and DELETE attendees/{uid}.
Store each person's seats in reservations/{uid}.json. Booking = (1) updateJson
on the person's reservations, refusing with 409 if the event overlaps one they
hold (same date, startA < endB and startB < endA; end time is required;
back-to-back is allowed), then (2) updateJson on bookings/{eventId}.json,
refusing when full, closed, past or already booked, and rolling back step 1 on
failure. Wire Reserve (disabled with a 'Clashes with <title>' message), Cancel
my seat, the status banner, My seats filter, spectrum colors and the you-dot.
Tests: 20 parallel bookings on a 5-seat event give exactly 5; one person
booking two overlapping events in parallel ends with exactly one.
```

### Phase 6: Organizer tools

```text
Port the Organizer panel, event dialog (add and edit, with the lowered-seats
hint), two-step confirm for delete and remove, stats scoped to events the user
may manage, and the attendee CSV export. Show Edit, Delete, Remove, Add only
when can() allows. Lock the Organizer dropdown to the member's team.
```

### Phase 7: Welcome page and user admin

```text
Add /welcome with the greeting, three how-it-works cards and legend, and the
"Show me what's on" button that calls POST /api/me/onboarded. Redirect to
/welcome while onboarded is false. Add /admin/users for super admins: list
users with role dropdowns, an "Add account" form (email and role, creates an
invite), remove user, and the last-super-admin protection.
```

### Phase 8: Container and Azure deployment

```text
Write a multi-stage Dockerfile for the Next.js standalone build and a
/api/health route that also checks it can reach storage. Write infra scripts
(Bicep preferred) for: resource group, storage account and private container,
Container Apps environment and app with system-assigned managed identity, and
the Storage Blob Data Contributor role assignment. The app pulls its image from
GHCR (ghcr.io) using a registry setting with a read-only token supplied as a
parameter and stored as a Container Apps secret; never put the token in the
repo. These scripts run once by hand, not in the pipeline. Then add two GitHub
Actions workflows: ci.yml on pull requests (lint, tests, build, no Azure
access) and deploy.yml on push to main that uses the 'production' environment,
signs in to Azure with azure/login using OIDC, logs in to ghcr.io with the
built-in GITHUB_TOKEN (permissions: id-token write, packages write, contents
read), builds the image tagged with the commit SHA, pushes it to
ghcr.io/<org>/<repo>, and runs az containerapp update with that image. Read
tenant, subscription and client IDs from GitHub variables. Document every
manual Entra, Azure and GitHub step in docs/deploy.md.
```

### Phase 9: Hardening and acceptance

```text
Add Playwright tests for the acceptance checklist in docs/plan.md. Run an
accessibility pass (keyboard, focus, contrast, reduced motion), add security
headers, rate limiting on booking, and structured logging. Fix anything found
and report which checklist items pass.
```

## Azure setup and deployment

| Resource | Setting |
| --- | --- |
| Resource group | One, for example `rg-orion-seats` in East US |
| Storage account | Standard LRS, hot tier, public blob access disabled, container `seats` private; soft delete for blobs enabled (7 days) so a wrong delete can be undone |
| Image registry | GitHub's registry (ghcr.io): a private package in the Orion organization, pushed by the workflow with its built-in token; the Container App pulls it with a read-only token stored as a Container Apps secret |
| Container Apps environment and app | Ingress external, HTTPS only, target port 3000; min replicas 1 for no cold start (0 saves money but the first visit after idle is slow) and max 3 |
| Identity | System-assigned managed identity on the app with role Storage Blob Data Contributor scoped to the storage account |
| Secrets | Entra client secret and `AUTH_SECRET` as Container Apps secrets, referenced as env vars |
| Environment variables | `AUTH_MICROSOFT_ENTRA_ID_ID`, `..._SECRET`, `..._TENANT_ID`, `AUTH_SECRET`, `AUTH_URL`, `AUTH_TRUST_HOST`, `STORAGE_ACCOUNT_NAME`, `SUPER_ADMIN_EMAILS` |
| Custom domain | Optional, for example `seats.orion360.com`; add the same URL as a second redirect URI in the app registration |

Deploy order:

1. Create the resources and the app registration; note the tenant id and client id.
2. Build and push the image; create the Container App; assign the storage role to its identity.
3. Add the redirect URI using the app's generated URL, then redeploy with `AUTH_URL` set.
4. Set `SUPER_ADMIN_EMAILS` to the bootstrap admin's address in the Container App settings (not in code), sign in as that address, open Admin, and invite the L&D and Impact members with their roles.
5. Share the link with employees; they land on the welcome page on first visit.

Cost: this setup uses only small, pay-as-you-go services (a small always-on container, and a storage account holding a few megabytes), so it should cost far less than a database VM. Check the figure for your region with the Azure pricing calculator before committing.

### Deploying with GitHub Actions

The repo lives in the Orion GitHub organization, private, with `main` protected so changes arrive through pull requests.

- **Pull requests** run lint, tests and a build. They have no access to Azure.
- **Merging to `main`** starts the deploy workflow. It waits for approval on a GitHub Environment named `production`, signs in to Azure, builds the image tagged with the commit, pushes it to GitHub's registry (ghcr.io) and points the Container App at it.
- **Sign-in uses OIDC, not a stored password.** A deployer identity in Entra is set to trust workflows from this repo's `production` environment only. GitHub holds three non-secret variables: tenant ID, subscription ID and the deployer's client ID.
- **Deployer permissions:** Contributor on the resource group only; it needs no registry role, because the workflow pushes to GitHub's registry with its built-in token.
- **Secrets stay in Azure.** The Entra sign-in client secret and `AUTH_SECRET` live as Container Apps secrets and never in GitHub or the repo. So does the read-only token the app uses to pull its image.
- **Infrastructure is created once** by hand or with the infra script, so the pipeline only updates the app and needs no broad rights.

To ask IT for, in addition to the subscription and the employee sign-in app registration: a second Entra identity for deployment with a federated credential for this repo, and confirmation that GitHub Actions and Environments are allowed in the organization.

Image pulls need one extra secret, and it is the trade-off of using GitHub's registry. The image is private, so the Container App must present a token with the `read:packages` permission. Create it from a shared service account in the organization rather than a personal account, record its expiry date, and store it only as a Container Apps secret. If the token expires or the account is removed, the running app keeps working but new deployments fail to pull until the token is renewed. Some organizations block classic personal access tokens; if so, ask an organization owner to allow this one.

## Acceptance checklist

The app is done when every line passes. Claude Code uses this list in Phase 9. Ticked items pass in `npm test` and `npm run test:e2e` (see Phase 9 commit); the two open items need the real Azure deployment.

- [x] Home page matches the artifact in light and dark mode: cards, team covers, seat dots, legend, chips, banner.
- [ ] A signed-out visitor is sent to Microsoft sign-in; an account from another tenant cannot sign in. *(Locally verified: redirect and 401 in Playwright, tenant check in Vitest, container smoke test in CI, template has no keys. Final check after the first Azure deployment, see docs/deploy.md section 10.)*
- [x] First login creates `users/{oid}.json` with role `user` and shows the welcome page once; the second login goes straight to the home page.
- [x] A regular user sees no Edit, Delete, Add or Organizer tools, and direct API calls to create, edit or delete return 403.
- [x] An L&D member can create, edit and delete L&D events but gets 403 on Impact events, and the reverse.
- [x] Event team cannot be changed by a team member, even by editing the request.
- [x] 20 simultaneous bookings on a 5-seat event produce exactly 5 bookings.
- [x] Booking a past, closed or full event is refused; the user cannot hold two seats in one event.
- [x] Booking an event that overlaps one you already hold is refused with the clashing event named; back-to-back events are allowed; two parallel bookings of overlapping events by one user leave exactly one.
- [x] Creating or editing an event without an end time, or with an end that is not after the start, is rejected.
- [x] No email address appears in the source code or repo; changing `SUPER_ADMIN_EMAILS` affects only users created afterwards.
- [x] Cancelling frees the seat and the card updates within 15 seconds on another browser.
- [x] The super admin can invite an email with a role, change a role, remove a user, and cannot remove the last super admin.
- [x] A user invited as Impact member has that role at first login.
- [x] CSV export contains only events the user may manage.
- [ ] The container starts from the Docker image, passes `/api/health`, and reads and writes blobs using managed identity with no storage keys in settings. *(Locally verified: redirect and 401 in Playwright, tenant check in Vitest, container smoke test in CI, template has no keys. Final check after the first Azure deployment, see docs/deploy.md section 10.)*
- [x] Keyboard-only use works for booking and the event dialog; focus is visible; reduced-motion is respected.

## Risks and open questions

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Blob Storage has no queries or transactions | Slow listing if events grow into the thousands | Fine at Orion's scale; if it grows, add a small `events-index.json` or move to Table Storage |
| Two people edit the same event | Last save wins | Add ETag to the edit form later; low priority |
| Polling instead of live push | Seat counts up to 15 seconds old | The booking call is always authoritative, so no overbooking, only a slightly stale display |
| Roles only in the app | A person's removal from Orion does not remove their blob | Entra still blocks sign-in; add a yearly clean-up of inactive users |
| Single region, single storage account | Outage means downtime | Acceptable for an internal events app; blob soft delete protects against mistakes |

Decisions confirmed, and what is still open:

- Overlapping events cannot be booked by the same person; the server enforces it.
- Only the super admin assigns roles. L&D and Impact members cannot add members.
- Notifications are out of scope; Microsoft Graph can be added later without changing the data model.
- Azure region is East US; event times use the Africa/Cairo time zone.
- The first super admin comes from the `SUPER_ADMIN_EMAILS` setting, not from code.
- Still open: which Azure subscription the infra scripts should target.
- End time is required on every event; the form and the API reject an event without one, or with an end that is not after the start.
