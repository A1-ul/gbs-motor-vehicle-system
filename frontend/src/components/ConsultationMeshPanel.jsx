import React, { useEffect, useState, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Video, PhoneCall, Upload, Users, CheckCircle2, ArrowRight } from 'lucide-react';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';

export default function ConsultationMeshPanel({ machineId, canHost = false }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [consultations, setConsultations] = useState([]);
  const [conferences, setConferences] = useState([]);
  const [confTitle, setConfTitle] = useState('');
  const [confMode, setConfMode] = useState('VIDEO');
  const [activeDetails, setActiveDetails] = useState(null);
  const [guidanceNotes, setGuidanceNotes] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const loadList = async () => {
    try {
      const [res, confRes] = await Promise.all([
        apiRequest('/consultations'),
        apiRequest('/consultations/conferences')
      ]);
      setConsultations(res.consultations || []);
      setConferences(confRes.conferences || []);
    } catch (e) {
      setErr(e.message || 'Unable to load consultation rooms and conferences.');
    }
  };

  const handleStartConference = async (e) => {
    e.preventDefault();
    if (!confTitle.trim()) return;
    setErr('');
    try {
      const res = await apiRequest('/consultations/conferences', {
        method: 'POST',
        body: { title: confTitle.trim(), callMode: confMode }
      });
      setConfTitle('');
      setMsg(`Started ${confMode} conference ${res.conference.room_code} — Ringing colleagues...`);
      await loadList();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  const handleJoinConference = async (roomCode) => {
    setErr('');
    try {
      await apiRequest(`/consultations/conferences/${encodeURIComponent(roomCode)}/join`, { method: 'POST', body: {} });
      if (!cameraActive) {
        await handleToggleCamera().catch(() => {});
      }
      setMsg(`Joined live conference ${roomCode}.`);
      await loadList();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  useEffect(() => {
    loadList();
    const sock = connectNamespace('/telemetry', false);
    const onLiveUpdate = () => loadList();
    sock.on('consultation:requested', onLiveUpdate);
    sock.on('conference:started', onLiveUpdate);
    sock.on('conference:participant-joined', onLiveUpdate);
    return () => {
      sock.off('consultation:requested', onLiveUpdate);
      sock.off('conference:started', onLiveUpdate);
      sock.off('conference:participant-joined', onLiveUpdate);
      sock.disconnect();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const openDetails = async (id) => {
    try {
      const d = await apiRequest(`/consultations/${id}`);
      setActiveDetails(d);
      if (d?.consultation?.room_code) {
        const sock = connectNamespace('/consultation', false);
        sock.emit('consultation:join-room', { roomCode: d.consultation.room_code });
        setTimeout(() => sock.disconnect(), 1500);
      }
    } catch (e) {
      setErr(e.message || 'Unable to load consultation details.');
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

      {/* Multi-Party Video & Voice Conference Call Center */}
      <div className="gbs-panel p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-sm flex items-center gap-2">
            <Users className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
            <span>Multi-Party Organization Video &amp; Voice Conference Calls ({conferences.length})</span>
          </div>
          <form onSubmit={handleStartConference} className="flex flex-wrap items-center gap-2">
            <input
              value={confTitle}
              onChange={(e) => setConfTitle(e.target.value)}
              placeholder="Conference room topic..."
              className="gbs-input py-1.5 w-48"
            />
            <select value={confMode} onChange={(e) => setConfMode(e.target.value)} className="gbs-input py-1.5 w-28">
              <option value="VIDEO">VIDEO</option>
              <option value="VOICE">VOICE</option>
            </select>
            <button type="submit" className="gbs-btn-primary py-1.5 px-3">Start Conference</button>
          </form>
        </div>
        <div className="grid sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
          {conferences.map((cf) => (
            <div key={cf.id} className="p-3 rounded-xl border flex items-center justify-between gap-2" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <div className="min-w-0">
                <div className="font-bold truncate">{cf.title} ({cf.call_mode})</div>
                <div className="text-[11px] opacity-80 truncate">
                  Host: {cf.host_name} · Status: {cf.status}
                </div>
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                  Joined ({Array.isArray(cf.participants_json) ? cf.participants_json.length : 0}):{' '}
                  {Array.isArray(cf.participants_json) ? cf.participants_json.map((p) => p.fullName).join(', ') : '—'}
                </div>
              </div>
              {cf.status !== 'ENDED' && (
                <button type="button" onClick={() => handleJoinConference(cf.room_code)} className="gbs-btn-primary py-1 px-2.5 text-[11px] shrink-0">
                  Answer / Join
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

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
                <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> Connected &amp; Invited Participants: {activeDetails.participants?.length || 0}</span>
                <span className="font-mono text-amber-300">ICE/TURN: {activeDetails.webrtcConfig?.turnRelayStatus}</span>
              </div>
              {(activeDetails.participants || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {activeDetails.participants.map((p) => (
                    <span
                      key={p.id || p.user_id}
                      className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-[11px] text-emerald-200 font-semibold"
                    >
                      {p.full_name} ({p.role_code})
                    </span>
                  ))}
                </div>
              )}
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
