import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, RotateCcw, Volume2, VolumeX, Film } from 'lucide-react';
import { apiRequest } from '../services/api';

/**
 * Synchronized Presentational Walkthrough Video-Style Player per Role (REQ-077).
 * Plays timed visual slides with real engineering photography, animated chapter progress,
 * captions, and synchronized Web Speech API AI voice narration (never exposes DEVELOPER).
 */
export default function RoleWalkthroughPlayer({ roleCode = 'ENGINEER', compact = false }) {
  const [walkthrough, setWalkthrough] = useState(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1.0);
  const [progressPct, setProgressPct] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => {
    const safeRole = roleCode === 'DEVELOPER' ? 'ENGINEER' : (roleCode || 'ENGINEER');
    setPlaying(false);
    setSlideIdx(0);
    setProgressPct(0);
    apiRequest(`/guides/walkthrough/${encodeURIComponent(safeRole)}`)
      .then((res) => setWalkthrough(res.walkthrough || null))
      .catch(() => setWalkthrough(null));
  }, [roleCode]);

  const chapters = walkthrough?.chapters || [];
  const current = chapters[slideIdx] || null;

  const stopSpeech = useCallback(() => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speakChapter = useCallback((chapter) => {
    if (muted || !chapter || typeof window === 'undefined' || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(`${chapter.title}. ${chapter.narration}`);
    utter.rate = speed;
    window.speechSynthesis.speak(utter);
  }, [muted, speed]);

  useEffect(() => {
    return () => {
      stopSpeech();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [stopSpeech]);

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (!playing || !current) return undefined;

    speakChapter(current);
    const durationMs = Math.max((current.durationSec || 12) * 1000 / speed, 4000);
    const started = Date.now();
    setProgressPct(0);

    timerRef.current = setInterval(() => {
      const pct = Math.min(((Date.now() - started) / durationMs) * 100, 100);
      setProgressPct(pct);
      if (pct >= 100) {
        clearInterval(timerRef.current);
        if (slideIdx < chapters.length - 1) {
          setSlideIdx((i) => i + 1);
        } else {
          setPlaying(false);
        }
      }
    }, 150);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [playing, slideIdx, current, chapters.length, speed, speakChapter]);

  if (!walkthrough || chapters.length === 0) {
    return null;
  }

  const handleTogglePlay = () => {
    if (playing) {
      stopSpeech();
      setPlaying(false);
    } else {
      if (slideIdx >= chapters.length - 1 && progressPct >= 100) {
        setSlideIdx(0);
      }
      setPlaying(true);
    }
  };

  const handleJump = (nextIdx) => {
    stopSpeech();
    setSlideIdx(nextIdx);
    setProgressPct(0);
  };

  return (
    <div className="gbs-panel overflow-hidden border-sky-500/35">
      <div className="px-4 py-2.5 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-bold text-sky-300">
          <Film className="w-4 h-4" />
          <span>{walkthrough.displayName} — Interactive Presentational Walkthrough</span>
        </div>
        <span className="font-mono text-[11px] text-slate-400">
          Chapter {slideIdx + 1}/{chapters.length} • {walkthrough.totalDurationSec}s
        </span>
      </div>

      {/* Video-style Presentation Viewport */}
      <div className={`relative ${compact ? 'h-48' : 'h-64 sm:h-72'} overflow-hidden bg-slate-950`}>
        <img
          src={current.imageUrl}
          alt={current.title}
          className={`w-full h-full object-cover transition-transform duration-1000 ${playing ? 'scale-105 opacity-55' : 'opacity-45'}`}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-gbs-950 via-gbs-950/75 to-transparent p-4 sm:p-6 flex flex-col justify-end space-y-2">
          <span className="px-2 py-0.5 rounded bg-sky-500/25 border border-sky-400/40 text-sky-200 font-mono text-[10px] w-fit">
            STEP {slideIdx + 1} OF {chapters.length} {playing ? '• NARRATING LIVE' : '• READY'}
          </span>
          <h4 className="text-base sm:text-xl font-extrabold text-white">{current.title}</h4>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed max-w-3xl">{current.narration}</p>
          {current.keyAction && (
            <div className="text-[11px] font-mono text-emerald-300">
              Key Action: {current.keyAction}
            </div>
          )}
        </div>
      </div>

      {/* Animated Timeline Progress Bar */}
      <div className="h-1.5 bg-slate-800 w-full">
        <div
          className="h-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-150"
          style={{ width: `${Math.round(((slideIdx + progressPct / 100) / chapters.length) * 100)}%` }}
        />
      </div>

      {/* Transport & Voice Controls */}
      <div className="p-3 bg-slate-950/90 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleJump(Math.max(0, slideIdx - 1))}
            disabled={slideIdx === 0}
            className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
            aria-label="Previous chapter"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleTogglePlay}
            className="gbs-btn-primary py-1.5 px-3 text-xs"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{playing ? 'Pause Walkthrough' : 'Play Walkthrough'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleJump(Math.min(chapters.length - 1, slideIdx + 1))}
            disabled={slideIdx >= chapters.length - 1}
            className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
            aria-label="Next chapter"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => { handleJump(0); setPlaying(true); }}
            className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
            aria-label="Replay walkthrough"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => { if (!muted) stopSpeech(); setMuted((m) => !m); }}
            className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-red-400" /> : <Volume2 className="w-3.5 h-3.5 text-sky-400" />}
            <span>{muted ? 'Muted' : 'AI Voice On'}</span>
          </button>
          <select
            aria-label="Narration speed"
            value={String(speed)}
            onChange={(e) => setSpeed(Number(e.target.value))}
            className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200"
          >
            <option value="0.9">0.9x</option>
            <option value="1">1.0x</option>
            <option value="1.15">1.15x</option>
          </select>
        </div>
      </div>

      {/* Clickable Chapter Pills */}
      <div className="px-3 pb-3 bg-slate-950/90 flex flex-wrap gap-1.5">
        {chapters.map((ch, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => handleJump(idx)}
            className={`px-2 py-1 rounded text-[10px] font-mono border transition ${
              idx === slideIdx
                ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {idx + 1}. {ch.shortTitle || ch.title}
          </button>
        ))}
      </div>
    </div>
  );
}
