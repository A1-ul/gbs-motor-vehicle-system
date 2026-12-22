import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, ArrowDown } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth, ROLE_ROUTE_MAP } from '../context/AuthContext';

/**
 * GBS Floating & Accessible Reading Navigation Controls (CP-069):
 * Provides instant Back, Forward, Scroll-to-Top, and Scroll-to-Bottom controls
 * across all user dashboards and module/detail pages (strictly excluded from Developer Portal & Login).
 */
export default function ScrollNavControls({ excludedPrefixes = ['/login', '/signup'] }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [showTop, setShowTop] = useState(false);

  const isExcluded = excludedPrefixes.some(
    (prefix) => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`) || location.pathname.startsWith(prefix)
  );

  useEffect(() => {
    if (isExcluded) return undefined;
    const onScroll = () => {
      setShowTop((window.scrollY || 0) > 180);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [isExcluded, location.pathname]);

  if (isExcluded) return null;

  const fallbackRoute = ROLE_ROUTE_MAP[user?.roleCode] || '/';

  const handleBack = () => {
    const idx = window.history.state && typeof window.history.state.idx === 'number'
      ? window.history.state.idx
      : -1;
    if (idx > 0) {
      navigate(-1);
      return;
    }
    const fromState = location.state && location.state.from;
    if (fromState && typeof fromState === 'string') {
      navigate(fromState);
      return;
    }
    navigate(fallbackRoute);
  };

  const handleForward = () => {
    navigate(1);
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToBottom = () => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  };

  return (
    <div
      aria-label="Page Navigation and Scroll Controls"
      className="fixed bottom-4 right-4 z-30 flex items-center gap-1.5 p-1.5 rounded-full bg-[#48060E]/92 dark:bg-[#24060A]/95 border border-[#D49A2A]/60 shadow-xl backdrop-blur"
    >
      <button
        type="button"
        onClick={handleBack}
        title="Go Back"
        aria-label="Go Back to Previous Page"
        className="p-2 rounded-full text-[#FCE8B2] hover:bg-[#D49A2A] hover:text-[#28050A] transition"
      >
        <ArrowLeft className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={handleForward}
        title="Go Forward"
        aria-label="Go Forward to Next Page"
        className="p-2 rounded-full text-[#FCE8B2] hover:bg-[#D49A2A] hover:text-[#28050A] transition"
      >
        <ArrowRight className="w-4 h-4" />
      </button>
      <span className="w-px h-4 bg-[#D49A2A]/35" aria-hidden="true" />
      {showTop && (
        <button
          type="button"
          onClick={scrollToTop}
          title="Scroll to Top"
          aria-label="Scroll to Top of Page"
          className="p-2 rounded-full text-[#FCE8B2] hover:bg-[#D49A2A] hover:text-[#28050A] transition"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      )}
      <button
        type="button"
        onClick={scrollToBottom}
        title="Scroll to Bottom"
        aria-label="Scroll to Bottom of Page"
        className="p-2 rounded-full text-[#FCE8B2] hover:bg-[#D49A2A] hover:text-[#28050A] transition"
      >
        <ArrowDown className="w-4 h-4" />
      </button>
    </div>
  );
}
