import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Usb,
  Bluetooth,
  Wifi,
  Play,
  PlugZap,
  Unplug,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Cpu,
  Gauge,
  Activity,
  Download,
  ArrowRight,
  Square
} from 'lucide-react';
import { apiRequest } from '../services/api';
import {
  getBrowserHardwareCapabilities,
  probeLocalBridgeAgent,
  connectLocalBridgeWifi,
  scanViaLocalBridge,
  disconnectLocalBridge,
  WebSerialObd2Session,
  WebBluetoothObd2Session
} from '../services/vciHardwareBridge';

export default function WorkshopVciBridgePanel({ selectedMachineId, activeConnectionId = null, onScanIngested }) {
  const caps = getBrowserHardwareCapabilities();
  const serialRef = useRef(null);
  const bleRef = useRef(null);
  const streamIntervalRef = useRef(null);

  const [bridgeProbe, setBridgeProbe] = useState({ running: false, adapters: [] });
  const [wifiHost, setWifiHost] = useState('192.168.0.10');
  const [wifiPort, setWifiPort] = useState('35000');
  const [activeConnection, setActiveConnection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [streamingLive, setStreamingLive] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [liveIngestResult, setLiveIngestResult] = useState(null);

  const checkLocalBridge = async () => {
    const probe = await probeLocalBridgeAgent();
    setBridgeProbe(probe);
    if (probe.running && probe.status?.connected) {
      setActiveConnection({
        transportType: probe.status.transport || 'LOCAL_BRIDGE_WIFI',
        adapterName: probe.status.adapterName,
        protocolDetected: probe.status.protocolDetected,
        busVoltageV: probe.status.busVoltageV
      });
    }
  };

  useEffect(() => {
    checkLocalBridge();
    return () => {
      if (streamIntervalRef.current) clearInterval(streamIntervalRef.current);
      serialRef.current?.disconnect();
      bleRef.current?.disconnect();
    };
  }, []);

  const stopLiveStream = () => {
    if (streamIntervalRef.current) {
      clearInterval(streamIntervalRef.current);
      streamIntervalRef.current = null;
    }
    setStreamingLive(false);
  };

  const handleConnectUsb = async () => {
    setBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const session = new WebSerialObd2Session();
      const info = await session.connect(38400);
      serialRef.current = session;
      setActiveConnection(info);
      setStatusMsg(`Connected directly to ${info.adapterName} (${info.protocolDetected}${info.busVoltageV ? ` · ${info.busVoltageV}V` : ''}). Click "Run Live Hardware Auto Full-System Scan" to pull all fault codes automatically.`);
    } catch (e) {
      setErrMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConnectBle = async () => {
    setBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const session = new WebBluetoothObd2Session();
      const info = await session.connect();
      bleRef.current = session;
      setActiveConnection(info);
      setStatusMsg(`Paired live with ${info.adapterName} (${info.protocolDetected}${info.busVoltageV ? ` · ${info.busVoltageV}V` : ''}). Ready for automatic ECU scan.`);
    } catch (e) {
      setErrMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConnectLocalWifi = async () => {
    setBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const info = await connectLocalBridgeWifi(wifiHost, wifiPort);
      setActiveConnection({
        transportType: 'LOCAL_BRIDGE_WIFI',
        adapterName: info.adapterName,
        protocolDetected: info.protocolDetected,
        busVoltageV: info.busVoltageV
      });
      setStatusMsg(`Local Workshop Bridge connected to ${info.adapterName} (${info.protocolDetected}).`);
    } catch (e) {
      setErrMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    stopLiveStream();
    setBusy(true);
    setErrMsg('');
    try {
      if (activeConnection?.transportType === 'WEBSERIAL_USB') await serialRef.current?.disconnect();
      if (activeConnection?.transportType === 'WEBBLUETOOTH_BLE') await bleRef.current?.disconnect();
      if (activeConnection?.transportType?.startsWith('LOCAL_BRIDGE')) await disconnectLocalBridge();
      setActiveConnection(null);
      setStatusMsg('Physical VCI adapter disconnected cleanly.');
    } catch (e) {
      setActiveConnection(null);
      setErrMsg(e.message || 'Physical VCI adapter disconnected with transport warning.');
    } finally {
      setBusy(false);
    }
  };

  const executeAndIngestHardwareScan = async ({ silent = false } = {}) => {
    if (!selectedMachineId || !activeConnection) return null;
    let hardwareScan = null;
    if (activeConnection.transportType === 'WEBSERIAL_USB' && serialRef.current) {
      hardwareScan = await serialRef.current.runFullScan();
    } else if (activeConnection.transportType === 'WEBBLUETOOTH_BLE' && bleRef.current) {
      hardwareScan = await bleRef.current.runFullScan();
    } else {
      hardwareScan = await scanViaLocalBridge();
    }

    const ingested = await apiRequest('/devices/vci-bridge/ingest-scan', {
      method: 'POST',
      body: {
        machineId: selectedMachineId,
        connectionId: activeConnectionId || undefined,
        ...hardwareScan
      }
    });

    setLiveIngestResult(ingested);
    if (!silent) {
      setStatusMsg(
        `Live ECU scan saved: ${ingested.vciBridgeSummary?.activeDtcsCount || 0} Active DTC(s), ${ingested.vciBridgeSummary?.pendingDtcsCount || 0} Pending DTC(s), ${ingested.vciBridgeSummary?.liveSensorsPersisted || 0} Live Engine Sensor(s) — zero manual typing.`
      );
    }
    if (onScanIngested) onScanIngested(ingested);
    return ingested;
  };

  const handleLiveAutoScan = async () => {
    if (!selectedMachineId) {
      setErrMsg('Please select a registered vehicle/machine above before running a Live VCI Scan.');
      return;
    }
    if (!activeConnection) {
      setErrMsg('Connect a physical USB, Bluetooth, or Wi-Fi/J2534 VCI adapter first.');
      return;
    }
    setBusy(true);
    setErrMsg('');
    setStatusMsg('Querying live ECU Mode 01 PIDs & Mode 03/07 DTCs over physical VCI adapter...');
    try {
      await executeAndIngestHardwareScan();
    } catch (e) {
      setErrMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLiveStream = () => {
    if (streamingLive) {
      stopLiveStream();
      setStatusMsg('Live engine telemetry stream paused.');
      return;
    }
    if (!activeConnection || !selectedMachineId) {
      setErrMsg('Connect an adapter and choose a vehicle to start live engine streaming.');
      return;
    }
    setStreamingLive(true);
    setErrMsg('');
    setStatusMsg('Live Engine Telemetry Stream active (polling ECU every 3 seconds)...');
    streamIntervalRef.current = setInterval(() => {
      executeAndIngestHardwareScan({ silent: true }).catch((e) => {
        setErrMsg(`Live stream paused: ${e.message}`);
        stopLiveStream();
      });
    }, 3000);
  };

  const handleDownloadBridgeLauncher = () => {
    const batContent = [
      '@echo off',
      'title GBS UIMDES Local Workshop VCI Hardware Bridge',
      'echo Starting GBS UIMDES Local Workshop VCI Bridge on http://127.0.0.1:47891 ...',
      'node workshop-bridge\\gbs-vci-bridge.js',
      'pause'
    ].join('\r\n');
    const blob = new Blob([batContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'start-gbs-vci-bridge.bat';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const detectedFaults = liveIngestResult?.detectedFaults || liveIngestResult?.faults || [];

  return (
    <div className="gbs-panel p-5 space-y-4 border-[#D49A2A]/50">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <PlugZap className="w-5 h-5 text-[#D49A2A]" />
            <h3 className="text-base font-extrabold">
              Local Workshop VCI Hardware Bridge (USB · Bluetooth · Wi-Fi / J2534)
            </h3>
          </div>
          <p className="text-xs opacity-75 mt-0.5">
            Plug a real OBD-II ELM327, BLE dongle, or J2534 cable straight into this laptop/tablet and scan live engines automatically without typing any DTC codes manually.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              activeConnection
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/40'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
            }`}
          >
            {activeConnection ? `CONNECTED: ${activeConnection.adapterName}` : 'AWAITING PHYSICAL ADAPTER'}
          </span>
          <button type="button" onClick={handleDownloadBridgeLauncher} className="gbs-btn-secondary py-1 px-2.5 text-xs">
            <Download className="w-3.5 h-3.5" /> Windows Launcher (.bat)
          </button>
          <button type="button" onClick={checkLocalBridge} className="gbs-btn-secondary py-1 px-2.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Re-Scan Bridge
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="p-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-700 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> <span>{statusMsg}</span>
        </div>
      )}
      {errMsg && (
        <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> <span>{errMsg}</span>
        </div>
      )}

      {/* 3 Direct Hardware Connection Modes */}
      <div className="grid md:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl border border-[#D49A2A]/35 bg-black/5 dark:bg-white/5 space-y-2">
          <div className="flex items-center justify-between text-xs font-extrabold">
            <span className="inline-flex items-center gap-1.5"><Usb className="w-4 h-4 text-[#D49A2A]" /> USB Cable (WebSerial)</span>
            <span className="text-[10px] font-mono opacity-75">{caps.webSerialSupported ? 'READY' : 'CHROME/EDGE'}</span>
          </div>
          <p className="text-[11px] opacity-75">Plug USB ELM327 / OBD-II cable into your laptop directly—zero software install required.</p>
          <button type="button" disabled={busy} onClick={handleConnectUsb} className="gbs-btn-primary w-full py-1.5 text-xs">
            <Usb className="w-3.5 h-3.5" /> Connect USB OBD-II
          </button>
        </div>

        <div className="p-3.5 rounded-xl border border-[#D49A2A]/35 bg-black/5 dark:bg-white/5 space-y-2">
          <div className="flex items-center justify-between text-xs font-extrabold">
            <span className="inline-flex items-center gap-1.5"><Bluetooth className="w-4 h-4 text-[#D49A2A]" /> Bluetooth OBD-II (BLE)</span>
            <span className="text-[10px] font-mono opacity-75">{caps.webBluetoothSupported ? 'READY' : 'CHROME'}</span>
          </div>
          <p className="text-[11px] opacity-75">Pair BLE OBD-II dongle on Android tablet or laptop Chrome to read live engine ECU data.</p>
          <button type="button" disabled={busy} onClick={handleConnectBle} className="gbs-btn-primary w-full py-1.5 text-xs">
            <Bluetooth className="w-3.5 h-3.5" /> Connect Bluetooth OBD-II
          </button>
        </div>

        <div className="p-3.5 rounded-xl border border-[#D49A2A]/35 bg-black/5 dark:bg-white/5 space-y-2">
          <div className="flex items-center justify-between text-xs font-extrabold">
            <span className="inline-flex items-center gap-1.5"><Wifi className="w-4 h-4 text-[#D49A2A]" /> Local J2534 / Wi-Fi Bridge</span>
            <span className={`text-[10px] font-mono font-bold ${bridgeProbe.running ? 'text-emerald-600 dark:text-emerald-300' : 'opacity-70'}`}>
              {bridgeProbe.running ? 'AGENT ONLINE' : 'NOT RUNNING'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <input value={wifiHost} onChange={(e) => setWifiHost(e.target.value)} className="gbs-input col-span-2 py-1 text-[11px] font-mono" aria-label="Wi-Fi ELM327 Host" />
            <input value={wifiPort} onChange={(e) => setWifiPort(e.target.value)} className="gbs-input py-1 text-[11px] font-mono" aria-label="Wi-Fi ELM327 Port" />
          </div>
          <button
            type="button"
            disabled={busy || !bridgeProbe.running}
            onClick={handleConnectLocalWifi}
            className="gbs-btn-secondary w-full py-1.5 text-xs disabled:opacity-50"
          >
            <Wifi className="w-3.5 h-3.5" /> {bridgeProbe.running ? 'Connect Wi-Fi ELM327' : 'Run: npm run bridge:start'}
          </button>
        </div>
      </div>

      {/* Live Auto Full-System Scan + Live Engine Stream Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="text-[11px] opacity-80 flex items-center gap-2">
          <Cpu className="w-4 h-4 text-[#D49A2A]" />
          <span>
            {activeConnection
              ? `Protocol: ${activeConnection.protocolDetected || 'AUTO'} · Bus Voltage: ${activeConnection.busVoltageV ? `${activeConnection.busVoltageV}V` : 'Reading on scan'}`
              : 'Local Agent Command (Windows/Linux/Android Termux): node workshop-bridge/gbs-vci-bridge.js'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeConnection && (
            <>
              <button
                type="button"
                disabled={busy || !selectedMachineId}
                onClick={handleToggleLiveStream}
                className="gbs-btn-secondary py-1.5 px-3 text-xs"
              >
                {streamingLive ? <Square className="w-3.5 h-3.5 text-red-500" /> : <Activity className="w-3.5 h-3.5 text-emerald-500" />}
                <span>{streamingLive ? 'Stop Live Engine Stream' : 'Start Live Engine Stream'}</span>
              </button>
              <button type="button" disabled={busy} onClick={handleDisconnect} className="gbs-btn-secondary py-1.5 px-3 text-xs">
                <Unplug className="w-3.5 h-3.5" /> Disconnect
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy || !activeConnection || !selectedMachineId}
            onClick={handleLiveAutoScan}
            className="gbs-btn-primary py-2 px-4 text-xs disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" /> {busy ? 'Scanning Vehicle ECU...' : 'Run Live Hardware Auto Full-System Scan'}
          </button>
        </div>
      </div>

      {/* Live Decoded Telemetry Strip */}
      {liveIngestResult?.persistedSensors?.length > 0 && (
        <div className="pt-3 border-t border-[#D49A2A]/25 space-y-2">
          <div className="text-xs font-extrabold flex items-center gap-1.5">
            <Gauge className="w-4 h-4 text-[#D49A2A]" /> Live ECU Sensor Readings Persisted to PostgreSQL
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {liveIngestResult.persistedSensors.map((s) => (
              <div key={s.id} className="p-2 rounded-lg border border-[#D49A2A]/30 text-xs">
                <div className="text-[10px] opacity-70 truncate">{s.sensor_name}</div>
                <div className="font-mono font-extrabold text-sm">
                  {s.measured_value} {s.unit}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Auto-Detected Faults Ready for 1-Click Guided Fix */}
      {detectedFaults.length > 0 && (
        <div className="pt-3 border-t border-[#D49A2A]/25 space-y-2">
          <div className="text-xs font-extrabold text-red-600 dark:text-red-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> Auto-Detected Vehicle &amp; Heavy-Duty Faults ({detectedFaults.length})
          </div>
          <div className="grid md:grid-cols-2 gap-2">
            {detectedFaults.map((f) => {
              const guide = (liveIngestResult?.intelligentFixGuides || []).find((g) => g.faultCode === f.fault_code);
              return (
                <div key={f.id} className="p-3 rounded-xl border border-red-500/35 bg-red-500/5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-extrabold text-red-700 dark:text-red-300">
                        {f.fault_code} · {f.severity}
                      </div>
                      <div className="font-bold truncate">{f.title}</div>
                    </div>
                    <Link to={`/dashboard/faults/${f.id}`} className="gbs-btn-primary py-1.5 px-2.5 text-[11px] shrink-0">
                      Inspect &amp; Fix <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                  <div className="text-[11px] opacity-80">{f.simple_explanation}</div>
                  {guide?.fixSteps?.[0] && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300 pt-1 border-t border-red-500/20">
                      <strong>First Fix Step:</strong> {guide.fixSteps[0]}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
