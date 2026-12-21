import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Camera, Download, ShieldCheck, Wrench } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest, downloadProtectedFile } from '../../services/api';

export default function AiDiagnosticDetailPage() {
  const { analysisId } = useParams();
  const location = useLocation();
  const [analysis, setAnalysis] = useState(null);
  const [verifyStatus, setVerifyStatus] = useState('VERIFIED_CONFIRMED');
  const [followUpNotes, setFollowUpNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/ai-diagnostics/${analysisId}`);
      setAnalysis(res.analysis || null);
      if (res.analysis?.follow_up_notes) setFollowUpNotes(res.analysis.follow_up_notes);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [analysisId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleVerify = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      await apiRequest(`/ai-diagnostics/${analysisId}/verify`, {
        method: 'PATCH',
        body: { verificationStatus: verifyStatus, followUpNotes }
      });
      setMsg(`Follow-up physical verification saved (${verifyStatus}).`);
      await load();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <DetailPageLayout
      title={analysis ? `AI ${analysis.analysis_type} Analysis` : 'AI Media Diagnostic Details'}
      subtitle={analysis ? `${analysis.manufacturer_name} ${analysis.model_name} (${analysis.vin_or_serial}) • Provider: ${analysis.ai_provider}` : 'Visual/audio inspection record'}
      breadcrumbs={[
        { label: 'Dashboard', to: location.state?.from || '/dashboard/engineer' },
        { label: analysis?.original_filename || 'AI Analysis' }
      ]}
      loading={loading}
      error={err}
      isEmpty={!loading && !analysis}
      onRefresh={load}
      headerActions={analysis && (
        <button
          type="button"
          onClick={() => downloadProtectedFile(`/media/${analysis.media_asset_id}/download`, analysis.original_filename)}
          className="gbs-btn-primary py-1.5 px-3 text-xs"
        >
          <Download className="w-3.5 h-3.5" /> Download Persistent Media
        </button>
      )}
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      {analysis && (
        <div className="space-y-6 text-xs">
          <div className="gbs-panel p-5 space-y-2">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm"><Camera className="w-4 h-4" /> Persistent Media &amp; AI Metadata</div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-slate-300 font-mono">
              <div>Filename: <strong className="text-white">{analysis.original_filename}</strong></div>
              <div>Storage: <strong className="text-emerald-300">{analysis.storage_backend}</strong></div>
              <div>Provider: <strong className="text-sky-300">{analysis.ai_provider}</strong></div>
              <div>Size: <strong className="text-white">{analysis.size_bytes} bytes</strong></div>
              <div>Verification: <strong className="text-amber-300">{analysis.follow_up_verification_status}</strong></div>
              <div className="sm:col-span-2 lg:col-span-3">SHA-256: <strong className="text-emerald-300 break-all">{analysis.sha256_checksum}</strong></div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-sky-400" /> Structured AI Findings ({(analysis.findings || []).length})</h3>
              {(analysis.findings || []).map((f, idx) => (
                <div key={idx} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                  <div className="font-bold text-white">{f.title} <span className="font-mono text-amber-300">[{f.severity}]</span></div>
                  <div className="text-slate-400">{f.subsystem} • Confidence: {Math.round((f.confidence || 0.6) * 100)}%</div>
                  <p className="text-slate-200">{f.observation}</p>
                  <p className="text-sky-300">Next Action: {f.recommendedAction}</p>
                </div>
              ))}
            </div>

            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Wrench className="w-4 h-4 text-emerald-400" /> Suggested OEM Physical Tests &amp; Unrestricted Recovery Steps</h3>
              <div className="space-y-2">
                {(analysis.suggested_physical_tests || []).map((t) => (
                  <div key={t.testCode} className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                    <div className="font-mono font-bold text-sky-300">{t.testCode} — {t.title}</div>
                    <div className="text-slate-400">OEM Spec: {t.specRange}</div>
                  </div>
                ))}
              </div>
              <div className="space-y-2 pt-2 border-t border-slate-800">
                {(analysis.bypass_and_recovery_options || []).map((s) => (
                  <div key={s.step} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 space-y-1">
                    <div className="font-bold text-white">Step {s.step}. {s.title}</div>
                    <p className="text-slate-300">{s.instruction}</p>
                    <p className="text-amber-300 text-[11px]">{s.safetyAdvisory}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <form onSubmit={handleVerify} className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm">Follow-Up Physical Verification Sign-Off</h3>
            <div className="grid sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="gbs-label">Verification Outcome</label>
                <select value={verifyStatus} onChange={(e) => setVerifyStatus(e.target.value)} className="gbs-input">
                  <option value="VERIFIED_CONFIRMED">VERIFIED_CONFIRMED (Physical Test Confirmed AI Finding)</option>
                  <option value="VERIFIED_REFUTED">VERIFIED_REFUTED (Physical Test Disproved Preliminary Finding)</option>
                  <option value="RESOLVED_AFTER_REPAIR">RESOLVED_AFTER_REPAIR (Fixed &amp; Verified Healthy)</option>
                </select>
              </div>
              <div>
                <label className="gbs-label">Verification Notes</label>
                <input value={followUpNotes} onChange={(e) => setFollowUpNotes(e.target.value)} placeholder="Record measured values & repair confirmation..." className="gbs-input" />
              </div>
              <button type="submit" className="gbs-btn-primary text-xs">Save Verification</button>
            </div>
          </form>
        </div>
      )}
    </DetailPageLayout>
  );
}
