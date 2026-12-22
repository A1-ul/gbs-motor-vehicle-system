/**
 * GBS UIMDES — Browser Direct VCI Hardware Bridge Client
 * Supports 3 genuine physical workshop connections:
 *   1. WebSerial API (USB ELM327 / OBD-II cables plugged directly into Chrome/Edge)
 *   2. WebBluetooth API (BLE OBD-II dongles paired directly on laptop or Android tablet)
 *   3. Local Workshop Bridge Agent (http://127.0.0.1:47891 for Wi-Fi ELM327 & Windows J2534 Pass-Thru)
 *
 * ZERO SIMULATED FRAMES: Only real hardware responses from a plugged-in adapter are parsed and sent.
 */

const LOCAL_BRIDGE_URL = 'http://127.0.0.1:47891';
const BLE_SERVICE_UUIDS = [0xfff0, 0xffe0, 0x18f0, '0000fff0-0000-1000-8000-00805f9b34fb', '0000ffe0-0000-1000-8000-00805f9b34fb'];
const BLE_WRITE_UUIDS = [0xfff2, 0xffe1, 0x2af1];
const BLE_NOTIFY_UUIDS = [0xfff1, 0xffe1, 0x2af0];

const DTC_PREFIX = ['P', 'C', 'B', 'U'];

function cleanHex(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/SEARCHING\.\.\./g, '')
    .replace(/NO DATA/g, '')
    .replace(/UNABLE TO CONNECT/g, '')
    .replace(/>/g, '')
    .replace(/[^0-9A-F]/g, '');
}

function toBytes(raw) {
  const hex = cleanHex(raw);
  const out = [];
  for (let i = 0; i + 1 < hex.length; i += 2) {
    out.push(parseInt(hex.slice(i, i + 2), 16));
  }
  return out;
}

export function parseDtcHexClient(raw, headerByte = 0x43) {
  const text = String(raw || '').toUpperCase();
  if (!text || text.includes('NO DATA') || text.includes('UNABLE TO CONNECT')) return [];
  const dtcs = new Set();
  for (const line of text.split(/[\r\n]+/)) {
    const bytes = toBytes(line);
    const idx = bytes.indexOf(headerByte);
    if (idx === -1) continue;
    let payload = bytes.slice(idx + 1);
    if (payload.length % 2 === 1 && payload.length >= 3) payload = payload.slice(1);
    for (let i = 0; i + 1 < payload.length; i += 2) {
      const b1 = payload[i];
      const b2 = payload[i + 1];
      if (b1 === 0 && b2 === 0) continue;
      const prefix = DTC_PREFIX[(b1 >> 6) & 0x03];
      const d2 = (b1 >> 4) & 0x03;
      const d3 = (b1 & 0x0f).toString(16).toUpperCase();
      const d4 = ((b2 >> 4) & 0x0f).toString(16).toUpperCase();
      const d5 = (b2 & 0x0f).toString(16).toUpperCase();
      dtcs.add(`${prefix}${d2}${d3}${d4}${d5}`);
    }
  }
  return Array.from(dtcs);
}

export function parseVoltageClient(raw) {
  const m = String(raw || '').match(/(\d+(?:\.\d+)?)\s*V/i);
  return m ? Number(m[1]) : null;
}

export function getBrowserHardwareCapabilities() {
  const hasSerial = typeof navigator !== 'undefined' && 'serial' in navigator;
  const hasBluetooth = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  return {
    webSerialSupported: hasSerial,
    webBluetoothSupported: hasBluetooth
  };
}

export async function probeLocalBridgeAgent() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1800);
  try {
    const res = await fetch(`${LOCAL_BRIDGE_URL}/bridge/status`, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) return { running: false };
    const data = await res.json();
    const adRes = await fetch(`${LOCAL_BRIDGE_URL}/bridge/adapters`, { cache: 'no-store' }).catch(() => null);
    const adJson = adRes && adRes.ok ? await adRes.json() : { adapters: [] };
    return { running: true, status: data, adapters: adJson.adapters || [] };
  } catch (_) {
    clearTimeout(timer);
    return { running: false, adapters: [] };
  }
}

export async function connectLocalBridgeWifi(host = '192.168.0.10', port = 35000) {
  const res = await fetch(`${LOCAL_BRIDGE_URL}/bridge/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'LOCAL_BRIDGE_WIFI', host, port: Number(port) })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || 'Failed to connect Wi-Fi ELM327 adapter.');
  return data;
}

export async function scanViaLocalBridge() {
  const res = await fetch(`${LOCAL_BRIDGE_URL}/bridge/scan`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || 'Local Workshop Bridge scan failed.');
  return data.scan;
}

export async function disconnectLocalBridge() {
  await fetch(`${LOCAL_BRIDGE_URL}/bridge/disconnect`, { method: 'POST' }).catch(() => {});
}

// ============================================================================
// DIRECT USB WEBSERIAL ELM327 / OBD-II SESSION
// ============================================================================
export class WebSerialObd2Session {
  constructor() {
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.adapterName = 'USB WebSerial ELM327 Adapter';
    this.protocolDetected = 'OBD_II_EOBD';
    this.busVoltageV = null;
  }

  async connect(baudRate = 38400) {
    if (!('serial' in navigator)) {
      throw new Error('WebSerial is not supported in this browser. Open GBS UIMDES in Chrome or Edge on desktop/Android to connect a USB OBD-II cable directly.');
    }
    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate });
    const info = this.port.getInfo ? this.port.getInfo() : {};
    this.adapterName = info.usbVendorId
      ? `USB OBD-II Adapter (VID:${info.usbVendorId.toString(16).toUpperCase()})`
      : 'USB WebSerial ELM327 Adapter';
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();

    await this.sendCommand('ATZ', 4000);
    await this.sendCommand('ATE0');
    await this.sendCommand('ATL0');
    await this.sendCommand('ATS0');
    await this.sendCommand('ATSP0');
    this.protocolDetected = (await this.sendCommand('ATDP').catch(() => 'OBD_II_EOBD')) || 'OBD_II_EOBD';
    this.busVoltageV = parseVoltageClient(await this.sendCommand('ATRV').catch(() => ''));
    return {
      transportType: 'WEBSERIAL_USB',
      adapterName: this.adapterName,
      protocolDetected: this.protocolDetected,
      busVoltageV: this.busVoltageV
    };
  }

  async sendCommand(cmd, timeoutMs = 2800) {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    await this.writer.write(encoder.encode(`${cmd}\r`));
    let buffer = '';
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const readPromise = this.reader.read();
      const timeoutPromise = new Promise((r) => setTimeout(() => r({ timeout: true }), Math.max(200, deadline - Date.now())));
      const result = await Promise.race([readPromise, timeoutPromise]);
      if (result.timeout) break;
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true });
      if (buffer.includes('>')) break;
    }
    return buffer.replace(/>/g, '').trim();
  }

  async runFullScan() {
    const pids = ['010C', '0105', '010D', '0104', '0111', '010F', '0110', '0142'];
    const rawPidResponses = {};
    for (const pid of pids) {
      try {
        rawPidResponses[pid] = await this.sendCommand(pid, 2200);
      } catch (_) {}
    }
    const mode03 = await this.sendCommand('03', 3200).catch(() => '');
    const mode07 = await this.sendCommand('07', 3200).catch(() => '');
    const voltRaw = await this.sendCommand('ATRV', 2000).catch(() => '');
    this.busVoltageV = parseVoltageClient(voltRaw) ?? this.busVoltageV;

    return {
      transportType: 'WEBSERIAL_USB',
      adapterName: this.adapterName,
      protocolDetected: this.protocolDetected,
      busVoltageV: this.busVoltageV,
      activeDtcs: parseDtcHexClient(mode03, 0x43),
      pendingDtcs: parseDtcHexClient(mode07, 0x47),
      rawDtcHex: { mode03, mode07 },
      rawPidResponses
    };
  }

  async disconnect() {
    try { if (this.reader) { await this.reader.cancel(); this.reader.releaseLock(); } } catch (_) {}
    try { if (this.writer) { this.writer.releaseLock(); } } catch (_) {}
    try { if (this.port) { await this.port.close(); } } catch (_) {}
    this.port = null;
    this.reader = null;
    this.writer = null;
  }
}

// ============================================================================
// DIRECT BLUETOOTH BLE OBD-II SESSION (Laptop & Android Chrome)
// ============================================================================
export class WebBluetoothObd2Session {
  constructor() {
    this.device = null;
    this.server = null;
    this.writeChar = null;
    this.notifyChar = null;
    this.adapterName = 'Bluetooth BLE OBD-II Adapter';
    this.protocolDetected = 'OBD_II_EOBD';
    this.busVoltageV = null;
    this._buffer = '';
    this._waiter = null;
  }

  async connect() {
    if (!('bluetooth' in navigator)) {
      throw new Error('WebBluetooth is not supported in this browser. Open GBS UIMDES in Chrome on Android or desktop to pair a BLE OBD-II dongle.');
    }
    this.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: BLE_SERVICE_UUIDS
    });
    this.adapterName = this.device.name || 'Bluetooth BLE OBD-II Adapter';
    this.server = await this.device.gatt.connect();

    let service = null;
    for (const uuid of BLE_SERVICE_UUIDS) {
      try {
        service = await this.server.getPrimaryService(uuid);
        if (service) break;
      } catch (_) {}
    }
    if (!service) {
      throw new Error('Connected Bluetooth device does not expose a standard ELM327 BLE GATT UART service (FFF0/FFE0/18F0).');
    }

    const chars = await service.getCharacteristics();
    this.writeChar = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse || BLE_WRITE_UUIDS.includes(c.uuid));
    this.notifyChar = chars.find((c) => c.properties.notify || BLE_NOTIFY_UUIDS.includes(c.uuid));
    if (!this.writeChar || !this.notifyChar) {
      throw new Error('Unable to locate BLE TX/RX GATT characteristics on this OBD-II dongle.');
    }

    await this.notifyChar.startNotifications();
    const decoder = new TextDecoder();
    this.notifyChar.addEventListener('characteristicvaluechanged', (ev) => {
      this._buffer += decoder.decode(ev.target.value, { stream: true });
      if (this._buffer.includes('>') && this._waiter) {
        const resolve = this._waiter;
        this._waiter = null;
        resolve(this._buffer.replace(/>/g, '').trim());
      }
    });

    await this.sendCommand('ATZ', 4000);
    await this.sendCommand('ATE0');
    await this.sendCommand('ATL0');
    await this.sendCommand('ATS0');
    await this.sendCommand('ATSP0');
    this.protocolDetected = (await this.sendCommand('ATDP').catch(() => 'OBD_II_EOBD')) || 'OBD_II_EOBD';
    this.busVoltageV = parseVoltageClient(await this.sendCommand('ATRV').catch(() => ''));

    return {
      transportType: 'WEBBLUETOOTH_BLE',
      adapterName: this.adapterName,
      protocolDetected: this.protocolDetected,
      busVoltageV: this.busVoltageV
    };
  }

  async sendCommand(cmd, timeoutMs = 3000) {
    this._buffer = '';
    const encoder = new TextEncoder();
    const payload = encoder.encode(`${cmd}\r`);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this._waiter = null;
        resolve(this._buffer.replace(/>/g, '').trim());
      }, timeoutMs);
      this._waiter = (val) => {
        clearTimeout(timer);
        resolve(val);
      };
      this.writeChar.writeValue(payload).catch(() => {
        clearTimeout(timer);
        this._waiter = null;
        resolve('');
      });
    });
  }

  async runFullScan() {
    const pids = ['010C', '0105', '010D', '0104', '0111', '010F', '0110', '0142'];
    const rawPidResponses = {};
    for (const pid of pids) {
      rawPidResponses[pid] = await this.sendCommand(pid, 2400);
    }
    const mode03 = await this.sendCommand('03', 3200);
    const mode07 = await this.sendCommand('07', 3200);
    const voltRaw = await this.sendCommand('ATRV', 2000);
    this.busVoltageV = parseVoltageClient(voltRaw) ?? this.busVoltageV;

    return {
      transportType: 'WEBBLUETOOTH_BLE',
      adapterName: this.adapterName,
      protocolDetected: this.protocolDetected,
      busVoltageV: this.busVoltageV,
      activeDtcs: parseDtcHexClient(mode03, 0x43),
      pendingDtcs: parseDtcHexClient(mode07, 0x47),
      rawDtcHex: { mode03, mode07 },
      rawPidResponses
    };
  }

  async disconnect() {
    try { if (this.device?.gatt?.connected) this.device.gatt.disconnect(); } catch (_) {}
    this.device = null;
    this.server = null;
    this.writeChar = null;
    this.notifyChar = null;
  }
}
