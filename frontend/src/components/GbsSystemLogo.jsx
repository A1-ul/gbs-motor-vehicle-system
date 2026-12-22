import React from 'react';

/**
 * Official GBS UIMDES System Emblem & Crest
 * Actual system mark (Crimson & Burnished Gold laurel + precision diagnostic shield & gear crest)
 * used consistently across the Sidebar, Main Login Page, Public Portal, and Reports.
 */
export default function GbsSystemLogo({ size = 56, showWordmark = false, lightText = true, subtitle = 'INTELLIGENCE TALKS TO WISDOM' }) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="GBS UIMDES Official Crest"
        className="shrink-0 drop-shadow-md"
      >
        <defs>
          <linearGradient id="gbsGoldGrad" x1="8" y1="6" x2="72" y2="74" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FCE18D" />
            <stop offset="50%" stopColor="#D49A2A" />
            <stop offset="100%" stopColor="#9A6412" />
          </linearGradient>
          <linearGradient id="gbsCrimsonGrad" x1="14" y1="12" x2="66" y2="68" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8C1424" />
            <stop offset="100%" stopColor="#4A060E" />
          </linearGradient>
        </defs>
        {/* Outer Gold Ring & Laurel Halo */}
        <circle cx="40" cy="40" r="36" fill="url(#gbsCrimsonGrad)" stroke="url(#gbsGoldGrad)" strokeWidth="3.2" />
        <circle cx="40" cy="40" r="30.5" stroke="url(#gbsGoldGrad)" strokeWidth="1" strokeDasharray="3 2.5" opacity="0.8" />
        {/* Crown Star */}
        <path d="M40 10L42.2 15.2L47.8 15.6L43.4 19.1L44.8 24.5L40 21.5L35.2 24.5L36.6 19.1L32.2 15.6L37.8 15.2L40 10Z" fill="url(#gbsGoldGrad)" />
        {/* Inner Precision Engineering Shield */}
        <path d="M24 28.5C24 27.2 25.1 26.2 26.4 26.2H53.6C54.9 26.2 56 27.2 56 28.5V43.8C56 54.4 48.2 61.6 40 65.5C31.8 61.6 24 54.4 24 43.8V28.5Z" fill="#3B050B" stroke="url(#gbsGoldGrad)" strokeWidth="2.2" />
        {/* Diagnostic Gear + Pulse Core */}
        <circle cx="40" cy="43" r="10.2" stroke="url(#gbsGoldGrad)" strokeWidth="2.4" />
        <path d="M40 29.8V33.2M40 52.8V56.2M26.8 43H30.2M49.8 43H53.2M30.7 33.7L33.1 36.1M46.9 49.9L49.3 52.3M49.3 33.7L46.9 36.1M33.1 49.9L30.7 52.3" stroke="url(#gbsGoldGrad)" strokeWidth="2.2" strokeLinecap="round" />
        {/* Telemetry Waveform */}
        <path d="M33.5 43H36.8L38.7 38.2L41.2 47.6L43.2 43H46.5" stroke="#FCE18D" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>

      {showWordmark && (
        <div className="leading-tight">
          <div className={`text-xl font-black tracking-wide ${lightText ? 'text-white' : 'text-[#6B0D18]'}`}>
            GBS <span className="text-[#D49A2A]">UIMDES</span>
          </div>
          {subtitle && (
            <div className={`text-[10px] font-bold tracking-[0.16em] uppercase ${lightText ? 'text-[#F6D78B]' : 'text-[#8C1424]'}`}>
              {subtitle}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
