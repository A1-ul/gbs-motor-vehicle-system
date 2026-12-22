# 06. Biometric Privacy & Security Assessment

**Scope:** Developer Live Camera Quality Gate, ECDSA P-256 WebAuthn Passkeys / Hardware Security Keys, SOC Surveillance Prohibitions, and Conferencing Media Controls (`backend/src/central_control/verification/`, `soc/`, `conferencing/`).

---

## 1. Strict Privacy Guarantees Enforced by Code
1. **Zero Raw Face Photograph Storage:** The platform **never** stores raw developer face photographs, video frames, or biometric templates in PostgreSQL, disk storage, logs, or Git.
2. **Explicit Consent Mandatory:** `POST /api/v1/central-control/verification/camera-quality/evaluate` strictly requires explicit user consent (`explicitConsent: true`); any request without explicit consent is rejected with `400 CONSENT_REQUIRED`.
3. **Deterministic Quality Gate Feedback:** Evaluates luminance, sharpness, contrast, glare, face framing, and single-subject presence in memory and returns only non-biometric diagnostic scores plus:
   - `IMAGE QUALITY ACCEPTED` (when all quality thresholds pass), or
   - `IMAGE UNCLEAR - PLEASE RETAKE` (with actionable retaking guidance when lighting, blur, or framing fails).
   Only anonymous pass/fail quality metadata (`cde_camera_verification_logs`) is recorded — never pixel data.
4. **Hardware-Backed WebAuthn Passkeys (FIDO2/ECDSA P-256):**
   - Biometric verification happens exclusively inside the user's device authenticator (Windows Hello, Touch ID, Face ID, YubiKey) — private keys never leave the device.
   - The server stores only the public key, credential ID, and monotonic `sign_count` in `cde_developer_passkeys`.
   - Cloned or replayed authenticators with non-advancing `sign_count` are rejected (`403 PASSKEY_REPLAY_DETECTED`).
5. **Covert Surveillance Hard-Blocked:**
   - SOC endpoints reject any signal or action requesting covert webcam capture, hidden microphone recording, or unauthorized screen capture (`400 COVERT_SURVEILLANCE_FORBIDDEN`).
   - Conferencing rooms keep recording **disabled by default** and block enabling recording unless all three legal safeguards (`recordingAuthorized`, `participantsDisclosed`, `legallyPermitted`) are explicitly satisfied.
   - HTTP `Permissions-Policy: camera=(self), microphone=(self), geolocation=(self)` blocks third-party embedded origins from requesting hardware sensors.

## 2. Residual Privacy Risks & Controls
- **Browser Camera Prompt:** End-user browsers enforce native hardware permission dialogs before `getUserMedia()` can activate a camera or microphone.
- **Third-Party Biometric Identity Provider (Optional Future):** If GBS later connects an external liveness/KYC provider, it must remain backend-authenticated with zero local raw image persistence and an updated privacy impact assessment.
