import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, Camera, Clock, ShieldAlert, CheckCircle2, RefreshCw } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function AttendanceClockPanel() {
  const { user } = useAuth();
  const isAdmin = user?.roleCode === 'TENANT_ADMIN';

  const [policy, setPolicy] = useState(null);
  const [policyForm, setPolicyForm] = useState({
    reportingTime: '08:00',
    closingTime: '17:00',
    graceMinutes: 15,
    siteName: 'Main Organization Workshop',
    siteLatitude: '',
    siteLongitude: '',
    allowedRadiusMeters: 150,
    requireCameraPhoto: true
  });

  const [coords, setCoords] = useState({ latitude: '', longitude: '' });
  const [geofenceStatus, setGeofenceStatus] = useState(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [capturedPhoto, setCapturedPhoto] = useState('');
  const [logs, setLogs] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const loadData = useCallback(async () => {
    try {
      const [polRes, logsRes] = await Promise.all([
        apiRequest('/users/attendance/policy'),
        apiRequest('/users/attendance/logs')
      ]);
      const p = polRes.policy;
      setPolicy(p || null);
      if (p) {
        setPolicyForm({
          reportingTime: p.reporting_time || '08:00',
          closingTime: p.closing_time || '17:00',
          graceMinutes: Number(p.grace_minutes ?? 15),
          siteName: p.site_name || 'Main Organization Workshop',
          siteLatitude: p.site_latitude !== null && p.site_latitude !== undefined ? String(p.site_latitude) : '',
          siteLongitude: p.site_longitude !== null && p.site_longitude !== undefined ? String(p.site_longitude) : '',
          allowedRadiusMeters: Number(p.allowed_radius_meters ?? 150),
          requireCameraPhoto: p.require_camera_photo !== false
        });
      }
      setLogs(logsRes.logs || []);
    } catch (e) {
      setErr(e.message || 'Failed to load attendance data.');
    }
  }, []);

  useEffect(() => {
    loadData();
    return () => stopCamera();
  }, [loadData]);

  const verifyCurrentGeofence = async (latVal, lngVal) => {
    setErr('');
    try {
      const res = await apiRequest(
        `/users/attendance/geofence-check?latitude=${encodeURIComponent(latVal)}&longitude=${encodeURIComponent(lngVal)}`
      );
      setGeofenceStatus(res);
      if (res.cameraAllowed) {
        // Automatically turn on camera ONLY when inside authorized geofence
        try {
          if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            streamRef.current = stream;
            if (videoRef.current) videoRef.current.srcObject = stream;
            setCameraActive(true);
          }
        } catch {
          setCameraActive(false);
        }
      } else {
        stopCamera();
      }
    } catch (e) {
      stopCamera();
      setErr(e.message || 'Geofence verification failed.');
    }
  };

  const detectDeviceGps = (forAdminPolicy = false) => {
    setErr('');
    if (!navigator.geolocation) {
      setErr('Browser geolocation unavailable. Enter exact GPS coordinates manually.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        if (forAdminPolicy) {
          setPolicyForm((p) => ({ ...p, siteLatitude: lat, siteLongitude: lng }));
          setMsg('Detected current exact site coordinates for organization policy.');
        } else {
          setCoords({ latitude: lat, longitude: lng });
          verifyCurrentGeofence(lat, lng);
        }
      },
      () => setErr('Location permission denied. Grant GPS access or enter coordinates manually.')
    );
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
          requireCameraPhoto: Boolean(policyForm.requireCameraPhoto)
        }
      });
      setMsg('Organization attendance hours and geofence site saved.');
      await loadData();
    } catch (e2) {
      setErr(e2.message || 'Failed to save attendance policy.');
    }
  };

  const captureProofPhoto = () => {
    if (!geofenceStatus?.cameraAllowed || !videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth || 480;
    canvas.height = video.videoHeight || 360;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setCapturedPhoto(canvas.toDataURL('image/jpeg', 0.85));
  };

  const handleClockSubmit = async (actionType) => {
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/users/attendance/clock', {
        method: 'POST',
        body: {
          actionType,
          latitude: Number(coords.latitude),
          longitude: Number(coords.longitude),
          photoDataUrl: capturedPhoto || null
        }
      });
      setMsg(`${actionType} recorded (${res.log.attendance_status} · ${res.log.distance_meters}m from site).`);
      setCapturedPhoto('');
      await loadData();
    } catch (e) {
      setErr(e.message || `Failed to submit ${actionType}.`);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-200">{err}</div>}

      {isAdmin && (
        <form onSubmit={handleSavePolicy} className="gbs-panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-extrabold text-sm">
              <Clock className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>Admin Reporting/Closing Hours &amp; Geofenced Site Map Setup</span>
            </div>
            <button type="button" onClick={() => detectDeviceGps(true)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
              <MapPin className="w-3.5 h-3.5" /> Use Current Site GPS
            </button>
          </div>
          <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div>
              <label className="gbs-label">Reporting Time</label>
              <input type="time" required value={policyForm.reportingTime} onChange={(e) => setPolicyForm((p) => ({ ...p, reportingTime: e.target.value }))} className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Closing Time</label>
              <input type="time" required value={policyForm.closingTime} onChange={(e) => setPolicyForm((p) => ({ ...p, closingTime: e.target.value }))} className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Site Name</label>
              <input required value={policyForm.siteName} onChange={(e) => setPolicyForm((p) => ({ ...p, siteName: e.target.value }))} className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Site Latitude</label>
              <input type="number" step="any" required value={policyForm.siteLatitude} onChange={(e) => setPolicyForm((p) => ({ ...p, siteLatitude: e.target.value }))} className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Site Longitude</label>
              <input type="number" step="any" required value={policyForm.siteLongitude} onChange={(e) => setPolicyForm((p) => ({ ...p, siteLongitude: e.target.value }))} className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Radius (Meters)</label>
              <input type="number" min="10" max="50000" required value={policyForm.allowedRadiusMeters} onChange={(e) => setPolicyForm((p) => ({ ...p, allowedRadiusMeters: e.target.value }))} className="gbs-input" />
            </div>
          </div>
          <button type="submit" className="gbs-btn-primary py-2 px-4">Save Attendance Policy &amp; Map Location</button>
        </form>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-extrabold text-sm flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>Staff Geofenced Clock-In / Clock-Out</span>
            </h4>
            <button type="button" onClick={() => detectDeviceGps(false)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
              <RefreshCw className="w-3 h-3" /> Detect My Location
            </button>
          </div>

          {policy && (
            <div className="p-2.5 rounded-lg border text-[11px]" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              Schedule: <strong>{policy.reporting_time}</strong> – <strong>{policy.closing_time}</strong> · Site:{' '}
              <strong>{policy.site_name}</strong> (Radius: {policy.allowed_radius_meters}m)
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="gbs-label">Your Latitude</label>
              <input value={coords.latitude} onChange={(e) => setCoords((c) => ({ ...c, latitude: e.target.value }))} placeholder="e.g. 5.603717" className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Your Longitude</label>
              <input value={coords.longitude} onChange={(e) => setCoords((c) => ({ ...c, longitude: e.target.value }))} placeholder="e.g. -0.186964" className="gbs-input" />
            </div>
          </div>

          <button
            type="button"
            disabled={!coords.latitude || !coords.longitude}
            onClick={() => verifyCurrentGeofence(coords.latitude, coords.longitude)}
            className="gbs-btn-secondary py-1.5 px-3 disabled:opacity-50"
          >
            Verify Location Before Camera Access
          </button>

          {geofenceStatus && !geofenceStatus.cameraAllowed && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{geofenceStatus.message}</span>
            </div>
          )}

          {geofenceStatus?.cameraAllowed && (
            <div className="space-y-2.5 p-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10">
              <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-200 font-bold">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> Location Verified ({geofenceStatus.distanceMeters}m)
                </span>
                <button type="button" disabled={!cameraActive} onClick={captureProofPhoto} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                  <Camera className="w-3.5 h-3.5" /> Capture Picture Proof
                </button>
              </div>
              <video ref={videoRef} autoPlay muted playsInline className="w-full h-40 rounded-lg bg-black/80 object-cover border" />
              {capturedPhoto && (
                <img src={capturedPhoto} alt="Clock-in picture proof" className="w-full h-32 rounded-lg object-cover border border-emerald-400" />
              )}
              <canvas ref={canvasRef} className="hidden" />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => handleClockSubmit('CLOCK_IN')} className="gbs-btn-primary py-2 px-4">
                  Submit Clock In
                </button>
                <button type="button" onClick={() => handleClockSubmit('CLOCK_OUT')} className="gbs-btn-secondary py-2 px-4">
                  Submit Clock Out
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <h4 className="font-extrabold text-sm">Verified Attendance &amp; Geofence Log ({logs.length})</h4>
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {logs.length === 0 ? (
              <div className="opacity-70 py-6 text-center">No attendance entries recorded yet.</div>
            ) : (
              logs.map((l) => (
                <div key={l.id} className="p-2.5 rounded-lg border flex items-center justify-between gap-3" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                  <div>
                    <div className="font-bold">
                      {l.full_name} ({l.role_code}) — <span className="text-[#8B1422] dark:text-[#F3CB6E]">{l.action_type}</span>
                    </div>
                    <div className="text-[11px] opacity-80">
                      Status: <strong>{l.attendance_status}</strong> · Distance: {l.distance_meters}m · {new Date(l.recorded_at).toLocaleString()}
                    </div>
                  </div>
                  {l.photo_data_url && (
                    <img src={l.photo_data_url} alt="Attendance proof" className="w-10 h-10 rounded-lg object-cover border" />
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
