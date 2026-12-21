import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Video, Users, Paperclip } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function ConsultationDetailPage() {
  const { consultationId } = useParams();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/consultations/${consultationId}`);
      setData(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [consultationId]);

  useEffect(() => {
    load();
  }, [load]);

  const c = data?.consultation;
  const participants = data?.participants || [];
  const artifacts = data?.artifacts || [];

  return (
    <DetailPageLayout
      title={c ? `Consultation Room ${c.room_code}` : 'Live Video Consultation Details'}
      subtitle={c ? `${c.mode} • Status: ${c.status}` : 'Live consultation session details'}
      breadcrumbs={[
        { label: 'Dashboard', to: location.state?.from || '/dashboard/engineer' },
        { label: c?.room_code || 'Consultation Details' }
      ]}
      loading={loading}
      error={err}
      isEmpty={!loading && !c}
      onRefresh={load}
    >
      {c && (
        <div className="space-y-6 text-xs">
          <div className="gbs-panel p-5 space-y-2">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm"><Video className="w-4 h-4" /> Session Metadata</div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-slate-300">
              <div>Room Code: <strong className="font-mono text-white">{c.room_code}</strong></div>
              <div>Mode: <strong className="text-sky-300">{c.mode}</strong></div>
              <div>Status: <strong className="text-emerald-300">{c.status}</strong></div>
              <div>Topic: <strong className="text-white">{c.topic || 'Diagnostic Assistance'}</strong></div>
              <div>Created: <span className="font-mono">{c.created_at ? new Date(c.created_at).toLocaleString() : '—'}</span></div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Users className="w-4 h-4 text-sky-400" /> Participants ({participants.length})</h3>
              {participants.length === 0 ? (
                <EmptyState title="No records available" description="No participants joined this consultation yet." />
              ) : (
                participants.map((p) => (
                  <div key={p.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex justify-between">
                    <span className="text-white font-semibold">{p.full_name || p.user_id}</span>
                    <span className="font-mono text-sky-300">{p.participant_role}</span>
                  </div>
                ))
              )}
            </div>

            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Paperclip className="w-4 h-4 text-emerald-400" /> Shared Diagnostic Artifacts ({artifacts.length})</h3>
              {artifacts.length === 0 ? (
                <EmptyState title="No records available" description="No images, readings, or diagnostic files shared in this room yet." />
              ) : (
                artifacts.map((a) => (
                  <div key={a.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex justify-between">
                    <span className="text-white">{a.artifact_type} — {a.file_name || a.id}</span>
                    <span className="text-slate-400 font-mono">{a.created_at ? new Date(a.created_at).toLocaleTimeString() : ''}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
