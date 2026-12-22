'use strict';

const crypto = require('crypto');
const registryService = require('./cde-registry.service');
const sdk = require('./gbs-integration.sdk');
const layerBAdapter = require('../../integration_adapter/layer-b-adapter.service');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Returns the individual verified integration plan across all registered GBS products.
 * Enforces ZERO AUTOMATIC TRUST: external products remain explicitly unverified until
 * each product individually installs the SDK adapter, receives independent credentials,
 * and passes technical + security verification & Developer Owner approval.
 */
async function getIndividualProductIntegrationPlan() {
  const systems = await registryService.listRegisteredSystems();

  const plan = systems.map((s) => {
    const isLocalHostProduct = s.system_id === layerBAdapter.PRODUCT_SYSTEM_ID;
    return {
      systemId: s.system_id,
      systemName: s.system_name,
      productCategory: s.product_category,
      verificationStatus: s.verification_status,
      activeCredentialsCount: Number(s.active_credentials_count || 0),
      registeredTenantsCount: Number(s.registered_tenants_count || 0),
      adapterDeploymentMode: isLocalHostProduct ? 'IN_REPO_LAYER_B_ADAPTER_INSTALLED' : 'EXTERNAL_REPOSITORY_SEPARATE_SERVICE',
      integrationReadiness: isLocalHostProduct
        ? (Number(s.active_credentials_count || 0) > 0 ? 'READY_FOR_SIGNED_HANDSHAKE' : 'ISSUE_CREDENTIAL_TO_VERIFY')
        : 'AWAITING_EXTERNAL_ADAPTER_AND_VERIFICATION',
      zeroAutomaticTrustEnforced: true,
      requiredVerificationGates: [
        { gate: '1_INDEPENDENT_CREDENTIAL', passed: Number(s.active_credentials_count || 0) > 0 },
        { gate: '2_TECHNICAL_VERIFICATION', passed: Boolean(s.technical_verified_at) },
        { gate: '3_SECURITY_VERIFICATION', passed: Boolean(s.security_verified_at) },
        { gate: '4_DEVELOPER_OWNER_PRODUCTION_APPROVAL', passed: s.verification_status === 'ACTIVE_PRODUCTION' }
      ]
    };
  });

  return {
    totalProducts: plan.length,
    activeProductionCount: plan.filter((p) => p.verificationStatus === 'ACTIVE_PRODUCTION').length,
    products: plan
  };
}

/**
 * Runs a real cryptographic signed handshake for a single registered GBS product.
 * - For gbs-motor-vehicle-system: signs a genuine HMAC-SHA256 HANDSHAKE envelope and verifies it
 *   directly against the Layer B Integration Adapter (consuming a fresh nonce & checking live DB).
 * - For external products: NEVER fabricates a passing handshake; returns truthful status and exact SDK kit manifest.
 */
async function runIndividualProductVerificationHandshake(actor, systemIdOrUuid, { ipAddress = null } = {}) {
  const sys = await registryService.findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `GBS system ${systemIdOrUuid} not found.`);

  const activeCred = await registryService.getActiveSigningSecretForSystem(sys.id);
  if (!activeCred) {
    throw httpError(
      409,
      'ACTIVE_CREDENTIAL_REQUIRED',
      `Issue an independent per-system credential for ${sys.system_id} before executing a verification handshake.`
    );
  }

  if (sys.system_id === layerBAdapter.PRODUCT_SYSTEM_ID) {
    const now = new Date();
    const envelope = {
      commandId: `HSK-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      developerId: actor.id,
      systemId: sys.system_id,
      tenantId: null,
      operation: 'HANDSHAKE',
      permissionScope: 'systems:manage',
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 180 * 1000).toISOString(),
      nonce: crypto.randomBytes(24).toString('hex'),
      idempotencyKey: `hsk_${crypto.randomBytes(10).toString('hex')}`,
      approvalReference: null,
      payload: { probeInitiatedBy: actor.email }
    };
    const digitalSignature = sdk.signCommandEnvelope(envelope, activeCred.signingSecret);
    const handshakeResult = await layerBAdapter.executeLayerBHandshake({ envelope, digitalSignature }, { ipAddress });

    // Record genuine technical verification pass
    await registryService.recordTechnicalVerification(
      actor,
      sys.id,
      { checks: { signedHandshakeVerified: true, keyId: activeCred.keyId, operationalDbConnected: true } },
      { ipAddress }
    );

    return {
      systemId: sys.system_id,
      mode: 'LIVE_SIGNED_LAYER_B_HANDSHAKE',
      verified: true,
      handshakeResult
    };
  }

  // External GBS product: NEVER fabricate a handshake! Return truthful status & SDK manifest.
  const manifest = await registryService.getSdkManifest(sys.id);
  return {
    systemId: sys.system_id,
    mode: 'EXTERNAL_PRODUCT_MANUAL_ADAPTER_REQUIRED',
    verified: false,
    status: 'AWAITING_EXTERNAL_ADAPTER_INSTALLATION',
    message: `External product ${sys.system_id} runs in an independent repository/service. Mount the GBS Integration Adapter using its independent signing secret before running live verification.`,
    sdkManifest: manifest
  };
}

module.exports = {
  getIndividualProductIntegrationPlan,
  runIndividualProductVerificationHandshake
};
