import React, { useEffect, useState, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Video, PhoneCall, Upload, Users, CheckCircle2, ArrowRight } from 'lucide-react';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';

export default function ConsultationMeshPanel({ machineId, canHost = false }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [consultations, setConsultations] = useState([]);
  const [activeDetails, setActiveDetails] = useState(null);
  const [guidanceNotes, setGuidanceNotes] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const loadList = async () => {
    const res = await apiRequest('/consultations').catch(() => ({ consultations: [] }));
    setConsultations(res.consultations || []);
  };

  useEffect(() => {
    loadList();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const openDetails = async (id) => {
    const d = await apiRequest(`/consultations/${id}`).catch(() => null);
    setActiveDetails(d);
    if (d?.consultation?.room_code) {
      const sock = connectNamespace('/consultation', false);
      sock.emit('consultation:join-room', { roomCode: d.consultation.room_code });
      setTimeout(() => sock.disconnect(), 1500);
    }
  };

  const handleRequestSession = async () => {
    if (!machineId) {
      setErr('Select a registered machine first.');
      return;
    }
    setErr('');
    try {
      const res = await apiRequest('/consultations', {
        method: 'POST',
        body: {
          machineId,
          consultationMode: 'VIDEO_VOICE_MESH',
          guidanceNotes: guidanceNotes || 'Live workshop diagnostic video assistance requested'
        }
      });
      setMsg(`Consultation room ${res.consultation.room_code} created with live diagnostic snapshot.`);
      await loadList();
      await openDetails(res.consultation.id);
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleStartSession = async (id) => {
    setErr('');
    try {
      await apiRequest(`/consultations/${id}/start`, { method: 'POST', body: {} });
      setMsg('Live engineering mesh session ACTIVE.');
      await loadList();
      await openDetails(id);
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleToggleCamera = async () => {
    if (cameraActive) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      setCameraActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraActive(true);
    } catch {
      setErr('Local camera/microphone permission unavailable in this browser environment; diagnostic snapshot sharing remains active.');
    }
  };

  const handleUploadArtifact = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeDetails?.consultation?.id) return;
    const fd = new FormData();
    fd.append('artifactType', 'HD_CAMERA_IMAGE');
    fd.append('caption', 'Live field workshop inspection photo');
    fd.append('file', file);
    try {
      await apiRequest(`/consultations/${activeDetails.consultation.id}/artifacts`, {
        method: 'POST',
        body: fd,
        isFormData: true
      });
      setMsg('Uploaded live inspection artifact to consultation room.');
      await openDetails(activeDetails.consultation.id);
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="gbs-panel overflow-hidden grid md:grid-cols-3">
        <div className="h-44 md:h-auto overflow-hidden">
          <img src="/assets/images/consultation-live-mesh.png" alt="Live Video Consultation" className="w-full h-full object-cover" />
        </div>
        <div className="md:col-span-2 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sky-400 font-bold">
            <Video className="w-5 h-5" />
            <h4>Live Engineering Video &amp; Voice Mesh Consultation (WebRTC + Socket.IO)</h4>
          </div>
          <p className="text-xs text-slate-300">
            Stream live inspection audio/video, automatically attach PostgreSQL diagnostic fault snapshots, and invite specialists into multi-party rooms.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={guidanceNotes}
              onChange={(e) => setGuidanceNotes(e.target.value)}
              placeholder="Optional note or symptom for engineering host..."
              className="gbs-input flex-1 min-w-[200px]"
            />
            <button onClick={handleRequestSession} className="gbs-btn-primary">
              <PhoneCall className="w-4 h-4" /> Request Live Video Consultation
            </button>
          </div>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="gbs-panel p-4 space-y-3">
          <h4 className="font-bold text-white text-sm">Organization Consultation Rooms ({consultations.length})</h4>
          <div data-scroll-container="consultation-rooms-list" className="space-y-2 max-h-72 overflow-y-auto">
            {consultations.map((c) => (
              <div
                key={c.id}
                onClick={() => openDetails(c.id)}
                className={`p-3 rounded-lg border cursor-pointer text-xs flex items-center justify-between ${
                  activeDetails?.consultation?.id === c.id ? 'bg-sky-500/15 border-sky-400' : 'bg-slate-950/70 border-slate-800'
                }`}
              >
                <div>
                  <div className="font-mono font-bold text-sky-300">{c.room_code}</div>
                  <div className="text-white">{c.manufacturer_name} {c.model_name} • Requested by {c.requester_name}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200">{c.status}</span>
                  <Link
                    to={`/dashboard/consultations/${c.id}`}
                    state={{ from: currentUrl }}
                    onClick={(ev) => ev.stopPropagation()}
                    className="gbs-btn-secondary py-1 px-2 text-[11px]"
                  >
                    Details <ArrowRight className="w-3 h-3" />
                  </Link>
                  {canHost && c.status === 'REQUESTED' && (
                    <button
                      onClick={(ev) => { ev.stopPropagation(); handleStartSession(c.id); }}
                      className="gbs-btn-primary py-1 px-2 text-[11px]"
                    >
                      Host Call
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-white text-sm">Active Mesh Room</h4>
            <button onClick={handleToggleCamera} className="gbs-btn-secondary py-1 px-2.5 text-xs">
              {cameraActive ? 'Stop Camera' : 'Preview Local Camera'}
            </button>
          </div>
          <video ref={videoRef} autoPlay muted playsInline className="w-full h-44 rounded-lg bg-slate-950 border border-slate-800 object-cover" />
          {activeDetails ? (
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between text-slate-300">
                <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> Participants: {activeDetails.participants?.length || 0}</span>
                <span className="font-mono text-amber-300">ICE/TURN: {activeDetails.webrtcConfig?.turnRelayStatus}</span>
              </div>
              <label className="gbs-btn-secondary py-1.5 px-3 text-xs cursor-pointer inline-flex">
                <Upload className="w-3.5 h-3.5" /> Upload HD Inspection Photo
                <input type="file" accept="image/*" onChange={handleUploadArtifact} className="hidden" />
              </label>
              {activeDetails.consultation.status === 'ACTIVE' && canHost && (
                <button
                  onClick={async () => {
                    await apiRequest(`/consultations/${activeDetails.consultation.id}/complete`, { method: 'POST', body: { guidanceNotes: 'Resolved live mesh inspection' } });
                    loadList();
                    openDetails(activeDetails.consultation.id);
                  }}
                  className="gbs-btn-primary py-1.5 px-3 text-xs ml-2"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Complete Session
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400">Select a room to inspect live snapshot telemetry and WebRTC ICE state.</p>
          )}
        </div>
      </div>
    </div>
  );
}
