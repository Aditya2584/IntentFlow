import React from 'react';

const STATUS_BADGE = {
  connected: {
    label: 'Connected',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]',
    pillClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  connecting: {
    label: 'Connecting',
    dotClass: 'bg-amber-400 animate-pulse',
    pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  },
  disconnected: {
    label: 'Disconnected',
    dotClass: 'bg-rose-400',
    pillClass: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
};

export function HeaderBar({
  connectionState,
  onRetryHealth,
  settingsOpen,
  onToggleSettings,
}) {
  const badge = STATUS_BADGE[connectionState.status] || STATUS_BADGE.disconnected;

  return (
    <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-slate-950/95 px-3.5 py-2.5 backdrop-blur">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 via-blue-600 to-cyan-500 shadow-sm shadow-indigo-950/60">
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4 text-white"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="6.5" cy="12" r="2.5" />
              <circle cx="17.5" cy="12" r="2.5" />
              <path d="M9 12h6" />
              <path d="M12 5v2" />
              <path d="M12 17v2" />
            </svg>
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-slate-100">
              IntentFlow
            </h1>
            <p className="truncate text-[11px] text-slate-400">
              Workflow Planning Side Panel
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.pillClass}`}
            title={
              connectionState.status === 'connected'
                ? `${connectionState.service || 'IntentFlow Backend'} (${connectionState.latencyMs ?? 0}ms)`
                : connectionState.errorMessage || 'Backend status'
            }
          >
            <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
            <span>{badge.label}</span>
          </span>

          <button
            type="button"
            onClick={onRetryHealth}
            disabled={connectionState.status === 'connecting'}
            aria-label="Retry backend health check"
            title="Check backend connection"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg
              viewBox="0 0 24 24"
              className={`h-3.5 w-3.5 ${
                connectionState.status === 'connecting' ? 'animate-spin' : ''
              }`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
          </button>

          <button
            type="button"
            onClick={onToggleSettings}
            aria-expanded={settingsOpen}
            aria-label="Toggle backend settings"
            title="Extension Settings"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
              settingsOpen
                ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-300'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .66.39 1.26 1 1.51H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
}
