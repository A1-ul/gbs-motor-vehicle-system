import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  MapPin, Camera, Clock, ShieldAlert, CheckCircle2, RefreshCw,
  Building2, Users, FileWarning, ShieldCheck, SwitchCamera, Lock
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

const EXCEPTION_CATEGORIES = [
  { value: 'GPS_SIGNAL_FAILURE', label: 'GPS Signal Failure' },
  { value: 'CAMERA_MALFUNCTION', label: 'Camera Malfunction' },
  { value: 'DEVICE_MALFUNCTION', label: 'Device Malfunction' },
  { value: 'INTERNET_INTERRUPTION', label: 'Internet Interruption (Offline Queue)' },
  { value: 'EMERGENCY_OFFSITE_DUTY', label: 'Emergency Off-Site Duty' },
  { value: 'AUTHORIZED_OFFSITE', label: 'Authorized Off-Site Field Work' },
  { value: 'APPROVED_REMOTE_WORK', label: 'Approved Remote Work' }
];

function getDeviceFingerprint() {
  try {
    const existing = localStorage.getItem('gbs_attendance_device_fp');
    if (existing) return existing;
    const fp = `GBS-ATT-DEV-${(globalThis.crypto?.randomUUID?.() || String(Date.now())).replace(/-/g, '').slice(0, 12).toUpperCase()}`;
    localStorage.setItem('gbs_attendance_device_fp', fp);
    return fp;
  } catch (_) {
    return 'GBS-ATT-BROWSER-DEVICE';
  }
}

export default function AttendanceClockPanel() {
  const { user } = useAuth();
  const isAdmin = user?.roleCode === 'TENANT_ADMIN';
  const [deviceFp] = useState(() => getDeviceFingerprint());
  const [subTab, setSubTab] = useState('clock');

  const [policy, setPolicy] = useState(null);
  const [locations, setLocations] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [exceptions, setExceptions] = useState([]);
  const [securityEvents, setSecurityEvents] = useState([]);
  const [logs, setLogs] = useState([]);

  // Admin Policy Form
  const [policyForm, setPolicyForm] = useState({
    reportingTime: '08:00',
    closingTime: '17:00',
    graceMinutes: 15,
    siteName: 'Main Organization Workshop',
    siteLatitude: '',
    siteLongitude: '',
    allowedRadiusMeters: 150,
    maxGpsAccuracyMeters: 100,
    requireCameraPhoto: true,
    requireClockOutPhoto: true,
    detectMockLocations: true,
    allowManualOverride: true
  });

  // New Branch Form
  const [branchForm, setBranchForm] = useState({
    locationName: '',
    branchName: '',
    latitude: '',
    longitude: '',
    allowedRadiusMeters: 150,
    maxGpsAccuracyMeters: 100
  });
  const [assignForm, setAssignForm] = useState({ locationId: '', userId: '' });

  // Staff Clock-In / Clock-Out Capture Authorization State
  const [actionType, setActionType] = useState('CLOCK_IN');
  const [coords, setCoords] = useState({ latitude: '', longitude: '', accuracy: null, timestampMs: null });
  const [captureAuth, setCaptureAuth] = useState(null);
  const [authSecondsLeft, setAuthSecondsLeft] = useState(0);
  const [facingMode, setFacingMode] = useState('user');
  const [cameraActive, setCameraActive] = useState(false);
  const [capturedPhoto, setCapturedPhoto] = useState('');

  // Exception Request Form
  const [excForm, setExcForm] = useState({
    actionType: 'CLOCK_IN',
    exceptionCategory: 'GPS_SIGNAL_FAILURE',
    reason: '',
    supportingNotes: ''
  });

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const baseCalls = [
        apiRequest('/users/attendance/policy'),
        apiRequest('/users/attendance/locations'),
        apiRequest('/users/attendance/logs'),
        apiRequest('/users/attendance/exceptions')
      ];
      if (isAdmin) {
        baseCalls.push(
          apiRequest('/users/attendance/assignments'),
          apiRequest('/users/attendance/security-events?limit=80'),
          apiRequest('/users')
        );
      }

      const results = await Promise.all(baseCalls);
      const p = results[0]?.policy || null;
      setPolicy(p);
      if (p) {
        setPolicyForm({
          reportingTime: p.reporting_time || '08:00',
          closingTime: p.closing_time || '17:00',
          graceMinutes: Number(p.grace_minutes ?? 15),
          siteName: p.site_name || 'Main Organization Workshop',
          siteLatitude: p.site_latitude !== null && p.site_latitude !== undefined ? String(p.site_latitude) : '',
          siteLongitude: p.site_longitude !== null && p.site_longitude !== undefined ? String(p.site_longitude) : '',
          allowedRadiusMeters: Number(p.allowed_radius_meters ?? 150),
          maxGpsAccuracyMeters: Number(p.max_gps_accuracy_meters ?? 100),
          requireCameraPhoto: p.require_camera_photo !== false,
          requireClockOutPhoto: p.require_clock_out_photo !== false,
          detectMockLocations: p.detect_mock_locations !== false,
          allowManualOverride: p.allow_manual_override !== false
        });
      }
      const locList = results[1]?.locations || [];
      setLocations(locList);
      setLogs(results[2]?.logs || []);
      setExceptions(results[3]?.exceptions || []);

      if (isAdmin) {
        setAssignments(results[4]?.assignments || []);
        setSecurityEvents(results[5]?.events || []);
        const uList = results[6]?.users || [];
        setStaffList(uList);
        if (locList[0] && !assignForm.locationId) {
          setAssignForm((prev) => ({ ...prev, locationId: locList[0].id }));
        }
        if (uList[0] && !assignForm.userId) {
          setAssignForm((prev) => ({ ...prev, userId: uList[0].id }));
        }
      }
    } catch (e) {
      setErr(e.message || 'Failed to load attendance data.');
    }
  }, [isAdmin, assignForm.locationId, assignForm.userId]);

  useEffect(() => {
    loadData();
    return () => stopCamera();
  }, [loadData, stopCamera]);

  // Countdown timer for single-use backend camera capture authorization token
  useEffect(() => {
    if (!captureAuth?.expiresAt) {
      setAuthSecondsLeft(0);
      return undefined;
    }
    const tick = () => {
      const rem = Math.max(0, Math.floor((new Date(captureAuth.expiresAt).getTime() - Date.now()) / 1000));
      setAuthSecondsLeft(rem);
      if (rem <= 0) {
        stopCamera();
        setCaptureAuth(null);
        setErr('Your attendance camera authorization has expired. Please verify your location again.');
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [captureAuth, stopCamera]);

  // Interactive Leaflet Map for Admin Branch & Geofence Configuration
  useEffect(() => {
    if (!isAdmin || subTab !== 'branches' || !mapContainerRef.current) return undefined;

    const defaultLat = Number(policyForm.siteLatitude) || Number(locations[0]?.latitude) || 5.603717;
    const defaultLng = Number(policyForm.siteLongitude) || Number(locations[0]?.longitude) || -0.186964;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const map = L.map(mapContainerRef.current).setView([defaultLat, defaultLng], 15);
    mapInstanceRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    locations.forEach((loc) => {
      const lat = Number(loc.latitude);
      const lng = Number(loc.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      L.circle([lat, lng], {
        radius: Number(loc.allowed_radius_meters || 150),
        color: loc.status === 'ACTIVE' ? '#16a34a' : '#d97706',
        fillOpacity: 0.18
      }).addTo(map).bindPopup(`<strong>${loc.location_name}</strong><br/>Radius: ${loc.allowed_radius_meters}m (${loc.status})`);
    });

    map.on('click', (ev) => {
      const lat = ev.latlng.lat.toFixed(6);
      const lng = ev.latlng.lng.toFixed(6);
      setPolicyForm((p) => ({ ...p, siteLatitude: lat, siteLongitude: lng }));
      setBranchForm((b) => ({ ...b, latitude: lat, longitude: lng }));
      setMsg(`Map pin selected: ${lat}, ${lng}. Click Save Policy or Add Branch to apply.`);
    });

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [isAdmin, subTab, locations, policyForm.siteLatitude, policyForm.siteLongitude]);

  const startAuthorizedCamera = async (mode = facingMode) => {
    stopCamera();
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErr('Camera permission is required to provide official attendance picture proof.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraActive(true);
    } catch (_) {
      setCameraActive(false);
      setErr('Camera permission is required to provide official attendance picture proof.');
    }
  };

  const requestBackendCameraAuth = async (latVal, lngVal, accuracyVal = null, tsMs = null) => {
    setBusy(true);
    setErr('');
    setMsg('');
    setCaptureAuth(null);
    setCapturedPhoto('');
    stopCamera();
    try {
      const res = await apiRequest('/users/attendance/authorize-capture', {
        method: 'POST',
        body: {
          actionType,
          latitude: Number(latVal),
          longitude: Number(lngVal),
          gpsAccuracyMeters: accuracyVal !== null ? Number(accuracyVal) : undefined,
          locationTimestampMs: tsMs || Date.now(),
          deviceFingerprint: deviceFp
        }
      });
      setCaptureAuth(res);
      setMsg(res.message);
      await startAuthorizedCamera(facingMode);
    } catch (e) {
      stopCamera();
      setCaptureAuth(null);
      setErr(e.message || 'Location verification failed. Camera remains locked.');
    } finally {
      setBusy(false);
    }
  };

  const detectDeviceGps = (targetMode = 'clock') => {
    setErr('');
    if (!navigator.geolocation) {
      setErr('Location permission is required before you can use official attendance camera capture.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        const acc = Math.round(pos.coords.accuracy || 15);
        const ts = pos.timestamp || Date.now();
        if (targetMode === 'policy') {
          setPolicyForm((p) => ({ ...p, siteLatitude: lat, siteLongitude: lng }));
          setBranchForm((b) => ({ ...b, latitude: lat, longitude: lng }));
          setMsg(`Detected exact site GPS (${lat}, ${lng} · ±${acc}m accuracy).`);
        } else {
          setCoords({ latitude: lat, longitude: lng, accuracy: acc, timestampMs: ts });
          requestBackendCameraAuth(lat, lng, acc, ts);
        }
      },
      () => setErr('Location permission is required before you can use official attendance camera capture.'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    );
  };

  const captureProofPhoto = () => {
    if (!captureAuth?.cameraAllowed || !videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth || 480;
    canvas.height = video.videoHeight || 360;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setCapturedPhoto(canvas.toDataURL('image/jpeg', 0.85));
  };

  const handleVerifiedClockSubmit = async () => {
    if (!captureAuth?.captureToken) {
      setErr('Verify your location to obtain an official camera capture authorization token first.');
      return;
    }
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      // Option B: Submit fresh coordinates alongside the single-use backend captureToken
      const res = await apiRequest('/users/attendance/clock-verified', {
        method: 'POST',
        body: {
          actionType,
          latitude: Number(coords.latitude),
          longitude: Number(coords.longitude),
          gpsAccuracyMeters: coords.accuracy !== null ? Number(coords.accuracy) : undefined,
          locationTimestampMs: Date.now(),
          captureToken: captureAuth.captureToken,
          photoDataUrl: capturedPhoto || null,
          deviceFingerprint: deviceFp
        }
      });
      setMsg(
        `${actionType.replace('_', ' ')} VERIFIED (${res.log.attendance_status} · ${res.log.distance_meters}m from ${res.matchedLocation?.location_name || 'site'} · SHA-256 photo sealed).`
      );
      setCapturedPhoto('');
      setCaptureAuth(null);
      stopCamera();
      await loadData();
    } catch (e) {
      setErr(e.message || `Failed to submit verified ${actionType}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleSavePolicy = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiRequest('/users/attendance/policy', {
        method: 'PUT',
        body: {
          reportingTime: policyForm.reportingTime,
          closingTime: policyForm.closingTime,
          graceMinutes: Number(policyForm.graceMinutes || 15),
          siteName: policyForm.siteName,
          siteLatitude: Number(policyForm.siteLatitude),
          siteLongitude: Number(policyForm.siteLongitude),
          allowedRadiusMeters: Number(policyForm.allowedRadiusMeters || 150),
          maxGpsAccuracyMeters: Number(policyForm.maxGpsAccuracyMeters || 100),
          requireCameraPhoto: Boolean(policyForm.requireCameraPhoto),
          requireClockOutPhoto: Boolean(policyForm.requireClockOutPhoto),
          detectMockLocations: Boolean(policyForm.detectMockLocations),
          allowManualOverride: Boolean(policyForm.allowManualOverride)
        }
      });
      setMsg('Organization attendance hours, security controls & primary geofence saved.');
      await loadData();
    } catch (e2) {
      setErr(e2.message || 'Failed to save attendance policy.');
    }
  };

  const handleCreateBranch = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiRequest('/users/attendance/locations', {
        method: 'POST',
        body: {
          locationName: branchForm.locationName,
          branchName: branchForm.branchName || branchForm.locationName,
          latitude: Number(branchForm.latitude),
          longitude: Number(branchForm.longitude),
          allowedRadiusMeters: Number(branchForm.allowedRadiusMeters || 150),
          maxGpsAccuracyMeters: Number(branchForm.maxGpsAccuracyMeters || 100)
        }
      });
      setBranchForm({ locationName: '', branchName: '', latitude: '', longitude: '', allowedRadiusMeters: 150, maxGpsAccuracyMeters: 100 });
      setMsg('New branch attendance geofence created and activated.');
      await loadData();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleToggleBranchStatus = async (loc) => {
    setErr('');
    try {
      const nextStatus = loc.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      await apiRequest(`/users/attendance/locations/${loc.id}`, {
        method: 'PATCH',
        body: { status: nextStatus }
      });
      setMsg(`${loc.location_name} status updated to ${nextStatus}.`);
      await loadData();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleAssignStaff = async (e) => {
    e.preventDefault();
    if (!assignForm.locationId || !assignForm.userId) return;
    setErr('');
    try {
      await apiRequest(`/users/attendance/locations/${assignForm.locationId}/assign`, {
        method: 'POST',
        body: { userId: assignForm.userId, isActive: true }
      });
      setMsg('Staff member assigned to authorized branch location.');
      await loadData();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleSubmitException = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiRequest('/users/attendance/exceptions', {
        method: 'POST',
        body: {
          actionType: excForm.actionType,
          exceptionCategory: excForm.exceptionCategory,
          reason: excForm.reason,
          supportingNotes: excForm.supportingNotes || undefined,
          reportedLatitude: coords.latitude ? Number(coords.latitude) : undefined,
          reportedLongitude: coords.longitude ? Number(coords.longitude) : undefined
        }
      });
      setExcForm((p) => ({ ...p, reason: '', supportingNotes: '' }));
      setMsg('Attendance exception request submitted for administrator review (never creates fake live camera proof).');
      await loadData();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleReviewException = async (exceptionId, decision) => {
    setErr('');
    try {
      await apiRequest(`/users/attendance/exceptions/${exceptionId}/review`, {
        method: 'PATCH',
        body: { decision, reviewNotes: `Reviewed (${decision}) from Admin Attendance Security Console.` }
      });
      setMsg(`Exception request ${decision} and recorded in immutable audit trail.`);
      await loadData();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Navigation Sub-Tabs */}
      <div className="gbs-panel p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'clock', label: 'Clock-In / Clock-Out Camera', icon: Camera, show: true },
            { id: 'branches', label: 'Interactive Map & Branches', icon: Building2, show: isAdmin },
            { id: 'exceptions', label: `Exceptions & Overrides (${exceptions.filter((e) => e.status === 'PENDING_REVIEW').length})`, icon: FileWarning, show: true },
            { id: 'security', label: `Security Monitor (${securityEvents.length})`, icon: ShieldAlert, show: isAdmin }
          ].filter((t) => t.show).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold border transition ${
                  active ? 'bg-[#6B0D18] border-[#D49A2A] text-white' : 'border-slate-700/50 hover:border-[#D49A2A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        <span className="text-[11px] font-mono opacity-80">
          Backend Single-Use Camera Authorization Enforced
        </span>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-200">{err}</div>}

      {/* TAB 1: SECURE STAFF CLOCK-IN / CLOCK-OUT WITH BACKEND CAMERA TOKEN */}
      {subTab === 'clock' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="gbs-panel p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-extrabold text-sm flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
                <span>Geolocation-Restricted Camera Attendance</span>
              </h4>
              <div className="flex gap-1.5">
                {['CLOCK_IN', 'CLOCK_OUT'].map((act) => (
                  <button
                    key={act}
                    type="button"
                    onClick={() => {
                      setActionType(act);
                      setCaptureAuth(null);
                      setCapturedPhoto('');
                      stopCamera();
                    }}
                    className={`px-3 py-1 rounded-lg font-extrabold text-[11px] border transition ${
                      actionType === act ? 'bg-[#6B0D18] border-[#D49A2A] text-white' : 'border-slate-700/50'
                    }`}
                  >
                    {act === 'CLOCK_IN' ? 'Clock In' : 'Clock Out'}
                  </button>
                ))}
              </div>
            </div>

            {policy && (
              <div className="p-2.5 rounded-lg border text-[11px] space-y-1" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                <div>
                  Schedule: <strong>{policy.reporting_time}</strong> – <strong>{policy.closing_time}</strong> · Max GPS Accuracy:{' '}
                  <strong>{policy.max_gps_accuracy_meters || 100}m</strong> · Authorized Sites: <strong>{locations.length || (policy.policyConfigured ? 1 : 0)}</strong>
                </div>
                <div className="opacity-75">
                  Location is used strictly for attendance verification (no continuous off-duty tracking). Gallery uploads are blocked.
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="gbs-label">Current Latitude</label>
                <input value={coords.latitude} onChange={(e) => setCoords((c) => ({ ...c, latitude: e.target.value, timestampMs: Date.now() }))} placeholder="e.g. 5.603717" className="gbs-input font-mono" />
              </div>
              <div>
                <label className="gbs-label">Current Longitude</label>
                <input value={coords.longitude} onChange={(e) => setCoords((c) => ({ ...c, longitude: e.target.value, timestampMs: Date.now() }))} placeholder="e.g. -0.186964" className="gbs-input font-mono" />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => detectDeviceGps('clock')} className="gbs-btn-primary py-2 px-3.5 text-xs">
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Detect Live GPS &amp; Unlock {actionType === 'CLOCK_IN' ? 'Clock-In' : 'Clock-Out'} Camera</span>
              </button>
              <button
                type="button"
                disabled={busy || !coords.latitude || !coords.longitude}
                onClick={() => requestBackendCameraAuth(coords.latitude, coords.longitude, coords.accuracy, Date.now())}
                className="gbs-btn-secondary py-2 px-3 text-xs disabled:opacity-50"
              >
                Verify Coordinates &amp; Authorize Camera
              </button>
            </div>

            {!captureAuth ? (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 flex items-center gap-2.5 text-amber-800 dark:text-amber-200">
                <Lock className="w-5 h-5 shrink-0" />
                <span>
                  <strong>Attendance Camera Locked:</strong> Verify your live location inside an authorized premises boundary to receive a short-lived single-use camera authorization token.
                </span>
              </div>
            ) : (
              <div className="space-y-2.5 p-3.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10">
                <div className="flex flex-wrap items-center justify-between gap-2 text-emerald-700 dark:text-emerald-200 font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Authorized: {captureAuth.location?.locationName} ({captureAuth.location?.distanceMeters}m) · Token: {authSecondsLeft}s
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextMode = facingMode === 'user' ? 'environment' : 'user';
                        setFacingMode(nextMode);
                        startAuthorizedCamera(nextMode);
                      }}
                      className="gbs-btn-secondary py-1 px-2 text-[11px]"
                    >
                      <SwitchCamera className="w-3.5 h-3.5" /> Flip Camera
                    </button>
                    <button type="button" disabled={!cameraActive} onClick={captureProofPhoto} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                      <Camera className="w-3.5 h-3.5" /> Capture Live Photo
                    </button>
                  </div>
                </div>
                <video ref={videoRef} autoPlay muted playsInline className="w-full h-44 rounded-lg bg-black/80 object-cover border" />
                {capturedPhoto && (
                  <img src={capturedPhoto} alt="Live attendance picture proof" className="w-full h-36 rounded-lg object-cover border-2 border-emerald-400" />
                )}
                <canvas ref={canvasRef} className="hidden" />
                <button
                  type="button"
                  disabled={busy || !capturedPhoto}
                  onClick={handleVerifiedClockSubmit}
                  className="gbs-btn-primary w-full py-2.5 text-xs disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Submit Verified {actionType === 'CLOCK_IN' ? 'Clock In' : 'Clock Out'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h4 className="font-extrabold text-sm">Verified Attendance &amp; Evidence Ledger ({logs.length})</h4>
            <div data-scroll-container="attendance-logs-list" className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {logs.length === 0 ? (
                <div className="opacity-70 py-8 text-center">No records available — no attendance entries recorded yet.</div>
              ) : (
                logs.map((l) => (
                  <div key={l.id} className="p-2.5 rounded-lg border flex items-center justify-between gap-3" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                    <div className="space-y-0.5">
                      <div className="font-bold">
                        {l.full_name} ({l.role_code}) — <span className="text-[#8B1422] dark:text-[#F3CB6E]">{l.action_type}</span>
                      </div>
                      <div className="text-[11px] opacity-85">
                        Status: <strong>{l.attendance_status}</strong> · Method: <strong className="font-mono">{l.verification_method || 'LIVE_GEOFENCE_CAMERA'}</strong>
                        {l.location_name ? ` · Site: ${l.location_name}` : ''}
                      </div>
                      <div className="text-[10px] opacity-70 font-mono">
                        {l.distance_meters !== null && l.distance_meters !== undefined ? `Distance: ${l.distance_meters}m · ` : ''}
                        {new Date(l.recorded_at).toLocaleString()}
                      </div>
                    </div>
                    {l.photo_data_url && (
                      <img src={l.photo_data_url} alt="Attendance proof" className="w-11 h-11 rounded-lg object-cover border shrink-0" />
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ADMIN INTERACTIVE MAP, SECURITY CONTROLS, MULTI-BRANCH & STAFF ASSIGNMENTS */}
      {subTab === 'branches' && isAdmin && (
        <div className="space-y-5">
          <div className="gbs-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-extrabold text-sm flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
                <span>Interactive Geofence Map (Click Anywhere on Premises to Pin Coordinates)</span>
              </div>
              <button type="button" onClick={() => detectDeviceGps('policy')} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                <MapPin className="w-3.5 h-3.5" /> Capture Current Premises GPS
              </button>
            </div>
            <div ref={mapContainerRef} className="w-full h-64 rounded-xl border border-slate-700 overflow-hidden z-0" />
          </div>

          <form onSubmit={handleSavePolicy} className="gbs-panel p-4 space-y-3">
            <h5 className="font-extrabold text-sm flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>Primary Schedule, GPS Accuracy &amp; Security Controls</span>
            </h5>
            <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div><label className="gbs-label">Reporting Time</label><input type="time" required value={policyForm.reportingTime} onChange={(e) => setPolicyForm((p) => ({ ...p, reportingTime: e.target.value }))} className="gbs-input" /></div>
              <div><label className="gbs-label">Closing Time</label><input type="time" required value={policyForm.closingTime} onChange={(e) => setPolicyForm((p) => ({ ...p, closingTime: e.target.value }))} className="gbs-input" /></div>
              <div><label className="gbs-label">Site Name</label><input required value={policyForm.siteName} onChange={(e) => setPolicyForm((p) => ({ ...p, siteName: e.target.value }))} className="gbs-input" /></div>
              <div><label className="gbs-label">Latitude</label><input type="number" step="any" required value={policyForm.siteLatitude} onChange={(e) => setPolicyForm((p) => ({ ...p, siteLatitude: e.target.value }))} className="gbs-input font-mono" /></div>
              <div><label className="gbs-label">Longitude</label><input type="number" step="any" required value={policyForm.siteLongitude} onChange={(e) => setPolicyForm((p) => ({ ...p, siteLongitude: e.target.value }))} className="gbs-input font-mono" /></div>
              <div><label className="gbs-label">Radius (m) / Max GPS Err</label>
                <div className="grid grid-cols-2 gap-1">
                  <input type="number" min="10" max="50000" required value={policyForm.allowedRadiusMeters} onChange={(e) => setPolicyForm((p) => ({ ...p, allowedRadiusMeters: e.target.value }))} className="gbs-input font-mono" />
                  <input type="number" min="5" max="5000" required value={policyForm.maxGpsAccuracyMeters} onChange={(e) => setPolicyForm((p) => ({ ...p, maxGpsAccuracyMeters: e.target.value }))} className="gbs-input font-mono" />
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              {[
                ['requireCameraPhoto', 'Require Live Camera Photo (Clock-In)'],
                ['requireClockOutPhoto', 'Require Live Camera Photo (Clock-Out)'],
                ['detectMockLocations', 'Detect Suspected Mock Locations'],
                ['allowManualOverride', 'Allow Auditable Exception Overrides']
              ].map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input type="checkbox" checked={Boolean(policyForm[key])} onChange={(e) => setPolicyForm((p) => ({ ...p, [key]: e.target.checked }))} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <button type="submit" className="gbs-btn-primary py-2 px-4">Save Attendance Policy &amp; Security Settings</button>
          </form>

          <div className="grid lg:grid-cols-2 gap-5">
            <form onSubmit={handleCreateBranch} className="gbs-panel p-4 space-y-3">
              <h5 className="font-extrabold text-sm flex items-center gap-2"><Building2 className="w-4 h-4" /> Add Multi-Branch / Campus Zone</h5>
              <div className="grid grid-cols-2 gap-2">
                <div><label className="gbs-label">Location Name</label><input required value={branchForm.locationName} onChange={(e) => setBranchForm((b) => ({ ...b, locationName: e.target.value }))} placeholder="e.g. Tema Heavy-Duty Yard" className="gbs-input" /></div>
                <div><label className="gbs-label">Branch Label</label><input value={branchForm.branchName} onChange={(e) => setBranchForm((b) => ({ ...b, branchName: e.target.value }))} placeholder="e.g. Tema Branch" className="gbs-input" /></div>
                <div><label className="gbs-label">Latitude</label><input required type="number" step="any" value={branchForm.latitude} onChange={(e) => setBranchForm((b) => ({ ...b, latitude: e.target.value }))} className="gbs-input font-mono" /></div>
                <div><label className="gbs-label">Longitude</label><input required type="number" step="any" value={branchForm.longitude} onChange={(e) => setBranchForm((b) => ({ ...b, longitude: e.target.value }))} className="gbs-input font-mono" /></div>
                <div><label className="gbs-label">Radius (Meters)</label><input type="number" min="10" value={branchForm.allowedRadiusMeters} onChange={(e) => setBranchForm((b) => ({ ...b, allowedRadiusMeters: e.target.value }))} className="gbs-input font-mono" /></div>
                <div><label className="gbs-label">Max GPS Accuracy (m)</label><input type="number" min="5" value={branchForm.maxGpsAccuracyMeters} onChange={(e) => setBranchForm((b) => ({ ...b, maxGpsAccuracyMeters: e.target.value }))} className="gbs-input font-mono" /></div>
              </div>
              <button type="submit" className="gbs-btn-primary py-1.5 px-3.5">Add Authorized Branch Zone</button>

              <div className="pt-2 border-t border-slate-700/40 space-y-1.5">
                {locations.map((loc) => (
                  <div key={loc.id} className="p-2 rounded-lg border flex items-center justify-between gap-2" style={{ borderColor: 'var(--gbs-border)' }}>
                    <div>
                      <div className="font-bold">{loc.location_name} <span className="font-mono text-[10px] opacity-75">({loc.location_code})</span></div>
                      <div className="text-[10px] font-mono opacity-75">{loc.latitude}, {loc.longitude} · R={loc.allowed_radius_meters}m · {loc.status}</div>
                    </div>
                    <button type="button" onClick={() => handleToggleBranchStatus(loc)} className="gbs-btn-secondary py-1 px-2 text-[10px]">
                      {loc.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                    </button>
                  </div>
                ))}
              </div>
            </form>

            <form onSubmit={handleAssignStaff} className="gbs-panel p-4 space-y-3">
              <h5 className="font-extrabold text-sm flex items-center gap-2"><Users className="w-4 h-4" /> Assign Staff to Authorized Branches</h5>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="gbs-label">Staff Member</label>
                  <select value={assignForm.userId} onChange={(e) => setAssignForm((p) => ({ ...p, userId: e.target.value }))} className="gbs-input">
                    {staffList.map((u) => <option key={u.id} value={u.id}>{u.full_name} [{u.role_code}]</option>)}
                  </select>
                </div>
                <div>
                  <label className="gbs-label">Authorized Branch</label>
                  <select value={assignForm.locationId} onChange={(e) => setAssignForm((p) => ({ ...p, locationId: e.target.value }))} className="gbs-input">
                    {locations.map((l) => <option key={l.id} value={l.id}>{l.location_name} ({l.branch_name})</option>)}
                  </select>
                </div>
              </div>
              <button type="submit" disabled={!assignForm.locationId || !assignForm.userId} className="gbs-btn-primary py-1.5 px-3.5">Assign Staff Branch Access</button>

              <div className="pt-2 border-t border-slate-700/40 space-y-1.5 max-h-56 overflow-y-auto">
                {assignments.length === 0 ? (
                  <p className="opacity-70">No branch-specific restrictions set yet (all active organization locations are accepted).</p>
                ) : (
                  assignments.map((a) => (
                    <div key={a.id} className="p-2 rounded border flex items-center justify-between gap-2" style={{ borderColor: 'var(--gbs-border)' }}>
                      <span><strong>{a.full_name}</strong> ({a.role_code}) → <strong>{a.location_name}</strong></span>
                      <span className="text-emerald-400 font-mono text-[10px]">{a.is_active ? 'ASSIGNED' : 'REVOKED'}</span>
                    </div>
                  ))
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 3: CONTROLLED EXCEPTION MANAGEMENT & AUDITABLE ADMIN OVERRIDE */}
      {subTab === 'exceptions' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <form onSubmit={handleSubmitException} className="gbs-panel p-4 space-y-3">
            <h5 className="font-extrabold text-sm flex items-center gap-2"><FileWarning className="w-4 h-4 text-amber-400" /> Submit Attendance Exception Request</h5>
            <p className="text-[11px] opacity-80">
              Use only for legitimate off-site work, GPS failure, camera malfunction, or offline outage. Approved overrides are clearly recorded as <strong>ADMIN_EXCEPTION_OVERRIDE</strong> (never faked as live camera proof).
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="gbs-label">Action</label>
                <select value={excForm.actionType} onChange={(e) => setExcForm((p) => ({ ...p, actionType: e.target.value }))} className="gbs-input">
                  <option value="CLOCK_IN">CLOCK IN</option>
                  <option value="CLOCK_OUT">CLOCK OUT</option>
                </select>
              </div>
              <div>
                <label className="gbs-label">Exception Category</label>
                <select value={excForm.exceptionCategory} onChange={(e) => setExcForm((p) => ({ ...p, exceptionCategory: e.target.value }))} className="gbs-input">
                  {EXCEPTION_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="gbs-label">Detailed Reason *</label>
              <input required minLength={5} value={excForm.reason} onChange={(e) => setExcForm((p) => ({ ...p, reason: e.target.value }))} placeholder="Explain the off-site emergency or technical issue..." className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Supporting Notes / Field Reference</label>
              <input value={excForm.supportingNotes} onChange={(e) => setExcForm((p) => ({ ...p, supportingNotes: e.target.value }))} placeholder="Job ticket number or supervisor reference..." className="gbs-input" />
            </div>
            <button type="submit" className="gbs-btn-primary py-2 px-4">Submit Exception for Admin Review</button>
          </form>

          <div className="gbs-panel p-4 space-y-2.5">
            <h5 className="font-extrabold text-sm">Exception Requests &amp; Override Audit ({exceptions.length})</h5>
            {exceptions.length === 0 ? (
              <p className="opacity-70 py-6 text-center">No attendance exception requests submitted.</p>
            ) : (
              exceptions.map((ex) => (
                <div key={ex.id} className="p-3 rounded-lg border space-y-1.5" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">{ex.full_name} [{ex.action_type}] · {ex.exception_category}</span>
                    <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                      ex.status === 'APPROVED' ? 'bg-emerald-500/20 text-emerald-400' : ex.status === 'REJECTED' ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'
                    }`}>{ex.status}</span>
                  </div>
                  <p className="opacity-85">{ex.reason}</p>
                  {isAdmin && ex.status === 'PENDING_REVIEW' && (
                    <div className="flex gap-2 pt-1">
                      <button type="button" onClick={() => handleReviewException(ex.id, 'APPROVED')} className="gbs-btn-primary py-1 px-2.5 text-[11px]">Approve Override</button>
                      <button type="button" onClick={() => handleReviewException(ex.id, 'REJECTED')} className="gbs-btn-danger py-1 px-2.5 text-[11px]">Reject</button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ADMIN ATTENDANCE SECURITY MONITORING */}
      {subTab === 'security' && isAdmin && (
        <div className="gbs-panel p-4 space-y-3">
          <h5 className="font-extrabold text-sm flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-400" />
            <span>Attendance Security &amp; Anti-Spoofing Event Monitor ({securityEvents.length})</span>
          </h5>
          {securityEvents.length === 0 ? (
            <p className="opacity-70 py-6 text-center">No rejected geofence or suspicious GPS security events recorded.</p>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {securityEvents.map((ev) => (
                <div key={ev.id} className="p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                  <div>
                    <div className="font-bold">
                      <span className={`px-2 py-0.5 rounded font-mono text-[10px] mr-2 ${ev.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'}`}>
                        {ev.event_type}
                      </span>
                      {ev.full_name || 'Staff'} ({ev.action_type || 'CHECK'})
                    </div>
                    <div className="text-[11px] opacity-75 font-mono mt-0.5">
                      {ev.distance_meters !== null && ev.distance_meters !== undefined ? `Distance: ${ev.distance_meters}m · ` : ''}
                      {ev.gps_accuracy_meters !== null && ev.gps_accuracy_meters !== undefined ? `Accuracy: ±${ev.gps_accuracy_meters}m · ` : ''}
                      {new Date(ev.created_at).toLocaleString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
