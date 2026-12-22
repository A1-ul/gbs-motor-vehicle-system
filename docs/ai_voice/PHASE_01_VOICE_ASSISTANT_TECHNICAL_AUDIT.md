# Phase 1 Technical Audit — Existing GBS AI Voice Assistant (`Hey GBS` Option A + Hybrid Option C)

**Audit Date:** 2026-12-22  
**Target System:** GBS Motor Vehicle System (UIMDES) & GBS Multi-Product Ecosystem  
**Selected Architecture:** **Option A — One Universal GBS AI Voice Assistant** + **Option C — Hybrid Intelligence** (on-device browser wake-word/STT/TTS + authoritative cloud rational AI reasoning, security, action execution, and verification)

---

## 1. What Already Exists & Is Working
| Component | Location | Current Working Capability |
|---|---|---|
| **Voice & Guide Drawer UI** | `frontend/src/components/GuideAndVoiceDrawer.jsx` (189 lines) | Opens from `AppShell.jsx` header (`AI Voice` button); displays `RoleWalkthroughPlayer`, role guide slides, machine selector dropdown, text question form, and plays `spokenAnswer` via browser `window.speechSynthesis`. |
| **Role Walkthrough Narrator** | `frontend/src/components/RoleWalkthroughPlayer.jsx` | Interactive chapter slides with real photographic assets and synchronized Web Speech narration across all 6 visible roles (strictly excluding `DEVELOPER`). |
| **Backend Voice Query API** | `backend/src/guides/guides.routes.js` & `guides.service.js` (265 lines) | `POST /api/v1/guides/voice-assistant/ask` protected by `authenticate` + `enforceTenantIsolation`; reads optional `machineId` & `faultId` from PostgreSQL `registered_machines` / `detected_faults`; adapts answer depth by `roleCode` (`VEHICLE_OWNER`, `OPERATOR`, technical roles); logs to `activity_logs`; truthfully reports external TTS status (`UNCONFIGURED` when `ELEVENLABS_API_KEY` / `OPENAI_API_KEY` unset). |
| **Multilingual & Localization Infra** | `backend/src/central_control/localization/` (`Migration 021`) | 6 language packs (`en-GH`, `en-US`, `fr-FR`, `es-ES`, `ar-SA`, `tw-GH`) ready for reuse. |
| **AI Diagnostics (Gemini Adapter)** | `backend/src/ai_diagnostics/` (`Migration 012`) | Existing `GEMINI_API_KEY` integration with truthful local fallback (`PRELIMINARY_AWAITING_GEMINI_KEY`). |
| **Dedicated Module Page Navigation** | `frontend/src/hooks/useDashboardModuleRoute.js` + `App.jsx` (`CP-070`) | Dedicated `:moduleId` URL routes across all 6 institutional dashboards (`/dashboard/<role>/:moduleId`) — ready for instant voice-triggered live tab & page switching! |

---

## 2. What Is Incomplete or Missing (Gap Analysis vs. Option A Blueprint)
1. **No Voice Input (Text-Only Today):** `GuideAndVoiceDrawer.jsx` only has a `<textarea>` — no microphone input, no Speech-to-Text (`SpeechRecognition` / `webkitSpeechRecognition`), and no hands-free conversation loop.
2. **No `"Hey GBS"` Wake-Word Detection:** No on-device wake-word listener, no animated listening/processing/speaking/executing waveform states, no automatic greeting (*"Hello! I'm GBS. How may I assist you today?"*), and no wake-word enable/disable toggle.
3. **No Rational Conversational AI or Multi-Turn Memory:** `guides.service.js` uses 4 static `if/else` string templates. Asking *"How are you?"*, *"Thank you"*, or follow-up questions (*"How many of those are critical?"*, *"Show me that list"*) returns a static guide script instead of a rational conversational response.
4. **No Live Tab/Page Navigation Execution:** Cannot switch dashboard tabs/routes live while explaining them (e.g., *"Open Heavy-Duty & Hydraulics and explain it"* or *"Take me to Subscription & Audit"*).
5. **No Universal Action Execution or Result Verification Engine:** Cannot execute real authorized queries/actions (live fleet counts, open faults, pending staff approvals, report generation, creating/sending approved notifications, subscription checks) or verify results with explicit statuses (`SUCCESS`, `FAILED`, `REQUIRES_CONFIRMATION`, `PERMISSION_DENIED`, `VALIDATION_ERROR`, `SERVICE_UNAVAILABLE`).
6. **No Developer Confidentiality / Prompt-Injection Guard Engine:** Relies only on `guides` route auth — lacks a dedicated server-side prompt-injection detector, developer-info refusal guard (*"I cannot provide access to restricted developer information. I can help you with your authorized system operations."*), and 3-tier command risk gating (Level 1 Information / Level 2 Controlled Operational / Level 3 High-Risk Confirmation).
7. **No Universal Multi-System Registry, Standardized Connector, or Versioned Knowledge Centre:** Only knows UIMDES `registered_machines` & `detected_faults` — no plug-in registry connecting UIMDES + external GBS products (`gbs-nsms`, `gbs-hms`, `gbs-ems`, `gbs-lms`, `gbs-rems`, `gbs-nsc`).
8. **Limited Voice Controls:** Hardcoded `utter.rate = 0.98`, no volume slider, no voice picker (including Ghanaian/international English & supported languages), no instant interruption while speaking, and no persistent state indicator.

---

## 3. Reuse vs. New Development Matrix
- **Reuse Directly (Do NOT Destroy or Duplicate):**
  - `authenticate` + `enforceTenantIsolation` middleware & RBAC (`role_permissions`).
  - `RoleWalkthroughPlayer.jsx` & `/api/v1/guides/*` endpoints (preserve 100% backward compatibility so all existing `73/73` tests stay green!).
  - Dedicated `:moduleId` frontend routing (`App.jsx` + `useDashboardModuleRoute`) for live voice tab/page switching.
  - `cde_registered_systems` (`Migration 017`) & `cde_language_packs` (`Migration 021`) + `GEMINI_API_KEY` optional LLM reasoning upgrade.
- **Build New (Modular Additive Under `backend/src/ai_voice/` + `frontend/src/components/ai_voice/`):**
  - `Migration 027` + `027_down.sql`: Universal AI Voice sessions, conversation turns, system/module registry metadata, versioned knowledge centre, action execution/verification ledger, and privacy-safe audit/monitoring metrics (zero raw voice audio storage).
  - Central Rational AI Engine (`PERCEIVE → REASON → PLAN → ACT → VERIFY → RESPOND`).
  - Universal System Connector & Live UIMDES Operational Adapter (covering all 6 user dashboards & core modules).
  - Hybrid On-Device Voice Layer (`Hey GBS` wake-word engine, Web Speech STT/TTS, voice settings, animated multi-state waveform drawer/dock accessible on every user dashboard).

---

## 4. Truthful Operating-System & Browser Platform Limitations
Per Sections 2 and 19 of the blueprint, we document exact platform boundaries honestly and NEVER fake unsupported OS behavior:
- **Desktop Web (Chrome / Edge / Brave):** Supports `SpeechRecognition` / `webkitSpeechRecognition` + `SpeechSynthesis` + on-device foreground `"Hey GBS"` wake-word detection whenever the tab is active and the user grants microphone permission.
- **Android Mobile Web / PWA:** Supports foreground in-app microphone listening and `"Hey GBS"` wake-word detection when the screen/tab is active; background OS-locked wake-word listening requires a native Android Foreground Service (`FOREGROUND_SERVICE_MICROPHONE`) and is NOT available to plain web tabs.
- **iPhone / iPad (iOS Safari / WebKit):** Apple prohibits continuous background web-tab microphone listening and requires an explicit user tap gesture before activating Web Speech APIs; iOS users get one-tap microphone activation, instant voice+text conversation, and full spoken/visual responses.
- **Privacy Guarantee:** Zero continuous background cloud audio upload; zero raw voice recording storage in PostgreSQL; visible active-microphone indicator and one-click Wake-Word / Mute toggle at all times.
