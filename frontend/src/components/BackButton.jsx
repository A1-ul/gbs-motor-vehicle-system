import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * GBS Universal Back Button (REQ-066):
 * Always placed at the top-left corner of every dedicated detail page.
 * Returns to the exact previous page preserving filters/tabs/scroll, with safe fallback for deep-links.
 */
export default function BackButton({ fallbackTo = '/', label = 'Back', className = '' }) {
  const navigate = useNavigate();
  const location = useLocation();

  const handleBack = () => {
    const fromState = location.state && location.state.from;
    if (fromState && typeof fromState === 'string') {
      navigate(fromState);
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate(fallbackTo);
  };

  return (
    <button
      type="button"
      onClick={handleBack}
      aria-label={label}
      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-bold transition shadow-sm ${className}`}
    >
      <ArrowLeft className="w-4 h-4 text-sky-400" />
      <span>{label}</span>
    </button>
  );
}
