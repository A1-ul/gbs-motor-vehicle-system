# PERMANENT GBS COMPANY GITHUB AND RENDER HOSTING POLICY

This policy is permanently binding for **GBS Motor Vehicle System (`gbs-motor-vehicle-system`)** and all GBS software systems tracked in [GBS_SYSTEMS_REGISTRY.md](./GBS_SYSTEMS_REGISTRY.md) unless explicitly changed by the GBS Owner.

---

## 1. Official Central GBS Account
- **Central Company Email:** `gabosei48@gmail.com`
- Used as the central owner account for GitHub, Render, Neon, and related GBS deployment services.
- Never create separate GitHub or Render accounts for individual GBS systems without explicit owner authorization.
- Never request, expose, or store account passwords, OTPs, API keys, or verification codes in project files or Git history.

## 2. GitHub Repository Governance
- One central GBS GitHub account manages independent repositories for each GBS system (`https://github.com/A1-ul/gbs-motor-vehicle-system`, production branch `main`).
- Never overwrite another GBS system's repository, never duplicate repositories unnecessarily, and never force-push or delete repositories without owner authorization.

## 3. Exclusive Approved Cloud Hosting Provider
- **Approved Cloud Hosting Provider:** **RENDER ONLY** (`https://render.com` / `*.onrender.com`).
- Strictly prohibited without explicit owner authorization: Vercel, Netlify, Railway, Firebase Hosting, or any other third-party hosting migration (`vercel.json`, `netlify.toml`, `railway.json` must never be introduced).

## 4. Individual Website Addresses & Automatic GitHub-to-Render Deployment
- Every independent GBS system operates on its own Render service and unique `.onrender.com` URL (for this system: `https://gbs-motor-vehicle-system.onrender.com`, service `srv-dchiillg1s2s73ert8ug`).
- Approved, tested changes pushed to `main` are verified by GitHub Actions CI (`.github/workflows/ci-cd.yml`) and automatically deployed by Render Blueprint auto-deploy.
- Never deploy one GBS system's changes into another GBS system's service.

## 5. Database, Security & Cross-System Isolation
- Production data runs exclusively on dedicated Neon PostgreSQL `neondb` (`APP_ENV=PRODUCTION`); Demo Sandbox runs exclusively on isolated Neon PostgreSQL `gbs_demo` (`DEMO_DATABASE_URL`).
- Only services marked `managementScope: "ACTIVE_TARGET"` in [gbs-systems-registry.json](../.build/gbs-systems-registry.json) may be touched by this repository's CI/CD or automation. All other GBS Render services (`gbs-system`, `gbs-nsms`, `gbs-nsms-db`, `gbs-hospital-system`, `gbs-loan-system`, `gbs-loan-redis`) are strictly `READ_ONLY_TRACKED_EXTERNAL`.

## 6. Mandatory 8-Field Automatic Deployment Report
After every deployment, `scripts/deploy-report.js` and `.github/workflows/ci-cd.yml` publish an automatic verification report covering:
1. Completed changes
2. GitHub push status
3. Commit ID
4. Render deployment status
5. Frontend deployment status
6. Backend deployment status
7. Production website URL
8. Any errors encountered
