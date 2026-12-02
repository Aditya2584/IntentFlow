import React from 'react';

function resolveContextBadge({ tabState, extractionState, shareMode, commandInput }) {
  if (shareMode === 'off') {
    return {
      label: 'Context off',
      dotClass: 'bg-slate-500',
      pillClass: 'border-slate-700 bg-slate-800/80 text-slate-300',
    };
  }

  if (tabState.detecting) {
    return {
      label: 'Detecting page...',
      dotClass: 'bg-amber-400 animate-pulse',
      pillClass: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
    };
  }

  if (tabState.status === 'permission_required' || extractionState.status === 'permission_required') {
    return {
      label: 'Permission needed',
      dotClass: 'bg-amber-400',
      pillClass: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
    };
  }

  if (tabState.status === 'restricted') {
    return {
      label: 'Restricted page',
      dotClass: 'bg-rose-400',
      pillClass: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
    };
  }

  if (tabState.status === 'unavailable') {
    return {
      label: 'Page unavailable',
      dotClass: 'bg-slate-400',
      pillClass: 'border-slate-700 bg-slate-800/80 text-slate-300',
    };
  }

  if (extractionState.status === 'failed') {
    return {
      label: 'Extraction failed',
      dotClass: 'bg-orange-400',
      pillClass: 'border-orange-500/35 bg-orange-500/10 text-orange-200',
    };
  }

  if (extractionState.status === 'extracted') {
    return {
      label: 'Page content available',
      dotClass: 'bg-emerald-400',
      pillClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
    };
  }

  if (commandInput?.trim() && !tabState.contextRequiredForInput && shareMode === 'auto') {
    return {
      label: 'Context not required',
      dotClass: 'bg-sky-400',
      pillClass: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
    };
  }

  return {
    label: 'Page detected',
    dotClass: 'bg-indigo-400',
    pillClass: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-200',
  };
}

export function BrowserContextBar({
  tabState,
  extractionState,
  shareMode,
  commandInput,
  onToggleShareMode,
  onRefreshContext,
  onGrantAccess,
  onQuickSummarize,
}) {
  const badge = resolveContextBadge({
    tabState,
    extractionState,
    shareMode,
    commandInput,
  });

  const isDetected = tabState.status === 'detected';
  const showQuickSummarize = isDetected && shareMode !== 'off';

  return (
    <section
      aria-label="Active browser context"
      className="border-b border-slate-800/90 bg-slate-900/75 px-3.5 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.pillClass}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
          <span>{badge.label}</span>
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleShareMode}
            title={
              shareMode === 'off'
                ? 'Active-page sharing is disabled'
                : 'Auto attaches active page only when relevant to your command'
            }
            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium transition ${
              shareMode === 'off'
                ? 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                : 'border-indigo-500/35 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/20'
            }`}
          >
            {shareMode === 'off' ? 'Page Context: Off' : 'Page Context: Auto'}
          </button>

          <button
            type="button"
            onClick={onRefreshContext}
            disabled={tabState.detecting}
            aria-label="Refresh active tab context"
            title="Refresh active tab context"
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-800 bg-slate-950 text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-50"
          >
            <svg
              viewBox="0 0 24 24"
              className={`h-3 w-3 ${tabState.detecting ? 'animate-spin' : ''}`}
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
        </div>
      </div>

      {isDetected && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            {tabState.favIconUrl ? (
              <img
                src={tabState.favIconUrl}
                alt=""
                className="h-4 w-4 shrink-0 rounded-sm"
              />
            ) : (
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4 shrink-0 text-slate-400"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18" />
                <path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z" />
              </svg>
            )}
            <div className="min-w-0">
              <div className="truncate text-[11px] font-medium text-slate-100" title={tabState.title}>
                {tabState.title || tabState.domain}
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                <span className="truncate">{tabState.domain}</span>
                {extractionState.status === 'extracted' && extractionState.data && (
                  <span className="shrink-0 text-emerald-400">
                    · {extractionState.data.headings?.length || 0} headings
                    {extractionState.data.selectedText ? ' · selection' : ''}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {extractionState.status === 'permission_required' && (
              <button
                type="button"
                onClick={onGrantAccess}
                className="rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-100 hover:bg-amber-500/25"
              >
                Grant Access
              </button>
            )}
            {showQuickSummarize && (
              <button
                type="button"
                onClick={onQuickSummarize}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-white"
              >
                Summarise
              </button>
            )}
          </div>
        </div>
      )}

      {(tabState.status === 'restricted' ||
        tabState.status === 'permission_required' ||
        tabState.status === 'unavailable' ||
        extractionState.status === 'failed' ||
        extractionState.status === 'permission_required') &&
        (tabState.reason || extractionState.errorMessage) && (
          <p className="mt-1.5 text-[11px] leading-snug text-slate-400">
            {extractionState.errorMessage || tabState.reason}
          </p>
        )}
    </section>
  );
}
