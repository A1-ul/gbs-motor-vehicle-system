import React, { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw, CheckCircle2, AlertTriangle, KeyRound, ShieldCheck, VideoOff } from 'lucide-react';
import { apiRequest } from '../services/api';

/**
 * Computes objective client-side image quality metrics directly from the captured HTML5 canvas
 * (brightness/lighting, Laplacian edge sharpness, center contrast, dimensions) without ever
 * uploading or storing raw facial photographs on the server or repository.
 */
function analyzeCanvasQuality(canvas) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const totalPixels = width * height;
  if (totalPixels === 0) {
    return {
      width: 0,
      height: 0,
      lightingScore: 0,
      focusSharpnessScore: 0,
      faceCenteredScore: 0,
      faceVisible: false,
      obstructionDetected: true,
      frameComplete: false
    };
  }

  let lumSum = 0;
  const gray = new Float32Array(totalPixels);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    gray[p] = l;
    lumSum += l;
  }
  const meanLum = lumSum / totalPixels;
  const lightingScore = Number(Math.min(1, Math.max(0, meanLum / 255)).toFixed(3));

  // Sample edge gradient variance across inner frame for focus sharpness
  let gradSum = 0;
  let gradCount = 0;
  for (let y = 2; y < height - 2; y += 2) {
    for (let x = 2; x < width - 2; x += 2) {
      const idx = y * width + x;
      const lap = Math.abs(4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[idx - width] - gray[idx + width]);
      gradSum += lap;
      gradCount += 1;
    }
  }
  const meanGrad = gradCount > 0 ? gradSum / gradCount : 0;
  const focusSharpnessScore = Number(Math.min(1, meanGrad / 18).toFixed(3));

  // Center region contrast check (face positioning & non-obstruction heuristic)
  let centerSum = 0;
  let centerSqSum = 0;
  let centerCount = 0;
  const x0 = Math.floor(width * 0.25);
  const x1 = Math.floor(width * 0.75);
  const y0 = Math.floor(height * 0.15);
  const y1 = Math.floor(height * 0.85);
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const g = gray[y * width + x];
      centerSum += g;
      centerSqSum += g * g;
      centerCount += 1;
    }
  }
  const cMean = centerCount > 0 ? centerSum / centerCount : 0;
  const cVar = centerCount > 0 ? Math.max(0, centerSqSum / centerCount - cMean * cMean) : 0;
  const cStd = Math.sqrt(cVar);
  const faceCenteredScore = Number(Math.min(1, cStd / 42).toFixed(3));
  const faceVisible = cStd >= 18 && lightingScore >= 0.25;
  const obstructionDetected = cStd < 12;
  const frameComplete = width >= 320 && height >= 240;

  return {
    width,
    height,
    lightingScore,
    focusSharpnessScore,
    faceCenteredScore,
    faceVisible,
    obstructionDetected,
    frameComplete
  };
}

export default function DeveloperBiometricAuthPanel() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [consentRecorded, setConsentRecorded] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [capturedMetrics, setCapturedMetrics] = useState(null);
  const [verdictBanner, setVerdictBanner] = useState(null);
  const [providerStatus, setProviderStatus] = useState(null);
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    apiRequest('/central-control/verification/biometric-provider/status')
      .then((r) => setProviderStatus(r.biometricProvider || null))
      .catch(() => {});
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const handleActivateCamera = async () => {
    setErrMsg('');
    if (!consentRecorded) {
      setErrMsg('Please tick the explicit informed consent box before activating your camera.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrMsg('Camera API (getUserMedia) is unavailable on this browser or insecure origin.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
      setPreviewDataUrl('');
      setCapturedMetrics(null);
      setVerdictBanner(null);
    } catch (e) {
      setErrMsg(`Unable to activate camera: ${e.message}`);
    }
  };

  const handleCapture = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const metrics = analyzeCanvasQuality(canvas);
    setCapturedMetrics(metrics);
    setPreviewDataUrl(canvas.toDataURL('image/jpeg', 0.8));
    stopCamera();
  };

  const handleRetake = () => {
    setPreviewDataUrl('');
    setCapturedMetrics(null);
    setVerdictBanner(null);
    handleActivateCamera();
  };

  const handleSubmitQuality = () => {
    if (!capturedMetrics) return;
    const failed = [];
    if (!capturedMetrics.faceVisible) failed.push('Face not clearly visible');
    if (capturedMetrics.focusSharpnessScore < 0.45) failed.push('Image out of focus / blurry');
    if (capturedMetrics.lightingScore < 0.35 || capturedMetrics.lightingScore > 0.92) failed.push('Lighting too dark or overexposed');
    if (capturedMetrics.faceCenteredScore < 0.55) failed.push('Center face in frame');
    if (capturedMetrics.obstructionDetected) failed.push('Obstruction detected');
    if (!capturedMetrics.frameComplete) failed.push('Resolution below 320x240');

    const accepted = failed.length === 0;
    setVerdictBanner({
      accepted,
      label: accepted ? 'IMAGE QUALITY ACCEPTED' : 'IMAGE UNCLEAR - PLEASE RETAKE',
      failed
    });
  };

  return (
    <div className="gbs-panel p-5 space-y-4 border-[#D49A2A]/45">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold flex items-center gap-2">
            <Camera className="w-5 h-5 text-[#D49A2A]" />
            <span>Developer Identity Verification — Live Camera Quality Gate &amp; Passkey Readiness</span>
          </h3>
          <p className="text-xs opacity-75 mt-0.5">
            Explicit user-initiated camera verification (never activates silently). Zero raw facial photos are uploaded or stored in the repository or database.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#6B0D18]/15 text-[#6B0D18] dark:text-[#FCE18D] border border-[#D49A2A]/40 inline-flex items-center gap-1.5">
          <KeyRound className="w-3.5 h-3.5" /> WebAuthn Passkeys + TOTP MFA
        </span>
      </div>

      {errMsg && (
        <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> <span>{errMsg}</span>
        </div>
      )}

      {verdictBanner && (
        <div
          className={`p-3 rounded-xl border text-xs font-extrabold flex flex-wrap items-center justify-between gap-2 ${
            verdictBanner.accepted
              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-200'
              : 'bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {verdictBanner.accepted ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            <span>{verdictBanner.label}</span>
          </span>
          {verdictBanner.failed.length > 0 && (
            <span className="font-medium text-[11px]">{verdictBanner.failed.join(' · ')}</span>
          )}
        </div>
      )}

      <label className="flex items-start gap-2.5 text-xs cursor-pointer p-3 rounded-xl border border-[#D49A2A]/30 bg-black/5 dark:bg-white/5">
        <input
          type="checkbox"
          checked={consentRecorded}
          onChange={(e) => setConsentRecorded(e.target.checked)}
          className="mt-0.5 accent-[#7A1220]"
        />
        <span>
          <strong>Explicit Informed Consent:</strong> I consent to temporary local camera capture strictly for live image quality verification. No raw facial photograph or biometric template will be saved.
        </span>
      </label>

      <div className="grid md:grid-cols-2 gap-4 items-start">
        <div className="rounded-xl overflow-hidden border border-[#D49A2A]/40 bg-black/80 aspect-video relative flex items-center justify-center">
          <video ref={videoRef} autoPlay playsInline muted className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`} />
          {!cameraActive && previewDataUrl && (
            <img src={previewDataUrl} alt="Captured verification preview" className="w-full h-full object-cover" />
          )}
          {!cameraActive && !previewDataUrl && (
            <div className="text-center text-xs text-amber-100/75 p-4 space-y-1">
              <VideoOff className="w-8 h-8 mx-auto text-[#D49A2A]" />
              <div>Camera is OFF until you explicitly click Activate Camera.</div>
            </div>
          )}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-2">
            {!cameraActive ? (
              <button type="button" onClick={handleActivateCamera} className="gbs-btn-primary py-2 px-3 text-xs">
                <Camera className="w-3.5 h-3.5" /> Activate Camera
              </button>
            ) : (
              <>
                <button type="button" onClick={handleCapture} className="gbs-btn-primary py-2 px-3 text-xs">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Capture Live Image
                </button>
                <button type="button" onClick={stopCamera} className="gbs-btn-secondary py-2 px-3 text-xs">
                  Stop Camera
                </button>
              </>
            )}
            {previewDataUrl && (
              <>
                <button type="button" onClick={handleRetake} className="gbs-btn-secondary py-2 px-3 text-xs">
                  <RotateCcw className="w-3.5 h-3.5" /> Retake
                </button>
                <button type="button" onClick={handleSubmitQuality} className="gbs-btn-gold py-2 px-3 text-xs">
                  <ShieldCheck className="w-3.5 h-3.5" /> Submit Quality Check
                </button>
              </>
            )}
          </div>

          {capturedMetrics && (
            <div className="p-3 rounded-xl border border-[#D49A2A]/30 space-y-1 font-mono text-[11px]">
              <div>Resolution: <strong>{capturedMetrics.width}×{capturedMetrics.height}</strong></div>
              <div>Lighting Score: <strong>{capturedMetrics.lightingScore}</strong> (optimal 0.35–0.92)</div>
              <div>Focus Sharpness: <strong>{capturedMetrics.focusSharpnessScore}</strong> (min 0.45)</div>
              <div>Center Positioning: <strong>{capturedMetrics.faceCenteredScore}</strong> (min 0.55)</div>
              <div>Obstruction Detected: <strong>{String(capturedMetrics.obstructionDetected)}</strong></div>
            </div>
          )}

          {providerStatus && (
            <div className="p-3 rounded-xl border border-[#D49A2A]/30 text-[11px] space-y-1">
              <div className="font-bold">Biometric &amp; Passkey Runtime Status</div>
              <div>Device-Bound WebAuthn: <strong>{providerStatus.deviceBoundWebAuthnSupported ? 'SUPPORTED' : 'UNAVAILABLE'}</strong></div>
              <div>External Liveness Vendor: <strong>{providerStatus.externalLivenessProvider?.status}</strong></div>
              <div>Raw Face Photo Stored: <strong>{String(providerStatus.rawFacePhotoStoredInRepoOrDb)}</strong></div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
