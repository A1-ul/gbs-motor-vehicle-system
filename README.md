# GBS UIMDES — Universal Intelligent Machine Diagnostic & Engineering System (`GBS_MOTOR_VEHICLE_SYSTEM`)

**Company:** GBS COMPANY OF MANAGEMENT SYSTEMS  
**Architecture:** Multi-Tenant Full-Stack Enterprise Engineering Platform  
- **Backend (`server.js` + `backend/src/`)**: Strict CommonJS (`require`/`module.exports`), Express 4, Socket.IO (`/telemetry`, `/consultation`, `/developer`), PDFKit, Zod, Helmet, Rate Limiting, AES-256-GCM encryption, TOTP MFA  
- **Database**: PostgreSQL 18 authoritative database (`90` domain tables + `schema_migrations`, `9` versioned SQL migrations + exact `001_down`–`009_down` rollbacks + idempotent reference catalogs)  
- **Background Queues**: BullMQ (`Redis >= 5.0`) with automatic `POSTGRESQL_DURABLE_QUEUE_FALLBACK` (`durable_job_queue`)  
- **Frontend (`frontend/`)**: React 18, Vite 5, Tailwind CSS, Three.js (`r170` 3D Exploded Digital Twin), OpenStreetMap Leaflet (Developer-only Live GPS), Web Speech API AI Voice Assistant, 14 Real-Life PNG Photographic Assets  

## Local Development & Verification

```powershell
copy .env.example .env
npm install
npm --prefix frontend install --include=dev
npm --prefix frontend run build
npm run migrate:up
npm run startup:verify
npm test
npm start
```

## CI/CD & Render Cloud Deployment (`*.onrender.com`)

- **GitHub Actions CI/CD**: Defined in `.github/workflows/ci-cd.yml` (runs Vite build, PostgreSQL 18 migrations, `startup:verify`, all 12 Jest test suites on `push`/`pull_request` to `main`, and optionally triggers `secrets.RENDER_DEPLOY_HOOK_URL`).
- **Render Blueprint**: Defined in `render.yaml` (`gbs-motor-vehicle-system` single Web Service + managed PostgreSQL database `gbs-uimdes-db`, automatic boot migrations/seeding via `server.js` when `RUN_MIGRATIONS_ON_BOOT=true`, health check `/api/v1/health`, and `RENDER_EXTERNAL_URL` + dynamic same-origin CORS verification).
