import React, { useState } from 'react';
import { parseResearchUrls } from '../services/browserContext.js';

function getDomainLabel(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function MultiSourcePanel({
  explicitUrls,
  selectedTabs,
  activeTabUrl,
  availableWindowTabs,
  sourceStatusesByUrl = {},
  onAddUrls,
  onRemoveUrl,
  onAddCurrentPage,
  onToggleSelectedTab,
  onLoadWindowTabs,
  onRefreshSources,
}) {
  const [expanded, setExpanded] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [showTabPicker, setShowTabPicker] = useState(false);

  const totalSources = explicitUrls.length + selectedTabs.length;

  function handleAddSubmit(event) {
    event.preventDefault();
    const parsed = parseResearchUrls(urlDraft);
    if (parsed.length === 0) return;
    onAddUrls(parsed);
    setUrlDraft('');
  }

  return (
    <section
      aria-label="Multi-source research sources"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex items-center gap-1.5 text-left text-[11px] font-semibold text-slate-200 hover:text-white"
        >
          <span>{expanded ? '▾' : '▸'}</span>
          <span>Research Sources</span>
          <span className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-200">
            {totalSources}
          </span>
        </button>

        <div className="flex items-center gap-1">
          {activeTabUrl && (
            <button
              type="button"
              onClick={onAddCurrentPage}
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-700"
            >
              + Current Page
            </button>
          )}
          <button
            type="button"
            onClick={onRefreshSources}
            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-slate-700"
          >
            Refresh
          </button>
        </div>
      </div>

      {(expanded || totalSources > 0) && (
        <div className="mt-2 space-y-2 border-t border-slate-800/80 pt-2">
          {expanded && (
            <form onSubmit={handleAddSubmit} className="flex gap-1.5">
              <input
                type="text"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="Paste one or more https:// URLs..."
                className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
              >
                Add
              </button>
            </form>
          )}

          {expanded && (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={async () => {
                  const next = !showTabPicker;
                  setShowTabPicker(next);
                  if (next) await onLoadWindowTabs();
                }}
                className="text-[10px] font-medium text-indigo-300 hover:text-indigo-200"
              >
                {showTabPicker ? 'Hide open tabs' : 'Select from open tabs'}
              </button>
              <span className="text-[10px] text-slate-500">
                HTTP/HTTPS read-only
              </span>
            </div>
          )}

          {showTabPicker && availableWindowTabs.length > 0 && (
            <div className="max-h-28 space-y-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/80 p-1.5">
              {availableWindowTabs.map((tab) => {
                const checked = selectedTabs.some((s) => s.tabId === tab.tabId);
                return (
                  <label
                    key={tab.tabId}
                    className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800/60"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleSelectedTab(tab)}
                      className="rounded border-slate-600 bg-slate-900 text-indigo-500"
                    />
                    <span className="truncate" title={tab.url}>
                      {tab.title} ({tab.domain})
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          {totalSources > 0 && (
            <ul className="space-y-1">
              {selectedTabs.map((tab) => {
                const execStatus = sourceStatusesByUrl[tab.url]?.extractionStatus;
                return (
                  <li
                    key={`tab-${tab.tabId}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-200" title={tab.url}>
                        {tab.domain || getDomainLabel(tab.url)}
                      </div>
                      <div className="truncate text-slate-500">{tab.url}</div>
                    </div>
                    <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[9px] text-indigo-200">
                      {execStatus || 'Selected tab'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleSelectedTab(tab)}
                      aria-label={`Remove ${tab.url}`}
                      className="text-slate-400 hover:text-rose-300"
                    >
                      ×
                    </button>
                  </li>
                );
              })}

              {explicitUrls.map((url) => {
                const statusInfo = sourceStatusesByUrl[url];
                const badgeText = statusInfo?.extractionStatus || 'URL';
                const badgeClass =
                  badgeText === 'extracted'
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                    : badgeText === 'failed' || badgeText === 'restricted'
                      ? 'border-rose-500/30 bg-rose-500/15 text-rose-300'
                      : 'border-slate-700 bg-slate-800 text-slate-300';
                return (
                  <li
                    key={url}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-200" title={url}>
                        {getDomainLabel(url)}
                      </div>
                      <div className="truncate text-slate-500">{url}</div>
                    </div>
                    <span className={`rounded border px-1.5 py-0.5 text-[9px] ${badgeClass}`}>
                      {badgeText}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveUrl(url)}
                      aria-label={`Remove ${url}`}
                      className="text-slate-400 hover:text-rose-300"
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
