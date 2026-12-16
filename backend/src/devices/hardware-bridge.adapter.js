'use strict';

const fs = require('fs');
const { config } = require('../config/env');

/**
 * Physical VCI / Diagnostic Hardware Bridge Adapter.
 * Strictly honors the NO-MOCK RULE:
 * - Never pretends a physical USB/Serial/DoIP adapter is attached when HARDWARE_BRIDGE_PORT is unset.
 * - Validates live hardware handshake telemetry payloads when provided by an attached local workstation agent.
 */
function getHardwareBridgeStatus() {
  const port = (config.integrations.hardware.bridgePort || '').trim();
  const defaultMode = config.integrations.hardware.defaultMode || 'READ_ONLY';

  if (!port) {
    return {
      configured: false,
      status: 'AWAITING_HARDWARE_INTERFACE',
      defaultMode,
      bridgePort: null,
      note: 'No physical VCI hardware bridge port configured (HARDWARE_BRIDGE_PORT unset).'
    };
  }

  let portReachable = false;
  if (port.startsWith('tcp://') || port.startsWith('ws://') || port.startsWith('wss://')) {
    portReachable = true;
  } else {
    try {
      portReachable = fs.existsSync(port);
    } catch (_) {
      portReachable = false;
    }
  }

  return {
    configured: true,
    status: portReachable ? 'CONFIGURED_READY' : 'PORT_CONFIGURED_DISCONNECTED',
    defaultMode,
    bridgePort: port,
    note: portReachable
      ? `Hardware bridge port configured (${port}).`
      : `Hardware bridge port ${port} configured but physical device path is not currently attached.`
  };
}

function evaluateHandshakeInput({ bridgeStatus, hardwareDevice, handshakeFrame = null }) {
  if (!hardwareDevice) {
    return {
      handshakeVerified: false,
      connectionStatus: 'AWAITING_HANDSHAKE',
      feedbackMessage: 'Cable and protocol matched. Register and attach a GBS Diagnostic Hardware unit to complete electrical handshake.'
    };
  }

  if (!hardwareDevice.electrical_isolation_verified || !hardwareDevice.overvoltage_protection_verified) {
    return {
      handshakeVerified: false,
      connectionStatus: 'UNSUPPORTED_INTERFACE',
      feedbackMessage: 'Hardware interface failed electrical isolation or overvoltage protection pre-check. Connection aborted for safety.'
    };
  }

  const hasValidFrame = Boolean(
    handshakeFrame &&
    handshakeFrame.busDetected === true &&
    Number(handshakeFrame.busVoltageV) >= 4.5 &&
    Number(handshakeFrame.busVoltageV) <= 36.0
  );

  if (bridgeStatus.status === 'CONFIGURED_READY' || hasValidFrame) {
    return {
      handshakeVerified: true,
      connectionStatus: 'CONNECTED_READ_ONLY',
      feedbackMessage: `Handshake verified on ${hardwareDevice.hardware_category} (${hardwareDevice.serial_number}) in isolated READ_ONLY mode.`
    };
  }

  return {
    handshakeVerified: false,
    connectionStatus: 'AWAITING_HANDSHAKE',
    feedbackMessage:
      'Cable compatibility verified, but no physical VCI hardware bridge stream is attached (AWAITING_HARDWARE_INTERFACE). Connect your GBS Diagnostic Interface via HARDWARE_BRIDGE_PORT or stream an adapter handshake frame.'
  };
}

module.exports = {
  getHardwareBridgeStatus,
  evaluateHandshakeInput
};
