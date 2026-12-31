# Telehealth — recovery and reliable two-device demo, 2027-01-01

## Which branch is the real base?

| Historical branch | Finding |
| --- | --- |
| main (3cfce0e) | Old code line; does not include the full project built for the exam. |
| master (94b50c5) | Older call fix; missing later consent, OTP, QR, browser reminders, sourced vital signs and Casso commits. |
| fix/docker-prisma-dashboard and fix/final-telehealth (3a2346e) | Same commit; both are ancestors of the full feature branch. |
| feat/fr26-vitals-sources (e083ef5) | Later feature line including Casso, notifications, screen sharing, FR26; ancestor of the backup. |
| backup/pre-exam-stable (4b74d17) | Most complete feature line; contains additional origin/TURN changes. |
| debug/video-black-screen (a1a13ba) | One extra debug snapshot with backup files and broken text encoding in Clinic; not the recovery base. |
| fix/video-stream-ref-stable (1861f29) | Forked from older master; 3 PowerShell patch scripts, not the actual application fix; 47 commits behind the complete line. |
| audit/telehealth-quality (bdd7940) | Previous hardening on the complete backup branch. |

New work derives from audit/telehealth-quality and keeps its features and safety changes. It integrates the video concepts from the older patches directly into source code rather than merging the incomplete branch or running its string-replacement scripts.

## Confirmed root causes

1. **Schema/migrations drift.** Six tables (DoctorSchedule, PatientProfile, MedicationReminder, Review, Wallet, Invoice) were present in schema.prisma but absent from the entire historical migration SQL chain. User.isActive, DoctorProfile.status and MessageLog LONGTEXT were also absent. Invoice Casso fields never had a migration. Prisma generate produces client types, not SQL tables. New append-only migration reconciles the reconstructed historical schema; historic files were not modified.
2. **Startup commands.** Current compose overrides the Dockerfile commands, previously skipping migrate deploy. The production command also called dist/main while Nest actually emits dist/src/main.js. New configuration runs migrations before startup, then checks backend health before starting frontend.
3. **Two public URLs.** Vite used localhost:3000 in browser code, requiring a separate public backend URL and rebuild; remote browsers would request themselves. HTTP and Socket.IO URLs could differ. One /api and /socket.io proxy now serves both on the frontend's origin, including preview. Duplicate vite.config.js was removed so there is one config.
4. **WebRTC.** Conditional video DOM remount discarded srcObject; early ICE candidates were discarded before SDP; a momentary disconnected state ended the call; retry reused a closed peer. Stream refs, callback refs, queued ICE, explicit room acknowledgement, retry and explicit TURN config address these source-code defects. The global RTCPeerConnection monkey-patch is removed; screen sharing uses the active peer.
5. **Slow paths.** Reminder polling downloaded entire appointments with clinical relations every 30 seconds and restarted on route changes. New minimal near-term reminder endpoint and no overlapping poll. Added query indexes for appointment/date and chat/date, and SMTP timeouts. These are engineering improvements, not a measured production latency benchmark.

## Run with a NEW disposable demo database

1. Clone/switch this branch. Copy root env.example to .env and use independent development credentials; ensure any old VITE_API_URL / VITE_SOCKET_URL values are removed or set to /api and empty respectively. Set VITE_TURN_* only for a relay you control. Browser-exposed VITE_* credentials must be temporary.
2. To protect existing DB volumes, use a fresh Compose project name and separate host ports if another stack is running. Compose now uses project-scoped container and volume names. Stop any stack holding host ports 3306, 3000 or 5173 first; do not delete its volumes. If old dependencies persist, recreate only dependency volumes; never delete db_data to fix code.
3. Run `docker compose -p telehealth-demo --profile dev up --build`. Use the same `-p telehealth-demo` for all subsequent Compose commands. Backend applies tracked migrations before health passes. On the first run no users exist: for a disposable demo only, set ALLOW_DEMO_SEED=true in .env then recreate the backend and run `docker compose -p telehealth-demo --profile dev exec backend-dev npm run db:seed`. Never run demo seed on real data. Return ALLOW_DEMO_SEED=false afterwards.
4. Verify `http://localhost:5173/api/` returns the backend health greeting and localhost:5173 shows the frontend. Do not expose MySQL or backend port separately.
5. Run **one** of `cloudflared tunnel --url http://localhost:5173` or `ngrok http 5173` on the host. Both devices open the exact same HTTPS public URL. If using custom hostname, set TELEHEALTH_ALLOWED_HOSTS to that hostname. An ngrok interstitial must be accepted in each browser. Do not point a tunnel at the DB.
6. Patient logs in, books a real appointment with slot/symptoms, doctor confirms, both accept consultation consent, enable camera/mic. Patient invites, doctor opens incoming call. Verify both local and remote video, audio, chat, end call and retry. Call must have the real appointment ID (not a doctor ID).

## Existing database: stop on migration conflict

Do not run migrate reset, db push --accept-data-loss, drop, down -v, or seed. A DB previously updated via db push may already have part or all of the new migration; migrate deploy should visibly fail rather than silently rewrite data. Back up the DB and test on a restored copy. Inspect `npx prisma migrate status` and `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` (read-only). Reconcile missing columns/indexes on the clone; only mark a migration applied when **all** of its SQL has been verified as present, including indexes and foreign keys. If the migration failed partway through, follow Prisma's failed-migration recovery on the copy. This audit does not automate or authorize legacy DB modifications.

## Why TURN is separate

Cloudflare/ngrok carries HTTPS and Socket.IO signaling. WebRTC media normally flows directly between peers. STUN helps discover network addresses, but restrictive NAT/firewalls may require TURN relay. Tunnel working is not proof media works. For different networks, supply an authenticated TURN service reachable by both devices (prefer TCP/TLS fallback). Do not commit long-lived TURN credentials. A failed media connection now surfaces a network/TURN message.

## Verification scope

- Local frontend/backend build; 24 existing/backend regression unit tests, 8 mocked API tests, 3 WebRTC helper tests.
- Real HTTP proxy and real WebSocket transport through Vite dev and preview, simulated Cloudflare/ngrok Host headers; two Socket.IO clients exchange a signaling message against a mock server. This does not establish a live public tunnel or real media.
- Additional GitHub Actions job uses disposable MySQL 8.4, applies all migrations, checks schema drift, exercises real Nest API login, booking/wallet, consent, authenticated socket signaling and dashboards via Vite. It also runs two isolated Chromium browser contexts (mobile and desktop viewports), fake camera/mic, verifies both remote videos actually play and audio tracks arrive, then ends and redials. This test is not proof of cross-network or physical-device operation. Check job result before calling it verified.
- Local environment has no Docker/MySQL/tunnel binaries and Chromium failed to launch. Two real devices, actual public tunnel, TURN relay, Casso payment/SMTP and actual camera/audio still require verification. No clinical data was used or modified.
