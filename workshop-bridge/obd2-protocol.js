'use strict';

/**
 * GBS UIMDES — Genuine SAE J1979 OBD-II / ELM327 / ISO-TP / SAE J2012 Protocol Parser
 * Decodes real raw hexadecimal frames from USB/Bluetooth/Wi-Fi ELM327, CAN & J2534 adapters.
 * Zero simulated/mock frames — strictly parses actual bytes returned by a vehicle ECU.
 */

const DTC_PREFIX_MAP = ['P', 'C', 'B', 'U'];

const DTC_KNOWLEDGE_CATALOG = {
  P0101: { subsystem: 'Intake & Air Metering', severity: 'MEDIUM', title: 'Mass Air Flow (MAF) Circuit Range/Performance', check: 'Inspect MAF sensor connector, clean hot-wire element, check intake boot for vacuum leaks.' },
  P0118: { subsystem: 'Engine Cooling System', severity: 'HIGH', title: 'Engine Coolant Temperature Sensor 1 Circuit High', check: 'Measure ECT sensor resistance & 5V reference voltage; inspect harness for open circuit.' },
  P0128: { subsystem: 'Engine Cooling System', severity: 'MEDIUM', title: 'Coolant Thermostat Below Regulating Temperature', check: 'Verify coolant level, compare live ECT vs infrared thermometer, inspect stuck-open thermostat.' },
  P0171: { subsystem: 'Fuel & Air Metering', severity: 'MEDIUM', title: 'System Too Lean (Bank 1)', check: 'Smoke-test intake for vacuum leaks, measure fuel rail pressure and short/long-term fuel trims.' },
  P0172: { subsystem: 'Fuel & Air Metering', severity: 'MEDIUM', title: 'System Too Rich (Bank 1)', check: 'Inspect leaking fuel injectors, fuel pressure regulator, and upstream O2 sensor response.' },
  P0300: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Random/Multiple Cylinder Misfire Detected', check: 'Perform cylinder balance test, inspect spark plugs/coils, fuel delivery & compression.' },
  P0301: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 1 Misfire Detected', check: 'Swap coil #1 to #2 to isolate ignition coil vs spark plug, injector, or compression.' },
  P0302: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 2 Misfire Detected', check: 'Inspect cylinder 2 coil pack, spark plug gap, injector pulse & compression reading.' },
  P0303: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 3 Misfire Detected', check: 'Inspect cylinder 3 ignition coil, spark plug, injector resistance & valve sealing.' },
  P0304: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 4 Misfire Detected', check: 'Inspect cylinder 4 ignition coil, spark plug, injector circuit & compression.' },
  P0420: { subsystem: 'Exhaust & Emissions', severity: 'LOW', title: 'Catalyst System Efficiency Below Threshold (Bank 1)', check: 'Compare Bank 1 upstream vs downstream O2 waveforms; check for exhaust leaks before cat.' },
  P0562: { subsystem: 'Electrical & Charging', severity: 'HIGH', title: 'System Voltage Low', check: 'Load-test 12V battery, verify alternator charging output (13.8V–14.5V) and ground straps.' },
  P0700: { subsystem: 'Transmission Control', severity: 'HIGH', title: 'Transmission Control System Malfunction (MIL Request)', check: 'Scan TCM module directly for specific gear/solenoid DTCs and inspect ATF level/condition.' },
  P0A80: { subsystem: 'Hybrid/EV High-Voltage Battery', severity: 'CRITICAL', title: 'Replace Hybrid Battery Pack', check: 'Measure individual HV block voltages under load and inspect cooling fan & busbars (HV PPE required).' },
  P0A93: { subsystem: 'Hybrid Inverter Cooling', severity: 'CRITICAL', title: 'Inverter Cooling System Performance', check: 'Verify electric inverter water pump operation, bleed coolant loop & check pump relay/fuse.' },
  C0035: { subsystem: 'ABS & Braking System', severity: 'HIGH', title: 'Left Front Wheel Speed Sensor Circuit', check: 'Measure wheel speed sensor resistance/AC waveform and inspect tone ring & harness.' },
  B0001: { subsystem: 'Airbag / SRS Safety', severity: 'CRITICAL', title: 'Driver Frontal Stage 1 Deployment Control', check: 'Follow OEM SRS disarm protocol; inspect clock-spring continuity and SRS module connectors.' },
  U0100: { subsystem: 'CAN Bus / ECU Communications', severity: 'CRITICAL', title: 'Lost Communication With ECM/PCM A', check: 'Measure CAN-H/CAN-L termination resistance (60 ohms) and verify ECM power/ground feeds.' },
  U0101: { subsystem: 'CAN Bus / ECU Communications', severity: 'HIGH', title: 'Lost Communication With TCM', check: 'Verify TCM fuses, ground integrity, and CAN bus waveform between ECM and TCM.' }
};

function sanitizeHexPayload(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/SEARCHING\.\.\./g, '')
    .replace(/NO DATA/g, '')
    .replace(/UNABLE TO CONNECT/g, '')
    .replace(/BUS INIT[^A-F0-9]*/g, '')
    .replace(/>/g, '')
    .replace(/[^0-9A-F]/g, '');
}

function hexToBytes(hexStr) {
  const clean = sanitizeHexPayload(hexStr);
  const bytes = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2), 16));
  }
  return bytes;
}

/**
 * Decodes a 2-byte SAE J2012 DTC pair into standard 5-character code (e.g. P0300, U0100).
 */
function decodeTwoByteDtc(b1, b2) {
  if (b1 === 0 && b2 === 0) return null;
  const prefix = DTC_PREFIX_MAP[(b1 >> 6) & 0x03];
  const d2 = (b1 >> 4) & 0x03;
  const d3 = (b1 & 0x0f).toString(16).toUpperCase();
  const d4 = ((b2 >> 4) & 0x0f).toString(16).toUpperCase();
  const d5 = (b2 & 0x0f).toString(16).toUpperCase();
  return `${prefix}${d2}${d3}${d4}${d5}`;
}

/**
 * Decodes Mode 03 (response header 0x43) or Mode 07 (response header 0x47) hex frame(s) into unique DTCs.
 */
function decodeDtcHexResponse(rawResponse, expectedHeaderByte = 0x43) {
  const text = String(rawResponse || '').toUpperCase();
  if (!text || text.includes('NO DATA') || text.includes('UNABLE TO CONNECT')) {
    return [];
  }

  const lines = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  const dtcs = new Set();

  for (const line of lines) {
    const bytes = hexToBytes(line);
    const headerIdx = bytes.indexOf(expectedHeaderByte);
    if (headerIdx === -1) continue;
    let payload = bytes.slice(headerIdx + 1);
    // In CAN (ISO 15765-4) responses, byte after 0x43 is often DTC count when payload length is odd
    if (payload.length % 2 === 1 && payload.length >= 3) {
      payload = payload.slice(1);
    }
    for (let i = 0; i + 1 < payload.length; i += 2) {
      const code = decodeTwoByteDtc(payload[i], payload[i + 1]);
      if (code) dtcs.add(code);
    }
  }

  return Array.from(dtcs);
}

/**
 * Decodes genuine SAE J1979 Mode 01 PID hex response into engineering units.
 */
function decodeMode01Pid(pidHex, rawResponse) {
  const pid = String(pidHex || '').toUpperCase().replace(/^01/, '');
  const bytes = hexToBytes(rawResponse);
  const targetPidByte = parseInt(pid, 16);

  let idx = -1;
  for (let i = 0; i < bytes.length - 1; i += 1) {
    if (bytes[i] === 0x41 && bytes[i + 1] === targetPidByte) {
      idx = i + 2;
      break;
    }
  }
  if (idx === -1 || idx >= bytes.length) return null;

  const A = bytes[idx];
  const B = idx + 1 < bytes.length ? bytes[idx + 1] : 0;

  switch (pid) {
    case '04':
      return { pid: '0104', sensorName: 'Calculated Engine Load', value: Number(((A * 100) / 255).toFixed(1)), unit: '%', minNormal: 0, maxNormal: 95 };
    case '05':
      return { pid: '0105', sensorName: 'Engine Coolant Temperature', value: A - 40, unit: '°C', minNormal: -20, maxNormal: 105 };
    case '0C':
      return { pid: '010C', sensorName: 'Engine RPM', value: Number((((A * 256) + B) / 4).toFixed(0)), unit: 'RPM', minNormal: 0, maxNormal: 6500 };
    case '0D':
      return { pid: '010D', sensorName: 'Vehicle Speed', value: A, unit: 'km/h', minNormal: 0, maxNormal: 240 };
    case '0F':
      return { pid: '010F', sensorName: 'Intake Air Temperature', value: A - 40, unit: '°C', minNormal: -30, maxNormal: 70 };
    case '10':
      return { pid: '0110', sensorName: 'MAF Air Flow Rate', value: Number((((A * 256) + B) / 100).toFixed(2)), unit: 'g/s', minNormal: 0, maxNormal: 250 };
    case '11':
      return { pid: '0111', sensorName: 'Throttle Position', value: Number(((A * 100) / 255).toFixed(1)), unit: '%', minNormal: 0, maxNormal: 100 };
    case '42':
      return { pid: '0142', sensorName: 'Control Module Voltage', value: Number((((A * 256) + B) / 1000).toFixed(2)), unit: 'V', minNormal: 11.8, maxNormal: 15.0 };
    default:
      return null;
  }
}

function decodeVoltageResponse(rawResponse) {
  const match = String(rawResponse || '').match(/(\d+(?:\.\d+)?)\s*V/i);
  return match ? Number(match[1]) : null;
}

function decodeVinHexResponse(rawResponse) {
  const bytes = hexToBytes(rawResponse);
  const idx = bytes.findIndex((b, i) => b === 0x49 && bytes[i + 1] === 0x02);
  if (idx === -1) return null;
  const asciiBytes = bytes.slice(idx + 3).filter((b) => b >= 0x30 && b <= 0x5A);
  const vin = Buffer.from(asciiBytes).toString('ascii').replace(/[^A-HJ-NPR-Z0-9]/g, '').slice(0, 17);
  return vin.length === 17 ? vin : null;
}

function enrichDtcMetadata(dtcCode, isPending = false) {
  const code = String(dtcCode || '').trim().toUpperCase();
  const known = DTC_KNOWLEDGE_CATALOG[code];
  const prefix = code.charAt(0);
  const fallbackSubsystem =
    prefix === 'P' ? 'Powertrain / Engine ECU'
      : prefix === 'C' ? 'Chassis / ABS / Steering'
        : prefix === 'B' ? 'Body / Cabin / SRS'
          : 'Network / CAN Communications';

  return {
    dtcCode: code,
    subsystemName: known?.subsystem || fallbackSubsystem,
    severity: isPending ? 'MEDIUM' : (known?.severity || 'HIGH'),
    title: known?.title || `ECU Diagnostic Trouble Code ${code}${isPending ? ' (Pending)' : ''}`,
    recommendedCheck: known?.check || `Inspect ${fallbackSubsystem} harness, sensor values, and OEM pinpoint test for ${code}.`,
    classification: isPending ? 'SUSPECTED_FAULT' : 'CONFIRMED_HARDWARE_FAULT'
  };
}

module.exports = {
  DTC_KNOWLEDGE_CATALOG,
  sanitizeHexPayload,
  hexToBytes,
  decodeTwoByteDtc,
  decodeDtcHexResponse,
  decodeMode01Pid,
  decodeVoltageResponse,
  decodeVinHexResponse,
  enrichDtcMetadata
};
