# DoAnTeleHealth

![CI](https://github.com/aknamngu/telehealth/actions/workflows/ci.yml/badge.svg?branch=fix/telehealth-reliable-demo)
![Docker Compose](https://img.shields.io/badge/docker--compose-ready-0ea5e9)
![Stack](https://img.shields.io/badge/stack-NestJS%20%7C%20React%20%7C%20Prisma-111827)

Telehealth full-stack project với giao diện cao cấp, backend NestJS, frontend React + Vite, Prisma, Docker Compose và GitHub Actions.

## Structure

- `telehealth-backend`: API, Prisma, WebSocket, auth, appointments
- `telehealth-frontend`: landing page và phòng khám online

## Quick Start

### Local dev

```bash
cd telehealth-backend
npm install

cd ../telehealth-frontend
npm install
```

```bash
cd telehealth-backend
npm run start:dev
```

```bash
cd ../telehealth-frontend
npm run dev
```

### Docker profiles

```bash
docker compose --profile dev up --build
```

- Frontend dev: `http://localhost:5173`
- Backend dev: `http://localhost:3000`
- DB: `localhost:3306`

```bash
docker compose --profile prod up --build
```

- Frontend prod: `http://localhost:4173`
- Backend prod: `http://localhost:3000`
- DB: `localhost:3306`

## One public URL for a two-device demo

Run the dev stack and expose **only the frontend** port:

```bash
docker compose --profile dev up --build
cloudflared tunnel --url http://localhost:5173
# OR (with your own ngrok account and configuration):
ngrok http 5173
```

Both devices open the **same HTTPS URL**. The frontend proxies `/api` and
`/socket.io` to NestJS automatically. Do not set either browser URL to localhost:3000.
For different Wi-Fi/mobile networks, configure a working TURN relay.
See [recovery and two-device test guide](docs/RELIABLE_DEMO.md).

## Environment

Copy these files before running:

- Copy root `env.example` to `.env` for Docker Compose.
- For direct local backend runs, create `telehealth-backend/.env` with a local MySQL `DATABASE_URL`.
- Node.js 24 is used by CI and Docker. For production configure three independent random secrets (`JWT_SECRET`, `TWO_FACTOR_ENCRYPTION_KEY`, `PRESCRIPTION_SIGNING_KEY`), a strong database password and the matching database URL, SMTP and permitted `FRONTEND_URL`. Keep these values outside Git. Existing demo secrets must not be reused.
- See [recovery and two-device guide](docs/RELIABLE_DEMO.md) and [prior quality review](docs/QUALITY_REVIEW.md). Never reset an existing DB to fix migration drift.

## Build checks

```bash
cd telehealth-backend
npx prisma generate
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand

cd ../telehealth-frontend
npm run build
```

## CI

GitHub Actions is configured in [\.github/workflows/ci.yml](.github/workflows/ci.yml) to build both apps on push and pull request.

## GitHub workflow

```bash
git add .
git commit -m "Update telehealth project"
git push origin main
```

If your friend clones the repo:

```bash
git clone https://github.com/aknamngu/telehealth.git
```

Then install dependencies and run either the local dev commands or the Docker profile commands above.