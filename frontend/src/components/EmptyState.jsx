import React from 'react';
import { Inbox } from 'lucide-react';

/**
 * Standard truthful empty state across all GBS UIMDES dashboards (REQ-059).
 * Never displays fabricated sample records; always communicates genuine zero-record state cleanly.
 */
export default function EmptyState({
  title = 'No records available',
  description = 'Real records created by users in your organization will appear here automatically.',
  icon: Icon = Inbox,
  action = null
}) {
  return (
    <div className="p-6 rounded-xl bg-slate-950/60 border border-dashed border-slate-800 text-center space-y-2">
      <div className="w-10 h-10 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-slate-400">
        <Icon className="w-5 h-5" />
      </div>
      <div className="text-sm font-bold text-slate-200">{title}</div>
      {description && <p className="text-xs text-slate-400 max-w-md mx-auto">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}
