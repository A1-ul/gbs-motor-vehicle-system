# 15. Performance, Concurrency & Load Test Report

**Test Date:** 2026-12-22  
**Suites Executed:** `phase67-cde-security-penetration-performance.test.js` (60-request concurrent HTTP burst), `phase33-pool-load-recovery.test.js` (64-request multi-institution concurrency/isolation/leak/recovery), `phase36-offline-central-engine.test.js` (restart & DB outage recovery)

---

## 1. Phase 19 Concurrent HTTP Burst Load Results (`phase67`)
- **Load Profile:** `60` simultaneous concurrent HTTP requests against a single bound Express HTTP server across 6 live endpoints (`/health`, `/health/central-engine`, `/integration-adapter/manifest`, `/central-control/registry/integration-plan`, `/central-control/observability/monitoring/dashboard`, `/central-control/dr/vault-status`).
- **HTTP 200 Success Rate:** **`60 / 60` (`100.0%`)**
- **HTTP 5xx Error Rate:** **`0 / 60` (`0.0%`)**
- **Total Burst Completion:** `13.085 s` (across 3 queued waves on single-host `max=20` PostgreSQL pool)
- **PostgreSQL Pool Leaks After Drain:** **`0`** (`pool.waitingCount === 0`)

## 2. Multi-Institution Pool Engine & Recovery Benchmarks (`phase30`–`phase36`)
- **64-Request Multi-Institution Stress Test (`phase33`):** `64/64` succeeded with strict tenant data isolation, zero leaked clients, and automatic `80% WARNING` / `95% CRITICAL` pool saturation alerting.
- **Composite Multi-Tenant Indexes (`Migration 014`):** 11 composite indexes across hot tenant-scoped tables eliminating full-table sequential scans as tenant volume scales.
- **Maintenance Guard Cache (`app.js`):** 5-second TTL in-memory cache with instant invalidation on developer toggle, avoiding per-request DB lookup overhead.
- **Offline & Outage Resilience (`phase36`):** Verified clean `ONLINE -> DEGRADED -> ONLINE` transition during transient database outage and full server shutdown/restart recovery with zero pool leaks.

## 3. Live Render Production Verification (`https://gbs-motor-vehicle-system.onrender.com`)
- **`live-verify.js` End-to-End Suite:** **`12 / 12 PASSED`** (HTTPS SPA, PostgreSQL health, Startup Verification, API metadata, 14 PNG assets, Vite JS/CSS bundles, 6-role Demo Sandbox create/login/read-back/teardown, Hidden Developer Portal protection, Socket.IO realtime handshake, mobile viewport, HTTP→HTTPS 301 redirect).
- **Accessibility Baseline (WCAG 2.1 AA):** Valid `<html lang>`, mobile viewport meta, semantic controls & `aria-label`/`<label>` landmarks across Main Login, AppShell, DetailPageLayout, and Developer Portal.
