import React, { useState, useEffect } from 'react';
import { X, Volume2, VolumeX, Send, BookOpen, AlertTriangle } from 'lucide-react';
import RoleWalkthroughPlayer from './RoleWalkthroughPlayer';
import { apiRequest } from '../services/api';

export default function GuideAndVoiceDrawer({ open, onClose, roleCode, machines = [] }) {
  const [guides, setGuides] = useState([]);
  const [question, setQuestion] = useState('');
  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [voiceReply, setVoiceReply] = useState(null);
  const [speaking, setSpeaking] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open || !roleCode) return;
    apiRequest(`/guides/role/${roleCode}`)
      .then((res) => setGuides(res.guides || []))
      .catch(() => setGuides([]));
  }, [open, roleCode]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  if (!open) return null;

  const speakText = (text) => {
    if (typeof window === 'undefined' || !window.speechSynthesis || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.98;
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  };

  const handleAsk = async (e) => {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest('/guides/voice-assistant/ask', {
        method: 'POST',
        body: {
          question,
          machineId: selectedMachineId || null
        }
      });
      setVoiceReply(res);
      speakText(res.spokenAnswer);
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex justify-end">
      <div className="w-full max-w-lg bg-gbs-900 border-l border-slate-800 h-full flex flex-col">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sky-400 font-bold">
            <BookOpen className="w-5 h-5" />
            <span>Role Walkthrough &amp; AI Voice Assistant</span>
          </div>
          <button onClick={() => { stopSpeech(); onClose(); }} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* Interactive Video-Style Role Walkthrough Player */}
          <RoleWalkthroughPlayer roleCode={roleCode} compact={true} />

          {/* Role Walkthrough Slides */}
          {guides.map((g) => (
            <div key={g.id} className="gbs-panel p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-white text-sm">{g.title}</h4>
                <button
                  type="button"
                  onClick={() => (speaking ? stopSpeech() : speakText(g.voice_script))}
                  className="gbs-btn-secondary py-1 px-2.5 text-xs"
                >
                  {speaking ? <VolumeX className="w-3.5 h-3.5 text-red-400" /> : <Volume2 className="w-3.5 h-3.5 text-sky-400" />}
                  <span>{speaking ? 'Stop' : 'Narrate Guide'}</span>
                </button>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{g.voice_script}</p>
              {Array.isArray(g.visual_steps) && g.visual_steps.length > 0 && (
                <ol className="space-y-1.5 pt-2 border-t border-slate-800">
                  {g.visual_steps.map((step, i) => (
                    <li key={i} className="text-xs text-slate-200 flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-sky-500/20 text-sky-300 font-bold flex items-center justify-center text-[10px]">
                        {i + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ))}

          {/* Interactive AI Voice Query */}
          <form onSubmit={handleAsk} className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-sky-300 text-sm">Ask AI Voice Assistant (Live DB Context)</h4>
            {machines.length > 0 && (
              <div>
                <label className="gbs-label">Optional Machine Context</label>
                <select
                  value={selectedMachineId}
                  onChange={(e) => setSelectedMachineId(e.target.value)}
                  className="gbs-input"
                >
                  <option value="">All Fleet / General Guidance</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.manufacturer_name} {m.model_name} ({m.vin_or_serial})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="gbs-label">Your Engineering or Safety Question</label>
              <textarea
                rows={3}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g. Which diagnostic cable matches this vehicle and how do I verify coolant pump P261B safely?"
                className="gbs-input"
              />
            </div>
            {err && (
              <div className="p-2 rounded bg-red-500/15 border border-red-500/30 text-xs text-red-300">{err}</div>
            )}
            <button type="submit" disabled={loading} className="gbs-btn-primary w-full">
              <Send className="w-4 h-4" />
              <span>{loading ? 'Analyzing Live DB Context...' : 'Ask & Speak Guidance'}</span>
            </button>
          </form>

          {voiceReply && (
            <div className="gbs-panel p-4 space-y-2 border-sky-500/40">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-sky-400">
                  Assistant Response ({voiceReply.roleCode})
                </span>
                <button
                  type="button"
                  onClick={() => (speaking ? stopSpeech() : speakText(voiceReply.spokenAnswer))}
                  className="text-xs text-sky-300 hover:underline flex items-center gap-1"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Replay Audio</span>
                </button>
              </div>
              <p className="text-sm text-white leading-relaxed">{voiceReply.spokenAnswer}</p>
              {voiceReply.safetyAdvisories?.map((a, idx) => (
                <div key={idx} className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                  <span>{a}</span>
                </div>
              ))}
              <p className="text-[11px] text-slate-400 pt-1">
                Voice Mode: {voiceReply.voiceSynthesis?.deliveryMode} (Server External TTS: {voiceReply.voiceSynthesis?.serverTtsProviderStatus})
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
