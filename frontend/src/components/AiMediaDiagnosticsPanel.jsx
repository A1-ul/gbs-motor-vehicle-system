import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Camera, Volume2, Video, ShieldCheck, ArrowRight, Wrench, UploadCloud } from 'lucide-react';
import EmptyState from './EmptyState';
import { apiRequest } from '../services/api';

export default function AiMediaDiagnosticsPanel({ machines = [], selectedMachineId, onSelectMachine }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [analysisType, setAnalysisType] = useState('VISUAL_PHOTO');
  const [symptomNotes, setSymptomNotes] = useState('');
  const [file, setFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [analyses, setAnalyses] = useState([]);
  const [bypassIssue, setBypassIssue] = useState('');
  const [bypassSubsystem, setBypassSubsystem] = useState('Powertrain & Fuel Injection');
  const [bypassPlan, setBypassPlan] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadAnalyses = useCallback(async () => {
    try {
      const q = selectedMachineId ? `?machineId=${selectedMachineId}` : '';
      const res = await apiRequest(`/ai-diagnostics${q}`);
      setAnalyses(res.analyses || []);
    } catch (e) {
      setErr(e.message || 'Unable to load AI diagnostic analyses.');
    }
  }, [selectedMachineId]);

  useEffect(() => {
    loadAnalyses();
  }, [loadAnalyses]);

  const handleAnalyze = async (e) => {
    e.preventDefault();
    if (!selectedMachineId) {
      setErr('Select a registered machine first.');
      return;
    }
    if (!file) {
      setErr('Choose a photo, video, or audio file first.');
      return;
    }
    setSubmitting(true);
    setErr('');
    setMsg('');
    try {
      const fd = new FormData();
      fd.append('machineId', selectedMachineId);
      fd.append('analysisType', analysisType);
      fd.append('symptomNotes', symptomNotes);
      fd.append('file', file);
      const res = await apiRequest('/ai-diagnostics/analyze', {
        method: 'POST',
        body: fd,
        isFormData: true
      });
      setMsg(
        `Uploaded to persistent ${res.mediaAsset.storage_backend} (SHA-256: ${res.mediaAsset.sha256_checksum.slice(0, 12)}…) & analyzed via ${res.analysis.ai_provider}.`
        + (res.disclosure ? ` Note: ${res.disclosure}` : '')
      );
      setSymptomNotes('');
      setFile(null);
      await loadAnalyses();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickVerify = async (analysisId, status) => {
    setErr('');
    try {
      await apiRequest(`/ai-diagnostics/${analysisId}/verify`, {
        method: 'PATCH',
        body: { verificationStatus: status, followUpNotes: `Marked ${status} from workshop bench.` }
      });
      setMsg(`Follow-up verification updated to ${status}.`);
      await loadAnalyses();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleGenerateBypass = async (e) => {
    e.preventDefault();
    if (!selectedMachineId || !bypassIssue.trim()) return;
    setErr('');
    try {
      const res = await apiRequest('/ai-diagnostics/unrestricted-bypass-plan', {
        method: 'POST',
        body: { machineId: selectedMachineId, issueSummary: bypassIssue.trim(), subsystem: bypassSubsystem }
      });
      setBypassPlan(res.plan);
      setMsg('Generated ordered unrestricted recovery & bypass procedure with safety advisories.');
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex-1 min-w-[240px]">
            <label className="gbs-label">Target Registered Vehicle / Machine</label>
            <select
              value={selectedMachineId || ''}
              onChange={(e) => onSelectMachine?.(e.target.value)}
              className="gbs-input"
            >
              {machines.length === 0 && <option value="">No machines registered in organization</option>}
              {machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.manufacturer_name} {m.model_name} ({m.production_year}) — {m.vin_or_serial}
                </option>
              ))}
            </select>
          </div>
          <span className="px-2.5 py-1 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-[11px]">
            Persistent Cloud Media Storage (Survives Redeploys)
          </span>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200">{err}</div>}

      {/* Upload Photo / Video / Audio for AI Diagnostics */}
      <form onSubmit={handleAnalyze} className="gbs-panel p-4 space-y-4">
        <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
          <Camera className="w-4 h-4" />
          <span>AI Visual &amp; Audio Diagnostics (Photo / Video / Engine Sound Analysis)</span>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <div>
            <label className="gbs-label">Inspection Media Mode</label>
            <select value={analysisType} onChange={(e) => setAnalysisType(e.target.value)} className="gbs-input">
              <option value="VISUAL_PHOTO">Visual Photo Inspection (Leak, Smoke, PCB, Belt)</option>
              <option value="VISUAL_VIDEO">Visual Video Capture (Vibration, Smoke, Linkage)</option>
              <option value="ACOUSTIC_AUDIO">Acoustic Engine / Bearing / Air Sound</option>
            </select>
          </div>
          <div>
            <label className="gbs-label">Media File (Image / Video / Audio)</label>
            <input
              type="file"
              accept={analysisType === 'ACOUSTIC_AUDIO' ? 'audio/*' : analysisType === 'VISUAL_VIDEO' ? 'video/*' : 'image/*'}
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="gbs-input text-xs"
            />
          </div>
          <div>
            <label className="gbs-label">Observed Symptoms / Noise / Zone</label>
            <input
              value={symptomNotes}
              onChange={(e) => setSymptomNotes(e.target.value)}
              placeholder="e.g., Black exhaust smoke under load, metallic knock at 1800 RPM..."
              className="gbs-input"
            />
          </div>
        </div>
        <button type="submit" disabled={submitting || !selectedMachineId} className="gbs-btn-primary text-xs">
          <UploadCloud className="w-4 h-4" />
          <span>{submitting ? 'Persisting & Analyzing...' : 'Upload Persistently & Run AI Diagnosis'}</span>
        </button>
      </form>

      {/* Unrestricted Ordered Recovery & Bypass Planner (REQ-055) */}
      <form onSubmit={handleGenerateBypass} className="gbs-panel p-4 space-y-3 border-amber-500/30">
        <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
          <Wrench className="w-4 h-4" />
          <span>Ordered Unrestricted Repair &amp; Emergency Field Bypass Planner</span>
        </div>
        <div className="grid sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="gbs-label">Affected Subsystem</label>
            <input value={bypassSubsystem} onChange={(e) => setBypassSubsystem(e.target.value)} className="gbs-input" />
          </div>
          <div>
            <label className="gbs-label">Issue Requiring Ordered Recovery / Bypass</label>
            <input value={bypassIssue} onChange={(e) => setBypassIssue(e.target.value)} placeholder="e.g., Stuck starter relay / DPF derate / hydraulic relief lock" className="gbs-input" />
          </div>
          <button type="submit" disabled={!selectedMachineId} className="gbs-btn-secondary border-amber-500/40 text-amber-200 text-xs">
            Generate Ordered Bypass Steps
          </button>
        </div>
        {bypassPlan && (
          <div className="space-y-2 pt-2 border-t border-slate-800">
            {bypassPlan.orderedSteps.map((s) => (
              <div key={s.step} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                <div className="font-bold text-white">Step {s.step}. {s.title} <span className="font-mono text-sky-300 text-[10px]">[{s.phase}]</span></div>
                <p className="text-slate-300">{s.action}</p>
                <p className="text-amber-300 text-[11px]">Safety Advisory: {s.safetyAdvisory}</p>
              </div>
            ))}
          </div>
        )}
      </form>

      {/* History of AI Visual/Audio Analyses */}
      <div className="gbs-panel p-4 space-y-3">
        <h4 className="font-bold text-white text-sm flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-sky-400" /> AI Visual &amp; Audio Diagnostic History ({analyses.length})
        </h4>
        {analyses.length === 0 ? (
          <EmptyState title="No records available" description="No photo, video, or audio diagnostic inspections uploaded for this machine yet." />
        ) : (
          <div className="space-y-3">
            {analyses.map((a) => {
              const Icon = a.analysis_type === 'ACOUSTIC_AUDIO' ? Volume2 : a.analysis_type === 'VISUAL_VIDEO' ? Video : Camera;
              const topFinding = (a.findings || [])[0];
              return (
                <div key={a.id} className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-white">
                      <Icon className="w-4 h-4 text-sky-400" />
                      <span>{topFinding?.title || a.original_filename}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-slate-800 font-mono text-[10px] text-sky-300">{a.ai_provider}</span>
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 font-mono text-[10px] text-amber-200">{a.follow_up_verification_status}</span>
                      <Link to={`/dashboard/ai-diagnostics/${a.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                        Full Analysis <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                  {topFinding && <p className="text-slate-300">{topFinding.observation}</p>}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
                    <span className="font-mono text-[11px] text-slate-400">
                      File: {a.original_filename} ({a.storage_backend}) • Tests: {(a.suggested_physical_tests || []).map((t) => t.testCode).join(', ') || 'None'}
                    </span>
                    <div className="flex gap-1.5">
                      <button onClick={() => handleQuickVerify(a.id, 'VERIFIED_CONFIRMED')} className="gbs-btn-secondary py-1 px-2 text-[11px]">Confirm</button>
                      <button onClick={() => handleQuickVerify(a.id, 'RESOLVED_AFTER_REPAIR')} className="gbs-btn-primary py-1 px-2 text-[11px]">Mark Resolved</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
