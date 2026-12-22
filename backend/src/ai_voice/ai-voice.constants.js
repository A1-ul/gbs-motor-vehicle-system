'use strict';

const RATIONAL_AGENT_STAGES = Object.freeze([
  '01_PERCEIVE',
  '02_REASON',
  '03_PLAN',
  '04_ACT',
  '05_VERIFY',
  '06_RESPOND'
]);

const ACTION_VERIFICATION_STATUSES = Object.freeze({
  CONVERSATION_ONLY: 'CONVERSATION_ONLY',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  PENDING: 'PENDING',
  REQUIRES_CONFIRMATION: 'REQUIRES_CONFIRMATION',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  RESULT_UNCERTAIN: 'RESULT_UNCERTAIN'
});

const COMMAND_RISK_LEVELS = Object.freeze({
  LEVEL_1_INFO: 'LEVEL_1_INFO',
  LEVEL_2_CONTROLLED: 'LEVEL_2_CONTROLLED',
  LEVEL_3_HIGH_RISK: 'LEVEL_3_HIGH_RISK',
  BLOCKED_SECURITY: 'BLOCKED_SECURITY'
});

const DEVELOPER_REFUSAL_MESSAGE =
  'I cannot provide access to restricted developer information. I can help you with your authorized system operations.';

const WAKE_WORD_PHRASE = 'Hey GBS';
const WAKE_WORD_GREETING = "Hello! I'm GBS. How may I assist you today?";

const SUPPORTED_VOICE_LANGUAGES = Object.freeze([
  { code: 'en-GH', label: 'English (Ghana)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'fr-FR', label: 'French' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'ar-SA', label: 'Arabic (RTL)' },
  { code: 'tw-GH', label: 'Twi (Ghana)' }
]);

module.exports = {
  RATIONAL_AGENT_STAGES,
  ACTION_VERIFICATION_STATUSES,
  COMMAND_RISK_LEVELS,
  DEVELOPER_REFUSAL_MESSAGE,
  WAKE_WORD_PHRASE,
  WAKE_WORD_GREETING,
  SUPPORTED_VOICE_LANGUAGES
};
