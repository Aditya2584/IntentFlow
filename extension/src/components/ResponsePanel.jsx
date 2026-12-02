import React from 'react';

const OUTCOME_STYLE = {
  success: {
    title: 'Workflow Planned',
    bannerClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
    chipClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  },
  clarification_required: {
    title: 'Clarification Required',
    bannerClass: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
    chipClass: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  },
  approval_required: {
    title: 'Approval Required',
    bannerClass: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-200',
    chipClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
  },
  blocked: {
    title: 'Workflow Blocked',
    bannerClass: 'border-orange-500/35 bg-orange-500/10 text-orange-200',
    chipClass: 'bg-orange-500/20 text-orange-300 border-orange-500/30',
  },
  denied: {
    title: 'Permission Denied',
    bannerClass: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
    chipClass: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
  },
  unsupported: {
    title: 'Unsupported Request',
    bannerClass: 'border-slate-600/60 bg-slate-800/70 text-slate-200',
    chipClass: 'bg-slate-700/70 text-slate-300 border-slate-600',
  },
};

function MetaTag({ label, value }) {
  if (!value) return null;
  return (
    <div className="rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1.5">
      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div className="mt-0.5 truncate text-xs font-medium text-slate-200" title={String(value)}>
        {String(value)}
      </div>
    </div>
  );
}

const ERROR_META = {
  validation: {
    title: 'Validation Error',
    containerClass: 'border-amber-500/40 bg-amber-500/10 text-amber-100',
    titleClass: 'text-amber-100',
    badgeClass: 'border-amber-500/35 bg-amber-500/15 text-amber-200',
    textClass: 'text-amber-100/90',
    guidance: 'Check the highlighted field, entity, or constraint and rephrase your command.',
  },
  authentication: {
    title: 'Authentication Required (HTTP 401)',
    containerClass: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
    titleClass: 'text-rose-100',
    badgeClass: 'border-rose-500/30 bg-rose-500/15 text-rose-200',
    textClass: 'text-rose-200/90',
    guidance: null,
  },
  upstream_provider: {
    title: 'AI Provider Temporarily Unavailable',
    containerClass: 'border-orange-500/40 bg-orange-500/10 text-orange-100',
    titleClass: 'text-orange-100',
    badgeClass: 'border-orange-500/30 bg-orange-500/15 text-orange-200',
    textClass: 'text-orange-100/90',
    guidance: 'Your command is preserved below. Wait a few seconds and submit again.',
  },
  network: {
    title: 'Network Connection Failed',
    containerClass: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
    titleClass: 'text-rose-100',
    badgeClass: 'border-rose-500/30 bg-rose-500/15 text-rose-200',
    textClass: 'text-rose-200/90',
    guidance: 'Verify the IntentFlow backend is running and check the URL in Settings.',
  },
  timeout: {
    title: 'Request Timed Out',
    containerClass: 'border-orange-500/40 bg-orange-500/10 text-orange-100',
    titleClass: 'text-orange-100',
    badgeClass: 'border-orange-500/30 bg-orange-500/15 text-orange-200',
    textClass: 'text-orange-100/90',
    guidance: 'The backend took too long to respond. Retry your command or check server logs.',
  },
  cancelled: {
    title: 'Research Cancelled',
    containerClass: 'border-slate-600/60 bg-slate-800/70 text-slate-200',
    titleClass: 'text-slate-100',
    badgeClass: 'border-slate-600 bg-slate-700 text-slate-200',
    textClass: 'text-slate-300',
    guidance: 'You cancelled the running research workflow. No further pages were opened.',
  },
};

export function ResponsePanel({ submissionState, onOpenSettings, onCancelExecution }) {
  if (submissionState.loading) {
    return (
      <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs text-slate-200">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-400/30 border-t-indigo-400" />
            <span>Running autonomous research &amp; browser workflow...</span>
          </div>
          {onCancelExecution && (
            <button
              type="button"
              onClick={onCancelExecution}
              className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-500/25"
            >
              Cancel
            </button>
          )}
        </div>
        <div className="text-[11px] text-slate-400">
          Understanding request → Searching &amp; validating sources → Opening pages → Extracting &amp; comparing evidence
        </div>
      </div>
    );
  }

  if (submissionState.error) {
    const err = submissionState.error;
    const isAuthError = err.errorType === 'authentication';
    const errMeta = ERROR_META[err.errorType] || {
      title: 'Request Error',
      containerClass: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
      titleClass: 'text-rose-100',
      badgeClass: 'border-rose-500/30 bg-rose-500/15 text-rose-200',
      textClass: 'text-rose-200/90',
      guidance: null,
    };
    const details = Array.isArray(err.details)
      ? err.details
      : Array.isArray(err.result?.details)
        ? err.result.details
        : [];

    return (
      <div
        role="alert"
        className={`space-y-2.5 rounded-xl border p-3.5 text-xs ${errMeta.containerClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={`font-semibold ${errMeta.titleClass}`}>{errMeta.title}</span>
          <div className="flex items-center gap-1.5">
            {err.code && (
              <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${errMeta.badgeClass}`}>
                {err.code}
              </span>
            )}
            {err.httpStatus && (
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${errMeta.badgeClass}`}>
                HTTP {err.httpStatus}
              </span>
            )}
          </div>
        </div>

        <p className={`leading-relaxed ${errMeta.textClass}`}>{err.errorMessage}</p>

        {details.length > 0 && (
          <div className="space-y-1.5 rounded-lg border border-black/20 bg-slate-950/60 p-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider opacity-80">
              Validation Details ({details.length})
            </div>
            <ul className="space-y-1 text-[11px]">
              {details.map((item, idx) => (
                <li key={idx} className="leading-snug">
                  {item.label && (
                    <code className="mr-1.5 rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-200">
                      {item.label}
                    </code>
                  )}
                  <span>{item.message}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {errMeta.guidance && (
          <p className="text-[11px] opacity-85">{errMeta.guidance}</p>
        )}

        {(isAuthError || err.errorType === 'network') && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-md border border-white/25 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/20"
          >
            {isAuthError ? 'Select Local Dev Identity in Settings' : 'Open Backend Settings'}
          </button>
        )}
      </div>
    );
  }

  const res = submissionState.data;
  if (!res) {
    return null;
  }

  const style = OUTCOME_STYLE[res.outcomeStatus] || {
    title: res.outcomeStatus,
    bannerClass: 'border-slate-700 bg-slate-900 text-slate-200',
    chipClass: 'bg-slate-800 text-slate-300 border-slate-700',
  };

  const execStatus = res.execution?.executionStatus || null;
  const goalStatus = res.execution?.goalStatus || res.finalResponse?.goalStatus || null;
  const isExecutedCompleted = Boolean(
    res.execution?.executed &&
      (execStatus === 'COMPLETED' ||
        execStatus === 'PARTIAL' ||
        execStatus === 'GOAL_COMPLETED' ||
        execStatus === 'PARTIALLY_COMPLETED')
  );
  const isPartialExecution = Boolean(
    res.execution?.executed &&
      (execStatus === 'PARTIAL' ||
        execStatus === 'PARTIALLY_COMPLETED' ||
        goalStatus === 'PARTIALLY_COMPLETED')
  );
  const isExecutionFailed = Boolean(
    res.execution?.executed && (execStatus === 'FAILED' || execStatus === 'EXECUTION_FAILED')
  );
  const bannerTitle = isPartialExecution
    ? 'Workflow Partially Completed'
    : isExecutedCompleted
      ? 'Workflow Executed'
      : isExecutionFailed
        ? 'Workflow Execution Failed'
        : style.title;
  const bannerChip = isPartialExecution
    ? goalStatus || 'PARTIALLY_COMPLETED'
    : isExecutedCompleted
      ? goalStatus || 'GOAL_COMPLETED'
      : isExecutionFailed
        ? goalStatus || 'EXECUTION_FAILED'
        : res.outcomeStatus;
  const nodeResultById = new Map(
    (res.execution?.nodeResults || []).map((nr) => [nr.nodeId, nr])
  );
  const safeSourceUrl =
    res.finalResponse?.sourceUrl && /^https?:\/\//i.test(res.finalResponse.sourceUrl)
      ? res.finalResponse.sourceUrl
      : null;

  return (
    <div className="space-y-3">
      <div className={`rounded-xl border p-3 ${style.bannerClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">{bannerTitle}</span>
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${style.chipClass}`}>
            {bannerChip}
          </span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed opacity-95">{res.message}</p>
        {res.workflowId && (
          <p className="mt-2 border-t border-white/10 pt-2 text-[11px] opacity-85">
            {isExecutedCompleted ? (
              <>
                Executed read-only workflow <code className="font-mono">{res.workflowId}</code>
                {res.execution?.executionId ? (
                  <> (<code className="font-mono">{res.execution.executionId}</code>)</>
                ) : null}
                .
              </>
            ) : isExecutionFailed ? (
              <>
                Workflow <code className="font-mono">{res.workflowId}</code> started execution and stopped due to an error.
              </>
            ) : (
              <>
                Plan-only preview: workflow <code className="font-mono">{res.workflowId}</code> was constructed and saved in plan state, not executed.
              </>
            )}
          </p>
        )}
      </div>

      {res.finalResponse?.answer && (
        <section
          aria-label="Final Answer"
          className="min-w-0 max-w-full space-y-2.5 overflow-hidden rounded-xl border border-emerald-500/40 bg-emerald-950/35 p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Final Answer
            </h3>
            <span className="rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
              {isPartialExecution
                ? 'Partial · PARTIALLY_COMPLETED'
                : res.finalResponse.foundRequestedInfo
                  ? 'Grounded · GOAL_COMPLETED'
                  : 'Missing Info · PARTIALLY_COMPLETED'}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-slate-100">
            {res.finalResponse.answer}
          </p>

          {(res.finalResponse.selectedVariant || res.finalResponse.availableOptions?.length > 0) && (
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-emerald-500/20 bg-slate-950/60 p-2.5 text-[11px]">
              {res.finalResponse.selectedVariant && (
                <div>
                  <span className="font-semibold text-emerald-300">Selected Variant: </span>
                  <span className="text-slate-100">{res.finalResponse.selectedVariant}</span>
                </div>
              )}
              {res.finalResponse.availableOptions?.length > 0 && (
                <div>
                  <span className="font-semibold text-emerald-300">Available Options: </span>
                  <span className="text-slate-200">{res.finalResponse.availableOptions.join(', ')}</span>
                </div>
              )}
            </div>
          )}

          {!res.finalResponse.foundRequestedInfo && res.finalResponse.missingDetails && (
            <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
              {res.finalResponse.missingDetails}
            </p>
          )}

          {res.finalResponse.comparisonTable?.rows?.length > 0 && (() => {
            const table = res.finalResponse.comparisonTable;
            const subjectColumns =
              Array.isArray(table.subjectColumns) && table.subjectColumns.length > 0
                ? table.subjectColumns
                : (table.columns || []).slice(1).map((label, i) => ({
                    sourceId: `COL-${i + 1}`,
                    label,
                    sourceUrl: null,
                    domain: null,
                  }));

            return (
              <div className="space-y-1.5">
                {subjectColumns.length >= 2 && (
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Comparison ({subjectColumns.length} sources)</span>
                    <span>Scroll table horizontally if needed</span>
                  </div>
                )}
                <div className="w-full max-w-full overflow-x-auto rounded-lg border border-emerald-500/25 bg-slate-950/80">
                  <table className="w-max min-w-full table-auto border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/95 text-emerald-300">
                        <th className="min-w-[125px] max-w-[180px] border-r border-slate-800/80 px-3 py-2 align-top font-semibold break-words whitespace-normal">
                          {table.columns?.[0] || 'Criteria'}
                        </th>
                        {subjectColumns.map((col, idx) => {
                          const hasSafeUrl =
                            col.sourceUrl && /^https?:\/\//i.test(col.sourceUrl);
                          return (
                            <th
                              key={col.sourceId || idx}
                              className="min-w-[155px] max-w-[240px] border-r border-slate-800/60 px-3 py-2 align-top font-semibold break-words whitespace-normal last:border-r-0"
                            >
                              <div className="leading-snug">{col.label}</div>
                              {hasSafeUrl && (
                                <a
                                  href={col.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="mt-0.5 block truncate text-[10px] font-normal text-emerald-400/80 underline decoration-emerald-400/40 hover:text-emerald-200"
                                  title={col.sourceUrl}
                                >
                                  {col.domain || col.sourceUrl}
                                </a>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="border-b border-slate-800/70 last:border-b-0">
                          <td className="min-w-[125px] max-w-[180px] border-r border-slate-800/80 bg-slate-900/40 px-3 py-2 align-top font-medium text-slate-200 break-words whitespace-normal">
                            {row.criterion}
                          </td>
                          {row.values.map((cell, cIdx) => {
                            const isFound = cell.status === 'found';
                            const isUnavailable = cell.status === 'unavailable';
                            const cellClass = isFound
                              ? 'text-slate-100'
                              : isUnavailable
                                ? 'italic text-amber-300/90'
                                : 'italic text-slate-400';

                            return (
                              <td
                                key={cell.sourceId || cIdx}
                                className={`min-w-[155px] max-w-[240px] border-r border-slate-800/60 px-3 py-2 align-top leading-relaxed break-words whitespace-normal last:border-r-0 ${cellClass}`}
                                title={cell.evidenceExcerpt || undefined}
                              >
                                <div>{cell.value}</div>
                                {cell.priceContext && (
                                  <div className="mt-0.5 text-[10px] text-slate-400">
                                    {cell.priceContext}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {res.finalResponse.differences?.length > 0 && (
            <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-[11px]">
              <div className="font-semibold text-emerald-300">Key Differences</div>
              <ul className="list-disc space-y-0.5 pl-4 text-slate-200">
                {res.finalResponse.differences.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {res.finalResponse.conflicts?.length > 0 && (
            <div className="space-y-1 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2 text-[11px] text-amber-100">
              <div className="font-semibold text-amber-300">Conflicting Information</div>
              <ul className="list-disc space-y-0.5 pl-4">
                {res.finalResponse.conflicts.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {res.finalResponse.missingInformation?.length > 0 && (
            <div className="space-y-1 rounded-lg border border-slate-700 bg-slate-900/70 p-2 text-[11px] text-slate-300">
              <div className="font-semibold text-slate-200">Missing / Unmentioned Information</div>
              <ul className="list-disc space-y-0.5 pl-4">
                {res.finalResponse.missingInformation.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {res.finalResponse.recommendation && (
            <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-2 text-[11px] text-indigo-100">
              <span className="font-semibold text-indigo-300">Recommendation: </span>
              <span>{res.finalResponse.recommendation}</span>
            </div>
          )}

          {res.finalResponse.searchSummary?.query && (
            <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/65 p-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sky-300">Web Search Performed</span>
                <span className="text-[10px] text-slate-400">
                  {res.finalResponse.searchSummary.results?.length || 0} results
                </span>
              </div>
              <div className="text-slate-300">
                Query: <code className="text-sky-200">{res.finalResponse.searchSummary.query}</code>
              </div>
            </div>
          )}

          {res.finalResponse.workflowTabs?.length > 0 && (
            <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/65 p-2 text-[10px]">
              <div className="font-semibold text-slate-300">
                Workflow Tabs Tracked ({res.finalResponse.workflowTabs.length})
              </div>
              <ul className="space-y-0.5 text-slate-400">
                {res.finalResponse.workflowTabs.map((t) => (
                  <li key={t.tabId} className="flex items-center justify-between gap-2">
                    <span className="truncate" title={t.url}>
                      {t.title || t.url}
                    </span>
                    <span className="shrink-0 uppercase text-slate-300">{t.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {res.finalResponse.sources?.length > 0 ? (
            <div className="space-y-1 border-t border-emerald-500/20 pt-2 text-[11px]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Research Sources ({res.finalResponse.sources.length})
              </div>
              <ul className="space-y-1">
                {res.finalResponse.sources.map((src) => {
                  const isSafe = /^https?:\/\//i.test(src.url || '');
                  return (
                    <li key={src.sourceId || src.url} className="flex items-center justify-between gap-2">
                      {isSafe ? (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate text-emerald-200 underline decoration-emerald-400/50 hover:text-emerald-100"
                          title={src.url}
                        >
                          {src.title || src.domain || src.url}
                        </a>
                      ) : (
                        <span className="truncate text-slate-400">{src.url}</span>
                      )}
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] uppercase ${src.extractionStatus === 'extracted'
                          ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                          : 'border-rose-500/30 bg-rose-500/15 text-rose-300'
                          }`}
                      >
                        {src.extractionStatus}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            safeSourceUrl && (
              <div className="flex items-center gap-1.5 border-t border-emerald-500/20 pt-2 text-[11px] text-emerald-200/90">
                <span className="shrink-0 text-slate-400">Source:</span>
                <a
                  href={safeSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate underline decoration-emerald-400/50 hover:text-emerald-100"
                  title={safeSourceUrl}
                >
                  {safeSourceUrl}
                </a>
              </div>
            )
          )}
        </section>
      )}

      {isExecutionFailed && res.execution?.error && (
        <section
          role="alert"
          className="space-y-1.5 rounded-xl border border-rose-500/40 bg-rose-950/35 p-3 text-xs text-rose-100"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
              Browser Execution Failed
            </span>
            {res.execution.error.code && (
              <code className="rounded border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] text-rose-200">
                {res.execution.error.code}
              </code>
            )}
          </div>
          <p className="text-xs leading-relaxed text-rose-100/95">
            {res.execution.error.message}
          </p>
          {res.execution.error.details?.recoverySuggestion && (
            <p className="rounded border border-rose-500/25 bg-rose-950/60 px-2 py-1 text-[11px] text-rose-200/90">
              {res.execution.error.details.recoverySuggestion}
            </p>
          )}
        </section>
      )}

      {res.command && (
        <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Submitted Command
            </span>
            {res.contextAttachment && (
              <span className="rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-300">
                {res.contextAttachment.attached
                  ? res.contextAttachment.domain
                    ? `${res.contextAttachment.domain} · ${res.contextAttachment.extractionStatus === 'extracted'
                      ? 'Content attached'
                      : 'Metadata only'
                    }`
                    : `Page ${res.contextAttachment.availabilityStatus}`
                  : 'No page context attached'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-200">{res.command}</p>
        </div>
      )}

      {(res.interpretationSummary || res.taskCategory || res.intentType || res.entity) && (
        <section className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Interpreted Intent
            </h3>
            {res.validation && (
              <span className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                Validated
              </span>
            )}
          </div>

          {res.interpretationSummary && (
            <p className="text-xs leading-relaxed text-slate-100">
              {res.interpretationSummary}
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <MetaTag label="Task Category" value={res.taskCategory} />
            <MetaTag label="Intent" value={res.intentType} />
            <MetaTag label="Target Entity" value={res.entity} />
            <MetaTag label="Expected Output" value={res.expectedResultType} />
          </div>
        </section>
      )}

      {res.clarificationQuestion && (
        <section className="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            Follow-Up Needed
          </h3>
          <p className="text-xs leading-relaxed text-amber-100">
            {res.clarificationQuestion}
          </p>
          {res.clarificationReasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-[11px] text-amber-200/90">
              {res.clarificationReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {res.unsupportedRequirements.length > 0 && (
        <section className="space-y-1.5 rounded-xl border border-slate-700 bg-slate-900/90 p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Unsupported Requirements
          </h3>
          <ul className="list-disc space-y-1 pl-4 text-xs text-slate-300">
            {res.unsupportedRequirements.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </section>
      )}

      {(res.workflowStatus || res.approvalStatus || res.riskLevel) && (
        <section className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Governance & Workflow Status
            </h3>
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] ${isExecutedCompleted
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                : isExecutionFailed
                  ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
                }`}
            >
              {isExecutedCompleted
                ? `Executed (${res.execution?.durationMs ?? 0}ms)`
                : isExecutionFailed
                  ? 'Execution Failed'
                  : 'Not Executed'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <MetaTag label="Workflow Status" value={res.workflowStatus} />
            <MetaTag label="Approval Status" value={res.approvalStatus} />
            <MetaTag
              label="Risk Assessment"
              value={
                res.riskLevel
                  ? `${res.riskLevel}${res.riskScore !== null ? ` (${res.riskScore}/100)` : ''}`
                  : null
              }
            />
            <MetaTag
              label="Execution Eligible"
              value={res.eligibleForExecution ? 'Yes (Ready)' : 'No'}
            />
          </div>

          {res.approvalRequestId && (
            <div className="rounded-md border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
              Approval Request ID:{' '}
              <code className="font-mono text-indigo-100">{res.approvalRequestId}</code>
            </div>
          )}

          {res.blockedReasons.length > 0 && (
            <div className="space-y-1 rounded-md border border-orange-500/30 bg-orange-500/10 p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-orange-300">
                Blocked Reasons
              </div>
              <ul className="list-disc space-y-1 pl-4 text-[11px] text-orange-100">
                {res.blockedReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {res.authorizationDeniedReasons.length > 0 && (
            <div className="space-y-1 rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                Authorization Denials
              </div>
              <ul className="list-disc space-y-1 pl-4 text-[11px] text-rose-100">
                {res.authorizationDeniedReasons.map((entry, idx) => (
                  <li key={idx}>
                    {entry.actionType || entry.stepId}: {entry.reason || 'Permission denied'}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {res.workflowNodes.length > 0 && (
        <section className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Constructed Workflow Nodes ({res.workflowNodes.length})
            </h3>
            <span className="text-[10px] text-slate-500">
              {res.workflowEdgesCount} edge{res.workflowEdgesCount === 1 ? '' : 's'}
            </span>
          </div>

          <ol className="space-y-2">
            {res.workflowNodes.map((node, index) => {
              const nodeExec = nodeResultById.get(node.nodeId);
              const badgeStatus = nodeExec?.status || node.status;
              const badgeClass =
                badgeStatus === 'COMPLETED'
                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                  : badgeStatus === 'FAILED'
                    ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                    : badgeStatus === 'SKIPPED'
                      ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                      : 'border-slate-700 bg-slate-900 text-slate-300';

              return (
                <li
                  key={node.nodeId || index}
                  className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-indigo-300">
                      {index + 1}. {node.actionType}
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badgeClass}`}>
                      {badgeStatus}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-snug text-slate-200">
                    {node.description}
                  </p>
                  {nodeExec?.error?.message && (
                    <p className="mt-1 text-[11px] text-rose-300">
                      {nodeExec.error.code ? `[${nodeExec.error.code}] ` : ''}
                      {nodeExec.error.message}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                    <span>
                      Tool: <code className="text-slate-300">{node.toolId}</code>
                    </span>
                    {node.toolCategory && <span>· {node.toolCategory}</span>}
                    {nodeExec?.validationStatus && <span>· {nodeExec.validationStatus}</span>}
                    {typeof nodeExec?.retryCount === 'number' && nodeExec.retryCount > 0 && (
                      <span>· {nodeExec.retryCount} retried</span>
                    )}
                    {typeof nodeExec?.durationMs === 'number' && nodeExec.status === 'COMPLETED' && (
                      <span>· {nodeExec.durationMs}ms</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}
