import React from 'react';
import HeyGbsVoiceAssistant from './ai_voice/HeyGbsVoiceAssistant';

/**
 * Backward-compatible wrapper mounted inside AppShell.jsx that opens the
 * upgraded Universal "Hey GBS" AI Voice Assistant + Role Walkthrough & Operating Guides.
 */
export default function GuideAndVoiceDrawer(props) {
  return <HeyGbsVoiceAssistant {...props} />;
}
