import React, { useEffect, useState } from 'react';
import { HardHat, Gauge, AlertOctagon, ShieldCheck, Activity, Wrench, Layers } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

const EXCAVATOR_15_POINTS = [
  'ENGINE_AND_ECM',
  'MAIN_HYDRAULIC_PUMP',
  'HYDRAULIC_CYLINDERS',
  'BOOM_AND_ARM_MOVEMENT',
  'BUCKET_OPERATION',
  'SWING_MOTOR_AND_BEARING',
  'TRAVEL_MOTORS',
  'TRACK_CHAINS_AND_ROLLERS',
  'COOLING_SYSTEM',
  'FUEL_INJECTION_SYSTEM',
  'ELECTRICAL_CONTROL_SYSTEM',
  'JOYSTICK_AND_OPERATOR_CONTROLS',
  'PRESSURE_AND_TEMP_SENSORS',
  'HYDRAULIC_FILTERS_AND_OIL',
  'SAFETY_AND_WARNING_SYSTEMS'
];

const HEAVY_TABS = [
  { id: 'excavator15', label: '15-Pt Excavator Inspection', icon: Gauge },
  { id: 'hydraulics', label: 'Hydraulic Intelligence', icon: Activity },
  { id: 'wear', label: 'Mechanical Wear', icon: Wrench },
  { id: 'loadStruct', label: 'Load & Structural Guard', icon: AlertOctagon },
  { id: 'profile', label: 'Heavy Profile Setup', icon: Layers }
];

function createDefaultChecklistItems() {
  return EXCAVATOR_15_POINTS.map((pointCode) => ({
    pointCode,
    status: 'NORMAL',
    severity: 'LOW',
    notes: `${pointCode.replace(/_/g, ' ')} inspected within OEM limits.`
  }));
}

export default function HeavyDutyPanel({ machineId }) {
  const { user } = useAuth();
  const perms = Array.isArray(user?.permissions) ? user.permissions : [];
  const canRecordHeavy = perms.includes('diagnostics:heavy_duty');

  const [subTab, setSubTab] = useState('excavator15');
  const [dash, setDash] = useState(null);
  const [dashErr, setDashErr] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // 15-Point interactive checklist state
  const [items15, setItems15] = useState(createDefaultChecklistItems);
  const [summary15, setSummary15] = useState('');

  // Hydraulic intelligence form state
  const [hydForm, setHydForm] = useState({
    mainPumpPressureBar: '340',
    pilotPressureBar: '38',
    oilTempC: '68',
    flowRateLpm: '220',
    filterDifferentialBar: '1.2',
    cylinderLeakDetected: false,
    valveDriftDetected: false
  });

  // Wear assessment form state
  const [wearForm, setWearForm] = useState({
    componentGroup: 'TRACK_CHAINS',
    wearPercent: '35',
    vibrationMmS: '2.8',
    notes: 'Measured track link pitch and bushing external wear.'
  });

  // Load & structural form state
  const [loadForm, setLoadForm] = useState({
    measuredLoadTonnes: '18.5',
    ratedCapacityTonnes: '22.0',
    operatingDutyCycle: 'NORMAL'
  });
  const [structForm, setStructForm] = useState({
    structureZone: 'Main Boom Foot & Stick Pin Boss',
    crackDetected: false,
    deformationDetected: false,
    corrosionLevel: 'NONE',
    findings: 'Visual weld-seam inspection completed cleanly.'
  });

  // Heavy profile form state
  const [profForm, setProfForm] = useState({
    equipmentCategory: 'EXCAVATION',
    ratedHydraulicPressureBar: '350',
    ratedLoadTonnes: '25',
    undercarriageType: 'CRAWLER_STEEL_TRACK'
  });

  const loadDash = async () => {
    if (!machineId) return;
    setDashErr('');
    try {
      const d = await apiRequest(`/heavy-duty/machines/${machineId}/dashboard`);
      setDash(d);
      if (d?.profile) {
        setProfForm({
          equipmentCategory: d.profile.equipment_category || 'EXCAVATION',
          ratedHydraulicPressureBar: String(d.profile.rated_hydraulic_pressure_bar || '350'),
          ratedLoadTonnes: String(d.profile.rated_load_tonnes || '25'),
          undercarriageType: d.profile.undercarriage_type || 'CRAWLER_STEEL_TRACK'
        });
      }
    } catch (e) {
      setDash(null);
      setDashErr(e.message || 'Unable to load heavy-duty telemetry.');
    }
  };

  useEffect(() => {
    loadDash();
    setMsg('');
    setErr('');
  }, [machineId]);

  const handleRun15PtExcavatorScan = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/heavy-duty/machines/${machineId}/excavator-15pt`, {
        method: 'POST',
        body: {
          summary: summary15.trim() || undefined,
          items: items15
        }
      });
      setMsg(`15-Point Heavy-Duty Inspection saved. Isolated Root Source: ${res.isolatedSource}.`);
      setSummary15('');
      await loadDash();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleSubmitHydraulics = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/heavy-duty/machines/${machineId}/hydraulics`, {
        method: 'POST',
        body: {
          mainPumpPressureBar: hydForm.mainPumpPressureBar !== '' ? Number(hydForm.mainPumpPressureBar) : undefined,
          pilotPressureBar: hydForm.pilotPressureBar !== '' ? Number(hydForm.pilotPressureBar) : undefined,
          oilTempC: hydForm.oilTempC !== '' ? Number(hydForm.oilTempC) : undefined,
          flowRateLpm: hydForm.flowRateLpm !== '' ? Number(hydForm.flowRateLpm) : undefined,
          filterDifferentialBar: hydForm.filterDifferentialBar !== '' ? Number(hydForm.filterDifferentialBar) : undefined,
          cylinderLeakDetected: hydForm.cylinderLeakDetected,
          valveDriftDetected: hydForm.valveDriftDetected
        }
      });
      setMsg(`Hydraulic Diagnosis [${res.diagnostic.severity}]: ${res.diagnostic.assessment}`);
      await loadDash();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleSubmitWear = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/heavy-duty/machines/${machineId}/wear`, {
        method: 'POST',
        body: {
          componentGroup: wearForm.componentGroup,
          wearPercent: Number(wearForm.wearPercent),
          vibrationMmS: wearForm.vibrationMmS !== '' ? Number(wearForm.vibrationMmS) : undefined,
          notes: wearForm.notes
        }
      });
      setMsg(`Wear assessment logged (${res.assessment.component_group}: ${res.assessment.wear_percent}% · ${res.assessment.severity}).`);
      await loadDash();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleSubmitLoad = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/heavy-duty/machines/${machineId}/load`, {
        method: 'POST',
        body: {
          measuredLoadTonnes: Number(loadForm.measuredLoadTonnes),
          ratedCapacityTonnes: Number(loadForm.ratedCapacityTonnes),
          operatingDutyCycle: loadForm.operatingDutyCycle
        }
      });
      setMsg(
        res.overloaded
          ? `CRITICAL OVERLOAD ALERT: ${res.utilizationPct}% of rated capacity! Reduce load immediately.`
          : `Load profile recorded cleanly (${res.utilizationPct}% utilization · ${res.loadProfile.operating_duty_cycle}).`
      );
      await loadDash();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleSubmitStructural = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/heavy-duty/machines/${machineId}/structural`, {
        method: 'POST',
        body: structForm
      });
      setMsg(`Structural inspection recorded [${res.inspection.severity}] for ${res.inspection.structure_zone}.`);
      await loadDash();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/heavy-duty/machines/${machineId}/profile`, {
        method: 'POST',
        body: {
          equipmentCategory: profForm.equipmentCategory,
          ratedHydraulicPressureBar: Number(profForm.ratedHydraulicPressureBar),
          ratedLoadTonnes: Number(profForm.ratedLoadTonnes),
          undercarriageType: profForm.undercarriageType
        }
      });
      setMsg(`Heavy-duty profile updated (${res.profile.equipment_category} · ${res.profile.rated_hydraulic_pressure_bar} bar rated).`);
      await loadDash();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  if (!machineId) {
    return <div className="gbs-panel p-6 text-sm text-slate-400">Select a machine to view Heavy-Duty Excavator, Hydraulic, Wear, Load &amp; Structural Intelligence.</div>;
  }

  return (
    <div className="space-y-6 text-xs">
      {/* Header Hero */}
      <div className="gbs-panel overflow-hidden grid md:grid-cols-3">
        <div className="h-44 md:h-auto">
          <img src="/assets/images/dashboard-heavy-excavator.png" alt="Heavy Duty Equipment" className="w-full h-full object-cover" />
        </div>
        <div className="md:col-span-2 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-amber-400 font-bold text-sm">
              <HardHat className="w-5 h-5" />
              <h4>Heavy Equipment Intelligence &amp; 15-Point Excavator Suite (M24–M31)</h4>
            </div>
            <p className="text-xs text-slate-300 mt-1">
              Full CAT / Komatsu / Volvo / JCB / Heavy-Truck Intelligence: 15-Point Root-Source Isolation, Hydraulic Pump &amp; Oil Analysis, Undercarriage/Bearing Mechanical Wear, Load Overload Guard &amp; Boom Structural Crack Detection.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {HEAVY_TABS.map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold border transition ${
                    active ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200">{err}</div>}

      {/* KPI Summary Strip */}
      {dash ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="gbs-panel p-3.5 space-y-1">
            <div className="text-slate-400 uppercase font-bold text-[10px]">Excavator 15-Pt Checklists</div>
            <div className="text-2xl font-extrabold text-white">{dash.excavatorChecklists?.length || 0}</div>
            <div className="text-emerald-300 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              Latest Source: {dash.excavatorChecklists?.[0]?.isolated_source || 'None Yet'}
            </div>
          </div>
          <div className="gbs-panel p-3.5 space-y-1">
            <div className="text-slate-400 uppercase font-bold text-[10px]">Hydraulic Diagnostics</div>
            <div className="text-2xl font-extrabold text-white">{dash.hydraulicDiagnostics?.length || 0}</div>
            <div className="text-sky-300">
              Latest: {dash.hydraulicDiagnostics?.[0]?.severity || 'Not tested'} ({dash.profile?.rated_hydraulic_pressure_bar || 350} bar rated)
            </div>
          </div>
          <div className="gbs-panel p-3.5 space-y-1">
            <div className="text-slate-400 uppercase font-bold text-[10px]">Mechanical Wear Logs</div>
            <div className="text-2xl font-extrabold text-white">{dash.wearAssessments?.length || 0}</div>
            <div className="text-amber-300">
              Max Wear: {dash.wearAssessments?.length ? `${Math.max(...dash.wearAssessments.map((w) => Number(w.wear_percent || 0)))}%` : '0%'}
            </div>
          </div>
          <div className="gbs-panel p-3.5 space-y-1">
            <div className="text-slate-400 uppercase font-bold text-[10px]">Load &amp; Structural Logs</div>
            <div className="text-2xl font-extrabold text-white">
              {(dash.loadProfiles?.length || 0) + (dash.structuralInspections?.length || 0)}
            </div>
            <div className="text-red-300 flex items-center gap-1">
              <AlertOctagon className="w-3.5 h-3.5" />
              Overloads: {(dash.loadProfiles || []).filter((l) => l.overload_warning_triggered).length}
            </div>
          </div>
        </div>
      ) : dashErr ? (
        <div className="gbs-panel p-4 text-red-300 border-red-500/40">{dashErr}</div>
      ) : (
        <div className="gbs-panel p-4 text-slate-400">Loading heavy-duty records...</div>
      )}

      {/* TAB 1: Interactive 15-Point Excavator Root-Source Isolation */}
      {subTab === 'excavator15' && (
        <div className="space-y-4">
          {canRecordHeavy && (
            <form onSubmit={handleRun15PtExcavatorScan} className="gbs-panel p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h5 className="font-bold text-white text-sm">Interactive 15-Point Heavy-Duty Inspection (Isolates Sensor vs Hose vs Pump vs Wiring)</h5>
                <button type="submit" className="gbs-btn-primary text-xs">
                  <Gauge className="w-4 h-4" /> Submit 15-Point Inspection &amp; Isolate Root Source
                </button>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {items15.map((item, idx) => (
                  <div key={item.pointCode} className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1.5">
                    <div className="font-bold text-white text-[11px]">{idx + 1}. {item.pointCode.replace(/_/g, ' ')}</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={item.status}
                        onChange={(e) => {
                          const status = e.target.value;
                          setItems15((prev) => prev.map((x, i) => (i === idx ? { ...x, status, severity: status === 'FAULT_DETECTED' ? 'CRITICAL' : status === 'WARNING' ? 'HIGH' : 'LOW' } : x)));
                        }}
                        className="gbs-input py-1 text-[11px]"
                      >
                        <option value="NORMAL">NORMAL</option>
                        <option value="WARNING">WARNING</option>
                        <option value="FAULT_DETECTED">FAULT DETECTED</option>
                        <option value="REQUIRES_INSPECTION">NEEDS INSPECTION</option>
                      </select>
                      <select
                        value={item.severity}
                        onChange={(e) => {
                          const severity = e.target.value;
                          setItems15((prev) => prev.map((x, i) => (i === idx ? { ...x, severity } : x)));
                        }}
                        className="gbs-input py-1 text-[11px]"
                      >
                        <option value="LOW">LOW</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="HIGH">HIGH</option>
                        <option value="CRITICAL">CRITICAL</option>
                      </select>
                    </div>
                    <input
                      value={item.notes}
                      onChange={(e) => {
                        const notes = e.target.value;
                        setItems15((prev) => prev.map((x, i) => (i === idx ? { ...x, notes } : x)));
                      }}
                      className="gbs-input py-1 text-[11px]"
                    />
                  </div>
                ))}
              </div>
              <div>
                <label className="gbs-label">Overall Inspection Summary (optional)</label>
                <input value={summary15} onChange={(e) => setSummary15(e.target.value)} placeholder="Auto-generated with isolated root source if left blank" className="gbs-input" />
              </div>
            </form>
          )}

          <div className="gbs-panel p-4 space-y-2">
            <h5 className="font-bold text-white text-sm">Recorded 15-Point Inspections ({dash?.excavatorChecklists?.length || 0})</h5>
            {(dash?.excavatorChecklists || []).length === 0 ? (
              <p className="text-slate-400">No 15-point heavy-duty inspections recorded yet.</p>
            ) : (
              dash.excavatorChecklists.slice(0, 8).map((chk) => (
                <div key={chk.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-white">Isolated Source: <span className="text-amber-300 font-mono">{chk.isolated_source}</span></div>
                    <div className="text-slate-300 mt-0.5">{chk.summary}</div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">
                    {chk.inspected_at || chk.created_at ? new Date(chk.inspected_at || chk.created_at).toLocaleString() : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Hydraulic Intelligence Analyzer */}
      {subTab === 'hydraulics' && (
        <div className="grid lg:grid-cols-2 gap-4">
          {canRecordHeavy && (
            <form onSubmit={handleSubmitHydraulics} className="gbs-panel p-4 space-y-3">
              <h5 className="font-bold text-white text-sm">Hydraulic Pump, Pilot, Oil Temp &amp; Leak Analyzer</h5>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="gbs-label">Main Pump Pressure (bar)</label>
                  <input type="number" step="0.1" value={hydForm.mainPumpPressureBar} onChange={(e) => setHydForm((p) => ({ ...p, mainPumpPressureBar: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">Pilot Pressure (bar)</label>
                  <input type="number" step="0.1" value={hydForm.pilotPressureBar} onChange={(e) => setHydForm((p) => ({ ...p, pilotPressureBar: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">Hydraulic Oil Temp (°C)</label>
                  <input type="number" step="0.5" value={hydForm.oilTempC} onChange={(e) => setHydForm((p) => ({ ...p, oilTempC: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">Flow Rate (LPM)</label>
                  <input type="number" step="1" value={hydForm.flowRateLpm} onChange={(e) => setHydForm((p) => ({ ...p, flowRateLpm: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">Filter Differential (bar)</label>
                  <input type="number" step="0.1" value={hydForm.filterDifferentialBar} onChange={(e) => setHydForm((p) => ({ ...p, filterDifferentialBar: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div className="flex flex-col justify-end gap-1.5">
                  <label className="inline-flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={hydForm.cylinderLeakDetected} onChange={(e) => setHydForm((p) => ({ ...p, cylinderLeakDetected: e.target.checked }))} />
                    <span>Cylinder Leak Detected</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={hydForm.valveDriftDetected} onChange={(e) => setHydForm((p) => ({ ...p, valveDriftDetected: e.target.checked }))} />
                    <span>Control Valve Drift Detected</span>
                  </label>
                </div>
              </div>
              <button type="submit" className="gbs-btn-primary text-xs">Evaluate &amp; Log Hydraulic Test</button>
            </form>
          )}

          <div className="gbs-panel p-4 space-y-2">
            <h5 className="font-bold text-white text-sm">Hydraulic Diagnostic History ({dash?.hydraulicDiagnostics?.length || 0})</h5>
            {(dash?.hydraulicDiagnostics || []).length === 0 ? (
              <p className="text-slate-400">No hydraulic evaluations recorded yet.</p>
            ) : (
              dash.hydraulicDiagnostics.slice(0, 8).map((h) => (
                <div key={h.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sky-300 font-bold">
                      Pump: {h.main_pump_pressure_bar ?? '-'} bar · Pilot: {h.pilot_pressure_bar ?? '-'} bar · Oil: {h.oil_temp_c ?? '-'}°C
                    </span>
                    <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${h.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-300' : h.severity === 'HIGH' ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                      {h.severity}
                    </span>
                  </div>
                  <p className="text-slate-300">{h.assessment}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Mechanical Wear & Vibration */}
      {subTab === 'wear' && (
        <div className="grid lg:grid-cols-2 gap-4">
          {canRecordHeavy && (
            <form onSubmit={handleSubmitWear} className="gbs-panel p-4 space-y-3">
              <h5 className="font-bold text-white text-sm">Mechanical Wear &amp; Vibration Assessment</h5>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="col-span-2">
                  <label className="gbs-label">Component Group</label>
                  <select value={wearForm.componentGroup} onChange={(e) => setWearForm((p) => ({ ...p, componentGroup: e.target.value }))} className="gbs-input">
                    <option value="TRACK_CHAINS">Track Chains</option>
                    <option value="ROLLERS_SPROCKETS">Rollers &amp; Sprockets</option>
                    <option value="SWING_BEARING">Swing Bearing</option>
                    <option value="TRAVEL_MOTOR">Travel Motor</option>
                    <option value="BEARINGS">Bearings</option>
                    <option value="GEARS">Gears</option>
                    <option value="BRAKES">Heavy Brakes</option>
                    <option value="STRUCTURAL_PINS">Boom/Bucket Structural Pins</option>
                  </select>
                </div>
                <div>
                  <label className="gbs-label">Measured Wear (%)</label>
                  <input type="number" min="0" max="100" value={wearForm.wearPercent} onChange={(e) => setWearForm((p) => ({ ...p, wearPercent: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">Vibration (mm/s RMS)</label>
                  <input type="number" step="0.1" min="0" value={wearForm.vibrationMmS} onChange={(e) => setWearForm((p) => ({ ...p, vibrationMmS: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div className="col-span-2">
                  <label className="gbs-label">Inspection Notes</label>
                  <input required value={wearForm.notes} onChange={(e) => setWearForm((p) => ({ ...p, notes: e.target.value }))} className="gbs-input" />
                </div>
              </div>
              <button type="submit" className="gbs-btn-primary text-xs">Record Wear Assessment</button>
            </form>
          )}

          <div className="gbs-panel p-4 space-y-2">
            <h5 className="font-bold text-white text-sm">Recorded Wear History ({dash?.wearAssessments?.length || 0})</h5>
            {(dash?.wearAssessments || []).length === 0 ? (
              <p className="text-slate-400">No mechanical wear assessments logged yet.</p>
            ) : (
              dash.wearAssessments.slice(0, 8).map((w) => (
                <div key={w.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">{w.component_group} — {w.wear_percent}% Wear {w.vibration_mm_s != null ? `(${w.vibration_mm_s} mm/s)` : ''}</span>
                    <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${w.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'}`}>{w.severity}</span>
                  </div>
                  <p className="text-slate-300">{w.notes}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Load Overload & Structural Crack Guard */}
      {subTab === 'loadStruct' && (
        <div className="grid lg:grid-cols-2 gap-4">
          {canRecordHeavy && (
            <form onSubmit={handleSubmitLoad} className="gbs-panel p-4 space-y-3">
              <h5 className="font-bold text-white text-sm">Machine Load &amp; Tip-Over Overload Guard</h5>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="gbs-label">Measured Load (Tonnes)</label>
                  <input type="number" step="0.1" value={loadForm.measuredLoadTonnes} onChange={(e) => setLoadForm((p) => ({ ...p, measuredLoadTonnes: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div>
                  <label className="gbs-label">Rated Capacity (Tonnes)</label>
                  <input type="number" step="0.1" value={loadForm.ratedCapacityTonnes} onChange={(e) => setLoadForm((p) => ({ ...p, ratedCapacityTonnes: e.target.value }))} className="gbs-input font-mono" />
                </div>
                <div className="col-span-2">
                  <label className="gbs-label">Operating Duty Cycle</label>
                  <select value={loadForm.operatingDutyCycle} onChange={(e) => setLoadForm((p) => ({ ...p, operatingDutyCycle: e.target.value }))} className="gbs-input">
                    <option value="LIGHT">LIGHT</option>
                    <option value="NORMAL">NORMAL</option>
                    <option value="HEAVY">HEAVY</option>
                    <option value="SEVERE">SEVERE</option>
                  </select>
                </div>
              </div>
              <button type="submit" className="gbs-btn-primary text-xs">Evaluate Load Profile</button>
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                {(dash?.loadProfiles || []).slice(0, 4).map((lp) => (
                  <div key={lp.id} className="p-2 rounded bg-slate-950/75 border border-slate-800 flex justify-between">
                    <span>{lp.measured_load_tonnes}t / {lp.rated_capacity_tonnes}t ({lp.operating_duty_cycle})</span>
                    <span className={lp.overload_warning_triggered ? 'text-red-300 font-bold' : 'text-emerald-300 font-bold'}>
                      {lp.overload_warning_triggered ? 'OVERLOADED' : 'SAFE'}
                    </span>
                  </div>
                ))}
              </div>
            </form>
          )}

          {canRecordHeavy && (
            <form onSubmit={handleSubmitStructural} className="gbs-panel p-4 space-y-3">
              <h5 className="font-bold text-white text-sm">Structural Boom / Frame Crack &amp; Corrosion Inspection</h5>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="col-span-2">
                  <label className="gbs-label">Structure Zone</label>
                  <input required value={structForm.structureZone} onChange={(e) => setStructForm((p) => ({ ...p, structureZone: e.target.value }))} className="gbs-input" />
                </div>
                <div>
                  <label className="gbs-label">Corrosion Level</label>
                  <select value={structForm.corrosionLevel} onChange={(e) => setStructForm((p) => ({ ...p, corrosionLevel: e.target.value }))} className="gbs-input">
                    <option value="NONE">NONE</option>
                    <option value="MINOR">MINOR</option>
                    <option value="MODERATE">MODERATE</option>
                    <option value="SEVERE">SEVERE</option>
                  </select>
                </div>
                <div className="flex flex-col justify-end gap-1">
                  <label className="inline-flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={structForm.crackDetected} onChange={(e) => setStructForm((p) => ({ ...p, crackDetected: e.target.checked }))} />
                    <span>Weld / Metal Crack</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={structForm.deformationDetected} onChange={(e) => setStructForm((p) => ({ ...p, deformationDetected: e.target.checked }))} />
                    <span>Frame Deformation</span>
                  </label>
                </div>
                <div className="col-span-2">
                  <label className="gbs-label">Findings</label>
                  <input required value={structForm.findings} onChange={(e) => setStructForm((p) => ({ ...p, findings: e.target.value }))} className="gbs-input" />
                </div>
              </div>
              <button type="submit" className="gbs-btn-primary text-xs">Record Structural Inspection</button>
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                {(dash?.structuralInspections || []).slice(0, 4).map((si) => (
                  <div key={si.id} className="p-2 rounded bg-slate-950/75 border border-slate-800 flex justify-between gap-2">
                    <span className="truncate">{si.structure_zone}: {si.findings}</span>
                    <span className={si.severity === 'CRITICAL' ? 'text-red-300 font-bold' : 'text-emerald-300 font-bold'}>{si.severity}</span>
                  </div>
                ))}
              </div>
            </form>
          )}
        </div>
      )}

      {/* TAB 5: Heavy-Duty Equipment Profile Configuration */}
      {subTab === 'profile' && canRecordHeavy && (
        <form onSubmit={handleSaveProfile} className="gbs-panel p-4 space-y-3">
          <h5 className="font-bold text-white text-sm">Heavy Equipment Operating Profile &amp; Rated Thresholds</h5>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="gbs-label">Equipment Category</label>
              <select value={profForm.equipmentCategory} onChange={(e) => setProfForm((p) => ({ ...p, equipmentCategory: e.target.value }))} className="gbs-input">
                <option value="EXCAVATION">EXCAVATION</option>
                <option value="EARTHMOVING">EARTHMOVING</option>
                <option value="MINING">MINING</option>
                <option value="CONSTRUCTION">CONSTRUCTION</option>
                <option value="ROAD_CONSTRUCTION">ROAD CONSTRUCTION</option>
                <option value="TRANSPORTATION">TRANSPORTATION (HD TRUCK)</option>
                <option value="AGRICULTURE">AGRICULTURE</option>
                <option value="MATERIAL_HANDLING">MATERIAL HANDLING</option>
                <option value="INDUSTRIAL">INDUSTRIAL</option>
                <option value="SPECIAL_EQUIPMENT">SPECIAL EQUIPMENT</option>
              </select>
            </div>
            <div>
              <label className="gbs-label">Rated Hydraulic Pressure (bar)</label>
              <input type="number" value={profForm.ratedHydraulicPressureBar} onChange={(e) => setProfForm((p) => ({ ...p, ratedHydraulicPressureBar: e.target.value }))} className="gbs-input font-mono" />
            </div>
            <div>
              <label className="gbs-label">Rated Load Capacity (Tonnes)</label>
              <input type="number" step="0.5" value={profForm.ratedLoadTonnes} onChange={(e) => setProfForm((p) => ({ ...p, ratedLoadTonnes: e.target.value }))} className="gbs-input font-mono" />
            </div>
            <div>
              <label className="gbs-label">Undercarriage / Chassis Type</label>
              <input value={profForm.undercarriageType} onChange={(e) => setProfForm((p) => ({ ...p, undercarriageType: e.target.value }))} className="gbs-input" />
            </div>
          </div>
          <button type="submit" className="gbs-btn-primary text-xs">Save Heavy Equipment Profile</button>
        </form>
      )}
    </div>
  );
}
