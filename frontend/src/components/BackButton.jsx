import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * GBS Universal Back Button (REQ-066 & CP-069):
 * Always placed at the top-left corner of dedicated pages.
 * Uses true browser history (navigate(-1)) whenever in-app history exists so Browser Back,
 * App Back, and Browser Forward stay 100% synchronized and trigger exact POP scroll restoration.
 * Safely falls back to location.state.from or fallbackTo on direct deep-link entry.
 */
export default function BackButton({ fallbackTo = '/', label = 'Back', className = '' }) {
  const navigate = useNavigate();
  const location = useLocation();

  const handleBack = () => {
    const historyIdx = window.history.state && typeof window.history.state.idx === 'number'
      ? window.history.state.idx
      : -1;

    if (historyIdx > 0) {
      navigate(-1);
      return;
    }

    const fromState = location.state && location.state.from;
    if (fromState && typeof fromState === 'string') {
      navigate(fromState);
      return;
    }

    navigate(fallbackTo);
  };

  return (
    <button
      type="button"
      onClick={handleBack}
      aria-label={label}
      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#6B0D18] hover:bg-[#8B1422] text-white border border-[#D49A2A]/60 text-xs font-bold transition shadow-sm ${className}`}
    >
      <ArrowLeft className="w-4 h-4 text-[#F3CB6E]" />
      <span>{label}</span>
    </button>
  );
}
