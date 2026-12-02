import React from 'react';

export function CommandComposer({
  value,
  onChange,
  onSubmit,
  isSubmitting,
  inputRef,
}) {
  const trimmedLength = value.trim().length;
  const canSubmit = trimmedLength > 0 && !isSubmitting;

  function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSubmit) {
        onSubmit();
      }
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    if (canSubmit) {
      onSubmit();
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit}
      className="border-t border-slate-800/90 bg-slate-950/95 p-3 backdrop-blur"
    >
      <label htmlFor="intentflow-command-input" className="sr-only">
        Natural-language command
      </label>
      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-2 transition focus-within:border-indigo-500/70 focus-within:ring-1 focus-within:ring-indigo-500/40">
        <textarea
          ref={inputRef}
          id="intentflow-command-input"
          rows={3}
          maxLength={2000}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isSubmitting}
          placeholder="Describe a workflow or query (e.g. Find all failed payments.)"
          className="w-full resize-none bg-transparent text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
        />

        <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
          <span className="text-[11px] text-slate-500">
            <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px] text-slate-300">
              Enter
            </kbd>{' '}
            to plan ·{' '}
            <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px] text-slate-300">
              Shift+Enter
            </kbd>{' '}
            newline
          </span>

          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            {isSubmitting ? (
              <>
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                <span>Planning...</span>
              </>
            ) : (
              <>
                <span>Analyze</span>
                <svg
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
