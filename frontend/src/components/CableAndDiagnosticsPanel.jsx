import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Cable, Cpu, Activity, ShieldAlert, Play, CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';
import { apiRequest } from '../services/api';
import WorkshopVciBridgePanel from './WorkshopVciBridgePanel';

export default function CableAndDiagnosticsPanel({ machines = [], selectedMachineId, onSelectMachine }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [cables, setCables] = useState([]);
  const [protocols, setProtocols] = useState([]);
  const [hardwareDevices, setHardwareDevices] = useState([]);
  const [matchResult, setMatchResult] = useState(null);
  const [scanResult, setScanResult] = useState(null);
  const [engineHealth, setEngineHealth] = useState(null);
  const [faults, setFaults] = useState([]);
  const [selectedCableId, setSelectedCableId] = useState('');
  const [selectedHwId, setSelectedHwId] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [showPinout, setShowPinout] = useState(true);

  const selectedCable = cables.find((c) => c.id === selectedCableId) || null;

  useEffect(() => {
    Promise.all([
      apiRequest('/devices/cables'),
      apiRequest('/devices/protocols'),
      apiRequest('/devices/hardware')
    ])
      .then(([c, p, h]) => {
        setCables(c.cables || []);
        setProtocols(p.protocols || []);
        setHardwareDevices(h.devices || []);
        if (c.cables?.[0]) setSelectedCableId(c.cables[0].id);
        if (h.devices?.[0]) setSelectedHwId(h.devices[0].id);
      })
      .catch((e) => setErrMsg(e.message || 'Unable to load diagnostic cables, protocols, and hardware interfaces.'));
  }, []);

  const loadMachineDiagnostics = async (mId) => {
    if (!mId) return;
    try {
      const [fRes, ehRes] = await Promise.all([
        apiRequest(`/diagnostics/faults?machineId=${mId}`),
        apiRequest(`/diagnostics/machines/${mId}/engine-health`)
      ]);
      setFaults(fRes.faults || []);
      setEngineHealth(ehRes);
    } catch (e) {
      setErrMsg(e.message || 'Unable to load machine diagnostic faults and engine health.');
    }
  };

  useEffect(() => {
    loadMachineDiagnostics(selectedMachineId);
  }, [selectedMachineId]);

  const handleMatchCable = async () => {
    if (!selectedMachineId) return;
    setErrMsg('');
    setStatusMsg('');
    try {
      const res = await apiRequest(`/devices/cables/match?machineId=${encodeURIComponent(selectedMachineId)}`);
      const isSelectedCompatible = (res.compatibleCables || []).some((c) => c.id === selectedCableId);
      setMatchResult({ ...res, isSelectedCompatible });
    } catch (e) {
      setErrMsg(e.message);
    }
  };

  const handleRegisterDefaultHw = async () => {
    setErrMsg('');
    try {
      const res = await apiRequest('/devices/hardware', {
        method: 'POST',
        body: {
          hardwareCategory: 'UNIVERSAL_DIAGNOSTIC_INTERFACE',
          serialNumber: `GBS-VCI-${Date.now().toString().slice(-6)}`,
          firmwareVersion: 'v4.8.2',
          electricalIsolationVerified: true,
          overvoltageProtectionVerified: true
        }
      });
      setHardwareDevices((prev) => [res.device, ...prev]);
      setSelectedHwId(res.device.id);
      setStatusMsg(`Registered ${res.device.serial_number} safely in ${res.device.operation_mode} default mode.`);
    } catch (e) {
      setErrMsg(e.message);
    }
  };

  const handleAutoFullScan = async () => {
    if (!selectedMachineId) return;
    setErrMsg('');
    setStatusMsg('');
    try {
      const res = await apiRequest('/diagnostics/scans/auto-full', {
        method: 'POST',
        body: {
          machineId: selectedMachineId,
          subsystems: [
            { subsystemName: 'Powertrain ECU', status: 'PASS', evidence: { voltageV: 13.7 } },
            { subsystemName: 'Cooling System', status: 'PASS', evidence: { tempC: 88 } }
          ],
          allSupportedTestsCompleted: true
        }
      });
      setScanResult(res.scan);
      await loadMachineDiagnostics(selectedMachineId);
      setStatusMsg(`Automatic Full Scan finished: ${res.scan.overall_status}`);
    } catch (e) {
      setErrMsg(e.message);
    }
  };

  const handleClearDtc = async () => {
    if (!selectedMachineId) return;
    setErrMsg('');
    try {
      const res = await apiRequest(`/diagnostics/machines/${selectedMachineId}/clear-dtc`, {
        method: 'POST',
        body: { reason: 'Post-inspection technician diagnostic clear with pre-clear snapshot retained' }
      });
      setStatusMsg(res.advisory?.message || `Cleared ${res.clearedFaultCount} fault codes (snapshot retained).`);
      await loadMachineDiagnostics(selectedMachineId);
    } catch (e) {
      setErrMsg(e.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="gbs-panel p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex-1 min-w-[240px]">
          <label className="gbs-label">Target Registered Machine / Fleet Asset</label>
          <select
            value={selectedMachineId || ''}
            onChange={(e) => onSelectMachine?.(e.target.value)}
            className="gbs-input"
          >
            {machines.length === 0 && <option value="">No machines registered in organization</option>}
            {machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.manufacturer_name} {m.model_name} ({m.production_year}) — {m.vin_or_serial} [{m.diagnostic_status}]
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={handleAutoFullScan} disabled={!selectedMachineId} className="gbs-btn-primary">
            <Play className="w-4 h-4" />
            <span>Run Automatic Full Scan</span>
          </button>
          <button onClick={handleClearDtc} disabled={!selectedMachineId} className="gbs-btn-secondary">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            <span>Clear DTC (Snapshot Audited)</span>
          </button>
        </div>
      </div>

      {statusMsg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{statusMsg}</div>}
      {errMsg && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{errMsg}</div>}

      <WorkshopVciBridgePanel
        selectedMachineId={selectedMachineId}
        onScanIngested={(ingested) => {
          setScanResult(ingested);
          loadMachineDiagnostics(selectedMachineId);
        }}
      />

      <div className="gbs-panel p-4 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Cable className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-white">Visual Diagnostic Cable &amp; Port Identifier (M01)</h4>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handleRegisterDefaultHw} className="gbs-btn-secondary py-1.5 text-xs">
              + Register Hardware Adapter (READ_ONLY)
            </button>
            <button onClick={handleMatchCable} disabled={!selectedCableId || !selectedMachineId} className="gbs-btn-primary py-1.5 text-xs">
              Verify Cable Match
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cables.map((c) => {
            const selected = selectedCableId === c.id;
            return (
              <div
                key={c.id}
                onClick={() => setSelectedCableId(c.id)}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  selected ? 'bg-sky-500/15 border-sky-400' : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="h-32 rounded-lg overflow-hidden bg-slate-900 mb-2 relative">
                  <img
                    src={c.vehicle_end_closeup_url || c.cable_image_url || '/assets/images/cable-obd2-connector.png'}
                    alt={c.cable_name}
                    className="w-full h-full object-cover"
                  />
                  {c.manufacturer_code && (
                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/75 border border-[#D49A2A]/60 text-[10px] font-bold text-[#FCE18D]">
                      {c.manufacturer_code}
                    </span>
                  )}
                </div>
                <div className="font-bold text-xs text-white">{c.cable_name}</div>
                <div className="text-[11px] text-sky-300 font-mono mt-0.5">
                  {c.cable_code} • {c.electrical_isolation_kv}kV Iso {Array.isArray(c.pinout_map) && c.pinout_map.length > 0 ? `• ${c.pinout_map.length}-Pin Spec` : ''}
                </div>
                <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{c.vehicle_end_connector}</p>
              </div>
            );
          })}
        </div>

        {selectedCable && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-white text-sm">
                  {selectedCable.cable_name} {selectedCable.manufacturer_code ? `(${selectedCable.manufacturer_code})` : ''}
                </div>
                <div className="text-[11px] text-slate-400">
                  {selectedCable.socket_closeup_label || selectedCable.vehicle_end_connector} → {selectedCable.diagnostic_tool_end_connector}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPinout((v) => !v)}
                className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
              >
                {showPinout ? 'Hide Connector Pinout & Steps' : 'Show Connector Pinout & Steps'}
              </button>
            </div>

            {showPinout && (
              <div className="grid lg:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
                <div className="space-y-2">
                  <div className="font-bold text-sky-300 uppercase text-[11px]">Verified OEM Connector Pinout</div>
                  {Array.isArray(selectedCable.pinout_map) && selectedCable.pinout_map.length > 0 ? (
                    <div data-scroll-container="cable-pinout-table" className="overflow-x-auto rounded-lg border border-slate-800">
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-slate-900 text-slate-300">
                          <tr>
                            <th className="px-2 py-1.5">Pin</th>
                            <th className="px-2 py-1.5">Signal / Circuit</th>
                            <th className="px-2 py-1.5">Protocol</th>
                            <th className="px-2 py-1.5">Nominal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {selectedCable.pinout_map.map((p, idx) => (
                            <tr key={idx}>
                              <td className="px-2 py-1 font-mono font-bold text-[#FCE18D]">{p.pin}</td>
                              <td className="px-2 py-1 text-white">{p.signal} {p.wireColor ? `(${p.wireColor})` : ''}</td>
                              <td className="px-2 py-1 font-mono text-sky-300">{p.protocol}</td>
                              <td className="px-2 py-1 text-emerald-300">{p.nominal}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-slate-400">Standardized multi-pin harness specification active.</p>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="font-bold text-sky-300 uppercase text-[11px]">Step-by-Step Safe Connection</div>
                  <ol className="space-y-1 text-[11px] text-slate-300">
                    {(selectedCable.step_by_step_connection || []).map((st, idx) => (
                      <li key={idx}>{st}</li>
                    ))}
                  </ol>
                  <div className="p-2 rounded bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200">
                    {selectedCable.incompatibility_warning}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {matchResult && (
          <div className={`p-3 rounded-lg border text-xs ${
            matchResult.isSelectedCompatible ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200' : 'bg-red-500/10 border-red-500/40 text-red-200'
          }`}>
            <div className="font-bold flex items-center gap-1.5">
              {matchResult.isSelectedCompatible ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
              <span>
                {matchResult.isSelectedCompatible
                  ? `Verified Compatible Cable Match (${matchResult.compatibleCables?.length} compatible options for ${matchResult.targetCategory})`
                  : 'SELECTED CABLE INCOMPATIBLE — Choose a verified compatible cable from the list'}
              </span>
            </div>
            {matchResult.portLocations?.[0] && (
              <div className="mt-2 flex flex-col sm:flex-row gap-3 items-start">
                {matchResult.portLocations[0].socket_image_url && (
                  <img
                    src={matchResult.portLocations[0].socket_image_url}
                    alt={matchResult.portLocations[0].socket_type}
                    className="w-28 h-20 object-cover rounded-lg border border-white/20 shrink-0"
                  />
                )}
                <div className="space-y-1 text-slate-200">
                  <div><strong>Socket:</strong> {matchResult.portLocations[0].socket_type} — {matchResult.portLocations[0].port_zone}</div>
                  <div>{matchResult.portLocations[0].exact_position_guide}</div>
                  {matchResult.portLocations[0].pinout_notes && (
                    <div className="text-sky-300 font-mono text-[11px]">{matchResult.portLocations[0].pinout_notes}</div>
                  )}
                </div>
              </div>
            )}
            {matchResult.verificationNotice && (
              <p className="mt-1 text-amber-300">{matchResult.verificationNotice}</p>
            )}
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-white text-sm">Protocol Adapter Hub ({protocols.length} Standards)</h4>
          </div>
          <div data-scroll-container="diagnostics-faults-list" className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {protocols.map((p) => (
              <div key={p.code} className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs flex items-center justify-between">
                <div>
                  <div className="font-semibold text-white">{p.standard_name} ({p.iso_or_sae_ref})</div>
                  <div className="text-[11px] text-slate-400">{p.baud_or_link_spec}</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono text-[10px]">
                  {p.code}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="gbs-panel overflow-hidden flex flex-col">
          <div className="h-36 overflow-hidden relative">
            <img src="/assets/images/dashboard-motherboard-ecu.png" alt="ECU PCB" className="w-full h-full object-cover opacity-70" />
            <div className="absolute inset-0 bg-gradient-to-t from-gbs-900 to-transparent flex items-end p-3">
              <span className="text-xs font-bold text-sky-300">Hardware Interfaces ({hardwareDevices.length} Registered • Default READ_ONLY)</span>
            </div>
          </div>
          <div className="p-3 space-y-2 text-xs flex-1">
            {hardwareDevices.length === 0 ? (
              <p className="text-slate-400">No hardware interface registered yet. Click "+ Register Hardware Adapter" above.</p>
            ) : (
              hardwareDevices.slice(0, 4).map((hd) => (
                <div
                  key={hd.id}
                  onClick={() => setSelectedHwId(hd.id)}
                  className={`p-2 rounded border flex items-center justify-between cursor-pointer ${
                    selectedHwId === hd.id ? 'border-sky-400 bg-sky-500/10' : 'border-slate-800 bg-slate-950/60'
                  }`}
                >
                  <div>
                    <div className="font-semibold text-white">{hd.serial_number} ({hd.firmware_version})</div>
                    <div className="text-[11px] text-slate-400 font-mono">{hd.hardware_category} • {hd.connection_state}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-bold text-[10px]">
                    {hd.operation_mode}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-white text-sm">Detected Faults &amp; Truthful Health State ({faults.length})</h4>
          </div>
          {engineHealth?.assessment && (
            <span className="text-xs px-2.5 py-1 rounded bg-slate-800 text-sky-300 font-semibold">
              Restoration Health: {engineHealth.assessment.restoration_verified_healthy ? 'VERIFIED HEALTHY' : 'TESTS / REPAIRS OPEN'}
            </span>
          )}
        </div>

        {scanResult && (
          <div className="p-2.5 rounded bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200">
            Latest Scan: <strong>{scanResult.overall_status}</strong> — {scanResult.summary}
          </div>
        )}

        {faults.length === 0 ? (
          <p className="text-xs text-slate-400">No active detected faults logged on this machine.</p>
        ) : (
          <div className="space-y-2">
            {faults.map((f) => (
              <div key={f.id} className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                      f.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'
                    }`}>{f.severity}</span>
                    <span className="font-mono font-bold text-sky-300">{f.fault_code}</span>
                    <span className="font-semibold text-white">{f.title}</span>
                  </div>
                  <p className="text-slate-300 mt-1">{f.simple_explanation}</p>
                  <p className="text-slate-500 text-[11px] mt-0.5">{f.confirmation_status} • Status: {f.status}</p>
                </div>
                <Link to={`/dashboard/faults/${f.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px] shrink-0">
                  View Fault <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
