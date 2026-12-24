import React, { useState } from 'react';
import { PhoneCall, Video, MessageSquare, Send, PhoneOff, Volume2 } from 'lucide-react';
import { apiRequest } from '../../services/api';

export default function DeveloperSupportPanel({
  supportData = { messages: [], calls: [], tenantAdmins: [] },
  incomingCall = null,
  onClearIncomingCall,
  onRefresh,
  onFeedback,
  onError
}) {
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [replyText, setReplyText] = useState('');

  const handleDeveloperCall = async (tenantId, tenantName, callMode) => {
    onError('');
    try {
      await apiRequest(`/dev-control/support/${tenantId}/calls`, {
        method: 'POST',
        isDeveloper: true,
        body: { callMode }
      });
      onFeedback(`Initiated ${callMode} call to ${tenantName} Tenant Admin (ringing live)...`);
      await onRefresh();
    } catch (e) {
      onError(e.message || 'Failed to call tenant admin.');
    }
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    const target = selectedTenantId || supportData.tenantAdmins?.[0]?.tenant_id;
    if (!target || !replyText.trim()) return;
    onError('');
    try {
      await apiRequest(`/dev-control/support/${target}/messages`, {
        method: 'POST',
        isDeveloper: true,
        body: { messageText: replyText.trim() }
      });
      setReplyText('');
      onFeedback('Developer support reply delivered to Tenant Administrator.');
      await onRefresh();
    } catch (e2) {
      onError(e2.message || 'Failed to send reply.');
    }
  };

  const handleAnswerIncoming = async () => {
    if (!incomingCall?.callUid) return;
    try {
      await apiRequest(`/dev-control/support/calls/${encodeURIComponent(incomingCall.callUid)}/answer`, {
        method: 'POST',
        isDeveloper: true,
        body: {}
      });
      onFeedback(`Answered call from ${incomingCall.callerName} (${incomingCall.tenantName}).`);
      onClearIncomingCall?.();
      await onRefresh();
    } catch (e) {
      onError(e.message);
    }
  };

  const handleEndCall = async (callUid, status = 'ENDED') => {
    try {
      await apiRequest(`/dev-control/support/calls/${encodeURIComponent(callUid)}/end`, {
        method: 'POST',
        isDeveloper: true,
        body: { status }
      });
      onClearIncomingCall?.();
      await onRefresh();
    } catch (e) {
      onError(e.message);
    }
  };

  const admins = supportData.tenantAdmins || [];
  const messages = supportData.messages || [];

  return (
    <div className="gbs-panel p-4 space-y-4 text-xs">
      {incomingCall && (
        <div className="p-3 rounded-xl bg-emerald-900/50 border-2 border-emerald-400 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-white">
            <Volume2 className="w-4 h-4 text-emerald-300 animate-pulse" />
            <span>
              <strong>Incoming {incomingCall.callMode} Call:</strong> You have an incoming call from{' '}
              <strong>{incomingCall.callerName}</strong> ({incomingCall.tenantName})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleAnswerIncoming} className="gbs-btn-primary py-1 px-3 text-[11px]">
              <PhoneCall className="w-3.5 h-3.5" /> Answer Fast
            </button>
            <button type="button" onClick={() => handleEndCall(incomingCall.callUid, 'DECLINED')} className="px-3 py-1 rounded bg-red-600 text-white font-bold text-[11px]">
              <PhoneOff className="w-3.5 h-3.5 inline mr-1" /> Decline
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-white text-sm flex items-center gap-2">
          <Video className="w-4 h-4 text-[#F3CB6E]" />
          <span>Direct Developer ↔ Tenant-Admin Voice, Video &amp; Support Messaging ({admins.length} Admins)</span>
        </h3>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
          {admins.map((a) => (
            <div key={`${a.tenant_id}-${a.admin_user_id || 'none'}`} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-white">{a.tenant_name} ({a.tenant_code})</div>
                <div className="text-[11px] text-slate-400">Admin: {a.admin_name || 'Pending'} · {a.admin_email || '—'}</div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDeveloperCall(a.tenant_id, a.tenant_name, 'VOICE')}
                  className="gbs-btn-secondary py-1 px-2 text-[11px]"
                >
                  <PhoneCall className="w-3 h-3" /> Voice
                </button>
                <button
                  type="button"
                  onClick={() => handleDeveloperCall(a.tenant_id, a.tenant_name, 'VIDEO')}
                  className="gbs-btn-primary py-1 px-2 text-[11px]"
                >
                  <Video className="w-3 h-3" /> Video
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-bold text-sky-300">
            <MessageSquare className="w-3.5 h-3.5" /> Tenant-Admin Support Messages ({messages.length})
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
            {messages.slice(0, 12).map((m) => (
              <div key={m.id} className="p-2 rounded bg-slate-950/70 border border-slate-800">
                <div className="font-bold text-[11px] text-amber-300">
                  {m.tenant_name} — {m.sender_name} ({m.sender_type})
                </div>
                <div className="text-slate-200">{m.message_text}</div>
              </div>
            ))}
          </div>
          <form onSubmit={handleSendReply} className="flex flex-wrap gap-2">
            <select
              value={selectedTenantId || admins[0]?.tenant_id || ''}
              onChange={(e) => setSelectedTenantId(e.target.value)}
              className="gbs-input py-1.5 text-xs w-44"
            >
              {admins.map((a) => (
                <option key={a.tenant_id} value={a.tenant_id}>{a.tenant_name}</option>
              ))}
            </select>
            <input
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Reply to tenant administrator..."
              className="gbs-input flex-1"
            />
            <button type="submit" className="gbs-btn-primary py-1.5 px-3">
              <Send className="w-3.5 h-3.5" /> Reply
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
