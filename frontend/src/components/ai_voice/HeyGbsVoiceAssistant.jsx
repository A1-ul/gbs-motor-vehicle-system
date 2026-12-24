import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  X,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  RotateCcw,
  Send,
  Settings2,
  Radio,
  Sparkles,
  BookOpen,
  ShieldCheck,
  Navigation,
  WifiOff,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import { useHeyGbsVoiceEngine, VOICE_STATES, VOICE_LANGUAGES } from '../../hooks/useHeyGbsVoiceEngine';
import RoleWalkthroughPlayer from '../RoleWalkthroughPlayer';
import { apiRequest } from '../../services/api';

const STATE_BADGE_MAP = {
  IDLE: { label: 'Ready · Say "Hey GBS" or tap Mic', color: 'bg-[#D49A2A]/20 text-[#FCE8B2] border-[#D49A2A]/50' },
  WAKE_WORD_DETECTED: { label: 'Wake Word "Hey GBS" Detected!', color: 'bg-amber-500/25 text-amber-200 border-amber-400' },
  LISTENING: { label: 'Listening to Your Voice...', color: 'bg-red-600/30 text-red-100 border-red-400 animate-pulse' },
  PROCESSING: { label: 'Reasoning & Verifying Context...', color: 'bg-sky-500/25 text-sky-100 border-sky-400' },
  EXECUTING: { label: 'Executing Authorized System Action...', color: 'bg-indigo-500/25 text-indigo-100 border-indigo-400' },
  SPEAKING: { label: 'GBS Speaking (Tap Mic or Stop to Interrupt)', color: 'bg-emerald-600/30 text-emerald-100 border-emerald-400' },
  SUCCESS: { label: 'Verified & Completed', color: 'bg-emerald-600/25 text-emerald-200 border-emerald-400' },
  FAILED: { label: 'Action Could Not Complete', color: 'bg-red-600/25 text-red-200 border-red-400' },
  PERMISSION_DENIED: { label: 'Permission Required / Restricted', color: 'bg-amber-600/30 text-amber-100 border-amber-400' },
  OFFLINE: { label: 'Offline — Network Unavailable', color: 'bg-slate-700 text-slate-200 border-slate-500' }
};

function AnimatedVoiceWaveform({ state }) {
  const active = ['WAKE_WORD_DETECTED', 'LISTENING', 'PROCESSING', 'EXECUTING', 'SPEAKING'].includes(state);
  const barColor =
    state === VOICE_STATES.LISTENING
      ? 'bg-red-400'
      : state === VOICE_STATES.SPEAKING
      ? 'bg-emerald-400'
      : state === VOICE_STATES.WAKE_WORD_DETECTED
      ? 'bg-[#FCE18D]'
      : 'bg-[#D49A2A]';

  const heights = active ? [18, 34, 24, 42, 28, 38, 20, 32, 16] : [8, 10, 12, 14, 12, 10, 8, 10, 8];

  return (
    <div
      aria-label={`Voice Waveform State: ${state}`}
      className="flex items-center justify-center gap-1.5 h-12 px-4 rounded-xl bg-black/30 border border-[#D49A2A]/35"
    >
      {heights.map((h, idx) => (
        <span
          key={idx}
          style={{
            height: `${h}px`,
            animationDelay: `${idx * 90}ms`
          }}
          className={`w-1.5 rounded-full transition-all duration-200 ${barColor} ${active ? 'animate-pulse' : 'opacity-55'}`}
        />
      ))}
    </div>
  );
}

/**
 * GBS Universal AI Voice Assistant Drawer ("Hey GBS" — Option A + Hybrid Option C):
 * - Voice + Text conversational interface with animated waveform, volume/speed/voice/language controls
 * - On-device foreground "Hey GBS" wake-word toggle & instant speech interruption
 * - Live dashboard tab & page navigation integrated with React Router
 * - Preserves Role Walkthrough Player & Operating Guides inside a dedicated tab
 */
export default function HeyGbsVoiceAssistant({ open, onClose, roleCode, machines = [] }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [activePanelTab, setActivePanelTab] = useState('assistant'); // 'assistant' | 'guides'
  const [showSettings, setShowSettings] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [sessionUid, setSessionUid] = useState('');
  const [navModules, setNavModules] = useState([]);
  const [guides, setGuides] = useState([]);
  const [messages, setMessages] = useState([
    {
      id: 'welcome',
      sender: 'GBS',
      text: "Hello! I'm GBS, your Universal AI Voice Assistant. Say \"Hey GBS\", tap the microphone, or type a request — I can answer questions, check live records, and open dashboard tabs for you.",
      status: 'CONVERSATION_ONLY',
      timestamp: new Date().toLocaleTimeString()
    }
  ]);
  const [busy, setBusy] = useState(false);
  const [stepUpPasswords, setStepUpPasswords] = useState({});
  const feedEndRef = useRef(null);
  const voiceRef = useRef(null);

  const appendMessage = useCallback((msg) => {
    setMessages((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, timestamp: new Date().toLocaleTimeString(), ...msg }
    ]);
  }, []);

  const handleUtterance = useCallback(
    async (rawText, inputMode = 'TEXT') => {
      const utterance = String(rawText || '').trim();
      const v = voiceRef.current;
      if (!utterance || !v) return;

      appendMessage({ sender: 'USER', text: utterance, inputMode });
      setTextInput('');

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineMsg = 'Network connection is currently unavailable. I cannot query live database records while offline, and I will not fabricate results.';
        appendMessage({ sender: 'GBS', text: offlineMsg, status: 'SERVICE_UNAVAILABLE' });
        v.setVoiceState(VOICE_STATES.OFFLINE);
        v.speak(offlineMsg);
        return;
      }

      setBusy(true);
      v.setVoiceState(VOICE_STATES.PROCESSING);

      try {
        // Phases 7-9 Central Rational AI Engine: PERCEIVE -> REASON -> PLAN -> ACT -> VERIFY -> RESPOND
        const res = await apiRequest('/ai-voice/converse', {
          method: 'POST',
          body: {
            sessionUid: sessionUid || null,
            utterance,
            inputMode,
            activeRoute: location.pathname,
            activeMachineId: selectedMachineId || null,
            languageCode: v.prefs.languageCode
          }
        });
        if (res.sessionUid && res.sessionUid !== sessionUid) {
          setSessionUid(res.sessionUid);
        }
        const replyText = res.spokenSummary || 'Completed.';
        const status = res.status || 'CONVERSATION_ONLY';
        const navigationTarget = res.navigationTarget || null;
        if (res.navigationAction === 'BACK') {
          navigate(-1);
        } else if (navigationTarget) {
          navigate(navigationTarget);
        }

        appendMessage({
          sender: 'GBS',
          text: replyText,
          status,
          navigationTarget,
          pendingConfirmation: res.pendingConfirmation || null
        });
        if (status === 'PERMISSION_DENIED') {
          v.setVoiceState(VOICE_STATES.PERMISSION_DENIED);
        } else if (status === 'SUCCESS') {
          v.setVoiceState(VOICE_STATES.SUCCESS);
        } else if (status === 'REQUIRES_CONFIRMATION') {
          v.setVoiceState(VOICE_STATES.EXECUTING);
        }
        v.speak(replyText);
      } catch (err) {
        const errMsg = err.message || 'I could not complete that request right now.';
        const denied = /restricted developer|permission/i.test(errMsg);
        appendMessage({ sender: 'GBS', text: errMsg, status: denied ? 'PERMISSION_DENIED' : 'FAILED' });
        v.setVoiceState(denied ? VOICE_STATES.PERMISSION_DENIED : VOICE_STATES.FAILED);
        v.speak(errMsg);
      } finally {
        setBusy(false);
      }
    },
    [appendMessage, location.pathname, navigate, selectedMachineId, sessionUid]
  );

  const handleConfirmationDecision = useCallback(
    async (msgId, confirmationUid, decision) => {
      const v = voiceRef.current;
      if (!confirmationUid || !v) return;
      setBusy(true);
      v.setVoiceState(VOICE_STATES.EXECUTING);
      try {
        const pw = stepUpPasswords[msgId] || '';
        const res = await apiRequest(`/ai-voice/confirmations/${confirmationUid}/respond`, {
          method: 'POST',
          body: decision === 'CONFIRM' && pw ? { decision, password: pw } : { decision }
        });
        if (res.navigationTarget) {
          navigate(res.navigationTarget);
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId
              ? { ...m, pendingConfirmation: { ...m.pendingConfirmation, status: decision === 'CONFIRM' ? 'EXECUTED' : 'CANCELLED' } }
              : m
          )
        );
        const replyText = res.spokenSummary || (decision === 'CONFIRM' ? 'Action confirmed and verified.' : 'Action cancelled.');
        appendMessage({ sender: 'GBS', text: replyText, status: res.status || 'SUCCESS' });
        v.setVoiceState(res.status === 'FAILED' ? VOICE_STATES.FAILED : VOICE_STATES.SUCCESS);
        v.speak(replyText);
      } catch (err) {
        const errMsg = err.message || 'Could not process confirmation.';
        appendMessage({ sender: 'GBS', text: errMsg, status: 'FAILED' });
        v.setVoiceState(VOICE_STATES.FAILED);
        v.speak(errMsg);
      } finally {
        setBusy(false);
      }
    },
    [appendMessage]
  );

  const voice = useHeyGbsVoiceEngine({
    onFinalUtterance: (text, mode) => handleUtterance(text, mode)
  });
  voiceRef.current = voice;

  // Close drawer cleanly on Escape key
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        voice.stopSpeaking();
        voice.stopListening();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, voice]);

  // Initialize session, role navigation map & guides when drawer opens
  useEffect(() => {
    if (!open || !roleCode) return;
    apiRequest('/ai-voice/sessions', {
      method: 'POST',
      body: { activeRoute: location.pathname, activeMachineId: selectedMachineId || null, languageCode: voice.prefs.languageCode }
    })
      .then((res) => {
        if (res?.session?.session_uid) setSessionUid(res.session.session_uid);
      })
      .catch(() => {});

    apiRequest('/ai-voice/registry/navigation-map')
      .then((res) => setNavModules(res?.navigationMap?.modules || []))
      .catch(() => setNavModules([]));

    apiRequest(`/guides/role/${roleCode}`)
      .then((res) => setGuides(res.guides || []))
      .catch(() => setGuides([]));
  }, [open, roleCode, location.pathname, selectedMachineId, voice.prefs.languageCode]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, voice.interimTranscript]);

  if (!open) return null;

  const badge = STATE_BADGE_MAP[voice.voiceState] || STATE_BADGE_MAP.IDLE;

  const syncPrefsToBackend = (patch) => {
    voice.updatePrefs(patch);
    if (sessionUid) {
      apiRequest(`/ai-voice/sessions/${sessionUid}/preferences`, {
        method: 'PATCH',
        body: {
          languageCode: patch.languageCode || voice.prefs.languageCode,
          voicePreferences: { ...voice.prefs, ...patch }
        }
      }).catch(() => {});
    }
  };

  const quickPrompts = [
    'How are you?',
    'Give me my live dashboard summary',
    navModules[1] ? `Open ${navModules[1].label}` : 'Open Diagnostics',
    'Open Notifications Center'
  ];

  return (
    <div
      data-hey-gbs-assistant="true"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex justify-end"
      onClick={() => { voice.stopSpeaking(); voice.stopListening(); onClose(); }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl h-full flex flex-col bg-[#24060A] text-[#FAF4EB] border-l-2 border-[#D49A2A] shadow-2xl"
      >
        {/* Top Royal Crimson & Gold Header */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-[#48060E] via-[#6B0D18] to-[#48060E] border-b border-[#D49A2A]/50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#FCE18D] to-[#D49A2A] text-[#28050A] flex items-center justify-center font-black shadow">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-black text-sm text-white tracking-wide flex items-center gap-2">
                <span>Hey GBS — Universal AI Voice Assistant</span>
              </div>
              <div className="text-[10px] text-[#FCE8B2] truncate">
                Voice + Text · Live Dashboard Navigation · Verified Real Data
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              aria-label="Voice Settings"
              title="Voice Settings (Volume, Speed, Voice, Language)"
              className={`p-2 rounded-lg border transition ${
                showSettings ? 'bg-[#D49A2A] text-[#28050A] border-[#FCE18D]' : 'bg-white/10 text-[#FCE8B2] border-white/20 hover:bg-white/20'
              }`}
            >
              <Settings2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => { voice.stopSpeaking(); voice.stopListening(); onClose(); }}
              aria-label="Close AI Voice Assistant"
              className="p-2 rounded-lg bg-white/10 hover:bg-red-700 text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Switch Tabs: Hey GBS Assistant vs Role Walkthrough & Guides */}
        <div className="px-4 pt-2.5 pb-2 bg-[#32080E] border-b border-[#D49A2A]/30 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActivePanelTab('assistant')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                activePanelTab === 'assistant' ? 'bg-[#D49A2A] text-[#28050A]' : 'bg-white/10 text-[#FCE8B2] hover:bg-white/15'
              }`}
            >
              <Mic className="w-3.5 h-3.5" /> Hey GBS Voice Chat
            </button>
            <button
              type="button"
              onClick={() => setActivePanelTab('guides')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                activePanelTab === 'guides' ? 'bg-[#D49A2A] text-[#28050A]' : 'bg-white/10 text-[#FCE8B2] hover:bg-white/15'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> Walkthrough &amp; Guides
            </button>
          </div>

          {/* Wake-Word Opt-In Toggle */}
          <button
            type="button"
            onClick={voice.toggleWakeWord}
            aria-pressed={voice.prefs.wakeWordEnabled}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 transition ${
              voice.prefs.wakeWordEnabled
                ? 'bg-emerald-600/30 border-emerald-400 text-emerald-200'
                : 'bg-white/5 border-[#D49A2A]/40 text-[#FCE8B2] hover:bg-white/10'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${voice.prefs.wakeWordEnabled ? 'animate-pulse text-emerald-300' : ''}`} />
            <span>{voice.prefs.wakeWordEnabled ? '"Hey GBS" ON' : '"Hey GBS" Wake'}</span>
          </button>
        </div>

        {/* Collapsible Voice Settings Panel (Volume, Speed, Voice, Language) */}
        {showSettings && (
          <div className="p-3.5 bg-[#1B0508] border-b border-[#D49A2A]/40 space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#F3CB6E] mb-1">
                  Volume ({Math.round(voice.prefs.volume * 100)}%)
                </label>
                <input
                  type="range"
                  min="0.1"
                  max="1"
                  step="0.05"
                  value={voice.prefs.volume}
                  onChange={(e) => syncPrefsToBackend({ volume: Number(e.target.value) })}
                  className="w-full accent-[#D49A2A]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#F3CB6E] mb-1">
                  Speaking Speed ({voice.prefs.rate.toFixed(2)}x)
                </label>
                <input
                  type="range"
                  min="0.7"
                  max="1.5"
                  step="0.05"
                  value={voice.prefs.rate}
                  onChange={(e) => syncPrefsToBackend({ rate: Number(e.target.value) })}
                  className="w-full accent-[#D49A2A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#F3CB6E] mb-1">Language &amp; Accent</label>
                <select
                  value={voice.prefs.languageCode}
                  onChange={(e) => syncPrefsToBackend({ languageCode: e.target.value })}
                  className="w-full rounded-lg bg-[#2E0A10] border border-[#D49A2A]/40 px-2.5 py-1.5 text-xs text-white"
                >
                  {VOICE_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>{l.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#F3CB6E] mb-1">Voice Persona</label>
                <select
                  value={voice.prefs.voiceName}
                  onChange={(e) => syncPrefsToBackend({ voiceName: e.target.value })}
                  className="w-full rounded-lg bg-[#2E0A10] border border-[#D49A2A]/40 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="">System Default (Auto-Match Language)</option>
                  {voice.availableVoices.slice(0, 40).map((v) => (
                    <option key={`${v.name}-${v.lang}`} value={v.name}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {activePanelTab === 'assistant' ? (
          <>
            {/* Live State Indicator + Animated Waveform */}
            <div className="px-4 py-3 bg-[#2B070D] border-b border-[#D49A2A]/25 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 ${badge.color}`}>
                  {voice.voiceState === VOICE_STATES.OFFLINE ? <WifiOff className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                  <span>{badge.label}</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={voice.repeatLast}
                    disabled={!voice.lastSpokenText}
                    aria-label="Repeat Last Response"
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3 text-[#FCE18D]" /> Repeat
                  </button>
                  <button
                    type="button"
                    onClick={voice.stopSpeaking}
                    aria-label="Stop Speaking"
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-red-700 text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <VolumeX className="w-3 h-3 text-red-300" /> Stop
                  </button>
                </div>
              </div>

              <AnimatedVoiceWaveform state={voice.voiceState} />

              {voice.platformNotice && (
                <div className="text-[11px] px-2.5 py-1.5 rounded-lg bg-[#D49A2A]/15 border border-[#D49A2A]/40 text-[#FCE8B2]">
                  {voice.platformNotice}
                </div>
              )}

              {machines.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase text-[#F3CB6E] shrink-0">Active Vehicle:</span>
                  <select
                    value={selectedMachineId}
                    onChange={(e) => setSelectedMachineId(e.target.value)}
                    className="flex-1 rounded-lg bg-[#1A0407] border border-[#D49A2A]/35 px-2.5 py-1 text-xs text-white"
                  >
                    <option value="">All Fleet / General Context</option>
                    {machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.manufacturer_name} {m.model_name} ({m.vin_or_serial})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Live Transcript & Conversation Feed */}
            <div data-scroll-container="hey-gbs-chat-feed" className="flex-1 overflow-y-auto p-4 space-y-3">
              {messages.map((m) => (
                <div key={m.id} className={`flex flex-col ${m.sender === 'USER' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow ${
                      m.sender === 'USER'
                        ? 'bg-gradient-to-r from-[#D49A2A] to-[#B57B16] text-[#28050A] font-semibold'
                        : 'bg-[#360A11] border border-[#D49A2A]/35 text-[#FAF4EB]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[10px] opacity-75 mb-1">
                      <span className="font-bold">{m.sender === 'USER' ? `You (${m.inputMode || 'TEXT'})` : 'GBS Assistant'}</span>
                      <span>{m.timestamp}</span>
                    </div>
                    <p>{m.text}</p>

                    {m.navigationTarget && (
                      <button
                        type="button"
                        onClick={() => navigate(m.navigationTarget)}
                        className="mt-2 px-2.5 py-1 rounded-lg bg-[#D49A2A] text-[#28050A] font-bold text-[11px] inline-flex items-center gap-1"
                      >
                        <Navigation className="w-3 h-3" /> Opened: {m.navigationTarget}
                      </button>
                    )}

                    {m.pendingConfirmation && m.pendingConfirmation.status === 'PENDING' && (
                      <div className="mt-2 p-2 rounded-lg bg-black/30 border border-[#D49A2A]/50 space-y-2">
                        <div className="text-[10px] font-bold uppercase text-[#FCE18D]">
                          Confirmation Required ({m.pendingConfirmation.riskLevel})
                        </div>
                        {m.pendingConfirmation.requiresStepUpPassword && (
                          <input
                            type="password"
                            value={stepUpPasswords[m.id] || ''}
                            onChange={(e) => setStepUpPasswords((prev) => ({ ...prev, [m.id]: e.target.value }))}
                            placeholder="Enter your password to authorize high-risk action"
                            className="w-full rounded px-2 py-1 text-[11px] bg-[#1A0407] border border-[#D49A2A]/45 text-white"
                          />
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleConfirmationDecision(m.id, m.pendingConfirmation.confirmationUid, 'CONFIRM')}
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px]"
                          >
                            Confirm &amp; Execute
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleConfirmationDecision(m.id, m.pendingConfirmation.confirmationUid, 'CANCEL')}
                            className="px-2.5 py-1 rounded bg-white/15 hover:bg-red-700 text-white font-semibold text-[11px]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {m.sender === 'GBS' && m.status && m.status !== 'CONVERSATION_ONLY' && (
                      <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-bold">
                        {m.status === 'SUCCESS' ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <AlertTriangle className="w-3 h-3 text-amber-400" />
                        )}
                        <span className="uppercase tracking-wider text-[#FCE18D]">{m.status}</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {voice.interimTranscript && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl px-3.5 py-2 text-xs italic bg-[#D49A2A]/25 border border-[#D49A2A]/50 text-[#FCE8B2]">
                    Listening: “{voice.interimTranscript}”...
                  </div>
                </div>
              )}
              <div ref={feedEndRef} />
            </div>

            {/* Quick Voice / Tap Prompts + Microphone & Text Composer */}
            <div className="p-3.5 bg-[#1B0508] border-t border-[#D49A2A]/40 space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {quickPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={busy}
                    onClick={() => handleUtterance(p, 'TEXT')}
                    className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#360A11] hover:bg-[#52101A] border border-[#D49A2A]/40 text-[#FCE8B2] transition"
                  >
                    {p}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleUtterance(textInput, 'TEXT');
                }}
                className="flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={() => (voice.micActive ? voice.stopListening() : voice.startListening('VOICE'))}
                  aria-label={voice.micActive ? 'Stop Microphone' : 'Speak to Hey GBS'}
                  title={voice.micActive ? 'Stop Listening' : 'Tap to Speak (Interrupts Active Speech)'}
                  className={`p-3 rounded-xl font-bold transition shadow-lg shrink-0 ${
                    voice.micActive
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'bg-gradient-to-br from-[#FCE18D] to-[#D49A2A] text-[#28050A] hover:brightness-110'
                  }`}
                >
                  {voice.micActive ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </button>

                <input
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder='Speak or type... e.g. "Open Diagnostics" or "How many vehicles?"'
                  className="flex-1 rounded-xl bg-[#2E0A10] border border-[#D49A2A]/45 px-3.5 py-2.5 text-xs text-white placeholder-[#E6C89A]/60 focus:outline-none focus:border-[#FCE18D]"
                />

                <button
                  type="submit"
                  disabled={busy || !textInput.trim()}
                  aria-label="Send Message to GBS"
                  className="p-3 rounded-xl bg-[#7C101E] hover:bg-[#9E1628] disabled:opacity-40 text-white border border-[#D49A2A]/50 transition shrink-0"
                >
                  <Send className="w-4 h-4 text-[#FCE18D]" />
                </button>
              </form>
            </div>
          </>
        ) : (
          /* Existing Role Walkthrough Player & Operating Guides Preserved 100% */
          <div data-scroll-container="hey-gbs-guides-feed" className="flex-1 overflow-y-auto p-4 space-y-5">
            <RoleWalkthroughPlayer roleCode={roleCode} compact={true} />

            {guides.map((g) => (
              <div key={g.id} className="rounded-xl p-4 bg-[#32080E] border border-[#D49A2A]/35 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-bold text-white text-sm">{g.title}</h4>
                  <button
                    type="button"
                    onClick={() => (voice.voiceState === VOICE_STATES.SPEAKING ? voice.stopSpeaking() : voice.speak(g.voice_script))}
                    className="px-2.5 py-1 rounded-lg bg-[#D49A2A]/20 border border-[#D49A2A]/50 text-[#FCE18D] text-xs font-bold inline-flex items-center gap-1"
                  >
                    {voice.voiceState === VOICE_STATES.SPEAKING ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    <span>{voice.voiceState === VOICE_STATES.SPEAKING ? 'Stop' : 'Narrate'}</span>
                  </button>
                </div>
                <p className="text-xs text-[#F4E3CE] leading-relaxed">{g.voice_script}</p>
                {Array.isArray(g.visual_steps) && g.visual_steps.length > 0 && (
                  <ol className="space-y-1.5 pt-2 border-t border-[#D49A2A]/25">
                    {g.visual_steps.map((step, i) => (
                      <li key={i} className="text-xs text-[#FAF4EB] flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-[#D49A2A]/25 text-[#FCE18D] font-bold flex items-center justify-center text-[10px] shrink-0">
                          {i + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
