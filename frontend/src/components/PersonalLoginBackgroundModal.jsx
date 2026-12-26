import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Image as ImageIcon, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import { apiRequest, getStoredToken } from '../services/api';

const DEFAULT_FALLBACK_BG = '/assets/images/login-hero-headquarters.jpg';

export default function PersonalLoginBackgroundModal({ open, onClose }) {
  const [profile, setProfile] = useState(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const objectUrlRef = useRef('');

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  const clearPreviewUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = '';
    }
    setPreviewObjectUrl('');
  }, []);

  const loadAuthenticatedPreview = useCallback(async (hasPhoto, version) => {
    clearPreviewUrl();
    if (!hasPhoto) return;
    try {
      const token = getStoredToken(false);
      const res = await fetch(`/api/v1/login-background/me/image?v=${version || 1}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        cache: 'no-store'
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);
      objectUrlRef.current = nextUrl;
      setPreviewObjectUrl(nextUrl);
    } catch {
      // Fallback cleanly to default GBS real-life background
    }
  }, [clearPreviewUrl]);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest('/login-background/me');
      const nextProfile = res.profile || null;
      setProfile(nextProfile);
      await loadAuthenticatedPreview(Boolean(nextProfile?.hasUploadedPhoto), nextProfile?.imageVersion);
    } catch (e) {
      setErr(e.message || 'Unable to load your profile photograph settings.');
    } finally {
      setLoading(false);
    }
  }, [loadAuthenticatedPreview]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      clearPreviewUrl();
      return undefined;
    }
    setMsg('');
    setErr('');
    loadProfile();
    return () => {
      stopCamera();
      clearPreviewUrl();
    };
  }, [open, loadProfile, stopCamera, clearPreviewUrl]);

  const startLiveCamera = async () => {
    setCameraError('');
    setErr('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Live camera access is unavailable in this browser.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 40);
    } catch {
      setCameraError('Please allow camera permission when prompted to capture your official photograph.');
    }
  };

  const uploadDataUrl = async (imageDataUrl, captureSource) => {
    setSaving(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/login-background/me/photo', {
        method: 'POST',
        body: { imageDataUrl, captureSource }
      });
      const updated = res.data?.profile || res.profile || null;
      setProfile(updated);
      await loadAuthenticatedPreview(Boolean(updated?.hasUploadedPhoto), updated?.imageVersion);
      stopCamera();
      setMsg('Your official profile photograph has been saved and synced as your personalised login background.');
    } catch (e) {
      setErr(e.message || 'Failed to upload photograph. Ensure it is a valid JPEG, PNG, or WebP under 5 MB.');
    } finally {
      setSaving(false);
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErr('Photograph must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        uploadDataUrl(reader.result, 'FILE_UPLOAD');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleCaptureCamera = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth || 960;
    canvas.height = video.videoHeight || 540;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    await uploadDataUrl(dataUrl, 'LIVE_CAMERA');
  };

  const handleRemovePhoto = async () => {
    setSaving(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/login-background/me/photo', { method: 'DELETE' });
      const updated = res.data?.profile || res.profile || null;
      setProfile(updated);
      clearPreviewUrl();
      setMsg('Profile photograph removed. Your login page will display the standard GBS real-life background.');
    } catch (e) {
      setErr(e.message || 'Failed to remove profile photograph.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePreference = async () => {
    if (!profile) return;
    setSaving(true);
    setErr('');
    setMsg('');
    try {
      const nextVal = !profile.personalisedLoginBackgroundEnabled;
      const res = await apiRequest('/login-background/me/preference', {
        method: 'PATCH',
        body: { enabled: nextVal }
      });
      setProfile(res.data?.profile || res.profile || profile);
      setMsg(
        nextVal
          ? 'Personalised login background enabled for your account.'
          : 'Personalised login background disabled. Standard GBS background will be shown.'
      );
    } catch (e) {
      setErr(e.message || 'Failed to update login background preference.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const activePreview =
    profile?.hasUploadedPhoto && profile?.personalisedLoginBackgroundEnabled && profile?.organizationPolicyEnabled && previewObjectUrl
      ? previewObjectUrl
      : DEFAULT_FALLBACK_BG;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div
        className="w-full max-w-2xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        style={{ backgroundColor: 'var(--gbs-surface)', borderColor: 'var(--gbs-border)', color: 'var(--gbs-text)' }}
      >
        <div className="px-5 py-3.5 bg-[#580712] text-white flex items-center justify-between gap-3 border-b-2 border-[#D49A2A]">
          <div className="flex items-center gap-2.5">
            <ImageIcon className="w-5 h-5 text-[#F3CB6E]" />
            <div>
              <h3 className="font-extrabold text-sm">My Official Profile Photo &amp; Personalised Login Background</h3>
              <p className="text-[11px] text-[#FCE8B2]">
                Upload an official photograph or capture a live camera shot to personalise your individual login screen.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { stopCamera(); onClose(); }}
            aria-label="Close Personal Login Background Modal"
            className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {msg && (
            <div className="p-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{msg}</span>
            </div>
          )}
          {err && (
            <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-800 dark:text-red-200 font-semibold">
              {err}
            </div>
          )}

          {/* Live Login Background Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-extrabold uppercase tracking-wider text-[11px]">
                Live Login Background Preview
              </span>
              <span className="font-mono text-[11px] opacity-75">
                {profile?.effectiveActive
                  ? `Personal Photograph (v${profile.imageVersion} · ${profile.captureSource || 'UPLOAD'})`
                  : 'Default GBS Real-Life Background'}
              </span>
            </div>
            <div className="relative h-44 rounded-xl overflow-hidden border-2 border-[#D49A2A]/70 bg-black/80">
              <img
                src={activePreview}
                alt="Personalised Login Background Preview"
                className="w-full h-full object-cover object-center"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#3B040B]/70 via-transparent to-[#3B040B]/75 flex items-end justify-between p-3">
                <div className="text-white">
                  <div className="text-xs font-extrabold">GBS COMPANY</div>
                  <div className="text-[10px] text-[#FCE8B2]">
                    {profile?.effectiveActive
                      ? 'Automatically displayed when you enter your account email or staff ID'
                      : 'Temporary real-life GBS background until you upload or capture your photo'}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-white/95 text-[#580712] text-[10px] font-extrabold border border-[#D49A2A]">
                  Sign-In Card Area
                </div>
              </div>
            </div>
          </div>

          {!profile?.organizationPolicyEnabled && profile && (
            <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 font-semibold">
              Your Organization Administrator has currently disabled personalised login backgrounds by institutional policy. Your photo remains safely stored.
            </div>
          )}

          {/* Live Camera Capture Frame */}
          {cameraOpen && (
            <div className="p-3 rounded-xl border space-y-2.5" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <div className="flex items-center justify-between">
                <span className="font-bold">Live Camera Capture</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={handleCaptureCamera} disabled={saving} className="gbs-btn-primary py-1.5 px-3 text-xs">
                    <Camera className="w-3.5 h-3.5" /> Capture &amp; Save Photo
                  </button>
                  <button type="button" onClick={stopCamera} className="gbs-btn-secondary py-1.5 px-2.5 text-xs">
                    Cancel
                  </button>
                </div>
              </div>
              <video ref={videoRef} autoPlay muted playsInline className="w-full h-52 rounded-lg object-cover bg-black border" />
              <canvas ref={canvasRef} className="hidden" />
            </div>
          )}

          {cameraError && (
            <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200">
              {cameraError}
            </div>
          )}

          {/* Actions: Upload File, Live Camera, Toggle, Remove */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <label className="gbs-btn-primary py-2 px-3.5 cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Upload Official Photo'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                disabled={saving}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={startLiveCamera}
              disabled={saving}
              className="gbs-btn-secondary py-2 px-3.5"
            >
              <Camera className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>Capture Live Camera Shot</span>
            </button>

            <button
              type="button"
              onClick={loadProfile}
              disabled={loading || saving}
              className="gbs-btn-secondary py-2 px-3"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            {profile?.hasUploadedPhoto && (
              <button
                type="button"
                onClick={handleRemovePhoto}
                disabled={saving}
                className="gbs-btn-danger py-2 px-3 text-xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Photo</span>
              </button>
            )}
          </div>

          {/* Individual Personalisation Preference Switch */}
          {profile && (
            <div
              className="p-3 rounded-xl border flex items-center justify-between gap-3"
              style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}
            >
              <div>
                <div className="font-bold">Enable Personalised Login Background</div>
                <div className="text-[11px] opacity-80">
                  When disabled, your login page always displays the standard GBS background without deleting your photo.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(profile.personalisedLoginBackgroundEnabled)}
                aria-label="Toggle Personalised Login Background"
                disabled={saving}
                onClick={handleTogglePreference}
                className={`w-11 h-6 rounded-full p-0.5 transition shrink-0 ${
                  profile.personalisedLoginBackgroundEnabled ? 'bg-[#D49A2A]' : 'bg-slate-400/50'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transform transition ${
                    profile.personalisedLoginBackgroundEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
