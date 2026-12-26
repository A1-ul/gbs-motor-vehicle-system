import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Wrench, ShieldCheck, PackageCheck, FileDown, CheckCircle2, AlertTriangle, Cpu, ArrowRight } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function RepairAndVerificationPanel({ machineId, canCertifyReport = false }) {
  const { user } = useAuth();
  const perms = Array.isArray(user?.permissions) ? user.permissions : [];
  const canFlashFirmware = perms.includes('firmware:validate_update');
  const canManageRepairs = canCertifyReport || perms.includes('repair:approved_standard') || perms.includes('diagnostics:verify_repair');
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [faults, setFaults] = useState([]);
  const [cases, setCases] = useState([]);
  const [parts, setParts] = useState([]);
  const [reports, setReports] = useState([]);
  const [firmwareLogs, setFirmwareLogs] = useState([]);
  const [activeWorkflow, setActiveWorkflow] = useState(null);
  const [firmwareVoltage, setFirmwareVoltage] = useState('13.4');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadAll = async () => {
    if (!machineId) return;
    try {
      const [f, c, p, r, fw] = await Promise.all([
        apiRequest(`/diagnostics/faults?machineId=${machineId}`),
        apiRequest(`/repair/cases?machineId=${machineId}`),
        apiRequest('/parts/catalog'),
        apiRequest(`/reports?machineId=${machineId}`),
        apiRequest(`/firmware/machines/${machineId}`)
      ]);
      setFaults(f.faults || []);
      setCases(c.cases || []);
      setParts(p.parts || []);
      setReports(r.reports || []);
      setFirmwareLogs(fw.updateLogs || []);
    } catch (e) {
      setErr(e.message || 'Unable to load repair, parts, firmware, and report records.');
    }
  };

  useEffect(() => {
    loadAll();
  }, [machineId]);

  const handleOpenCaseAndWorkflow = async (faultId) => {
    setErr('');
    setMsg('');
    try {
      const cRes = await apiRequest('/repair/cases', { method: 'POST', body: { faultId } });
      const wfRes = await apiRequest(`/repair/cases/${cRes.faultCase.id}/workflows`, {
        method: 'POST',
        body: {}
      });
      setActiveWorkflow({ caseData: cRes.faultCase, roleGuidance: cRes.roleGuidance, ...wfRes });
      setMsg(`Guided workflow ready (${wfRes.workflow.repair_method}). Unnecessary dismantling prevented: ${wfRes.workflow.unnecessary_dismantling_prevented}`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleToggleStep = async (workflowId, stepId, stepStatus) => {
    setErr('');
    try {
      await apiRequest(`/repair/workflows/${workflowId}/steps/${stepId}`, {
        method: 'PATCH',
        body: { stepStatus }
      });
      const updated = await apiRequest(`/repair/workflows/${workflowId}`);
      setActiveWorkflow((prev) => (prev ? { ...prev, workflow: updated.workflow, steps: updated.steps } : updated));
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleVerifyRepair = async (caseId, passed) => {
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/repair/cases/${caseId}/verify`, {
        method: 'POST',
        body: {
          workflowId: activeWorkflow?.workflow?.id || null,
          originalFaultCleared: passed,
          relatedFaultsRemaining: false,
          newFaultsIntroduced: false,
          calibrationVerified: passed,
          measurements: [
            {
              parameterName: 'System Functional Check',
              beforeRepairValue: 'Fault Active',
              afterRepairValue: passed ? 'Within OEM Spec' : 'Out of Spec',
              manufacturerSpec: 'Within OEM Nominal Range',
              passed
            }
          ]
        }
      });
      setMsg(res.reopened
        ? `VERIFICATION FAILED -> Case & Fault AUTOMATICALLY REOPENED (${res.outcome})`
        : `Repair VERIFIED_RESOLVED and Digital Twin synchronized!`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleFirmwarePrecheck = async () => {
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/firmware/machines/${machineId}/updates`, {
        method: 'POST',
        body: {
          ecuModuleName: 'Main Powertrain ECM',
          targetVersion: 'OEM-FW-2026.4',
          precheckBatteryVoltageV: Number(firmwareVoltage),
          compatibilityVerified: true,
          applyImmediately: true
        }
      });
      setMsg(`Firmware safety gate PASSED (${res.updateLog.status}) at ${firmwareVoltage}V!`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleGeneratePdfReport = async () => {
    if (!machineId) return;
    setErr('');
    try {
      const res = await apiRequest('/reports/generate', {
        method: 'POST',
        body: {
          machineId,
          reportType: 'DIAGNOSTIC_REPORT',
          recommendations: ['Verify cooling circulation and repeat diagnostic health scan cleanly.']
        }
      });
      setMsg(`Tamper-evident PDF Report ${res.report.report_number} generated.`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  if (!machineId) {
    return <div className="gbs-panel p-6 text-sm text-slate-400">Select a machine first to manage guided repair, verification &amp; reports.</div>;
  }

  return (
    <div className="space-y-6">
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}

      {/* Active Fault -> Guided Repair Cases */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Wrench className="w-5 h-5 text-sky-400" />
          <h4 className="font-bold text-white">AI Fault Response &amp; Guided Step-by-Step Repair</h4>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {faults.map((f) => (
            <div key={f.id} className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-sky-300">{f.fault_code} — {f.title}</span>
                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">{f.status}</span>
              </div>
              <p className="text-slate-400">{f.simple_explanation}</p>
              <div className="flex flex-wrap gap-2">
                {canManageRepairs && (
                  <button onClick={() => handleOpenCaseAndWorkflow(f.id)} className="gbs-btn-primary py-1.5 text-xs">
                    Generate AI Guided Repair Plan
                  </button>
                )}
                <Link to={`/dashboard/faults/${f.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-2.5 text-xs">
                  Fault Details <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>
          ))}
        </div>

        {cases.length > 0 && (
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="text-xs font-bold uppercase text-slate-400">Active Resolution Cases ({cases.length})</div>
            {cases.map((c) => (
              <div key={c.id} className="p-3 rounded-lg bg-slate-950/90 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-white">{c.fault_code} • Stage {c.attendance_stage}/9 • Status: {c.case_status}</span>
                  <p className="text-amber-300 mt-0.5">{c.immediate_safety_instruction}</p>
                </div>
                {canManageRepairs && (
                  <div className="flex gap-2">
                    <button onClick={() => handleVerifyRepair(c.id, true)} className="gbs-btn-primary py-1 px-2.5 text-xs">
                      <ShieldCheck className="w-3.5 h-3.5" /> Verify Pass
                    </button>
                    <button onClick={() => handleVerifyRepair(c.id, false)} className="gbs-btn-danger py-1 px-2.5 text-xs">
                      <AlertTriangle className="w-3.5 h-3.5" /> Fail &amp; Auto-Reopen
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {activeWorkflow?.steps && (
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="text-xs font-bold text-sky-300">
              Workflow Steps ({activeWorkflow.workflow.repair_method})
            </div>
            {activeWorkflow.steps.map((s) => (
              <div key={s.id} className="p-2.5 rounded bg-slate-950 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-white">#{s.step_number}. {s.title}</span>
                  <p className="text-slate-400">{s.simple_instruction}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">{s.step_status}</span>
                  <button
                    onClick={() => handleToggleStep(activeWorkflow.workflow.id, s.id, 'COMPLETED')}
                    className="gbs-btn-secondary py-1 px-2 text-[11px]"
                  >
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Done
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ECU Firmware Safety Pre-Check Gate + Spare Parts */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-white text-sm">ECU Firmware Voltage Safety Pre-Check Gate</h4>
          </div>
          <p className="text-xs text-slate-400">Prevents ECU bricking: requires &ge;12.2V on 12V vehicles or &ge;23.5V on 24V heavy equipment.</p>
          {canFlashFirmware ? (
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="gbs-label">Measured Battery Supply (V)</label>
                <input
                  type="number"
                  step="0.1"
                  value={firmwareVoltage}
                  onChange={(e) => setFirmwareVoltage(e.target.value)}
                  className="gbs-input"
                />
              </div>
              <button onClick={handleFirmwarePrecheck} className="gbs-btn-primary">Validate &amp; Flash</button>
            </div>
          ) : (
            <div className="p-2.5 rounded bg-slate-950/70 border border-slate-800 text-[11px] text-slate-300">
              ECU firmware flashing requires Certified Engineer, Manufacturer Technician, or Admin authorization (`firmware:validate_update`). Live firmware audit logs are shown below.
            </div>
          )}
          {firmwareLogs.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-800 max-h-32 overflow-y-auto text-[11px]">
              {firmwareLogs.slice(0, 5).map((fw) => (
                <div key={fw.id} className="p-2 rounded bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                  <span className="font-mono text-sky-300">{fw.ecu_module_name} · {fw.target_version}</span>
                  <span className={fw.status === 'APPLIED_VERIFIED' ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>
                    {fw.status} ({fw.precheck_battery_voltage_v}V)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-white text-sm">Verified Spare Parts Catalog ({parts.length})</h4>
          </div>
          <div data-scroll-container="repair-history-list" className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
            {parts.map((sp) => (
              <div key={sp.id} className="p-2 rounded bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <span className="font-mono font-bold text-sky-300">{sp.part_number}</span>
                  <span className="text-white ml-2">{sp.part_name}</span>
                </div>
                <span className="text-emerald-300 font-semibold">
                  {sp.pricing_verified ? `$${sp.estimated_unit_cost_usd}` : 'Unverified Price'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Official GBS PDFKit Reports */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <FileDown className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-white text-sm">Official GBS Engineering Reports (SHA-256 Tamper-Evident PDFs)</h4>
          </div>
          {canCertifyReport && (
            <button onClick={handleGeneratePdfReport} className="gbs-btn-primary py-1.5 text-xs">
              Generate Official PDF Report
            </button>
          )}
        </div>
        {reports.length === 0 ? (
          <p className="text-xs text-slate-400">No engineering reports generated for this machine yet.</p>
        ) : (
          <div className="space-y-2">
            {reports.map((rep) => (
              <div key={rep.id} className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-sky-300">{rep.report_number}</span>
                  <span className="ml-2 text-white">{rep.report_type}</span>
                  <div className="text-[10px] text-slate-500 font-mono mt-0.5">SHA-256: {rep.content_sha256}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Link to={`/dashboard/reports/${rep.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-xs">
                    View Details <ArrowRight className="w-3 h-3" />
                  </Link>
                  <button
                    onClick={() => downloadProtectedFile(`/reports/${rep.id}/download`, `${rep.report_number}.pdf`)}
                    className="gbs-btn-secondary py-1 px-3 text-xs"
                  >
                    <FileDown className="w-3.5 h-3.5" /> Download PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
