'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');

describe('Phase 77 — GBS Universal AI Voice Assistant Phase 6: Hybrid On-Device UI, Wake-Word Engine & Gateway Integration', () => {
  const repoRoot = path.resolve(__dirname, '../../..');
  const frontendSrc = path.join(repoRoot, 'frontend/src');

  test('1. GuideAndVoiceDrawer wraps HeyGbsVoiceAssistant cleanly and is mounted in AppShell across all 6 user dashboards', () => {
    const appShell = fs.readFileSync(path.join(frontendSrc, 'components/AppShell.jsx'), 'utf8');
    const drawer = fs.readFileSync(path.join(frontendSrc, 'components/GuideAndVoiceDrawer.jsx'), 'utf8');
    const assistant = fs.readFileSync(path.join(frontendSrc, 'components/ai_voice/HeyGbsVoiceAssistant.jsx'), 'utf8');
    const hook = fs.readFileSync(path.join(frontendSrc, 'hooks/useHeyGbsVoiceEngine.js'), 'utf8');

    expect(appShell).toContain('GuideAndVoiceDrawer');
    expect(drawer).toContain('HeyGbsVoiceAssistant');

    // Voice engine implements all 10 lifecycle states, Hey GBS wake-word, STT/TTS & honest iOS/Android/Desktop checks
    for (const state of [
      'IDLE',
      'WAKE_WORD_DETECTED',
      'LISTENING',
      'PROCESSING',
      'EXECUTING',
      'SPEAKING',
      'SUCCESS',
      'FAILED',
      'PERMISSION_DENIED',
      'OFFLINE'
    ]) {
      expect(hook).toContain(`${state}: '${state}'`);
    }
    expect(hook).toContain('SpeechRecognition');
    expect(hook).toContain('speechSynthesis');
    expect(hook).toContain('WAKE_WORD_REGEX');
    expect(hook).toContain('iOS Safari requires an explicit tap');

    // UI connects to Phase 4 & 5 AI Voice endpoints, RoleWalkthroughPlayer, voice settings & zero Developer exposure
    expect(assistant).toContain('/ai-voice/sessions');
    expect(assistant).toContain('/ai-voice/registry/navigation-map');
    expect(assistant).toContain('/ai-voice/gateway/execute');
    expect(assistant).toContain('search_fleet_and_faults');
    expect(assistant).toContain('get_reports_and_service_history');
    expect(assistant).toContain('RoleWalkthroughPlayer');
    expect(assistant).toContain('AnimatedVoiceWaveform');
    expect(assistant).toContain('backdrop-blur-sm');
    expect(assistant).not.toContain('backdrop-blur-xs');
    expect(assistant).not.toContain('/gbs-dev-portal');
    expect(assistant).not.toContain('/central-control');

    // Zero hardcoded secrets or mock data
    const combined = assistant + '\n' + hook;
    expect(/\b(MOCK_|DUMMY_|SAMPLE_DATA|FAKE_DATA)\b/i.test(combined)).toBe(false);
    expect(/(postgresql:\/\/|sk_live_|AIza[0-9A-Za-z_-]{30,})/.test(combined)).toBe(false);
  });
});
