import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_BACKEND_URL,
  DEFAULT_DEV_PRINCIPAL_ID,
  EXAMPLE_PROMPTS,
} from './constants.js';
import { checkBackendHealth, submitIntentCommand } from './services/apiClient.js';
import {
  buildBrowserContextPayload,
  detectActiveTabSnapshot,
  extractActivePageContent,
  listSelectableWindowTabs,
  parseResearchUrls,
  requestOriginPermission,
  shouldAttachBrowserContext,
} from './services/browserContext.js';
import { loadExtensionSettings, saveExtensionSettings } from './services/storage.js';
import { HeaderBar } from './components/HeaderBar.jsx';
import { SettingsDrawer } from './components/SettingsDrawer.jsx';
import { BrowserContextBar } from './components/BrowserContextBar.jsx';
import { MultiSourcePanel } from './components/MultiSourcePanel.jsx';
import { CommandComposer } from './components/CommandComposer.jsx';
import { ResponsePanel } from './components/ResponsePanel.jsx';

export function App() {
  const [backendUrl, setBackendUrl] = useState(DEFAULT_BACKEND_URL);
  const [devPrincipalId, setDevPrincipalId] = useState(DEFAULT_DEV_PRINCIPAL_ID);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [connectionState, setConnectionState] = useState({
    status: 'connecting',
    service: null,
    latencyMs: null,
    errorMessage: null,
  });

  const [shareMode, setShareMode] = useState('auto');
  const [tabState, setTabState] = useState({
    detecting: true,
    status: 'unavailable',
    reason: null,
    tabId: null,
    numericTabId: null,
    windowId: null,
    url: null,
    domain: null,
    origin: null,
    title: null,
    favIconUrl: null,
  });
  const [extractionState, setExtractionState] = useState({
    status: 'not_requested',
    errorMessage: null,
    data: null,
  });

  const [commandInput, setCommandInput] = useState('');
  const [explicitUrls, setExplicitUrls] = useState([]);
  const [selectedTabs, setSelectedTabs] = useState([]);
  const [availableWindowTabs, setAvailableWindowTabs] = useState([]);
  const [submissionState, setSubmissionState] = useState({
    loading: false,
    error: null,
    data: null,
  });

  const inputRef = useRef(null);
  const inFlightRef = useRef(false);
  const abortControllerRef = useRef(null);

  const runHealthCheck = useCallback(async (targetUrl) => {
    setConnectionState((prev) => ({
      ...prev,
      status: 'connecting',
      errorMessage: null,
    }));

    const health = await checkBackendHealth(targetUrl);
    if (health.ok) {
      setConnectionState({
        status: 'connected',
        service: health.service,
        latencyMs: health.latencyMs,
        errorMessage: null,
      });
    } else {
      setConnectionState({
        status: 'disconnected',
        service: null,
        latencyMs: null,
        errorMessage: health.errorMessage,
      });
    }
  }, []);

  const refreshBrowserContext = useCallback(async ({ requestPermissionIfNeeded = false } = {}) => {
    setTabState((prev) => ({ ...prev, detecting: true }));
    // Clear previous page extraction immediately so stale DOM text never pairs with a new tab
    setExtractionState({ status: 'not_requested', errorMessage: null, data: null });

    const snapshot = await detectActiveTabSnapshot();
    setTabState({ ...snapshot, detecting: false });

    if (snapshot.status === 'detected') {
      const extracted =
        snapshot.recoveredExtraction ||
        (await extractActivePageContent(snapshot, { requestPermissionIfNeeded }));
      setExtractionState(extracted);
      return { snapshot, extracted };
    }

    setExtractionState({
      status: snapshot.status,
      errorMessage: snapshot.reason || null,
      data: null,
    });
    return { snapshot, extracted: null };
  }, []);

  useEffect(() => {
    let active = true;
    loadExtensionSettings().then((settings) => {
      if (!active) return;
      setBackendUrl(settings.backendUrl);
      setDevPrincipalId(settings.devPrincipalId);
      setSettingsLoaded(true);
      runHealthCheck(settings.backendUrl);
    });
    refreshBrowserContext({ requestPermissionIfNeeded: false });

    const handleRuntimeMessage = (message) => {
      if (message?.type === 'INTENTFLOW_ACTIVE_TAB_CHANGED') {
        refreshBrowserContext({ requestPermissionIfNeeded: false });
      }
    };

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }

    return () => {
      active = false;
      if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.removeListener) {
        chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
      }
    };
  }, [runHealthCheck, refreshBrowserContext]);

  async function handleSaveSettings(nextSettings) {
    const saved = await saveExtensionSettings(nextSettings);
    if (!saved.ok) {
      return saved;
    }

    setBackendUrl(saved.settings.backendUrl);
    setDevPrincipalId(saved.settings.devPrincipalId);
    await runHealthCheck(saved.settings.backendUrl);
    return { ok: true };
  }

  function handleSelectExample(prompt) {
    setCommandInput(prompt);
    inputRef.current?.focus();
  }

  async function handleGrantAccessClick() {
    // Call chrome.permissions.request before awaiting tab queries so Chrome preserves the user gesture
    if (tabState.origin) {
      await requestOriginPermission(tabState.origin);
    }
    await refreshBrowserContext({ requestPermissionIfNeeded: true });
  }

  async function handleSubmitCommand() {
    if (inFlightRef.current || !commandInput.trim()) {
      return;
    }

    inFlightRef.current = true;
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const needsContext = shouldAttachBrowserContext(commandInput, { shareMode });
    const permissionPromise =
      needsContext &&
      tabState.status === 'detected' &&
      extractionState.status === 'permission_required' &&
      tabState.origin
        ? requestOriginPermission(tabState.origin)
        : null;

    setSubmissionState((prev) => ({
      loading: true,
      error: null,
      data: prev.data,
    }));

    try {
      let browserContext = null;

      if (needsContext) {
        if (permissionPromise) {
          await permissionPromise;
        }
        // Always re-verify active tab freshness and extract on submit so navigation never leaves stale content
        const freshSnapshot = await detectActiveTabSnapshot();
        setTabState({ ...freshSnapshot, detecting: false });

        let freshExtracted = null;
        if (freshSnapshot.status === 'detected') {
          freshExtracted =
            freshSnapshot.recoveredExtraction ||
            (await extractActivePageContent(freshSnapshot, {
              requestPermissionIfNeeded: true,
            }));
          setExtractionState(freshExtracted);
        } else {
          setExtractionState({
            status: freshSnapshot.status,
            errorMessage: freshSnapshot.reason || null,
            data: null,
          });
        }

        const commandUrls = parseResearchUrls(commandInput);
        const combinedExplicitUrls = Array.from(new Set([...explicitUrls, ...commandUrls]));

        browserContext = buildBrowserContextPayload({
          tabSnapshot: freshSnapshot,
          extractionResult: freshExtracted,
          explicitUrls: combinedExplicitUrls,
          selectedTabSnapshots: selectedTabs,
        });
      } else if (explicitUrls.length > 0 || parseResearchUrls(commandInput).length > 0 || selectedTabs.length > 0) {
        const combinedExplicitUrls = Array.from(
          new Set([...explicitUrls, ...parseResearchUrls(commandInput)])
        );
        browserContext = buildBrowserContextPayload({
          tabSnapshot: null,
          extractionResult: null,
          explicitUrls: combinedExplicitUrls,
          selectedTabSnapshots: selectedTabs,
        });
      }

      const response = await submitIntentCommand({
        baseUrl: backendUrl,
        command: commandInput,
        devPrincipalId,
        browserContext,
        signal: abortController.signal,
      });

      if (!response.ok) {
        setSubmissionState((prev) => ({
          loading: false,
          error: response,
          data: prev.data,
        }));
        return;
      }

      setCommandInput('');
      setSubmissionState({
        loading: false,
        error: null,
        data: response.result,
      });
    } finally {
      abortControllerRef.current = null;
      inFlightRef.current = false;
    }
  }

  function handleCancelResearch() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  }

  const showWelcome = !submissionState.loading && !submissionState.data && !submissionState.error;
  const contextRequiredForInput = shouldAttachBrowserContext(commandInput, { shareMode });

  return (
    <div className="flex min-h-screen w-full max-w-full flex-col overflow-x-hidden bg-slate-950 text-slate-100">
      <HeaderBar
        connectionState={connectionState}
        onRetryHealth={() => runHealthCheck(backendUrl)}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((prev) => !prev)}
      />

      <SettingsDrawer
        isOpen={settingsOpen}
        backendUrl={backendUrl}
        devPrincipalId={devPrincipalId}
        onSave={handleSaveSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <BrowserContextBar
        tabState={{ ...tabState, contextRequiredForInput }}
        extractionState={extractionState}
        shareMode={shareMode}
        commandInput={commandInput}
        onToggleShareMode={() => setShareMode((prev) => (prev === 'off' ? 'auto' : 'off'))}
        onRefreshContext={() => refreshBrowserContext({ requestPermissionIfNeeded: true })}
        onGrantAccess={handleGrantAccessClick}
        onQuickSummarize={() => handleSelectExample('Summarise this page.')}
      />

      <main className="min-w-0 flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3.5">
        {connectionState.status === 'disconnected' && settingsLoaded && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <span className="leading-snug">
              {connectionState.errorMessage || 'Backend unreachable.'}
            </span>
            <button
              type="button"
              onClick={() => runHealthCheck(backendUrl)}
              className="shrink-0 rounded border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        )}

        {showWelcome && (
          <section className="rounded-xl border border-slate-800/90 bg-gradient-to-b from-slate-900 to-slate-900/60 p-3.5">
            <h2 className="text-sm font-semibold text-slate-100">
              Ask IntentFlow to plan a workflow
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Enter a natural-language request below. IntentFlow detects your active
              webpage when relevant, assesses risk and permissions, and previews the planned
              workflow without executing external actions.
            </p>
          </section>
        )}

        <section aria-label="Example prompts" className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Example Prompt
            </h2>
            <span className="text-[10px] text-slate-500">Click to fill</span>
          </div>
          <div className="grid grid-cols-1 gap-1.5">
            {EXAMPLE_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => handleSelectExample(prompt)}
                className="rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-left text-xs text-slate-300 transition hover:border-indigo-500/50 hover:bg-slate-800/80 hover:text-white"
              >
                {prompt}
              </button>
            ))}
          </div>
        </section>

        <ResponsePanel
          submissionState={submissionState}
          onOpenSettings={() => setSettingsOpen(true)}
          onCancelExecution={handleCancelResearch}
        />
      </main>

      <div className="border-t border-slate-800/80 bg-slate-950/90 px-3.5 pt-2.5">
        <MultiSourcePanel
          explicitUrls={explicitUrls}
          selectedTabs={selectedTabs}
          activeTabUrl={tabState.status === 'detected' ? tabState.url : null}
          availableWindowTabs={availableWindowTabs}
          sourceStatusesByUrl={Object.fromEntries(
            (submissionState.data?.finalResponse?.sources || []).map((s) => [s.url, s])
          )}
          onAddUrls={(urls) =>
            setExplicitUrls((prev) => Array.from(new Set([...prev, ...urls])).slice(0, 20))
          }
          onRemoveUrl={(url) => setExplicitUrls((prev) => prev.filter((u) => u !== url))}
          onAddCurrentPage={() => {
            if (tabState.status === 'detected' && tabState.url) {
              setExplicitUrls((prev) =>
                Array.from(new Set([...prev, tabState.url])).slice(0, 20)
              );
            }
          }}
          onToggleSelectedTab={(tab) =>
            setSelectedTabs((prev) =>
              prev.some((t) => t.tabId === tab.tabId)
                ? prev.filter((t) => t.tabId !== tab.tabId)
                : [...prev, tab].slice(0, 10)
            )
          }
          onLoadWindowTabs={async () => {
            const tabs = await listSelectableWindowTabs();
            setAvailableWindowTabs(tabs);
          }}
          onRefreshSources={() => refreshBrowserContext({ requestPermissionIfNeeded: true })}
        />
      </div>

      <CommandComposer
        value={commandInput}
        onChange={setCommandInput}
        onSubmit={handleSubmitCommand}
        isSubmitting={submissionState.loading}
        inputRef={inputRef}
      />
    </div>
  );
}

export default App;
