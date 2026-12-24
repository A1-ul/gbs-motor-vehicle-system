import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, PhoneCall, Video, Send, ExternalLink, ShieldCheck, RefreshCw } from 'lucide-react';
import { apiRequest } from '../services/api';

export default function DeveloperSupportChannelPanel() {
  const [channelData, setChannelData] = useState(null);
  const [messageText, setMessageText] = useState('');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadChannel = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/tenants/me/developer-support');
      setChannelData(res);
    } catch (e) {
      setErr(e.message || 'Unable to load support channel.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadChannel();
    const timer = setInterval(loadChannel, 15000);
    return () => clearInterval(timer);
  }, [loadChannel]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!messageText.trim()) return;
    setErr('');
    setMsg('');
    try {
      await apiRequest('/tenants/me/developer-support/messages', {
        method: 'POST',
        body: { messageText: messageText.trim(), channel: 'IN_SYSTEM' }
      });
      setMessageText('');
      setMsg('Message delivered to GBS Platform Support.');
      await loadChannel();
    } catch (e2) {
      setErr(e2.message || 'Failed to send support message.');
    }
  };

  const handleCallDeveloper = async (callMode) => {
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/tenants/me/developer-support/calls', {
        method: 'POST',
        body: { callMode }
      });
      window.dispatchEvent(new CustomEvent('gbs:outgoing-call-started', {
        detail: {
          ...res.callSession,
          callUid: res.callSession.call_uid,
          calleeName: 'GBS Platform Support',
          callMode: res.callSession.call_mode,
          isSupportCall: true
        }
      }));
      setMsg(`Calling GBS Platform Support (${callMode}) — Ringing...`);
      await loadChannel();
    } catch (e2) {
      setErr(e2.message || 'Failed to initiate support call.');
    }
  };

  const messages = channelData?.messages || [];
  const calls = channelData?.calls || [];

  return (
    <div className="space-y-6 text-xs">
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-200">{err}</div>}

      <div className="gbs-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#8B1422] dark:text-[#F3CB6E]" />
            <div>
              <h3 className="font-extrabold text-sm">
                {channelData?.supportAuthorityName || 'GBS Platform Support (Developer Authority)'}
              </h3>
              <p className="text-[11px] opacity-80">
                Direct Tenant Administrator messaging, WhatsApp escalation, and live voice/video calls with GBS Support.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={loadChannel} className="gbs-btn-secondary py-1.5 px-2.5 text-[11px]">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button type="button" onClick={() => handleCallDeveloper('VOICE')} className="gbs-btn-secondary py-1.5 px-3 text-xs">
              <PhoneCall className="w-3.5 h-3.5" /> Voice Call Support
            </button>
            <button type="button" onClick={() => handleCallDeveloper('VIDEO')} className="gbs-btn-primary py-1.5 px-3 text-xs">
              <Video className="w-3.5 h-3.5" /> Video Call Support
            </button>
            {channelData?.whatsappConfigured && channelData?.whatsappUrl ? (
              <a
                href={channelData.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Message via WhatsApp
              </a>
            ) : (
              <span className="px-2.5 py-1 rounded-lg border text-[11px] opacity-80" style={{ borderColor: 'var(--gbs-border)' }}>
                {channelData?.whatsappNote || 'WhatsApp escalation awaits server number configuration.'}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="gbs-panel p-4 space-y-3 flex flex-col">
          <div className="flex items-center gap-2 font-extrabold text-sm">
            <MessageSquare className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
            <span>Direct In-System Support Thread ({messages.length})</span>
          </div>

          <div className="space-y-2 max-h-72 overflow-y-auto pr-1 flex-1">
            {messages.length === 0 ? (
              <div className="opacity-70 py-6 text-center">No support messages sent yet. Send a message below to reach GBS Platform Support.</div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`p-2.5 rounded-xl border ${
                    m.sender_type === 'DEVELOPER' ? 'border-[#D49A2A]/60 bg-[#D49A2A]/10' : ''
                  }`}
                  style={{ borderColor: m.sender_type === 'DEVELOPER' ? '#D49A2A' : 'var(--gbs-border)' }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                    <span>{m.sender_name}</span>
                    <span className="opacity-70">{new Date(m.created_at).toLocaleString()}</span>
                  </div>
                  <p className="mt-1">{m.message_text}</p>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSendMessage} className="flex gap-2 pt-2 border-t" style={{ borderColor: 'var(--gbs-border)' }}>
            <input
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="Write direct message to GBS Platform Support..."
              className="gbs-input flex-1"
            />
            <button type="submit" className="gbs-btn-primary py-2 px-3">
              <Send className="w-3.5 h-3.5" /> Send
            </button>
          </form>
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2 font-extrabold text-sm">
            <Video className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
            <span>Support Call History &amp; Active Participants ({calls.length})</span>
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {calls.length === 0 ? (
              <div className="opacity-70 py-6 text-center">No support calls recorded yet.</div>
            ) : (
              calls.map((c) => (
                <div key={c.id} className="p-3 rounded-xl border space-y-1" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                  <div className="flex items-center justify-between gap-2 font-bold">
                    <span>{c.call_mode} Call · {c.initiated_by}</span>
                    <span className="font-mono text-[11px] text-[#8B1422] dark:text-[#F3CB6E]">{c.call_status}</span>
                  </div>
                  <div className="text-[11px] opacity-80">
                    Room: {c.room_code} · Participants: {Array.isArray(c.participants_json) ? c.participants_json.map((p) => p.fullName).join(', ') : '—'}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
