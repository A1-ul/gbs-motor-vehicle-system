import React from 'react';
import { AlertTriangle, RotateCcw, ArrowLeft } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected interface error occurred.'
    };
  }

  componentDidCatch(error, info) {
    try {
      fetch('/api/v1/health/client-errors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceLayer: 'FRONTEND',
          httpMethod: 'RENDER',
          requestPath: window.location?.pathname || '/',
          httpStatus: 500,
          errorCode: 'REACT_RENDER_BOUNDARY',
          message: String(error?.message || 'React ErrorBoundary caught render failure').slice(0, 800),
          clientContext: {
            componentStack: String(info?.componentStack || '').slice(0, 500)
          }
        })
      }).catch(() => {});
    } catch {
      // Non-fatal fallback
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#1C0408] text-[#FAF4EB]">
        <div className="max-w-lg w-full rounded-2xl border-2 border-[#D49A2A]/60 bg-[#2E070E] p-6 space-y-4 shadow-2xl text-xs">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-7 h-7 text-[#F3CB6E] shrink-0" />
            <div>
              <h1 className="text-base font-black text-white">Interface Recovery Mode</h1>
              <p className="text-[#FCE8B2] opacity-90">
                GBS UIMDES safely isolated an unexpected UI rendering error and recorded diagnostics for engineering review.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-black/35 border border-red-500/40 font-mono text-red-200 break-words">
            {this.state.errorMessage}
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="gbs-btn-primary py-2 px-4 inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reload Page
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                window.location.href = '/login';
              }}
              className="gbs-btn-secondary py-2 px-4 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Return to Main Login
            </button>
          </div>
        </div>
      </div>
    );
  }
}
