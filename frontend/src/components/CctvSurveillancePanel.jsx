import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera, Video, Square, Save, Trash2, XCircle, Radio,
  Smartphone, Monitor, MapPin, RefreshCw, AlertTriangle, CheckCircle2, Film
} from 'lucide-react';
import EmptyState from './EmptyState';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';
import { useAuth } from '../context/AuthContext';

const DEVICE_TYPES = [
  { value: 'DESKTOP_WEBCAM', label: 'Desktop / Laptop Built-in Camera' },
  { value: 'MOBILE_REAR', label: 'Mobile Rear Workshop Bay Camera' },
  { value: 'MOBILE_FRONT', label: 'Mobile Front Camera' },
  { value: 'WORKSHOP_BAY_CAM', label: 'Fixed Workshop Bay Camera' }
];

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function CctvSurveillancePanel({ machines = [] }) {
  const { user } = useAuth();
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const recordStartedAtRef = useRef(0);
  const timerRef = useRef(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [availableDevices, setAvailableDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [facingMode, setFacingMode] = useState('environment');
  const [deviceType, setDeviceType] = useState('DESKTOP_WEBCAM');
  const [cameraLabel, setCameraLabel] = useState(() => `${user?.fullName || 'Workshop'} CCTV Feed`);
  const [locationZone, setLocationZone] = useState('Main Diagnostic Bay 1');
  const [selectedMachineId, setSelectedMachineId] = useState(machines?.[0]?.id || '');
  const [includeAudio, setIncludeAudio] = useState(false);
  const [activeFeedId, setActiveFeedId] = useState(null);

  const [pendingCapture, setPendingCapture] = useState(null);
  const [captureNotes, setCaptureNotes] = useState('');
  const [savingDecision, setSavingDecision] = useState(false);

  const [feeds, setFeeds] = useState([]);
  const [clips, setClips] = useState([]);
  const [decisionFilter, setDecisionFilter] = useState('ALL');
  const [statusMsg, setStatusMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [feedsRes, clipsRes] = await Promise.all([
        apiRequest('/cctv/feeds'),
        apiRequest(`/cctv/footage?decision=${encodeURIComponent(decisionFilter)}&limit=24`)
      ]);
      setFeeds(feedsRes?.feeds || []);
      setClips(clipsRes?.clips || []);
    } catch (e) {
      setErrMsg(e.message || 'Unable to load CCTV surveillance feeds.');
    }
  }, [decisionFilter]);

  useEffect(() => {
    loadData();
    const sock = connectNamespace('/telemetry', false);
    const refresh = () => loadData();
    sock.on('cctv:feed-updated', refresh);
    sock.on('cctv:footage-saved', refresh);
    sock.on('cctv:footage-ignored', refresh);
    return () => {
      sock.off('cctv:feed-updated', refresh);
      sock.off('cctv:footage-saved', refresh);
      sock.off('cctv:footage-ignored', refresh);
      sock.disconnect();
    };
  }, [loadData]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const refreshCameraDevices = async () => {
    try {
      if (!navigator?.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === 'videoinput');
      setAvailableDevices(cams);
    } catch (_) {}
  };

  const grabCanvasSnapshot = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth) return null;
    const scale = Math.min(1, 640 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    return dataUrl.length <= 900000 ? dataUrl : null;
  };

  const registerFeedOnServer = async (streamStatus = 'ONLINE', snapDataUrl = null) => {
    try {
      const res = await apiRequest('/cctv/feeds', {
        method: 'POST',
        body: {
          cameraLabel: cameraLabel.trim() || 'Workshop Camera',
          deviceType,
          locationZone: locationZone.trim() || 'Main Diagnostic Bay 1',
          facingMode,
          deviceId: selectedDeviceId || `${user?.id || 'dev'}-${deviceType}`,
          machineId: selectedMachineId || null,
          streamStatus,
          latestSnapshotDataUrl: snapDataUrl
        }
      });
      if (res?.feed?.id) {
        setActiveFeedId(res.feed.id);
      }
      await loadData();
      return true;
    } catch (e) {
      setErrMsg(e.message || 'Unable to register CCTV camera feed on server.');
      return false;
    }
  };

  const startLiveCamera = async () => {
    setErrMsg('');
    setStatusMsg('');
    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        setErrMsg('Camera API is unavailable on this browser. Use HTTPS or a device with a built-in camera.');
        return;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const videoConstraint = selectedDeviceId
        ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 960 }, height: { ideal: 540 } }
        : { facingMode, width: { ideal: 960 }, height: { ideal: 540 } };

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: includeAudio
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
      await refreshCameraDevices();
      setTimeout(() => {
        const snap = grabCanvasSnapshot();
        registerFeedOnServer('ONLINE', snap);
      }, 350);
      setStatusMsg('Inbuilt CCTV camera linked and live.');
    } catch (e) {
      setErrMsg(`Camera access could not start: ${e.message || 'Permission denied or no camera detected.'}`);
    }
  };

  const stopLiveCamera = async () => {
    if (isRecording) {
      stopRecording();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    await registerFeedOnServer('OFFLINE', null);
    setStatusMsg('Camera stream stopped cleanly.');
  };

  const startRecording = () => {
    setErrMsg('');
    if (!streamRef.current) {
      setErrMsg('Start the live camera before recording CCTV footage.');
      return;
    }
    if (typeof window.MediaRecorder === 'undefined') {
      setErrMsg('Video recording (MediaRecorder) is unavailable in this browser. You can still capture instant snapshots.');
      return;
    }
    try {
      const mimeCandidate = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
        .find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = mimeCandidate
        ? new MediaRecorder(streamRef.current, { mimeType: mimeCandidate, videoBitsPerSecond: 450000 })
        : new MediaRecorder(streamRef.current);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (timerRef.current) clearInterval(timerRef.current);
        const durationSec = Math.max(0.5, (Date.now() - recordStartedAtRef.current) / 1000);
        const mimeType = recorder.mimeType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const previewUrl = URL.createObjectURL(blob);
        const thumb = grabCanvasSnapshot();

        const reader = new FileReader();
        reader.onloadend = () => {
          setPendingCapture({
            captureMode: 'VIDEO_CLIP',
            durationSeconds: Number(durationSec.toFixed(1)),
            sizeBytes: blob.size,
            previewUrl,
            mediaDataUrl: typeof reader.result === 'string' ? reader.result : null,
            thumbnailDataUrl: thumb
          });
        };
        reader.readAsDataURL(blob);
        setIsRecording(false);
        setElapsedSec(0);
        registerFeedOnServer('ONLINE', thumb);
      };

      recorderRef.current = recorder;
      recordStartedAtRef.current = Date.now();
      setElapsedSec(0);
      recorder.start(500);
      setIsRecording(true);
      timerRef.current = setInterval(() => {
        setElapsedSec((s) => s + 1);
      }, 1000);
      registerFeedOnServer('RECORDING', grabCanvasSnapshot());
    } catch (e) {
      setErrMsg(`Unable to start recording: ${e.message}`);
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const captureSnapshotNow = () => {
    setErrMsg('');
    const snap = grabCanvasSnapshot();
    if (!snap) {
      setErrMsg('Start the live camera before capturing a CCTV snapshot.');
      return;
    }
    setPendingCapture({
      captureMode: 'SNAPSHOT',
      durationSeconds: 0,
      sizeBytes: Math.round((snap.length * 3) / 4),
      previewUrl: snap,
      mediaDataUrl: snap,
      thumbnailDataUrl: snap
    });
  };

  const resolveGpsOptional = async () => {
    try {
      if (!navigator.geolocation) return { gpsLatitude: null, gpsLongitude: null };
      return await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ gpsLatitude: pos.coords.latitude, gpsLongitude: pos.coords.longitude }),
          () => resolve({ gpsLatitude: null, gpsLongitude: null }),
          { timeout: 1500 }
        );
      });
    } catch (_) {
      return { gpsLatitude: null, gpsLongitude: null };
    }
  };

  const handleFootageDecision = async (saveDecision) => {
    if (!pendingCapture) return;
    setSavingDecision(true);
    setErrMsg('');
    try {
      const gps = await resolveGpsOptional();
      const body = {
        cameraFeedId: activeFeedId || null,
        captureMode: pendingCapture.captureMode,
        saveDecision,
        durationSeconds: pendingCapture.durationSeconds,
        mediaDataUrl: saveDecision === 'SAVED' ? pendingCapture.mediaDataUrl : null,
        thumbnailDataUrl: saveDecision === 'SAVED' ? pendingCapture.thumbnailDataUrl : null,
        bayLocation: locationZone.trim() || 'Main Diagnostic Bay 1',
        gpsLatitude: gps.gpsLatitude,
        gpsLongitude: gps.gpsLongitude,
        notes: captureNotes.trim() || null
      };

      await apiRequest('/cctv/footage', { method: 'POST', body });
      if (pendingCapture.previewUrl && pendingCapture.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(pendingCapture.previewUrl);
      }
      setPendingCapture(null);
      setCaptureNotes('');
      setStatusMsg(
        saveDecision === 'SAVED'
          ? 'Footage saved cleanly to your organization CCTV archive.'
          : 'Temporary footage discarded cleanly (Ignore Saving applied — zero video bytes stored).'
      );
      await loadData();
    } catch (e) {
      setErrMsg(e.message || 'Failed to process footage decision.');
    } finally {
      setSavingDecision(false);
    }
  };

  const handleDeleteClip = async (clipId) => {
    setErrMsg('');
    try {
      await apiRequest(`/cctv/footage/${clipId}`, { method: 'DELETE' });
      setStatusMsg('CCTV footage entry removed.');
      await loadData();
    } catch (e) {
      setErrMsg(e.message || 'Unable to delete CCTV entry.');
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="gbs-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold flex items-center gap-2">
              <Video className="w-5 h-5 text-[#F3CB6E]" />
              Workshop &amp; Mobile Inbuilt CCTV Surveillance
            </h2>
            <p className="text-slate-400 mt-0.5">
              Connect this phone, tablet, or desktop camera directly as a live bay monitor, then choose whether to <strong className="text-emerald-300">Save Footage</strong> or <strong className="text-amber-300">Ignore Saving</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="gbs-btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh Feeds
          </button>
        </div>

        {statusMsg && (
          <div className="p-3 rounded-xl bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}
        {errMsg && (
          <div className="p-3 rounded-xl bg-red-950/60 border border-red-700/60 text-red-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-3">
            <div>
              <label className="gbs-label">Camera Feed Name</label>
              <input
                value={cameraLabel}
                onChange={(e) => setCameraLabel(e.target.value)}
                className="gbs-input"
                placeholder="e.g. Heavy-Duty Bay 2 Mobile Cam"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="gbs-label">Device Type</label>
                <select
                  value={deviceType}
                  onChange={(e) => {
                    const next = e.target.value;
                    setDeviceType(next);
                    if (next === 'MOBILE_FRONT') setFacingMode('user');
                    if (next === 'MOBILE_REAR') setFacingMode('environment');
                  }}
                  className="gbs-input"
                >
                  {DEVICE_TYPES.map((dt) => (
                    <option key={dt.value} value={dt.value}>{dt.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="gbs-label">Workshop Zone / Bay</label>
                <input
                  value={locationZone}
                  onChange={(e) => setLocationZone(e.target.value)}
                  className="gbs-input"
                  placeholder="Bay 1 / Yard Gate"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="gbs-label">Camera Lens / Hardware</label>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  className="gbs-input"
                >
                  <option value="">Auto ({facingMode === 'user' ? 'Front Camera' : 'Rear / Primary'})</option>
                  {availableDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="gbs-label">Linked Machine (Optional)</label>
                <select
                  value={selectedMachineId}
                  onChange={(e) => setSelectedMachineId(e.target.value)}
                  className="gbs-input"
                >
                  <option value="">General Workshop Monitoring</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.registration_plate || m.vin_or_serial}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-slate-300 pt-1">
              <input
                type="checkbox"
                checked={includeAudio}
                onChange={(e) => setIncludeAudio(e.target.checked)}
              />
              <span>Capture microphone audio when recording footage</span>
            </label>

            <div className="flex flex-wrap gap-2 pt-2">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startLiveCamera}
                  className="gbs-btn-primary py-2 px-3.5 text-xs inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" /> Connect Inbuilt CCTV
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={stopLiveCamera}
                    className="gbs-btn-secondary py-2 px-3 text-xs inline-flex items-center gap-1.5"
                  >
                    <Square className="w-3.5 h-3.5" /> Disconnect Feed
                  </button>
                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={startRecording}
                      className="py-2 px-3.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs inline-flex items-center gap-1.5"
                    >
                      <Radio className="w-3.5 h-3.5" /> Record Footage
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="py-2 px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 animate-pulse"
                    >
                      <Square className="w-3.5 h-3.5" /> Stop Recording ({elapsedSec}s)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={captureSnapshotNow}
                    className="gbs-btn-secondary py-2 px-3 text-xs inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" /> Capture Frame
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 relative aspect-video flex items-center justify-center">
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              {!cameraActive && (
                <div className="text-center p-6 space-y-2 text-slate-400">
                  <Monitor className="w-10 h-10 mx-auto text-slate-600" />
                  <div className="font-bold text-slate-200">Live CCTV Viewport Standby</div>
                  <p className="max-w-sm mx-auto">
                    Click <strong>Connect Inbuilt CCTV</strong> to stream your desktop or mobile device camera cleanly into this workspace.
                  </p>
                </div>
              )}
              {isRecording && (
                <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-red-600 text-white font-mono text-[11px] font-bold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-white animate-ping" /> REC {elapsedSec}s
                </div>
              )}
            </div>
            <canvas ref={canvasRef} className="hidden" />
          </div>
        </div>

        {/* Save Footage vs. Ignore Saving Review Prompt */}
        {pendingCapture && (
          <div className="p-4 rounded-2xl bg-slate-950/90 border border-[#F3CB6E]/60 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-extrabold text-sm text-[#F3CB6E] flex items-center gap-2">
                <Film className="w-4 h-4" />
                Captured {pendingCapture.captureMode === 'VIDEO_CLIP' ? `Video Clip (${pendingCapture.durationSeconds}s)` : 'Snapshot'} — Save Footage or Ignore Saving?
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                Buffer Size: {formatBytes(pendingCapture.sizeBytes)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-5">
                {pendingCapture.captureMode === 'VIDEO_CLIP' ? (
                  <video src={pendingCapture.previewUrl} controls playsInline className="w-full rounded-xl border border-slate-800 max-h-56 bg-black" />
                ) : (
                  <img src={pendingCapture.previewUrl} alt="Captured CCTV frame preview" className="w-full rounded-xl border border-slate-800 max-h-56 object-contain bg-black" />
                )}
              </div>
              <div className="md:col-span-7 space-y-3">
                <div>
                  <label className="gbs-label">Inspection / Incident Note (Optional)</label>
                  <input
                    value={captureNotes}
                    onChange={(e) => setCaptureNotes(e.target.value)}
                    className="gbs-input"
                    placeholder="e.g. Verified engine bay belt alignment before handover"
                  />
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={savingDecision}
                    onClick={() => handleFootageDecision('SAVED')}
                    className="gbs-btn-primary py-2.5 px-4 text-xs inline-flex items-center gap-1.5"
                  >
                    <Save className="w-4 h-4" /> Save Footage to Archive
                  </button>
                  <button
                    type="button"
                    disabled={savingDecision}
                    onClick={() => handleFootageDecision('IGNORED_BY_OPERATOR')}
                    className="py-2.5 px-4 rounded-xl border border-amber-500/60 bg-amber-950/40 hover:bg-amber-900/50 text-amber-200 font-bold text-xs inline-flex items-center gap-1.5"
                  >
                    <XCircle className="w-4 h-4" /> Ignore Saving (Discard Media)
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Connected Device & Mobile Camera Feeds */}
      <div className="gbs-panel p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-sky-400" />
            Linked Mobile &amp; Workshop Camera Feeds ({feeds.length})
          </h3>
        </div>
        {feeds.length === 0 ? (
          <EmptyState
            title="No CCTV camera feeds connected yet"
            description="Connect an inbuilt laptop or mobile device camera above to broadcast a live workshop surveillance feed."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {feeds.map((f) => (
              <div key={f.id} className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white truncate">{f.camera_label}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    f.stream_status === 'RECORDING'
                      ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                      : f.stream_status === 'ONLINE'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-slate-800 text-slate-400'
                  }`}>
                    {f.stream_status}
                  </span>
                </div>
                {f.latest_snapshot_data_url && (
                  <img
                    src={f.latest_snapshot_data_url}
                    alt={`Live preview of ${f.camera_label}`}
                    data-previewable="true"
                    className="w-full h-32 object-cover rounded-lg border border-slate-800 cursor-pointer"
                  />
                )}
                <div className="text-[11px] text-slate-400 space-y-0.5">
                  <div className="flex items-center gap-1"><MapPin className="w-3 h-3 text-[#F3CB6E]" /> {f.location_zone} ({f.device_type})</div>
                  <div>Operator: <strong className="text-slate-200">{f.registered_by_name || 'Workshop Staff'}</strong></div>
                  <div className="font-mono text-slate-500">ID: {f.feed_uid} · Updated: {f.last_heartbeat_at ? new Date(f.last_heartbeat_at).toLocaleString() : '—'}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Saved Footage Archive & Ignored Decisions Log */}
      <div className="gbs-panel p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <Film className="w-4 h-4 text-[#F3CB6E]" />
            Saved Footage &amp; Ignore-Saving Decision Log ({clips.length})
          </h3>
          <select
            value={decisionFilter}
            onChange={(e) => setDecisionFilter(e.target.value)}
            className="gbs-input py-1 text-xs w-48"
          >
            <option value="ALL">All Decisions</option>
            <option value="SAVED">Saved Footage Only</option>
            <option value="IGNORED_BY_OPERATOR">Ignored Saving Only</option>
          </select>
        </div>

        {clips.length === 0 ? (
          <EmptyState
            title="No CCTV footage decisions recorded yet"
            description="Record a clip or snapshot above and select Save Footage or Ignore Saving."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {clips.map((c) => (
              <div key={c.id} className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-white flex items-center gap-2">
                    <span className="font-mono text-[11px] text-sky-300">{c.clip_uid}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      c.save_decision === 'SAVED'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    }`}>
                      {c.save_decision}
                    </span>
                  </div>
                  {(user?.roleCode === 'TENANT_ADMIN' || user?.id === c.recorded_by) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteClip(c.id)}
                      className="text-red-400 hover:text-red-300 inline-flex items-center gap-1 text-[11px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  )}
                </div>

                {c.save_decision === 'SAVED' && c.media_data_url ? (
                  c.capture_mode === 'VIDEO_CLIP' ? (
                    <video src={c.media_data_url} controls playsInline className="w-full max-h-48 rounded-lg border border-slate-800 bg-black" />
                  ) : (
                    <img src={c.media_data_url} alt={`Saved CCTV capture ${c.clip_uid}`} data-previewable="true" className="w-full max-h-48 object-contain rounded-lg border border-slate-800 bg-black cursor-pointer" />
                  )
                ) : (
                  <div className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 text-amber-200/90 text-[11px]">
                    Operator chose <strong>Ignore Saving</strong> — media bytes discarded without archival storage.
                  </div>
                )}

                <div className="text-[11px] text-slate-400 space-y-0.5">
                  <div>Bay: <strong className="text-slate-200">{c.bay_location || c.location_zone || 'Main Bay'}</strong> · By: <strong className="text-slate-200">{c.recorded_by_name || 'Staff'}</strong></div>
                  <div>Size: {formatBytes(c.file_size_bytes)} · Duration: {c.duration_seconds || 0}s · {c.created_at ? new Date(c.created_at).toLocaleString() : ''}</div>
                  {c.notes && <div className="text-slate-300 italic">“{c.notes}”</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
