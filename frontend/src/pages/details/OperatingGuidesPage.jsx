import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Volume2, Mic, MicOff } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import RoleWalkthroughPlayer from '../../components/RoleWalkthroughPlayer';
import { useAuth, ROLE_META } from '../../context/AuthContext';
import { apiRequest } from '../../services/api';

export default function OperatingGuidesPage() {
  const { user } = useAuth();
  const [guides, setGuides] = useState([]);
  const [selectedRole, setSelectedRole] = useState(user?.roleCode || 'ENGINEER');
  const [question, setQuestion] = useState('');
  const [voiceAnswer, setVoiceAnswer] = useState('');
  const [listening, setListening] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest('/guides');
      setGuides(res.guides || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleVoiceInput = () => {
    const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SpeechRec) {
      setErr('Browser voice microphone input is unavailable here; type your question below for spoken AI guidance.');
      return;
    }
    setErr('');
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      if (transcript) setQuestion(transcript);
    };
    rec.start();
  };

  const handleAskVoice = async (e) => {
    e.preventDefault();
    if (!question.trim()) return;
    setErr('');
    try {
      const res = await apiRequest('/guides/voice-assistant/ask', {
        method: 'POST',
        body: { question: question.trim() }
      });
      setVoiceAnswer(res.spokenAnswer || '');
      if (typeof window !== 'undefined' && window.speechSynthesis && res.spokenAnswer) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.spokenAnswer));
      }
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <DetailPageLayout
      title="GBS Operating Guides, Presentational Walkthroughs & AI Voice"
      subtitle="Role-tailored interactive walkthrough presentations and synchronized AI voice assistant (Developer platform strictly excluded)"
      breadcrumbs={[{ label: 'Dashboard' }, { label: 'Operating Guide' }]}
      loading={loading}
      error={err}
      onRefresh={load}
      headerActions={
        <select
          aria-label="Select Role Walkthrough"
          value={selectedRole}
          onChange={(e) => setSelectedRole(e.target.value)}
          className="gbs-input py-1.5 text-xs w-56"
        >
          {Object.entries(ROLE_META).map(([code, meta]) => (
            <option key={code} value={code}>Walkthrough: {meta.shortLabel}</option>
          ))}
        </select>
      }
    >
      <div className="space-y-6 text-xs">
        <RoleWalkthroughPlayer roleCode={selectedRole} />

        <form onSubmit={handleAskVoice} className="gbs-panel p-5 space-y-3 border-sky-500/30">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Mic className="w-4 h-4" /> Ask GBS AI Voice Assistant ({user?.roleCode || 'Role'})
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about cable matching, 3D exploded views, physical tests, safe repair steps, or approvals..."
              className="gbs-input flex-1 min-w-[240px]"
            />
            <button type="button" onClick={handleVoiceInput} className="gbs-btn-secondary text-xs">
              {listening ? <MicOff className="w-4 h-4 text-red-400" /> : <Mic className="w-4 h-4 text-sky-400" />}
              <span>{listening ? 'Listening...' : 'Speak'}</span>
            </button>
            <button type="submit" className="gbs-btn-primary text-xs">
              <Volume2 className="w-4 h-4" /> Ask &amp; Narrate
            </button>
          </div>
          {voiceAnswer && (
            <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 text-slate-100 leading-relaxed">
              {voiceAnswer}
            </div>
          )}
        </form>

        <div className="grid md:grid-cols-2 gap-4">
          {guides.map((g) => (
            <div key={g.id} className="gbs-panel p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sky-300 flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5" /> {g.display_name}</span>
                <span className="font-mono text-slate-400">{g.presentation_duration_sec}s walkthrough</span>
              </div>
              <h3 className="font-bold text-white text-sm">{g.title}</h3>
              <p className="text-slate-300 leading-relaxed">{g.voice_script}</p>
            </div>
          ))}
        </div>
      </div>
    </DetailPageLayout>
  );
}
