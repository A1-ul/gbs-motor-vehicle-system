import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Gauge, Activity, BookOpen, Cable, Layers, ShieldCheck, ArrowRight, Search } from 'lucide-react';
import EmptyState from './EmptyState';
import { apiRequest } from '../services/api';
import { enqueueOfflineReading } from '../services/offlineQueue';

const SUB_TABS = [
  { id: 'physical', label: 'Guided Physical Tests', icon: Gauge },
  { id: 'instruments', label: 'Testing Instruments', icon: Activity },
  { id: 'families', label: 'Fault Families & Wiring', icon: Cable },
  { id: 'knowledge', label: 'Knowledge Centre', icon: BookOpen },
  { id: 'coverage', label: 'OEM Coverage Matrix', icon: Layers }
];

export default function EngineeringExpansionPanel({ machines = [], selectedMachineId, onSelectMachine }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [subTab, setSubTab] = useState('physical');
  const [protocols, setProtocols] = useState([]);
  const [testResults, setTestResults] = useState([]);
  const [instrumentReadings, setInstrumentReadings] = useState([]);
  const [faultFamilies, setFaultFamilies] = useState([]);
  const [wiringData, setWiringData] = useState(null);
  const [knowledgeDocs, setKnowledgeDocs] = useState([]);
  const [coverageData, setCoverageData] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Physical test form state
  const [protocolId, setProtocolId] = useState('');
  const [measuredValue, setMeasuredValue] = useState('');
  const [techNotes, setTechNotes] = useState('');

  // Instrument reading form state
  const [instrForm, setInstrForm] = useState({
    instrumentType: 'MULTIMETER',
    captureMode: 'MANUAL_ENTRY',
    parameterName: 'CAN Backbone Resistance',
    measuredValue: '60.2',
    unit: 'ohm',
    specMin: '54',
    specMax: '66',
    probeLocation: 'OBD Pin 6 to Pin 14',
    wiringDiagramId: ''
  });

  // Fault classifier state
  const [dtcInput, setDtcInput] = useState('P2002');
  const [classified, setClassified] = useState(null);

  // Filters
  const [docSearch, setDocSearch] = useState('');
  const [docTypeFilter, setDocTypeFilter] = useState('');
  const [covStatusFilter, setCovStatusFilter] = useState('');

  const loadReferenceData = useCallback(async () => {
    try {
      const [pRes, ffRes, kRes, covRes] = await Promise.all([
        apiRequest('/engineering/physical-tests/protocols'),
        apiRequest('/engineering/fault-families'),
        apiRequest('/engineering/knowledge'),
        apiRequest('/engineering/coverage-matrix')
      ]);
      const pList = pRes.protocols || [];
      setProtocols(pList);
      if (pList[0] && !protocolId) setProtocolId(pList[0].id);
      setFaultFamilies(ffRes.faultFamilies || []);
      setKnowledgeDocs(kRes.documents || []);
      setCoverageData(covRes);
    } catch (e) {
      setErr(e.message || 'Unable to load engineering reference protocols and knowledge base.');
    }
  }, [protocolId]);

  const loadMachineEngineering = useCallback(async () => {
    try {
      const q = selectedMachineId ? `?machineId=${selectedMachineId}` : '';
      const [ptRes, irRes, wdRes] = await Promise.all([
        apiRequest(`/engineering/physical-tests/results${q}`),
        apiRequest(`/engineering/instruments/readings${q}`),
        apiRequest(`/engineering/wiring-diagnostics${q}`)
      ]);
      setTestResults(ptRes.results || []);
      setInstrumentReadings(irRes.readings || []);
      setWiringData(wdRes);
    } catch (e) {
      setErr(e.message || 'Unable to load machine physical tests and wiring diagnostics.');
    }
  }, [selectedMachineId]);

  useEffect(() => {
    loadReferenceData();
  }, [loadReferenceData]);

  useEffect(() => {
    loadMachineEngineering();
  }, [loadMachineEngineering]);

  const selectedProtocol = protocols.find((p) => p.id === protocolId);

  const handleSubmitPhysicalTest = async (e) => {
    e.preventDefault();
    if (!selectedMachineId || !protocolId) {
      setErr('Select a registered machine and physical test protocol first.');
      return;
    }
    setErr('');
    setMsg('');
    try {
      const payload = {
        machineId: selectedMachineId,
        protocolId,
        measuredValue: Number(measuredValue),
        technicianNotes: techNotes || undefined
      };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const q = enqueueOfflineReading('PHYSICAL_TEST', payload);
        setMsg(`Saved offline locally (${q.localId}). Will automatically sync to cloud when connection returns.`);
        setMeasuredValue('');
        setTechNotes('');
        return;
      }
      const res = await apiRequest('/engineering/physical-tests/results', {
        method: 'POST',
        body: payload
      });
      setMsg(`Physical test recorded: ${res.specComparison.measuredValue} ${res.specComparison.unit} (OEM ${res.specComparison.specMin}-${res.specComparison.specMax}) -> Verdict: ${res.specComparison.verdict}`);
      setMeasuredValue('');
      setTechNotes('');
      await loadMachineEngineering();
    } catch (ex) {
      if (!ex.status) {
        const q = enqueueOfflineReading('PHYSICAL_TEST', {
          machineId: selectedMachineId,
          protocolId,
          measuredValue: Number(measuredValue),
          technicianNotes: techNotes || undefined
        });
        setMsg(`Network offline — queued physical test locally (${q.localId}) for automatic cloud sync.`);
      } else {
        setErr(ex.message);
      }
    }
  };

  const handleSubmitInstrument = async (e) => {
    e.preventDefault();
    if (!selectedMachineId) {
      setErr('Select a registered machine first.');
      return;
    }
    setErr('');
    setMsg('');
    try {
      const payload = {
        machineId: selectedMachineId,
        instrumentType: instrForm.instrumentType,
        captureMode: instrForm.captureMode,
        parameterName: instrForm.parameterName,
        measuredValue: Number(instrForm.measuredValue),
        unit: instrForm.unit,
        specMin: instrForm.specMin !== '' ? Number(instrForm.specMin) : null,
        specMax: instrForm.specMax !== '' ? Number(instrForm.specMax) : null,
        probeLocation: instrForm.probeLocation || null,
        wiringDiagramId: instrForm.wiringDiagramId || null
      };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const q = enqueueOfflineReading('INSTRUMENT_READING', payload);
        setMsg(`Saved instrument reading offline (${q.localId}). Will automatically sync to cloud when online.`);
        return;
      }
      const res = await apiRequest('/engineering/instruments/readings', {
        method: 'POST',
        body: payload
      });
      setMsg(`Saved ${res.reading.instrument_type} (${res.reading.capture_mode}) reading: ${res.reading.measured_value} ${res.reading.unit} — Within Spec: ${res.reading.within_spec === null ? 'N/A' : String(res.reading.within_spec)}`);
      await loadMachineEngineering();
    } catch (ex) {
      if (!ex.status) {
        const q = enqueueOfflineReading('INSTRUMENT_READING', {
          machineId: selectedMachineId,
          instrumentType: instrForm.instrumentType,
          captureMode: instrForm.captureMode,
          parameterName: instrForm.parameterName,
          measuredValue: Number(instrForm.measuredValue),
          unit: instrForm.unit
        });
        setMsg(`Network offline — queued instrument reading locally (${q.localId}) for automatic cloud sync.`);
      } else {
        setErr(ex.message);
      }
    }
  };

  const handleClassifyFault = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiRequest('/engineering/fault-families/classify', {
        method: 'POST',
        body: { dtcCode: dtcInput, symptomText: dtcInput, machineId: selectedMachineId || null }
      });
      setClassified(res);
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const filteredDocs = knowledgeDocs.filter((d) => {
    const matchType = !docTypeFilter || d.doc_type === docTypeFilter;
    const q = docSearch.trim().toLowerCase();
    const matchQ = !q || [d.title, d.doc_code, d.subsystem, d.manufacturer_name, d.model_name].some((v) => String(v || '').toLowerCase().includes(q));
    return matchType && matchQ;
  });

  const filteredCoverage = (coverageData?.matrix || []).filter((c) => !covStatusFilter || c.coverage_status === covStatusFilter);

  return (
    <div className="space-y-5 text-xs">
      {/* Machine selector + sub-tabs */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex-1 min-w-[240px]">
            <label className="gbs-label">Active Machine for Physical Tests, Instruments &amp; Wiring</label>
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
          <div className="flex flex-wrap gap-1.5">
            {SUB_TABS.map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-bold border transition ${
                    active ? 'bg-sky-500/20 border-sky-400 text-sky-200' : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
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

      {/* 1. Guided Physical Tests (REQ-081) */}
      {subTab === 'physical' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <form onSubmit={handleSubmitPhysicalTest} className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-white text-sm flex items-center gap-2"><Gauge className="w-4 h-4 text-sky-400" /> Guided Physical Test vs OEM Specification</h4>
            <div>
              <label className="gbs-label">OEM Physical Test Protocol</label>
              <select value={protocolId} onChange={(e) => setProtocolId(e.target.value)} className="gbs-input">
                {protocols.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.category}] {p.title} ({p.spec_min}–{p.spec_max} {p.unit})
                  </option>
                ))}
              </select>
            </div>
            {selectedProtocol && (
              <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-sky-300">{selectedProtocol.test_code}</span>
                  <span className="font-mono text-emerald-300">OEM Spec: {selectedProtocol.spec_min} – {selectedProtocol.spec_max} {selectedProtocol.unit}</span>
                </div>
                <ul className="list-disc pl-4 space-y-1 text-slate-300">
                  {(selectedProtocol.step_by_step_instructions || []).map((st, idx) => <li key={idx}>{st}</li>)}
                </ul>
                {selectedProtocol.linked_wiring_diagram_id && (
                  <Link
                    to={`/dashboard/knowledge/${selectedProtocol.linked_wiring_diagram_id}`}
                    state={{ from: currentUrl }}
                    className="inline-flex items-center gap-1 text-sky-300 hover:underline font-semibold"
                  >
                    Open Linked Wiring Diagram: {selectedProtocol.linked_wiring_diagram_title} <ArrowRight className="w-3 h-3" />
                  </Link>
                )}
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-2">
              <div>
                <label className="gbs-label">Measured Value ({selectedProtocol?.unit || 'unit'})</label>
                <input required type="number" step="0.01" value={measuredValue} onChange={(e) => setMeasuredValue(e.target.value)} className="gbs-input" />
              </div>
              <div>
                <label className="gbs-label">Technician Notes</label>
                <input value={techNotes} onChange={(e) => setTechNotes(e.target.value)} placeholder="e.g., Warm idle stabilized test" className="gbs-input" />
              </div>
            </div>
            <button type="submit" disabled={!selectedMachineId} className="gbs-btn-primary text-xs">Evaluate &amp; Record Physical Test</button>
          </form>

          <div className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-white text-sm">Recorded Physical Test Results ({testResults.length})</h4>
            {testResults.length === 0 ? (
              <EmptyState title="No records available" description="No physical tests recorded for this machine yet." />
            ) : (
              <div data-scroll-container="engineering-protocols-list" className="space-y-2 max-h-96 overflow-y-auto">
                {testResults.map((r) => (
                  <div key={r.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">{r.protocol_title}</div>
                      <div className="text-slate-400 font-mono">
                        Measured: <strong className="text-sky-300">{r.measured_value} {r.unit}</strong> (OEM {r.spec_min}–{r.spec_max} {r.unit})
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded h-fit font-mono font-bold ${r.verdict === 'PASS' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}`}>
                      {r.verdict}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Instrument Readings (REQ-082) */}
      {subTab === 'instruments' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <form onSubmit={handleSubmitInstrument} className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-white text-sm flex items-center gap-2"><Activity className="w-4 h-4 text-sky-400" /> Record Testing Instrument Reading (Manual or Bridge)</h4>
            <div className="grid sm:grid-cols-2 gap-2">
              <div>
                <label className="gbs-label">Instrument Type</label>
                <select value={instrForm.instrumentType} onChange={(e) => setInstrForm((p) => ({ ...p, instrumentType: e.target.value }))} className="gbs-input">
                  <option value="MULTIMETER">Digital Multimeter</option>
                  <option value="PRESSURE_GAUGE">Hydraulic / Fuel / Air Pressure Gauge</option>
                  <option value="OSCILLOSCOPE">Oscilloscope Waveform Analyzer</option>
                  <option value="THERMAL_CAMERA">Thermal Imaging Camera</option>
                  <option value="CLAMP_METER">Current Clamp Meter</option>
                  <option value="VACUUM_GAUGE">Vacuum / Boost Gauge</option>
                </select>
              </div>
              <div>
                <label className="gbs-label">Capture Mode</label>
                <select value={instrForm.captureMode} onChange={(e) => setInstrForm((p) => ({ ...p, captureMode: e.target.value }))} className="gbs-input">
                  <option value="MANUAL_ENTRY">Manual Bench Entry</option>
                  <option value="HARDWARE_BRIDGE">Hardware Bridge Telemetry</option>
                </select>
              </div>
            </div>
            <div className="grid sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2">
                <label className="gbs-label">Parameter Name</label>
                <input required value={instrForm.parameterName} onChange={(e) => setInstrForm((p) => ({ ...p, parameterName: e.target.value }))} className="gbs-input" />
              </div>
              <div>
                <label className="gbs-label">Unit</label>
                <input required value={instrForm.unit} onChange={(e) => setInstrForm((p) => ({ ...p, unit: e.target.value }))} className="gbs-input" />
              </div>
            </div>
            <div className="grid sm:grid-cols-3 gap-2">
              <div><label className="gbs-label">Measured Value</label><input required type="number" step="0.01" value={instrForm.measuredValue} onChange={(e) => setInstrForm((p) => ({ ...p, measuredValue: e.target.value }))} className="gbs-input" /></div>
              <div><label className="gbs-label">OEM Min</label><input type="number" step="0.01" value={instrForm.specMin} onChange={(e) => setInstrForm((p) => ({ ...p, specMin: e.target.value }))} className="gbs-input" /></div>
              <div><label className="gbs-label">OEM Max</label><input type="number" step="0.01" value={instrForm.specMax} onChange={(e) => setInstrForm((p) => ({ ...p, specMax: e.target.value }))} className="gbs-input" /></div>
            </div>
            <div className="grid sm:grid-cols-2 gap-2">
              <div><label className="gbs-label">Probe / Test Location</label><input value={instrForm.probeLocation} onChange={(e) => setInstrForm((p) => ({ ...p, probeLocation: e.target.value }))} className="gbs-input" /></div>
              <div>
                <label className="gbs-label">Link Wiring Diagram (Optional)</label>
                <select value={instrForm.wiringDiagramId} onChange={(e) => setInstrForm((p) => ({ ...p, wiringDiagramId: e.target.value }))} className="gbs-input">
                  <option value="">None</option>
                  {knowledgeDocs.filter((d) => ['WIRING_DIAGRAM', 'HYDRAULIC_SCHEMATIC'].includes(d.doc_type)).map((d) => (
                    <option key={d.id} value={d.id}>{d.doc_code} — {d.title}</option>
                  ))}
                </select>
              </div>
            </div>
            <button type="submit" disabled={!selectedMachineId} className="gbs-btn-primary text-xs">Save Instrument Reading</button>
          </form>

          <div className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-white text-sm">Recorded Instrument Readings ({instrumentReadings.length})</h4>
            {instrumentReadings.length === 0 ? (
              <EmptyState title="No records available" description="No multimeter, pressure gauge, oscilloscope, or thermal camera readings logged yet." />
            ) : (
              <div data-scroll-container="engineering-protocols-list" className="space-y-2 max-h-96 overflow-y-auto">
                {instrumentReadings.map((ir) => (
                  <div key={ir.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-bold text-white">[{ir.instrument_type}] {ir.parameter_name}</span>
                      <span className={`px-2 py-0.5 rounded font-mono ${ir.within_spec === false ? 'bg-red-500/20 text-red-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                        {ir.measured_value} {ir.unit}
                      </span>
                    </div>
                    <div className="text-slate-400 font-mono">
                      Mode: {ir.capture_mode} • Probe: {ir.probe_location || '—'}
                    </div>
                    {ir.wiring_diagram_id && (
                      <Link to={`/dashboard/knowledge/${ir.wiring_diagram_id}`} state={{ from: currentUrl }} className="text-sky-300 hover:underline inline-flex items-center gap-1">
                        Wiring Ref: {ir.wiring_doc_code} <ArrowRight className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. Expanded Fault Families & Wiring Diagnostics (REQ-084, REQ-086) */}
      {subTab === 'families' && (
        <div className="space-y-5">
          <form onSubmit={handleClassifyFault} className="gbs-panel p-4 flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[220px]">
              <label className="gbs-label">Classify DTC or Symptom (DPF/EGR/SCR, ABS/Air Brake, Turbo/Compression, Clutch/Solenoid, CAN)</label>
              <input value={dtcInput} onChange={(e) => setDtcInput(e.target.value)} placeholder="e.g., P2002, C0035, P0299, P0750, U0073..." className="gbs-input" />
            </div>
            <button type="submit" className="gbs-btn-primary text-xs">Classify &amp; Link Wiring Diagrams</button>
          </form>

          {classified && classified.faultFamily && (
            <div className="gbs-panel p-4 border-sky-500/40 space-y-3">
              <div className="font-bold text-sky-300 text-sm">{classified.faultFamily.title} ({classified.faultFamily.family_category})</div>
              <p className="text-slate-200">{classified.faultFamily.repair_advisory}</p>
              <div className="flex flex-wrap gap-2">
                {(classified.linkedWiringDocuments || []).map((wd) => (
                  <Link key={wd.id} to={`/dashboard/knowledge/${wd.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                    <Cable className="w-3.5 h-3.5 text-sky-400" /> {wd.doc_code}: {wd.title} <ArrowRight className="w-3 h-3" />
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            {faultFamilies.map((ff) => (
              <div key={ff.id} className="gbs-panel p-4 space-y-2">
                <div className="font-bold text-white">{ff.title}</div>
                <div className="font-mono text-[11px] text-sky-300">DTC Prefixes: {(ff.dtc_pattern_prefixes || []).join(', ')}</div>
                <p className="text-slate-300">{ff.repair_advisory}</p>
                <div className="text-[11px] text-slate-400">
                  Required Tests: <span className="font-mono text-amber-300">{(ff.required_physical_tests || []).join(', ')}</span>
                </div>
              </div>
            ))}
          </div>

          {wiringData && (
            <div className="gbs-panel p-4 space-y-3">
              <h4 className="font-bold text-white text-sm flex items-center gap-2"><Cable className="w-4 h-4 text-sky-400" /> Linked Model Wiring Diagrams ({(wiringData.wiringDiagrams || []).length})</h4>
              {wiringData.disclosure && <div className="text-amber-300 text-[11px]">{wiringData.disclosure}</div>}
              <div className="grid md:grid-cols-2 gap-3">
                {(wiringData.wiringDiagrams || []).map((wd) => (
                  <div key={wd.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">{wd.title}</div>
                      <div className="font-mono text-slate-400">{wd.doc_code} • {wd.revision} • {wd.subsystem}</div>
                    </div>
                    <Link to={`/dashboard/knowledge/${wd.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px] shrink-0">
                      Open <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Technical Knowledge Centre (REQ-085) */}
      {subTab === 'knowledge' && (
        <div className="gbs-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-white text-sm flex items-center gap-2"><BookOpen className="w-4 h-4 text-sky-400" /> Technical Knowledge Centre ({filteredDocs.length} versioned documents)</h4>
            <div className="flex flex-wrap gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input value={docSearch} onChange={(e) => setDocSearch(e.target.value)} placeholder="Search manual, model, subsystem..." className="gbs-input pl-8 py-1.5 text-xs w-56" />
              </div>
              <select value={docTypeFilter} onChange={(e) => setDocTypeFilter(e.target.value)} className="gbs-input py-1.5 text-xs w-44">
                <option value="">All Document Types</option>
                <option value="SERVICE_MANUAL">Service Manuals</option>
                <option value="WIRING_DIAGRAM">Wiring Diagrams</option>
                <option value="TROUBLESHOOTING_PROCEDURE">Troubleshooting Procedures</option>
                <option value="HYDRAULIC_SCHEMATIC">Hydraulic Schematics</option>
              </select>
            </div>
          </div>

          {filteredDocs.length === 0 ? (
            <EmptyState title="No documents matched" description="Try clearing the search filter to browse all versioned manuals and wiring diagrams." />
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {filteredDocs.map((d) => (
                <div key={d.id} className="p-3.5 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-col justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sky-300 font-bold">{d.doc_code} ({d.revision})</span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">{d.doc_type}</span>
                    </div>
                    <div className="font-bold text-white">{d.title}</div>
                    <p className="text-slate-400 line-clamp-2">{d.summary}</p>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-800/70">
                    <span className="text-slate-400">{d.manufacturer_name || 'Universal'} · {d.generation_code || 'All'}</span>
                    <Link to={`/dashboard/knowledge/${d.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                      Open Document <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. Manufacturer & Model Coverage Matrix (REQ-090) */}
      {subTab === 'coverage' && (
        <div className="gbs-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-white text-sm flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-400" /> Manufacturer &amp; Model Coverage Matrix (Truthful Tested / Untested Status)</h4>
              <p className="text-slate-400 mt-0.5">
                Verified: <strong className="text-emerald-300">{coverageData?.summary?.testedVerified ?? 0}</strong> • Partially Tested: <strong className="text-amber-300">{coverageData?.summary?.partiallyTested ?? 0}</strong> • Untested / Planned: <strong className="text-slate-300">{coverageData?.summary?.untestedPlanned ?? 0}</strong>
              </p>
            </div>
            <select value={covStatusFilter} onChange={(e) => setCovStatusFilter(e.target.value)} className="gbs-input py-1.5 text-xs w-44">
              <option value="">All Coverage Statuses</option>
              <option value="TESTED_VERIFIED">TESTED_VERIFIED</option>
              <option value="PARTIALLY_TESTED">PARTIALLY_TESTED</option>
              <option value="UNTESTED_PLANNED">UNTESTED_PLANNED</option>
            </select>
          </div>

          <div data-scroll-container="engineering-oem-matrix-table" className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                  <th className="py-2 pr-3">Manufacturer</th>
                  <th className="py-2 pr-3">Models &amp; Years</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Protocols</th>
                  <th className="py-2">Truthful Limitations</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredCoverage.map((row) => (
                  <tr key={row.id} className="align-top text-slate-200">
                    <td className="py-2.5 pr-3 font-bold text-white">{row.manufacturer_name}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-sky-300">{row.model_name}</div>
                      <div className="text-slate-400">{row.model_year_range} • {row.vehicle_class}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                        row.coverage_status === 'TESTED_VERIFIED'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : row.coverage_status === 'PARTIALLY_TESTED'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-700 text-slate-300'
                      }`}>
                        {row.coverage_status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-300">{(row.supported_protocols || []).join(', ')}</td>
                    <td className="py-2.5 text-slate-400">{row.known_limitations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
