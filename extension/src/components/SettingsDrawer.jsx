import React, { useEffect, useState } from 'react';
import {
  DEFAULT_BACKEND_URL,
  DEFAULT_DEV_PRINCIPAL_ID,
  DEV_PRINCIPAL_OPTIONS,
} from '../constants.js';

export function SettingsDrawer({
  isOpen,
  backendUrl,
  devPrincipalId,
  onSave,
  onClose,
}) {
  const [urlDraft, setUrlDraft] = useState(backendUrl);
  const [principalDraft, setPrincipalDraft] = useState(devPrincipalId);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setUrlDraft(backendUrl);
    setPrincipalDraft(devPrincipalId);
    setError('');
  }, [backendUrl, devPrincipalId, isOpen]);

  if (!isOpen) {
    return null;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    const result = await onSave({
      backendUrl: urlDraft,
      devPrincipalId: principalDraft,
    });
    setSaving(false);

    if (!result.ok) {
      setError(result.error || 'Could not save settings.');
      return;
    }

    onClose();
  }

  function handleReset() {
    setUrlDraft(DEFAULT_BACKEND_URL);
    setPrincipalDraft(DEFAULT_DEV_PRINCIPAL_ID);
    setError('');
  }

  return (
    <section
      aria-label="Extension settings"
      className="border-b border-slate-800 bg-slate-900/95 px-3.5 py-3"
    >
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Backend Connection Settings
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-slate-400 hover:text-slate-200"
        >
          Close
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label
            htmlFor="intentflow-backend-url"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Backend Base URL
          </label>
          <input
            id="intentflow-backend-url"
            type="url"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="http://localhost:5000"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="intentflow-dev-principal"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Local Dev Identity Header
          </label>
          <select
            id="intentflow-dev-principal"
            value={principalDraft}
            onChange={(e) => setPrincipalDraft(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            {DEV_PRINCIPAL_OPTIONS.map((option) => (
              <option key={option.id || 'none'} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            Sends <code className="text-slate-300">Authorization: Bearer dev:&lt;id&gt;</code>{' '}
            for local development authorization checks. No API keys or secrets are stored.
          </p>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={handleReset}
            className="rounded-md border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
          >
            Reset Defaults
          </button>

          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save & Reconnect'}
          </button>
        </div>
      </form>
    </section>
  );
}
