import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Cable, Cpu, Activity, ShieldAlert, Play, CheckCircle2, AlertTriangle,
  ArrowRight, PlugZap, Unplug, Search, Wrench, Bell
} from 'lucide-react';
import { apiRequest } from '../services/api';
import WorkshopVciBridgePanel from './WorkshopVciBridgePanel';

const HEAVY_CATEGORIES = new Set([
  'HEAVY_EQUIPMENT', 'TRUCK', 'BUS', 'INDUSTRIAL', 'MINING', 'AGRICULTURE', 'CONSTRUCTION', 'EARTHMOVING'
]);

const SUBSYSTEM_TEMPLATES = {
  HEAVY: [
    { subsystemName: 'Engine & ECM (Diesel/J1939)', status: 'PASS', notes: '' },
    { subsystemName: 'Main Hydraulic Pump & Circuits', status: 'PASS', notes: '' },
    { subsystemName: 'Engine Cooling & Radiator Core', status: 'PASS', notes: '' },
    { subsystemName: 'Common-Rail Fuel Injection', status: 'PASS', notes: '' },
    { subsystemName: 'Aftertreatment (DPF / SCR / DEF)', status: 'PASS', notes: '' },
    { subsystemName: '24V Electrical & J1939 CAN Bus', status: 'PASS', notes: '' },
    { subsystemName: 'Transmission / Travel / Swing Drive', status: 'PASS', notes: '' }
  ],
  LIGHT: [
    { subsystemName: 'Powertrain / Engine ECU', status: 'PASS', notes: '' },
    { subsystemName: 'Engine Cooling System', status: 'PASS', notes: '' },
    { subsystemName: 'Fuel & Air Metering', status: 'PASS', notes: '' },
    { subsystemName: 'Ignition / Combustion & Emissions', status: 'PASS', notes: '' },
    { subsystemName: '12V Electrical & Charging', status: 'PASS', notes: '' },
    { subsystemName: 'Transmission Control (TCM)', status: 'PASS', notes: '' },
    { subsystemName: 'Braking / ABS & Sensors', status: 'PASS', notes: '' }
  ]
};

export default function CableAndDiagnosticsPanel({ machines = [], selectedMachineId, onSelectMachine }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const selectedMachine = machines.find((m) => m.id === selectedMachineId) || null;
  const isHeavyMachine = HEAVY_CATEGORIES.has(String(selectedMachine?.machine_category || '').toUpperCase());

  const [cables, setCables] = useState([]);
  const [protocols, setProtocols] = useState([]);
  const [hardwareDevices, setHardwareDevices] = useState([]);
  const [connections, setConnections] = useState([]);
  const [matchResult, setMatchResult] = useState(null);
  const [scanResult, setScanResult] = useState(null);
  const [scanFixGuides, setScanFixGuides] = useState([]);
  const [engineHealth, setEngineHealth] = useState(null);
  const [faults, setFaults] = useState([]);
  const [warnings, setWarnings] = useState([]);

  const [selectedCableId, setSelectedCableId] = useState('');
  const [selectedProtocolCode, setSelectedProtocolCode] = useState('OBD_II_EOBD');
  const [selectedHwId, setSelectedHwId] = useState('');
  const [activeConnection, setActiveConnection] = useState(null);
  const [busVoltageInput, setBusVoltageInput] = useState('13.6');

  // Interactive Thorough Scan Builder State
  const [scanSubsystems, setScanSubsystems] = useState(SUBSYSTEM_TEMPLATES.LIGHT);
  const [dtcCodesInput, setDtcCodesInput] = useState('');
  const [coolantTempInput, setCoolantTempInput] = useState('');
  const [oilPressureInput, setOilPressureInput] = useState('');
  const [hydraulicBarInput, setHydraulicBarInput] = useState('');
  const [scanSummaryNotes, setScanSummaryNotes] = useState('');
  const [scanning, setScanning] = useState(false);

  // Instant Intelligent DTC / J1939 Lookup
  const [lookupCode, setLookupCode] = useState('');
  const [lookupResult, setLookupResult] = useState(null);

  const [statusMsg, setStatusMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [recommendedCablesOnErr, setRecommendedCablesOnErr] = useState([]);
  const [showPinout, setShowPinout] = useState(true);

  const selectedCable = cables.find((c) => c.id === selectedCableId) || null;

  useEffect(() => {
    setScanSubsystems(isHeavyMachine ? SUBSYSTEM_TEMPLATES.HEAVY : SUBSYSTEM_TEMPLATES.LIGHT);
    setSelectedProtocolCode(isHeavyMachine ? 'SAE_J1939' : 'OBD_II_EOBD');
    setBusVoltageInput(isHeavyMachine ? '27.4' : '13.6');
  }, [selectedMachineId, isHeavyMachine]);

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
      const [fRes, ehRes, wRes, connRes] = await Promise.all([
        apiRequest(`/diagnostics/faults?machineId=${mId}`),
        apiRequest(`/diagnostics/machines/${mId}/engine-health`),
        apiRequest(`/diagnostics/warnings?machineId=${mId}`),
        apiRequest(`/devices/connections?machineId=${mId}`)
      ]);
      setFaults(fRes.faults || []);
      setEngineHealth(ehRes);
      setWarnings((wRes.warnings || []).filter((w) => !w.acknowledged));
      const conns = connRes.connections || [];
      setConnections(conns);
      const openConn = conns.find((c) => ['CONNECTED_READ_ONLY', 'AWAITING_HARDWARE_INTERFACE'].includes(c.connection_status));
      setActiveConnection(openConn || null);
    } catch (e) {
      setErrMsg(e.message || 'Unable to load machine diagnostic faults, warnings, and engine health.');
    }
  };

  useEffect(() => {
    loadMachineDiagnostics(selectedMachineId);
    setMatchResult(null);
    setScanResult(null);
    setScanFixGuides([]);
    setRecommendedCablesOnErr([]);
  }, [selectedMachineId]);

  const handleMatchCable = async () => {
    if (!selectedMachineId) return;
    setErrMsg('');
    setStatusMsg('');
    setRecommendedCablesOnErr([]);
    try {
      const res = await apiRequest(`/devices/cables/match?machineId=${encodeURIComponent(selectedMachineId)}`);
      const isSelectedCompatible = (res.compatibleCables || []).some((c) => c.id === selectedCableId);
      setMatchResult({ ...res, isSelectedCompatible });
      if (!isSelectedCompatible && res.compatibleCables?.[0]) {
        setStatusMsg(`Recommended compatible cable auto-highlighted: ${res.compatibleCables[0].cable_name}`);
      }
    } catch (e) {
      setErrMsg(e.message);
    }
  };

  const handleConnectChannel = async () => {
    if (!selectedMachineId || !selectedCableId) {
      setErrMsg('Select a registered machine and a diagnostic cable first.');
      return;
    }
    setErrMsg('');
    setStatusMsg('');
    setRecommendedCablesOnErr([]);
    try {
      const res = await apiRequest('/devices/connections/connect', {
        method: 'POST',
        body: {
          machineId: selectedMachineId,
          cableId: selectedCableId,
          hardwareDeviceId: selectedHwId || undefined,
          protocolCode: selectedProtocolCode,
          handshakeFrame: busVoltageInput ? { busDetected: true, busVoltageV: Number(busVoltageInput) } : undefined
        }
      });
      setActiveConnection(res.connection);
      setStatusMsg(
        `Channel Verified (${res.connection.connection_status}) via ${selectedProtocolCode}: ${res.connection.feedback_message}`
      );
      await loadMachineDiagnostics(selectedMachineId);
    } catch (e) {
      setErrMsg(e.message || 'Channel verification failed.');
      if (Array.isArray(e.details?.recommendedCables)) {
        setRecommendedCablesOnErr(e.details.recommendedCables);
      }
    }
  };

  const handleDisconnectChannel = async () => {
    if (!activeConnection?.id) return;
    setErrMsg('');
    setStatusMsg('');
    try {
      await apiRequest(`/devices/connections/${activeConnection.id}/disconnect`, { method: 'POST' });
      setActiveConnection(null);
      setStatusMsg('Diagnostic channel session disconnected cleanly.');
      await loadMachineDiagnostics(selectedMachineId);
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

  const handleRunThoroughScan = async () => {
    if (!selectedMachineId) return;
    setScanning(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      // 1. Parse any entered ECU / J1939 / OEM fault codes and enrich them intelligently
      const rawCodes = dtcCodesInput
        .split(/[\s,;]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => c.length >= 2);

      const detectedFaults = [];
      for (const code of Array.from(new Set(rawCodes))) {
        const lookup = await apiRequest('/diagnostics/dtc-lookup', {
          method: 'POST',
          body: { faultCode: code, machineId: selectedMachineId }
        });
        const g = lookup.guide;
        detectedFaults.push({
          faultCode: g.dtcCode,
          subsystem: g.subsystemName,
          title: g.title,
          simpleExplanation: `${g.title}. Next step: ${g.recommendedCheck}`,
          technicalExplanation: `${g.dtcCode} (${g.protocolFamily}) via ${selectedProtocolCode}: ${g.recommendedCheck}`,
          confirmationStatus: g.classification,
          severity: g.severity,
          evidenceSummary: {
            channelProtocol: selectedProtocolCode,
            connectionId: activeConnection?.id || null,
            rootCauses: g.rootCauses,
            fixSteps: g.fixSteps,
            tools: g.tools
          }
        });
      }

      // 2. Build real subsystem results incorporating observed notes & matched faults
      const finalSubsystems = scanSubsystems.map((sub) => {
        const hasMatchingFault = detectedFaults.some((df) =>
          sub.subsystemName.toLowerCase().includes(df.subsystem.toLowerCase().split(' ')[0]) ||
          df.subsystem.toLowerCase().includes(sub.subsystemName.toLowerCase().split(' ')[0])
        );
        return {
          subsystemName: sub.subsystemName,
          status: hasMatchingFault ? 'FAULT_DETECTED' : sub.status,
          evidence: {
            protocol: selectedProtocolCode,
            busVoltageV: busVoltageInput ? Number(busVoltageInput) : null,
            notes: sub.notes || undefined
          }
        };
      });

      // 3. Ingest any entered live sensor values first so Cross-Sensor Engine evaluates them
      const sensorBatch = [];
      if (coolantTempInput !== '') {
        sensorBatch.push({
          sensorName: 'Engine Coolant Temperature (ECT)',
          sensorCategory: 'TEMPERATURE',
          measuredValue: Number(coolantTempInput),
          unit: '°C',
          specMin: 70,
          specMax: 102
        });
      }
      if (oilPressureInput !== '') {
        sensorBatch.push({
          sensorName: 'Engine Oil Gallery Pressure',
          sensorCategory: 'OIL_PRESSURE',
          measuredValue: Number(oilPressureInput),
          unit: 'bar',
          specMin: 1.5,
          specMax: 6.5
        });
      }
      if (hydraulicBarInput !== '') {
        sensorBatch.push({
          sensorName: 'Main Hydraulic Pump Pressure',
          sensorCategory: 'HYDRAULIC_PRESSURE',
          measuredValue: Number(hydraulicBarInput),
          unit: 'bar',
          specMin: 220,
          specMax: 360
        });
      }
      if (busVoltageInput !== '') {
        sensorBatch.push({
          sensorName: isHeavyMachine ? '24V Heavy-Duty Bus Voltage' : '12V Battery/Alternator Bus Voltage',
          sensorCategory: 'VOLTAGE',
          measuredValue: Number(busVoltageInput),
          unit: 'V',
          specMin: isHeavyMachine ? 23.0 : 11.8,
          specMax: isHeavyMachine ? 29.5 : 15.0
        });
      }

      let sensorWarningsCount = 0;
      if (sensorBatch.length > 0) {
        const sRes = await apiRequest(`/diagnostics/machines/${selectedMachineId}/sensors/readings`, {
          method: 'POST',
          body: { readings: sensorBatch }
        });
        sensorWarningsCount = sRes.warnings?.length || 0;
      }

      // 4. Run authoritative Automatic Full-System Scan over the verified channel
      const res = await apiRequest('/diagnostics/scans/auto-full', {
        method: 'POST',
        body: {
          machineId: selectedMachineId,
          connectionId: activeConnection?.id || undefined,
          scanType: isHeavyMachine ? 'HEAVY_DUTY_EXCAVATOR' : 'AUTOMATIC_FULL_SCAN',
          subsystems: finalSubsystems,
          detectedFaults,
          summary: scanSummaryNotes.trim() || undefined
        }
      });

      setScanResult(res.scan);
      setScanFixGuides(res.intelligentFixGuides || []);
      setDtcCodesInput('');
      setScanSummaryNotes('');
      await loadMachineDiagnostics(selectedMachineId);
      setStatusMsg(
        `Thorough ${selectedProtocolCode} Scan Complete: ${res.scan.overall_status} · Health Score: ${res.scan.engine_health_score}% · ${res.detectedFaults?.length || 0} fault(s) logged${sensorWarningsCount > 0 ? ` · ${sensorWarningsCount} sensor warning(s) raised` : ''}.`
      );
    } catch (e) {
      setErrMsg(e.message || 'Thorough diagnostic scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleClearDtc = async () => {
    if (!selectedMachineId) return;
    setErrMsg('');
    setStatusMsg('');
    try {
      const res = await apiRequest(`/diagnostics/machines/${selectedMachineId}/clear-dtc`, {
        method: 'POST',
        body: { reason: 'Post-inspection technician diagnostic clear with pre-clear snapshot retained' }
      });
      setStatusMsg(
        res.notice || `ECU DTC clear audited (${res.snapshotFaultCount ?? 0} unresolved fault snapshot(s) preserved until verified repaired).`
      );
      await loadMachineDiagnostics(selectedMachineId);
    } catch (e) {
      setErrMsg(e.message);
    }
  };

  const handleLookupDtc = async (e) => {
    e.preventDefault();
    if (!lookupCode.trim()) return;
    setErrMsg('');
    try {
      const res = await apiRequest('/diagnostics/dtc-lookup', {
        method: 'POST',
        body: { faultCode: lookupCode.trim(), machineId: selectedMachineId || null }
      });
      setLookupResult(res);
    } catch (ex) {
      setErrMsg(ex.message);
    }
  };

  const handleAckWarning = async (warningId) => {
    setErrMsg('');
    try {
      await apiRequest(`/diagnostics/warnings/${warningId}/acknowledge`, { method: 'PATCH' });
      setWarnings((prev) => prev.filter((w) => w.id !== warningId));
      setStatusMsg('Early warning acknowledged.');
    } catch (e) {
      setErrMsg(e.message);
    }
  };

  const latestAssessment = engineHealth?.assessments?.[0] || null;

  return (
    <div className="space-y-6">
      {/* Machine & Channel Selector Header */}
      <div className="gbs-panel p-4 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex-1 min-w-[260px]">
            <label className="gbs-label">Target Registered Machine / Heavy-Duty Fleet Asset</label>
            <select
              value={selectedMachineId || ''}
              onChange={(e) => onSelectMachine?.(e.target.value)}
              className="gbs-input"
            >
              {machines.length === 0 && <option value="">No machines registered in organization</option>}
              {machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.manufacturer_name} {m.model_name} ({m.production_year}) — {m.vin_or_serial} [{m.machine_category} · {m.diagnostic_status}]
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={handleClearDtc} disabled={!selectedMachineId} className="gbs-btn-secondary text-xs">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <span>Clear DTC (Snapshot Audited)</span>
            </button>
          </div>
        </div>

        {/* Step 1: Verified Channel Connection Bar (Cable + Protocol + Voltage Handshake) */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-white">
              <PlugZap className="w-4 h-4 text-sky-400" />
              <span>Step 1: Verify Right Channel &amp; Establish Safe Connection</span>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold ${
              activeConnection
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
            }`}>
              {activeConnection
                ? `CHANNEL ACTIVE: ${activeConnection.protocol_code} (${activeConnection.connection_status})`
                : 'NO VERIFIED CHANNEL CONNECTED'}
            </span>
          </div>

          <div className="grid sm:grid-cols-4 gap-2.5 items-end">
            <div>
              <label className="gbs-label">Diagnostic Protocol Channel</label>
              <select
                value={selectedProtocolCode}
                onChange={(e) => setSelectedProtocolCode(e.target.value)}
                className="gbs-input"
              >
                <option value="OBD_II_EOBD">OBD-II / EOBD (12V Passenger &amp; Light)</option>
                <option value="SAE_J1939">SAE J1939 (Heavy-Duty Diesel / Excavator)</option>
                <option value="CAN">ISO 11898 CAN Bus</option>
                <option value="CAN_FD">CAN-FD High-Speed</option>
                <option value="UDS_ISO_14229">UDS (ISO 14229 OEM ECU)</option>
                <option value="DOIP_ISO_13400">DoIP (ISO 13400 Ethernet)</option>
                <option value="SAE_J1708_J1587">SAE J1708 / J1587 Legacy HD</option>
                <option value="SAE_J2534">SAE J2534 Pass-Thru</option>
                <option value="ISO_22900_MVCI">ISO 22900 MVCI</option>
                <option value="MANUFACTURER_PROPRIETARY">OEM Proprietary (CAT/Komatsu/Volvo/JCB)</option>
              </select>
            </div>
            <div>
              <label className="gbs-label">Measured Bus Voltage ({isHeavyMachine ? '24V Nom.' : '12V Nom.'})</label>
              <input
                type="number"
                step="0.1"
                value={busVoltageInput}
                onChange={(e) => setBusVoltageInput(e.target.value)}
                className="gbs-input font-mono"
              />
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <button
                type="button"
                onClick={handleConnectChannel}
                disabled={!selectedMachineId || !selectedCableId}
                className="gbs-btn-primary flex-1 py-2 text-xs"
              >
                <PlugZap className="w-3.5 h-3.5" /> Verify Cable &amp; Connect Channel
              </button>
              {activeConnection && (
                <button
                  type="button"
                  onClick={handleDisconnectChannel}
                  className="gbs-btn-secondary py-2 px-3 text-xs"
                >
                  <Unplug className="w-3.5 h-3.5" /> Disconnect
                </button>
              )}
            </div>
          </div>

          {recommendedCablesOnErr.length > 0 && (
            <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 space-y-1.5">
              <div className="font-bold">Compatible Cables for this Machine &amp; Protocol (Click to Switch):</div>
              <div className="flex flex-wrap gap-2">
                {recommendedCablesOnErr.map((rc) => (
                  <button
                    key={rc.id}
                    type="button"
                    onClick={() => {
                      setSelectedCableId(rc.id);
                      setRecommendedCablesOnErr([]);
                      setErrMsg('');
                      setStatusMsg(`Selected compatible cable ${rc.cableName} (${rc.cableCode}). Click "Verify Cable & Connect Channel" now.`);
                    }}
                    className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
                  >
                    Use {rc.cableCode} — {rc.cableName}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {statusMsg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{statusMsg}</div>}
      {errMsg && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{errMsg}</div>}

      {/* Active Early Warnings Strip */}
      {warnings.length > 0 && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/40 space-y-2 text-xs">
          <div className="flex items-center gap-2 font-extrabold text-red-300">
            <Bell className="w-4 h-4" /> Active Diagnostic &amp; Sensor Safety Warnings ({warnings.length})
          </div>
          {warnings.slice(0, 5).map((w) => (
            <div key={w.id} className="p-2.5 rounded-lg bg-slate-950/75 border border-red-500/30 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono font-bold text-red-300 mr-2">[{w.severity}] {w.warning_type}</span>
                <span className="text-slate-100">{w.message}</span>
              </div>
              <button type="button" onClick={() => handleAckWarning(w.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                Acknowledge
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Live Physical VCI Bridge Panel (USB WebSerial / BLE / Local Wi-Fi & J2534/J1939) */}
      <WorkshopVciBridgePanel
        selectedMachineId={selectedMachineId}
        activeConnectionId={activeConnection?.id || null}
        onScanIngested={(ingested) => {
          setScanResult(ingested.scan || ingested);
          setScanFixGuides(ingested.intelligentFixGuides || []);
          loadMachineDiagnostics(selectedMachineId);
        }}
      />

      {/* Step 2: Interactive Multi-Subsystem Thorough Scan & Live Fault Ingestion */}
      <div className="gbs-panel p-4 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 font-bold text-white text-sm">
              <Activity className="w-5 h-5 text-sky-400" />
              <span>Step 2: Thorough Multi-Subsystem Scan &amp; Intelligent Fault Detector ({isHeavyMachine ? 'Heavy-Duty 24V Mode' : 'Automotive / Light-Duty Mode'})</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Enter real ECU/J1939/OEM trouble codes read from your scanner (e.g. P0118, P0087, P2002, SPN110-FMI0, SPN100-FMI1, SPN3719-FMI0, SPN5246-FMI0, CAT-CID0110-FMI03, KOM-CA559, JCB-E001), mark subsystem checks, and log live sensors to receive instant root-cause diagnosis &amp; step-by-step fix guides.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunThoroughScan}
            disabled={!selectedMachineId || scanning}
            className="gbs-btn-primary text-xs py-2 px-4"
          >
            <Play className="w-4 h-4" />
            <span>{scanning ? 'Analyzing Machine & Generating Guides...' : 'Run Thorough Channel Scan'}</span>
          </button>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="gbs-label">Observed ECU / J1939 / OEM Fault Codes (comma or space separated)</label>
            <input
              value={dtcCodesInput}
              onChange={(e) => setDtcCodesInput(e.target.value)}
              placeholder={isHeavyMachine ? 'e.g. SPN110-FMI0, SPN3719-FMI0, CAT-CID0110-FMI03' : 'e.g. P0118, P0087, P0299, U0100'}
              className="gbs-input font-mono"
            />
          </div>
          <div>
            <label className="gbs-label">Live Coolant Temp (°C)</label>
            <input type="number" step="0.5" value={coolantTempInput} onChange={(e) => setCoolantTempInput(e.target.value)} placeholder="e.g. 92 or 114" className="gbs-input font-mono" />
          </div>
          <div>
            <label className="gbs-label">{isHeavyMachine ? 'Main Hydraulic Pressure (bar)' : 'Oil Gallery Pressure (bar)'}</label>
            {isHeavyMachine ? (
              <input type="number" step="1" value={hydraulicBarInput} onChange={(e) => setHydraulicBarInput(e.target.value)} placeholder="e.g. 340 or 165" className="gbs-input font-mono" />
            ) : (
              <input type="number" step="0.1" value={oilPressureInput} onChange={(e) => setOilPressureInput(e.target.value)} placeholder="e.g. 3.2 or 0.6" className="gbs-input font-mono" />
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {scanSubsystems.map((sub, idx) => (
            <div key={sub.subsystemName} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1.5">
              <div className="font-bold text-white truncate">{sub.subsystemName}</div>
              <select
                value={sub.status}
                onChange={(e) => {
                  const val = e.target.value;
                  setScanSubsystems((prev) => prev.map((item, i) => (i === idx ? { ...item, status: val } : item)));
                }}
                className="gbs-input py-1 text-[11px]"
              >
                <option value="PASS">PASS (Within OEM Spec)</option>
                <option value="WARNING">WARNING (Degraded / Monitor)</option>
                <option value="FAULT_DETECTED">FAULT DETECTED (Issue Found)</option>
                <option value="REQUIRES_INSPECTION">REQUIRES PHYSICAL INSPECTION</option>
                <option value="UNSUPPORTED_SYSTEM">UNSUPPORTED (Needs OEM Cable)</option>
              </select>
            </div>
          ))}
        </div>

        <div>
          <label className="gbs-label">Technician / Operator Observed Symptoms (optional)</label>
          <input
            value={scanSummaryNotes}
            onChange={(e) => setScanSummaryNotes(e.target.value)}
            placeholder="e.g. Excavator loses boom lifting power after 20 min, black exhaust smoke under load..."
            className="gbs-input"
          />
        </div>
      </div>

      {/* Instant Intelligent Fix Guides Returned Immediately From Latest Scan */}
      {scanFixGuides.length > 0 && (
        <div className="gbs-panel p-4 space-y-3 border-emerald-500/40 text-xs">
          <div className="flex items-center gap-2 font-extrabold text-emerald-300 text-sm">
            <Wrench className="w-5 h-5" />
            <span>Immediate Intelligent Diagnosis &amp; Step-by-Step Fix Guides ({scanFixGuides.length})</span>
          </div>
          <div className="space-y-3">
            {scanFixGuides.map((g, idx) => (
              <div key={`${g.faultCode}-${idx}`} className="p-3.5 rounded-xl bg-slate-950/85 border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-white">
                    <span className="font-mono text-sky-300 mr-2">{g.faultCode}</span>
                    {g.title}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${g.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'}`}>
                      {g.severity}
                    </span>
                    {g.faultId && (
                      <Link to={`/dashboard/faults/${g.faultId}`} state={{ from: currentUrl }} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                        Open Interactive Fix Workflow <ArrowRight className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                </div>
                <div className="p-2 rounded bg-red-500/10 border border-red-500/30 text-red-200">
                  <strong>Safety First:</strong> {g.safetyInstruction}
                </div>
                {Array.isArray(g.rootCauses) && g.rootCauses.length > 0 && (
                  <div>
                    <strong className="text-sky-300">Most Likely Root Causes:</strong>
                    <ul className="list-disc pl-5 mt-0.5 text-slate-300 space-y-0.5">
                      {g.rootCauses.map((rc, i) => <li key={i}>{rc}</li>)}
                    </ul>
                  </div>
                )}
                {Array.isArray(g.fixSteps) && g.fixSteps.length > 0 && (
                  <div>
                    <strong className="text-emerald-300">Exact Step-by-Step Guide to Fix:</strong>
                    <ol className="list-decimal pl-5 mt-0.5 text-slate-200 space-y-0.5">
                      {g.fixSteps.map((st, i) => <li key={i}>{st}</li>)}
                    </ol>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Instant Intelligent OBD-II / J1939 / OEM Fault Code Lookup */}
      <form onSubmit={handleLookupDtc} className="gbs-panel p-4 space-y-3 text-xs">
        <div className="flex items-center gap-2 font-bold text-white text-sm">
          <Search className="w-4 h-4 text-sky-400" />
          <span>Instant Intelligent Fault &amp; Fix Lookup (OBD-II · SAE J1939 SPN/FMI · CAT · Komatsu · Volvo · JCB)</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={lookupCode}
            onChange={(e) => setLookupCode(e.target.value)}
            placeholder="Enter code: P0087, P20EE, SPN100-FMI1, SPN3719-FMI0, SPN5246-FMI0, CAT-CID0110-FMI03, KOM-CA559, JCB-E001..."
            className="gbs-input flex-1 min-w-[240px] font-mono"
          />
          <button type="submit" className="gbs-btn-primary text-xs px-4">Analyze Code &amp; Get Fix Guide</button>
        </div>
        {lookupResult?.guide && (
          <div className="p-3.5 rounded-xl bg-slate-950/85 border border-sky-500/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-white">
                <span className="font-mono text-sky-300 mr-2">{lookupResult.guide.dtcCode}</span>
                {lookupResult.guide.title}
              </div>
              <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-mono text-[10px]">
                {lookupResult.guide.protocolFamily} · {lookupResult.guide.subsystemName}
              </span>
            </div>
            <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-amber-200">
              <strong>Safety Instruction:</strong> {lookupResult.guide.safetyInstruction}
            </div>
            <div className="grid md:grid-cols-2 gap-3">
              <div>
                <strong className="text-sky-300">Probable Root Causes:</strong>
                <ul className="list-disc pl-4 mt-1 text-slate-300 space-y-0.5">
                  {(lookupResult.guide.rootCauses || []).map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </div>
              <div>
                <strong className="text-emerald-300">Step-by-Step Repair Procedure:</strong>
                <ol className="list-decimal pl-4 mt-1 text-slate-200 space-y-0.5">
                  {(lookupResult.guide.fixSteps || []).map((s, i) => <li key={i}>{s}</li>)}
                </ol>
              </div>
            </div>
            <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-800">
              <strong>Tools Required:</strong> {(lookupResult.guide.tools || []).join(' · ')} &nbsp;|&nbsp; <strong>Components to Inspect:</strong> {(lookupResult.guide.partsToInspect || []).join(' · ')}
            </div>
          </div>
        )}
      </form>

      {/* Visual Diagnostic Cable & Port Identifier */}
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

      {/* Protocol Hub + Hardware Registry */}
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

      {/* Detected Faults & Truthful Engine Health Restoration Matrix */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-white text-sm">Detected Faults &amp; Truthful Engine Health State ({faults.length})</h4>
          </div>
          {latestAssessment && (
            <span className={`text-xs px-2.5 py-1 rounded font-semibold ${
              latestAssessment.restoration_verified_healthy
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}>
              Restoration Health: {latestAssessment.restoration_verified_healthy ? 'VERIFIED HEALTHY' : 'TESTS / REPAIRS OPEN'}
            </span>
          )}
        </div>

        {latestAssessment && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
            {[
              ['Fuel', latestAssessment.fuel_system_status],
              ['Cooling', latestAssessment.cooling_system_status],
              ['Lubrication', latestAssessment.lubrication_system_status],
              ['Electrical', latestAssessment.electrical_system_status],
              ['Sensors', latestAssessment.sensors_status],
              ['Mechanical', latestAssessment.mechanical_condition_status]
            ].map(([label, st]) => (
              <div key={label} className="p-2 rounded-lg bg-slate-950/80 border border-slate-800">
                <div className="text-slate-400">{label}</div>
                <div className={`font-mono font-bold mt-0.5 ${
                  st === 'PASS' ? 'text-emerald-300' : st === 'FAULT_DETECTED' ? 'text-red-300' : st === 'WARNING' ? 'text-amber-300' : 'text-slate-300'
                }`}>
                  {st}
                </div>
              </div>
            ))}
          </div>
        )}

        {scanResult && (
          <div className="p-2.5 rounded bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200">
            Latest Scan: <strong>{scanResult.overall_status}</strong> {scanResult.engine_health_score != null ? `(${scanResult.engine_health_score}%)` : ''} — {scanResult.summary}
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
                <Link to={`/dashboard/faults/${f.id}`} state={{ from: currentUrl }} className="gbs-btn-primary py-1.5 px-3 text-[11px] shrink-0">
                  Inspect &amp; Fix Guide <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            ))}
          </div>
        )}

        {connections.length > 0 && (
          <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-400">
            Recent Channel Connections: {connections.slice(0, 3).map((c) => `${c.protocol_code} (${c.connection_status})`).join(' · ')}
          </div>
        )}
      </div>
    </div>
  );
}
