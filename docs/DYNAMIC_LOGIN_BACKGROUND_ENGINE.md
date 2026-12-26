# GBS Universal Dynamic Personalised Login Background System (GBS-DLBS-V1)

## 1. Architecture Overview
The **Universal Dynamic Personalised Login Background System** enables every individual user across every GBS software product and institution to display their exact uploaded or live-camera-captured official profile photograph as their personalised login-page background while defaulting cleanly to a real-life GBS branded background (`/assets/images/login-hero-headquarters.jpg`) until an official photograph is uploaded.

### Core Identity Rule
- **Strict Individual Identity Authority:** Backgrounds resolve exclusively by `(user_id, tenant_id, product_code)` using recognized account identifiers (`email` or active `staff_id_number`).
- **Zero Role-Based Assignment:** Job titles, roles, departments, and professional categories are **never** used to select or assign a user's personal photograph.
- **Separation of Identification and Authentication:** Pre-authentication background resolution never grants access, never weakens password/MFA/RBAC checks, and never leaks user names, roles, or account existence.

---

## 2. Database Schema (Migration 041 & Rollback 041)
- **`public.user_profile_images`**: Persistent PostgreSQL `BYTEA` storage bound to `(tenant_id, user_id, product_code)` with `image_version`, `mime_type` (`image/jpeg`, `image/png`, `image/webp`), `byte_size` (<= 5 MB), `sha256_hash`, `capture_source` (`FILE_UPLOAD`, `LIVE_CAMERA`, `STAFF_ID_SYNC`), `approval_status`, and `is_active`.
- **`public.users` (additive columns)**: `profile_image_id`, `personalised_login_background_enabled`, `profile_image_version`, `profile_image_updated_at`.
- **`public.tenants` (additive policy columns)**: `personalised_login_bg_policy_enabled`, `require_profile_photo_for_staff`.
- **`public.login_background_events`**: Privacy-safe technical audit & security event trail (zero raw image bytes or pre-auth PII).
- **High-Concurrency Indexes**: `idx_user_profile_images_user_active`, `idx_user_profile_images_tenant_created`, `idx_users_email_lower_tenant`, `idx_login_background_events_tenant_created`, `idx_login_background_events_type_created`.

---

## 3. Universal API Contract (`GBS-DLBS-V1`)

| Endpoint | Access | Purpose |
|---|---|---|
| `GET /api/v1/login-background/contract` | Public | Reusable cross-product GBS integration contract |
| `POST /api/v1/login-background/resolve` | Public (Rate-Limited) | Privacy-preserving pre-auth resolution returning default GBS fallback or signed short-lived render URL |
| `GET /api/v1/login-background/render/:token` | Signed Token (5m TTL) | Controlled image byte stream (`Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`) |
| `GET /api/v1/login-background/me` | Authenticated User | Current user's photo status, version, preview URL & toggle state |
| `GET /api/v1/login-background/me/image` | Authenticated User | Authenticated preview bytes for the current user |
| `POST /api/v1/login-background/me/photo` | Authenticated User | Magic-byte validated file upload or live camera capture |
| `DELETE /api/v1/login-background/me/photo` | Authenticated User | Removes photo & reverts to standard GBS background |
| `PATCH /api/v1/login-background/me/preference` | Authenticated User | Enable/disable personalised login background without deleting photo |
| `GET / PUT /api/v1/login-background/tenant/policy` | `TENANT_ADMIN` | Organization-wide enable/disable policy, staff photo requirement & coverage metrics |
| `GET /api/v1/dev-control/login-background/health` | `DEVELOPER` | Cross-tenant image storage, active accounts & 7-day security event monitoring |

---

## 4. Security & Multi-Tenant Guarantees
1. **Binary Magic-Byte Validation (`image-validator.service.js`)**: Inspects raw file bytes (`FF D8 FF`, `89 50 4E 47 0D 0A 1A 0A`, `RIFF....WEBP`) and rejects SVG, HTML, PHP, shell scripts, and PE/ELF executables with `400 LOGIN_BG_INVALID_IMAGE`.
2. **Multi-Institution Ambiguity Protection**: If an identifier appears across multiple institutions without an explicit `tenantCode`, the resolver refuses to guess and returns the default GBS background (`requiresOrganizationContext: true`).
3. **Zero Cross-Account Browser Caching**: Signed render responses set `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0`; `MainLoginPage.jsx` tracks monotonic request sequence IDs and clears previous background state immediately on input clear, account switch, error, or unmount.
4. **Automatic Synchronization**: Uploading/capturing in `PersonalLoginBackgroundModal.jsx` or issuing a Staff ID portrait in `StaffIdAndBrandingPanel.jsx` updates `user_profile_images` transactionally and increments `image_version`.

---

## 5. Automated Verification & Load Evidence
Verified via `backend/src/tests/phase128-dynamic-login-background-engine.test.js`:
- **8 simulated institutions** (3 Schools, 3 Hospitals, 2 Corporate/Real Estate organisations) and **104 distinct accounts** sharing identical roles and names.
- **64 concurrent multi-institution resolve + signed render requests** verified with **100% exact per-account SHA-256 byte match**, **0 cross-account leaks**, and **0 errors**.
- **Full paired migration/rollback (`041` ↔ `041_down.sql`)** and **77/77 (100%) RCCE DB↔Memory catalogue parity** verified.
