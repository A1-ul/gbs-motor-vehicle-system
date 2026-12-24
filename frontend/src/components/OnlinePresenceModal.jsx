import React, { useCallback, useEffect, useState } from 'react';
import { X, Users, ShieldCheck, RefreshCw, Mail, Phone, Building2, Clock, UserCheck, PhoneCall, Video } from 'lucide-react';
import { apiRequest } from '../services/api';

export default function OnlinePresenceModal({ open, onClose }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [directory, setDirectory] = useState(null);
  const [selectedProfile, setSelectedProfile] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [callStatusMsg, setCallStatusMsg] = useState('');

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/users/online');
      setDirectory(res);
    } catch (err) {
      setError(err.message || 'Unable to load online users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    loadDirectory();
    const timer = setInterval(loadDirectory, 20000);
    return () => clearInterval(timer);
  }, [open, loadDirectory]);

  const inspectProfile = async (memberId) => {
    setLoadingProfile(true);
    setCallStatusMsg('');
    try {
      const res = await apiRequest(`/users/online/${encodeURIComponent(memberId)}/profile`);
      setSelectedProfile(res.profile || null);
    } catch (err) {
      setError(err.message || 'Unable to load profile details.');
    } finally {
      setLoadingProfile(false);
    }
  };

  const handleStartCall = async (callMode) => {
    if (!selectedProfile || selectedProfile.isDeveloperAuthority) return;
    setError('');
    setCallStatusMsg('');
    try {
      const res = await apiRequest('/consultations/calls/initiate', {
        method: 'POST',
        body: {
          calleeUserId: selectedProfile.id,
          callMode
        }
      });
      window.dispatchEvent(new CustomEvent('gbs:outgoing-call-started', {
        detail: {
          ...res.callSession,
          callUid: res.callSession.call_uid,
          calleeName: res.callSession.callee_name,
          callMode: res.callSession.call_mode
        }
      }));
      setCallStatusMsg(`Calling ${selectedProfile.fullName} (${callMode}) — Ringing...`);
    } catch (err) {
      setError(err.message || 'Unable to start call.');
    }
  };

  if (!open) return null;

  const devAuth = directory?.developerAuthority;
  const members = directory?.members || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        className="w-full max-w-3xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        style={{ backgroundColor: 'var(--gbs-surface)', borderColor: 'var(--gbs-border)', color: 'var(--gbs-text)' }}
      >
        <div className="px-5 py-3.5 border-b flex items-center justify-between gap-3 bg-[#580712] text-white">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#F3CB6E]" />
            <div>
              <h3 className="font-extrabold text-sm">Live Organization &amp; Platform Online Directory</h3>
              <p className="text-[11px] text-[#FCE8B2]">
                Select any team member or Platform Support to view their profile and live availability.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadDirectory}
              className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Online Users Panel"
              className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto grid md:grid-cols-5 gap-4">
          <div className="md:col-span-3 space-y-3">
            {error && (
              <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-200">
                {error}
              </div>
            )}

            {/* Platform Developer Support Authority Status */}
            {devAuth && (
              <button
                type="button"
                onClick={() => inspectProfile(devAuth.id)}
                className="w-full text-left p-3 rounded-xl border-2 transition hover:border-[#D49A2A]"
                style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
                    <span className="font-extrabold text-xs">{devAuth.fullName}</span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                      devAuth.isOnline
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                        : 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/30'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${devAuth.isOnline ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                    {devAuth.onlineStatus}
                  </span>
                </div>
                <div className="mt-1 text-[11px] opacity-80">{devAuth.roleDisplayName}</div>
              </button>
            )}

            <div className="flex items-center justify-between text-xs font-bold pt-1">
              <span>Organization Members ({directory?.onlineCount || 0} Online / {directory?.totalMembers || 0} Active)</span>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {members.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  onClick={() => inspectProfile(m.id)}
                  className={`w-full text-left p-3 rounded-xl border transition flex items-center justify-between gap-2 ${
                    selectedProfile?.id === m.id ? 'border-[#D49A2A] ring-1 ring-[#D49A2A]/40' : ''
                  }`}
                  style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: selectedProfile?.id === m.id ? '#D49A2A' : 'var(--gbs-border)' }}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-xs truncate">{m.fullName}</div>
                    <div className="text-[11px] opacity-75 truncate">
                      {m.roleDisplayName} · {m.departmentName}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                      m.isOnline
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                        : 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/30'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${m.isOnline ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                    {m.onlineStatus}
                  </span>
                </button>
              ))}
              {!loading && members.length === 0 && (
                <div className="text-xs opacity-70 py-4 text-center">No active organization members found.</div>
              )}
            </div>
          </div>

          <div
            className="md:col-span-2 rounded-xl border p-4 flex flex-col justify-between"
            style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}
          >
            {loadingProfile ? (
              <div className="text-xs opacity-75 py-8 text-center">Loading member profile...</div>
            ) : selectedProfile ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2 pb-2.5 border-b" style={{ borderColor: 'var(--gbs-border)' }}>
                  <div>
                    <div className="font-extrabold text-sm">{selectedProfile.fullName}</div>
                    <div className="text-[11px] font-bold text-[#8B1422] dark:text-[#F3CB6E] mt-0.5">
                      {selectedProfile.roleDisplayName}
                    </div>
                  </div>
                  <UserCheck className={`w-5 h-5 shrink-0 ${selectedProfile.isOnline ? 'text-emerald-500' : 'text-slate-400'}`} />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${selectedProfile.isOnline ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                    <span className="font-bold">Status: {selectedProfile.onlineStatus}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Building2 className="w-3.5 h-3.5 opacity-70" />
                    <span>Department: {selectedProfile.departmentName || 'Operations'}</span>
                  </div>
                  {selectedProfile.tenantName && (
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-3.5 h-3.5 opacity-70" />
                      <span>Organization: {selectedProfile.tenantName}</span>
                    </div>
                  )}
                  {selectedProfile.email && (
                    <div className="flex items-center gap-2 break-all">
                      <Mail className="w-3.5 h-3.5 opacity-70 shrink-0" />
                      <span>{selectedProfile.email}</span>
                    </div>
                  )}
                  {selectedProfile.phone && (
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 opacity-70" />
                      <span>{selectedProfile.phone}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5 opacity-70" />
                    <span>
                      Last Seen: {selectedProfile.lastSeenAt ? new Date(selectedProfile.lastSeenAt).toLocaleString() : 'Active Session'}
                    </span>
                  </div>
                  {selectedProfile.summary && (
                    <p className="pt-2 border-t text-[11px] opacity-85" style={{ borderColor: 'var(--gbs-border)' }}>
                      {selectedProfile.summary}
                    </p>
                  )}
                  {!selectedProfile.isDeveloperAuthority && (
                    <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--gbs-border)' }}>
                      {callStatusMsg && (
                        <div className="p-2 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-200 font-bold">
                          {callStatusMsg}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleStartCall('VOICE')}
                          className="gbs-btn-secondary py-1.5 px-3 text-[11px]"
                        >
                          <PhoneCall className="w-3.5 h-3.5" /> Voice Call
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartCall('VIDEO')}
                          className="gbs-btn-primary py-1.5 px-3 text-[11px]"
                        >
                          <Video className="w-3.5 h-3.5" /> Video Call
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-xs opacity-75 py-10 text-center space-y-1.5">
                <Users className="w-6 h-6 mx-auto opacity-60" />
                <div className="font-bold">Member Profile Inspector</div>
                <p>Click any online or offline colleague or Platform Support to inspect their live status and details.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
