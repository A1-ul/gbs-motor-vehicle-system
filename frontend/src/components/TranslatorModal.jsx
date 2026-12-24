import React, { useEffect, useRef, useState } from 'react';
import { X, Languages, Camera, Volume2, RefreshCw, BookOpen } from 'lucide-react';
import { apiRequest } from '../services/api';
import { SYSTEM_LANGUAGES, useLanguage } from '../context/LanguageContext';

export default function TranslatorModal({ open, onClose }) {
  const { language, setLanguage } = useLanguage();
  const [mode, setMode] = useState('TEXT'); // TEXT | CAMERA
  const [targetLanguage, setTargetLanguage] = useState(language || 'en');
  const [inputText, setInputText] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraErr, setCameraErr] = useState('');
  const [capturedImage, setCapturedImage] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => {
    setTargetLanguage(language || 'en');
  }, [language]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const startCamera = async () => {
    setCameraErr('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraErr('Camera API is unavailable in this browser environment.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
    } catch {
      setCameraErr('Please allow camera access when prompted to scan signs or labels for live translation.');
    }
  };

  useEffect(() => {
    if (!open || mode !== 'CAMERA') {
      stopCamera();
      return undefined;
    }
    startCamera();
    return () => stopCamera();
  }, [open, mode]);

  const handleCaptureAndTranslate = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 360;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setCapturedImage(dataUrl);
    await runTranslation({ imageDataUrl: dataUrl });
  };

  const runTranslation = async ({ imageDataUrl = null } = {}) => {
    setErr('');
    setLoading(true);
    try {
      const res = await apiRequest('/translator/translate', {
        method: 'POST',
        body: {
          text: inputText,
          targetLanguage,
          imageDataUrl
        }
      });
      setResult(res.translation || null);
    } catch (e) {
      setErr(e.message || 'Translation failed.');
    } finally {
      setLoading(false);
    }
  };

  const speakMeaning = (phrase) => {
    try {
      if (typeof window === 'undefined' || !window.speechSynthesis || !phrase) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(phrase);
      utter.lang = targetLanguage;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore if speech synthesis unavailable
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div
        className="w-full max-w-3xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        style={{ backgroundColor: 'var(--gbs-surface)', borderColor: 'var(--gbs-border)', color: 'var(--gbs-text)' }}
      >
        <div className="px-5 py-3.5 bg-[#580712] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Languages className="w-5 h-5 text-[#F3CB6E]" />
            <div>
              <h3 className="font-extrabold text-sm">GBS Multi-Language &amp; Camera Visual Translator</h3>
              <p className="text-[11px] text-[#FCE8B2]">
                Switch system language or translate any word, sentence, or camera sign into plain meaning.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { stopCamera(); onClose(); }}
            aria-label="Close Translator"
            className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b" style={{ borderColor: 'var(--gbs-border)' }}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode('TEXT')}
                className={mode === 'TEXT' ? 'gbs-btn-primary py-1.5 px-3 text-xs' : 'gbs-btn-secondary py-1.5 px-3 text-xs'}
              >
                <BookOpen className="w-3.5 h-3.5" /> Word &amp; Sentence Translator
              </button>
              <button
                type="button"
                onClick={() => setMode('CAMERA')}
                className={mode === 'CAMERA' ? 'gbs-btn-primary py-1.5 px-3 text-xs' : 'gbs-btn-secondary py-1.5 px-3 text-xs'}
              >
                <Camera className="w-3.5 h-3.5" /> Camera Sign Translator
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-bold opacity-80">Target Language:</span>
              <select
                aria-label="Target Translation Language"
                value={targetLanguage}
                onChange={(e) => {
                  setTargetLanguage(e.target.value);
                  setLanguage(e.target.value);
                }}
                className="gbs-input py-1 px-2 text-xs w-40"
              >
                {SYSTEM_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {err && (
            <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-200">
              {err}
            </div>
          )}

          {mode === 'CAMERA' && (
            <div className="space-y-3 p-3 rounded-xl border" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">Live Camera Frame Capture</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={startCamera} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                    <RefreshCw className="w-3 h-3" /> Restart Camera
                  </button>
                  <button
                    type="button"
                    disabled={!cameraActive || loading}
                    onClick={handleCaptureAndTranslate}
                    className="gbs-btn-primary py-1 px-3 text-[11px] disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" /> Capture &amp; Translate
                  </button>
                </div>
              </div>
              {cameraErr && (
                <div className="p-2 rounded bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-200">
                  {cameraErr}
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-3">
                <video ref={videoRef} autoPlay muted playsInline className="w-full h-44 rounded-lg bg-black/80 object-cover border" />
                {capturedImage ? (
                  <img src={capturedImage} alt="Captured camera frame" className="w-full h-44 rounded-lg object-cover border" />
                ) : (
                  <div className="w-full h-44 rounded-lg border border-dashed flex items-center justify-center opacity-70">
                    Captured camera image preview appears here
                  </div>
                )}
              </div>
              <canvas ref={canvasRef} className="hidden" />
            </div>
          )}

          <div className="space-y-2">
            <label className="gbs-label" htmlFor="translator-input">
              {mode === 'CAMERA' ? 'Optional Observed Label / Text from Camera' : 'Enter Word, Diagnostic Message, or Sentence'}
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="translator-input"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="e.g. STOP engine coolant temperature warning high pressure"
                className="gbs-input flex-1 min-w-[240px]"
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => runTranslation({ imageDataUrl: mode === 'CAMERA' ? capturedImage || null : null })}
                className="gbs-btn-primary py-2 px-4"
              >
                {loading ? 'Translating...' : 'Translate & Explain'}
              </button>
            </div>
          </div>

          {result && (
            <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-mono uppercase opacity-75">
                    Engine: {result.engineMode} · Target: {result.targetLanguageName}
                  </div>
                  <div className="font-extrabold text-sm mt-1">{result.translatedSentence}</div>
                  <p className="mt-1 opacity-90">{result.explanationSummary}</p>
                </div>
                <button
                  type="button"
                  onClick={() => speakMeaning(result.translatedSentence)}
                  className="gbs-btn-secondary py-1.5 px-2.5 text-[11px] shrink-0"
                >
                  <Volume2 className="w-3.5 h-3.5" /> Speak
                </button>
              </div>

              {Array.isArray(result.wordBreakdown) && result.wordBreakdown.length > 0 && (
                <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--gbs-border)' }}>
                  <div className="font-bold text-[11px] uppercase tracking-wider opacity-80">Word-by-Word Breakdown</div>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {result.wordBreakdown.map((item, idx) => (
                      <div key={`${item.word}-${idx}`} className="p-2 rounded-lg border" style={{ borderColor: 'var(--gbs-border)' }}>
                        <span className="font-mono font-bold text-[#8B1422] dark:text-[#F3CB6E]">{item.word}</span>
                        <span className="opacity-75"> → {item.meaning}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
