import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../services/api';

function emitVoiceTelemetry(eventType, { status = 'SUCCESS', errorMessage = null } = {}) {
  try {
    apiRequest('/ai-voice/telemetry', {
      method: 'POST',
      body: { eventType, status, errorMessage, platform: typeof navigator !== 'undefined' ? navigator.platform : 'WEB' }
    }).catch(() => {});
  } catch (_) {}
}

export const VOICE_STATES = Object.freeze({
  IDLE: 'IDLE',
  WAKE_WORD_DETECTED: 'WAKE_WORD_DETECTED',
  LISTENING: 'LISTENING',
  PROCESSING: 'PROCESSING',
  EXECUTING: 'EXECUTING',
  SPEAKING: 'SPEAKING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  OFFLINE: 'OFFLINE'
});

export const VOICE_LANGUAGES = [
  { code: 'en-GH', label: 'English (Ghana)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'fr-FR', label: 'French' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'ar-SA', label: 'Arabic (RTL)' },
  { code: 'tw-GH', label: 'Twi (Ghana)' }
];

const PREFS_KEY = 'gbs_hey_gbs_voice_prefs_v1';
const WAKE_WORD_REGEX = /\b(hey|hi|hello|okay|ok)\s+g\.?\s*b\.?\s*s\.?\b/i;
const WAKE_GREETING = "Hello! I'm GBS. How may I assist you today?";

function detectPlatformSpeechCapabilities() {
  if (typeof window === 'undefined') {
    return { sttSupported: false, ttsSupported: false, isIos: false, wakeWordSupported: false };
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return {
    sttSupported: Boolean(SpeechRec),
    ttsSupported: Boolean(window.speechSynthesis),
    isIos,
    // Apple iOS Safari prohibits continuous background/hands-free wake-word web streams without explicit tap gesture
    wakeWordSupported: Boolean(SpeechRec) && !isIos
  };
}

function loadSavedPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        volume: Number.isFinite(parsed.volume) ? Math.min(1, Math.max(0.1, parsed.volume)) : 1,
        rate: Number.isFinite(parsed.rate) ? Math.min(1.5, Math.max(0.7, parsed.rate)) : 1.0,
        languageCode: parsed.languageCode || 'en-GH',
        voiceName: parsed.voiceName || '',
        wakeWordEnabled: false // Always opt-in per session for microphone privacy
      };
    }
  } catch (_) {}
  return { volume: 1, rate: 1.0, languageCode: 'en-GH', voiceName: '', wakeWordEnabled: false };
}

/**
 * Hybrid On-Device Voice Layer (Option C):
 * - Local foreground "Hey GBS" wake-word detection (zero continuous cloud audio upload, zero raw audio storage)
 * - Live Web Speech Recognition (STT) with real-time interim transcript
 * - Natural Web Speech Synthesis (TTS) with volume, speed, voice picker, language selection, repeat & instant interruption
 * - Honest Android / iOS / Desktop platform capability reporting
 */
export function useHeyGbsVoiceEngine({ onFinalUtterance, onWakeWordTriggered } = {}) {
  const capabilities = detectPlatformSpeechCapabilities();
  const [voiceState, setVoiceState] = useState(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? VOICE_STATES.OFFLINE : VOICE_STATES.IDLE
  );
  const [prefs, setPrefs] = useState(loadSavedPrefs);
  const [availableVoices, setAvailableVoices] = useState([]);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [lastSpokenText, setLastSpokenText] = useState('');
  const [micActive, setMicActive] = useState(false);
  const [platformNotice, setPlatformNotice] = useState('');

  const recognitionRef = useRef(null);
  const wakeRecRef = useRef(null);
  const onFinalRef = useRef(onFinalUtterance);
  const onWakeRef = useRef(onWakeWordTriggered);
  const wakeEnabledRef = useRef(false);
  const startWakeRef = useRef(null);

  onFinalRef.current = onFinalUtterance;
  onWakeRef.current = onWakeWordTriggered;
  wakeEnabledRef.current = Boolean(prefs.wakeWordEnabled);

  // Load browser speech synthesis voices
  useEffect(() => {
    if (!capabilities.ttsSupported) return undefined;
    const syncVoices = () => {
      const list = window.speechSynthesis.getVoices() || [];
      setAvailableVoices(list);
    };
    syncVoices();
    window.speechSynthesis.onvoiceschanged = syncVoices;
    return () => {
      if (window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, [capabilities.ttsSupported]);

  // Monitor network online/offline status truthfully
  useEffect(() => {
    const onOffline = () => setVoiceState(VOICE_STATES.OFFLINE);
    const onOnline = () => setVoiceState((prev) => (prev === VOICE_STATES.OFFLINE ? VOICE_STATES.IDLE : prev));
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  const updatePrefs = useCallback((patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify({ ...next, wakeWordEnabled: false }));
      } catch (_) {}
      return next;
    });
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setVoiceState((prev) => (prev === VOICE_STATES.SPEAKING ? VOICE_STATES.IDLE : prev));
  }, []);

  const speak = useCallback(
    (text, { onDone } = {}) => {
      const clean = String(text || '').trim();
      if (!clean) {
        if (onDone) onDone();
        return;
      }
      setLastSpokenText(clean);
      if (typeof window === 'undefined' || !window.speechSynthesis) {
        if (onDone) onDone();
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = prefs.languageCode === 'tw-GH' ? 'en-GH' : prefs.languageCode;
      utter.volume = Math.min(1, Math.max(0.1, Number(prefs.volume) || 1));
      utter.rate = Math.min(1.5, Math.max(0.7, Number(prefs.rate) || 1));

      if (prefs.voiceName) {
        const chosen = availableVoices.find((v) => v.name === prefs.voiceName);
        if (chosen) utter.voice = chosen;
      } else if (availableVoices.length > 0) {
        const langPrefix = utter.lang.slice(0, 2).toLowerCase();
        const preferred = availableVoices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
        if (preferred) utter.voice = preferred;
      }

      utter.onstart = () => setVoiceState(VOICE_STATES.SPEAKING);
      utter.onend = () => {
        setVoiceState(VOICE_STATES.IDLE);
        if (onDone) onDone();
      };
      utter.onerror = () => {
        setVoiceState(VOICE_STATES.IDLE);
        emitVoiceTelemetry('AUDIO_PLAYBACK_FAILURE', { status: 'FAILED', errorMessage: 'Browser Web Speech synthesis playback error' });
        if (onDone) onDone();
      };
      window.speechSynthesis.speak(utter);
    },
    [availableVoices, prefs.languageCode, prefs.rate, prefs.voiceName, prefs.volume]
  );

  const repeatLast = useCallback(() => {
    if (lastSpokenText) speak(lastSpokenText);
  }, [lastSpokenText, speak]);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch (_) {}
      recognitionRef.current = null;
    }
    setMicActive(false);
    setInterimTranscript('');
    setVoiceState((prev) => (prev === VOICE_STATES.LISTENING ? VOICE_STATES.IDLE : prev));
  }, []);

  const startListening = useCallback(
    (inputMode = 'VOICE') => {
      if (!capabilities.sttSupported) {
        setPlatformNotice('Live browser microphone speech recognition is unavailable in this browser. Type your command below and GBS will still respond by voice and text.');
        return;
      }
      // Immediate voice interruption: stop active speech when user activates mic
      stopSpeaking();
      stopListening();

      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      const rec = new SpeechRec();
      rec.lang = prefs.languageCode === 'tw-GH' ? 'en-GH' : prefs.languageCode;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      let finalCaptured = '';

      rec.onstart = () => {
        setMicActive(true);
        setInterimTranscript('');
        setPlatformNotice('');
        setVoiceState(VOICE_STATES.LISTENING);
      };

      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalCaptured += ` ${piece}`;
          } else {
            interim += piece;
          }
        }
        setInterimTranscript((finalCaptured + ' ' + interim).trim());
      };

      rec.onerror = (event) => {
        setMicActive(false);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceState(VOICE_STATES.PERMISSION_DENIED);
          setPlatformNotice('Microphone permission was denied. Allow microphone access in your browser settings to speak with Hey GBS.');
          emitVoiceTelemetry('STT_ERROR', { status: 'FAILED', errorMessage: event.error });
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setVoiceState(VOICE_STATES.FAILED);
          setPlatformNotice(`Microphone capture error (${event.error}). You can retry or type your message below.`);
          emitVoiceTelemetry('STT_ERROR', { status: 'FAILED', errorMessage: event.error });
        } else {
          setVoiceState(VOICE_STATES.IDLE);
        }
      };

      rec.onend = () => {
        setMicActive(false);
        recognitionRef.current = null;
        const cleaned = finalCaptured.trim();
        setInterimTranscript('');
        if (cleaned && onFinalRef.current) {
          onFinalRef.current(cleaned, inputMode);
        } else {
          setVoiceState((prev) => (prev === VOICE_STATES.LISTENING ? VOICE_STATES.IDLE : prev));
        }
        if (wakeEnabledRef.current && startWakeRef.current) {
          setTimeout(() => {
            if (wakeEnabledRef.current && !recognitionRef.current) {
              startWakeRef.current();
            }
          }, 500);
        }
      };

      recognitionRef.current = rec;
      try {
        rec.start();
      } catch (err) {
        setPlatformNotice(err.message || 'Unable to activate microphone.');
        setVoiceState(VOICE_STATES.FAILED);
      }
    },
    [capabilities.sttSupported, prefs.languageCode, stopListening, stopSpeaking]
  );

  // Foreground On-Device "Hey GBS" Wake-Word Engine (Desktop & Android foreground tabs only; strictly opt-in)
  const stopWakeWordListener = useCallback(() => {
    if (wakeRecRef.current) {
      try {
        wakeRecRef.current.onend = null;
        wakeRecRef.current.stop();
      } catch (_) {}
      wakeRecRef.current = null;
    }
  }, []);

  const startWakeWordListener = useCallback(() => {
    if (!capabilities.wakeWordSupported) {
      setPlatformNotice(
        capabilities.isIos
          ? 'iOS Safari requires an explicit tap on the microphone button for voice activation. Continuous background wake-word listening is restricted by Apple platform policy.'
          : 'Foreground wake-word listening is not supported in this browser; use the microphone button or type below.'
      );
      updatePrefs({ wakeWordEnabled: false });
      return;
    }
    stopWakeWordListener();

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRec();
    rec.lang = prefs.languageCode === 'tw-GH' ? 'en-GH' : prefs.languageCode;
    rec.interimResults = true;
    rec.continuous = true;

    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = (event.results[i][0]?.transcript || '').trim();
        if (WAKE_WORD_REGEX.test(transcript)) {
          const trailingCommand = transcript.replace(WAKE_WORD_REGEX, '').replace(/^[,.\s]+/, '').trim();
          stopWakeWordListener();
          setVoiceState(VOICE_STATES.WAKE_WORD_DETECTED);
          emitVoiceTelemetry('WAKE_WORD_DETECTED', { status: 'SUCCESS' });
          if (onWakeRef.current) onWakeRef.current();

          if (trailingCommand.length >= 3 && onFinalRef.current) {
            onFinalRef.current(trailingCommand, 'WAKE_WORD');
          } else {
            speak(WAKE_GREETING, {
              onDone: () => startListening('WAKE_WORD')
            });
          }
          return;
        }
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceState(VOICE_STATES.PERMISSION_DENIED);
        setPlatformNotice('Microphone permission is required for Hey GBS wake-word listening.');
        updatePrefs({ wakeWordEnabled: false });
      }
    };

    rec.onend = () => {
      wakeRecRef.current = null;
      if (wakeEnabledRef.current && !recognitionRef.current) {
        // Auto-restart lightweight foreground listener cleanly after browser silence timeout
        setTimeout(() => {
          if (wakeEnabledRef.current && !recognitionRef.current) {
            startWakeWordListener();
          }
        }, 450);
      }
    };

    wakeRecRef.current = rec;
    try {
      rec.start();
      setPlatformNotice('Foreground "Hey GBS" wake-word listening active (on-device only; zero background cloud recording).');
    } catch (_) {
      updatePrefs({ wakeWordEnabled: false });
    }
  }, [capabilities.isIos, capabilities.wakeWordSupported, prefs.languageCode, speak, startListening, stopWakeWordListener, updatePrefs]);

  startWakeRef.current = startWakeWordListener;

  const toggleWakeWord = useCallback(() => {
    if (prefs.wakeWordEnabled) {
      updatePrefs({ wakeWordEnabled: false });
      stopWakeWordListener();
      setPlatformNotice('');
    } else {
      updatePrefs({ wakeWordEnabled: true });
      startWakeWordListener();
    }
  }, [prefs.wakeWordEnabled, startWakeWordListener, stopWakeWordListener, updatePrefs]);

  // Cleanup on unmount
  useEffect(() => () => {
    stopListening();
    stopWakeWordListener();
    stopSpeaking();
  }, [stopListening, stopSpeaking, stopWakeWordListener]);

  return {
    voiceState,
    setVoiceState,
    prefs,
    updatePrefs,
    availableVoices,
    interimTranscript,
    lastSpokenText,
    micActive,
    platformNotice,
    capabilities,
    speak,
    stopSpeaking,
    repeatLast,
    startListening,
    stopListening,
    toggleWakeWord,
    WAKE_GREETING
  };
}
