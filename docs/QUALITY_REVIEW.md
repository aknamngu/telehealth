# Telehealth quality review — 2026-12-31

Base: `backup/pre-exam-stable` (4b74d17), selected for feature completeness rather than the more limited `main`. The changes are a targeted engineering review, not a certification against ISO/IEC 25010, OWASP ASVS, clinical standards, or privacy legislation.

## Changes and rationale

| Quality dimension | Change |
| --- | --- |
| Functional suitability | Repair corrupted Vietnamese booking messages; validate ISO date, IDs and symptom input; prevent concurrent wallet debit from driving the balance below the fee. |
| Security | JWT claims must be actual access tokens; check active account and role; reject MFA challenge tokens at protected endpoints. Hash demo passwords; upgrade legacy plaintext upon successful login. |
| Confidentiality | Restrict profile access to self/admin, select only non-secret fields; remove fallback access to another user's dashboard. |
| Real-time security | Authenticate socket connections, validate room ownership and consultation consent, derive sender and doctor identity from server records, prevent arbitrary signaling or appointment completion, expire connections with their tokens. |
| Performance | Lazy-load route components; eliminate two duplicate Prisma providers/connection pools; atomic wallet debit. |
| Maintainability / reliability | Repeatable build and unit/integration tests in GitHub Actions; Node 24 for container and CI consistency; explicit production secret validation; restrict dev server hosts; bind MySQL host port to loopback. |
| Data protection | Demo seed explicitly requires ALLOW_DEMO_SEED=true and refuses production. No database records were modified by this review. |

## Local verification

- Baseline: frontend build succeeded, backend build succeeded, 13/16 existing unit tests passed (2 booking message encoding failures; 1 missing test ConfigService provider).
- Route bundle: first main JS bundle 518.60 kB (145.67 kB gzip) before lazy loading, 358.86 kB (111.97 kB gzip) after. This is bundle size, not measured page load time.
- API integration uses a mocked Prisma database, not real MySQL. Gateway authorization tests exercise handler logic with mocked sockets; they do not establish a real WebRTC connection.
- No Docker installation or MySQL server was available in the review environment. Frontend lint has pre-existing issues (including explicit any, React ref access, effect state updates); no blanket disabling of lint rules was done.

## Behavior changes

- Signing in and joining a real appointment is required for socket access. Each appointment's consent must be recorded before joining; unrelated users cannot subscribe.
- Ending a WebRTC call does not mark a consultation complete automatically. The existing doctor completion/prescription endpoint is responsible for clinical completion.
- SOS notices are restricted to the assigned doctor's room to avoid disclosing patient information to all connected users. A proper multi-doctor triage/assignment workflow is still needed. This demo is not an emergency dispatch service.
- The production backend requires explicit strong secrets. Credential rotation may invalidate sessions and existing 2FA/prescription verification data; plan migration before changing production secrets.
- For a disposable local DB only, an explicit seed can be run with `ALLOW_DEMO_SEED=true` after schema setup. It deletes records and must never be executed on any database with real users.

## Remaining work before production

- Reconcile historic Prisma migrations with the current schema (some tables/columns such as wallet/invoice and Casso fields are not represented by the migration history); test a clean migration and upgrade on a copy before touching existing data. For a **new empty local demo database only**, `npx prisma db push` can establish the current schema. Never use reset or accept-data-loss against real data.
- Run the complete Docker stack, test real MySQL transactions, booking conflicts and Casso callback replay, email delivery and QR verification.
- Test two devices and network conditions (STUN/TURN / reconnect / camera and screen sharing), doctor/patient consent and sign-out behavior.
- Introduce server-side session/socket revocation, rate limiting, audited role changes, log retention, secure media storage and dedicated emergency triage. The existing client localStorage token mechanism is not equivalent to secure cookie/session storage.
- Add dependency/security scanning, meaningful load tests, accessibility testing, detailed lint cleanup and split the large Dashboard/Clinic components.
- Build a production-grade reverse proxy/static host with HTTPS and configure database TLS. Review real payment, AI and medical-data handling separately before any use with actual patients. No clinical efficacy or compliance claim is made.
