import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { ShieldAlert, Search, Wrench, CheckCircle2, ShieldCheck, AlertTriangle, Play, ListChecks } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

export default function FaultDetailPage() {
  const { faultId } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const perms = Array.isArray(user?.permissions) ? user.permissions : [];
  const canManageRepairs = perms.includes('repair:approved_standard') || perms.includes('diagnostics:verify_repair');

  const [fault, setFault] = useState(null);
  const [investigations, setInvestigations] = useState([]);
  const [cases, setCases] = useState([]);
  const [workflows, setWorkflows] = useState([]);
  const [verifications, setVerifications] = useState([]);
  const [guide, setGuide] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Root-cause investigation form
  const [invOrigin, setInvOrigin] = useState('WIRING_OR_CONNECTOR');
  const [invConclusion, setInvConclusion] = useState('');
  const [invCompName, setInvCompName] = useState('');
  const [invCompNotes, setInvCompNotes] = useState('');

  // Post-repair verification form
  const [verParam, setVerParam] = useState('Post-Repair Diagnostic Parameter');
  const [verBefore, setVerBefore] = useState('Fault Active / Out of Spec');
  const [verAfter, setVerAfter] = useState('Within OEM Spec');
  const [verSpec, setVerSpec] = useState('OEM Nominal Tolerance');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/diagnostics/faults/${faultId}`);
      setFault(res.fault || null);
      setInvestigations(res.investigations || []);
      setCases(res.responseCases || []);
      setWorkflows(res.workflows || []);
      setVerifications(res.verifications || []);
      setGuide(res.intelligentGuide || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [faultId]);

  useEffect(() => {
    load();
  }, [load]);

  const activeCase = cases.find((c) => c.case_status !== 'RESOLVED_VERIFIED') || cases[0] || null;
  const activeWorkflow = workflows[0] || null;

  const handleStartGuidedRepair = async () => {
    if (!fault) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      let targetCase = activeCase;
      if (!targetCase) {
        const cRes = await apiRequest('/repair/cases', { method: 'POST', body: { faultId: fault.id } });
        targetCase = cRes.faultCase;
      }
      const wfRes = await apiRequest(`/repair/cases/${targetCase.id}/workflows`, {
        method: 'POST',
        body: {}
      });
      setMsg(`Interactive step-by-step repair plan generated (${wfRes.workflow.repair_method}) with ${wfRes.steps?.length || 0} steps.`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateStep = async (workflowId, stepId, stepStatus) => {
    setErr('');
    try {
      await apiRequest(`/repair/workflows/${workflowId}/steps/${stepId}`, {
        method: 'PATCH',
        body: { stepStatus }
      });
      setMsg(`Repair step updated to ${stepStatus}.`);
      await load();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleSubmitInvestigation = async (e) => {
    e.preventDefault();
    if (!invConclusion.trim()) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/diagnostics/faults/${faultId}/investigations`, {
        method: 'POST',
        body: {
          originCategory: invOrigin,
          physicalTestConfirmed: false,
          replacementApproved: false,
          conclusion: invConclusion.trim(),
          evidenceItems: invCompName.trim()
            ? [{
                componentName: invCompName.trim(),
                inspectionResult: 'ABNORMAL_READINGS',
                notes: invCompNotes.trim() || 'Logged during pinpoint diagnostic check.'
              }]
            : []
        }
      });
      setInvConclusion('');
      setInvCompName('');
      setInvCompNotes('');
      setMsg('Root-cause diagnostic evidence logged cleanly.');
      await load();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCase = async (passed) => {
    if (!activeCase) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/repair/cases/${activeCase.id}/verify`, {
        method: 'POST',
        body: {
          workflowId: activeWorkflow?.id || null,
          originalFaultCleared: passed,
          relatedFaultsRemaining: false,
          newFaultsIntroduced: false,
          calibrationVerified: passed,
          measurements: [
            {
              parameterName: verParam.trim() || 'Diagnostic Verification Check',
              beforeRepairValue: verBefore.trim() || 'Fault Active',
              afterRepairValue: verAfter.trim() || (passed ? 'Nominal' : 'Fault Persists'),
              manufacturerSpec: verSpec.trim() || 'OEM Nominal Range',
              passed
            }
          ]
        }
      });
      setMsg(
        res.reopened
          ? `Verification FAILED -> Fault & Case AUTOMATICALLY REOPENED (${res.outcome}).`
          : 'Repair VERIFIED_RESOLVED — Fault closed & Digital Twin updated!'
      );
      await load();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DetailPageLayout
      title={fault ? `${fault.fault_code} — ${fault.title}` : 'Fault Investigation & Guided Fix'}
      subtitle={fault ? `${fault.manufacturer_name} ${fault.model_name} (${fault.vin_or_serial}) • Severity: ${fault.severity}` : 'Detailed diagnostic evidence and step-by-step repair instructions'}
      breadcrumbs={[
        { label: 'Dashboard', to: location.state?.from || '/dashboard/engineer' },
        { label: fault?.fault_code || 'Fault Details' }
      ]}
      loading={loading}
      error={err}
      isEmpty={!loading && !fault}
      onRefresh={load}
    >
      {fault && (
        <div className="space-y-6 text-xs">
          {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200">{msg}</div>}

          {/* Fault Summary & Action Header */}
          <div className="gbs-panel p-5 space-y-3 border-amber-500/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
                <ShieldAlert className="w-4 h-4" />
                <span>{fault.subsystem} • {fault.confirmation_status}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded bg-red-500/20 text-red-200 font-mono font-bold">{fault.severity} · {fault.status}</span>
                {canManageRepairs && fault.status !== 'RESOLVED_VERIFIED' && (
                  <button type="button" disabled={busy} onClick={handleStartGuidedRepair} className="gbs-btn-primary py-1.5 px-3 text-xs">
                    <Play className="w-3.5 h-3.5" /> {activeWorkflow ? 'Regenerate Repair Workflow' : 'Start Guided Fix Workflow'}
                  </button>
                )}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Plain-Language Explanation</div>
              <p className="text-slate-100 mt-1">{fault.simple_explanation}</p>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Technical Engineering Explanation</div>
              <p className="text-slate-200 font-mono mt-1">{fault.technical_explanation}</p>
            </div>
          </div>

          {/* Immediate Intelligent Fix Guide (Always Visible for Every Role) */}
          {guide && (
            <div className="gbs-panel p-5 space-y-3 border-emerald-500/35">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-emerald-300 text-sm flex items-center gap-2">
                  <Wrench className="w-4 h-4" /> Intelligent Diagnosis &amp; Recommended Fix Guide ({guide.protocolFamily})
                </h3>
                <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-mono text-[10px]">{guide.subsystemName}</span>
              </div>
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/35 text-red-200">
                <strong>Mandatory Safety Procedure:</strong> {guide.safetyInstruction}
              </div>
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="font-bold text-sky-300">Most Likely Root Causes</div>
                  <ul className="list-disc pl-5 text-slate-200 space-y-1">
                    {(guide.rootCauses || []).map((rc, idx) => <li key={idx}>{rc}</li>)}
                  </ul>
                  <div className="pt-2 text-slate-400">
                    <strong>Tools Needed:</strong> {(guide.tools || []).join(' · ')}
                  </div>
                  <div className="text-slate-400">
                    <strong>Components to Inspect:</strong> {(guide.partsToInspect || []).join(' · ')}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-emerald-300">Ordered Step-by-Step Fix Instructions</div>
                  <ol className="list-decimal pl-5 text-slate-100 space-y-1">
                    {(guide.fixSteps || []).map((st, idx) => <li key={idx}>{st}</li>)}
                  </ol>
                </div>
              </div>
            </div>
          )}

          {/* Active Interactive Repair Workflow Checklist */}
          {activeWorkflow && (
            <div className="gbs-panel p-5 space-y-3 border-sky-500/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-white text-sm flex items-center gap-2">
                  <ListChecks className="w-4 h-4 text-sky-400" />
                  Active Repair Workflow ({activeWorkflow.repair_method}) — {activeWorkflow.overall_status}
                </h3>
                {activeWorkflow.unnecessary_dismantling_prevented && (
                  <span className="px-2.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px]">
                    Direct Access — Major Teardown Avoided
                  </span>
                )}
              </div>
              <p className="text-slate-300">{activeWorkflow.simpler_procedure_explanation}</p>
              <div className="space-y-2">
                {(activeWorkflow.steps || []).map((s) => (
                  <div key={s.id} className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-white">
                        Step #{s.step_number}. {s.title} <span className="text-sky-300 font-mono text-[10px] ml-1">[{s.stage_category}]</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                          s.step_status === 'COMPLETED' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-300'
                        }`}>
                          {s.step_status}
                        </span>
                        {canManageRepairs && s.step_status !== 'COMPLETED' && (
                          <button type="button" onClick={() => handleUpdateStep(activeWorkflow.id, s.id, 'COMPLETED')} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                            <CheckCircle2 className="w-3 h-3" /> Complete
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-slate-200">{s.simple_instruction}</p>
                    <p className="text-slate-400 font-mono text-[11px]">{s.technical_instruction}</p>
                    {Array.isArray(s.tools_required) && s.tools_required.length > 0 && (
                      <div className="text-[11px] text-amber-300">Tools: {s.tools_required.join(', ')}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Post-Repair Verification Panel */}
          {activeCase && canManageRepairs && activeCase.case_status !== 'RESOLVED_VERIFIED' && (
            <div className="gbs-panel p-5 space-y-3 border-emerald-500/40">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> Post-Repair Diagnostic Verification Gate
              </h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label className="gbs-label">Verified Parameter</label>
                  <input value={verParam} onChange={(e) => setVerParam(e.target.value)} className="gbs-input" />
                </div>
                <div>
                  <label className="gbs-label">Before Repair Reading</label>
                  <input value={verBefore} onChange={(e) => setVerBefore(e.target.value)} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">After Repair Reading</label>
                  <input value={verAfter} onChange={(e) => setVerAfter(e.target.value)} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">OEM Specification</label>
                  <input value={verSpec} onChange={(e) => setVerSpec(e.target.value)} className="gbs-input font-mono" />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => handleVerifyCase(true)} className="gbs-btn-primary text-xs">
                  <ShieldCheck className="w-4 h-4" /> Verify Repair Passed &amp; Close Fault
                </button>
                <button type="button" disabled={busy} onClick={() => handleVerifyCase(false)} className="gbs-btn-danger text-xs">
                  <AlertTriangle className="w-4 h-4" /> Verification Failed — Auto-Reopen
                </button>
              </div>
            </div>
          )}

          {/* Root-Cause Investigations & Response Cases */}
          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Search className="w-4 h-4 text-sky-400" /> Root-Cause Investigations ({investigations.length})</h3>
              {canManageRepairs && (
                <form onSubmit={handleSubmitInvestigation} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-2">
                  <div className="grid sm:grid-cols-2 gap-2">
                    <div>
                      <label className="gbs-label">Suspected Origin</label>
                      <select value={invOrigin} onChange={(e) => setInvOrigin(e.target.value)} className="gbs-input py-1 text-[11px]">
                        <option value="WIRING_OR_CONNECTOR">Wiring / Connector</option>
                        <option value="COMPONENT_FAILURE">Component Failure</option>
                        <option value="POWER_SUPPLY">Power Supply / Ground</option>
                        <option value="COMMUNICATION_NETWORK">CAN / J1939 Network</option>
                        <option value="SOFTWARE_OR_FIRMWARE">ECU Software / Calibration</option>
                        <option value="RELATED_MECHANICAL_SYSTEM">Related Mechanical System</option>
                      </select>
                    </div>
                    <div>
                      <label className="gbs-label">Inspected Component</label>
                      <input value={invCompName} onChange={(e) => setInvCompName(e.target.value)} placeholder="e.g. ECT Harness / Main Pump Sensor" className="gbs-input py-1 text-[11px]" />
                    </div>
                  </div>
                  <div>
                    <label className="gbs-label">Diagnostic Findings &amp; Conclusion</label>
                    <input required value={invConclusion} onChange={(e) => setInvConclusion(e.target.value)} placeholder="Record physical/multimeter test evidence before replacement..." className="gbs-input py-1 text-[11px]" />
                  </div>
                  <button type="submit" disabled={busy} className="gbs-btn-secondary py-1.5 px-3 text-[11px]">Log Root-Cause Evidence</button>
                </form>
              )}

              {investigations.length === 0 ? (
                <EmptyState title="No records available" description="No root-cause investigation records attached to this fault yet." />
              ) : (
                investigations.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                    <div className="font-bold text-sky-300">{inv.origin_category}</div>
                    <p className="text-slate-200">{inv.conclusion}</p>
                    <div className="text-slate-400">Physical Test Confirmed: <strong>{String(inv.physical_test_confirmed)}</strong> • Replacement Approved: <strong>{String(inv.replacement_approved)}</strong></div>
                  </div>
                ))
              )}
            </div>

            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Wrench className="w-4 h-4 text-emerald-400" /> Fault Response Cases &amp; Verifications ({cases.length})</h3>
              {cases.length === 0 ? (
                <EmptyState title="No records available" description="No guided fault response case opened for this fault yet." />
              ) : (
                cases.map((c) => (
                  <div key={c.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1.5">
                    <div className="font-bold text-white">Stage {c.attendance_stage}/9 • {c.case_status} ({c.recommended_solution_type})</div>
                    <div className="text-red-200"><strong>Immediate Safety Instruction:</strong> {c.immediate_safety_instruction}</div>
                    <div className="text-amber-200"><strong>Consequence if Ignored:</strong> {c.consequence_if_ignored}</div>
                  </div>
                ))
              )}
              {verifications.length > 0 && (
                <div className="pt-2 border-t border-slate-800 space-y-2">
                  <div className="font-bold text-emerald-300">Post-Repair Verification History ({verifications.length})</div>
                  {verifications.map((v) => (
                    <div key={v.id} className="p-2.5 rounded bg-slate-950 border border-slate-800 space-y-1">
                      <div className="font-bold text-white">{v.verification_outcome} — {v.summary}</div>
                      {(v.measurements || []).map((m) => (
                        <div key={m.id} className="text-[11px] font-mono text-slate-300">
                          {m.parameter_name}: {m.before_repair_value} → {m.after_repair_value} (Spec: {m.manufacturer_spec}) [{m.passed ? 'PASS' : 'FAIL'}]
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
