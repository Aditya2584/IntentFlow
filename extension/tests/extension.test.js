import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  checkBackendHealth,
  normalizeIntentResponse,
  submitIntentCommand,
} from '../src/services/apiClient.js';
import { normalizeBackendUrl } from '../src/services/storage.js';
import { EXAMPLE_PROMPTS } from '../src/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const extensionRoot = path.resolve(__dirname, '..');

test('Manifest V3 configuration uses minimal M13 permissions and scopes host_permissions', () => {
  const manifestPath = path.join(extensionRoot, 'public', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'IntentFlow');
  assert.equal(manifest.side_panel?.default_path, 'index.html');
  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.equal(manifest.background?.type, 'module');
  assert.deepEqual(manifest.permissions, [
    'sidePanel',
    'storage',
    'activeTab',
    'tabs',
    'scripting',
  ]);
  assert.deepEqual(manifest.host_permissions, [
    'http://localhost:5000/*',
    'http://127.0.0.1:5000/*',
  ]);
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert.equal(manifest.content_scripts, undefined);
  assert.ok(!manifest.permissions.includes('history'));
  assert.ok(!manifest.permissions.includes('cookies'));

  for (const size of ['16', '48', '128']) {
    const iconRel = manifest.icons?.[size];
    assert.ok(iconRel, `Missing icon for size ${size}`);
    const iconPath = path.join(extensionRoot, 'public', iconRel);
    assert.ok(fs.existsSync(iconPath), `Missing icon file ${iconPath}`);
  }
});

test('Background service worker opens side panel and listens only to active tab changes', () => {
  const bgSource = fs.readFileSync(
    path.join(extensionRoot, 'public', 'background.js'),
    'utf8'
  );
  assert.match(bgSource, /chrome\.sidePanel\?\.setPanelBehavior/);
  assert.match(bgSource, /openPanelOnActionClick:\s*true/);
  assert.match(bgSource, /chrome\.tabs\.onActivated\.addListener/);
  assert.match(bgSource, /chrome\.tabs\.onUpdated\.addListener/);
  assert.match(bgSource, /INTENTFLOW_ACTIVE_TAB_CHANGED/);
  assert.match(bgSource, /INTENTFLOW_GET_ACTIVE_TAB/);
  assert.match(bgSource, /queryFocusedActiveTab/);
});

test('Example prompts contain all four required selectable prompts', () => {
  assert.equal(EXAMPLE_PROMPTS.length, 4);
  assert.ok(EXAMPLE_PROMPTS.includes('Find all failed payments.'));
  assert.ok(EXAMPLE_PROMPTS.includes('Compare this product with the latest iPhone Pro.'));
  assert.ok(EXAMPLE_PROMPTS.includes('Find the top five customers by total spending.'));
  assert.ok(EXAMPLE_PROMPTS.includes("Prepare a report of last month's revenue."));
});

test('normalizeBackendUrl validates schemes and normalizes trailing slashes', () => {
  const valid = normalizeBackendUrl('http://localhost:5000///');
  assert.equal(valid.valid, true);
  assert.equal(valid.url, 'http://localhost:5000');

  assert.equal(normalizeBackendUrl('').valid, false);
  assert.equal(normalizeBackendUrl('javascript:alert(1)').valid, false);
  assert.equal(normalizeBackendUrl('file:///etc/passwd').valid, false);
  assert.equal(normalizeBackendUrl('not-a-url').valid, false);
});

test('checkBackendHealth handles connected, HTTP failure, invalid JSON, and network failure', async () => {
  const okResult = await checkBackendHealth('http://localhost:5000', {
    fetchImpl: async (url) => {
      assert.equal(url, 'http://localhost:5000/api/health');
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'IntentFlow Backend',
          message: 'IntentFlow backend is running',
          timestamp: '2026-12-02T05:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.status, 'connected');
  assert.equal(okResult.service, 'IntentFlow Backend');

  const badJson = await checkBackendHealth('http://localhost:5000', {
    fetchImpl: async () => new Response('<html>502</html>', { status: 502 }),
  });
  assert.equal(badJson.ok, false);
  assert.equal(badJson.status, 'disconnected');

  const offline = await checkBackendHealth('http://localhost:5000', {
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.status, 'disconnected');
  assert.match(offline.errorMessage, /Unable to reach/);
});

test('submitIntentCommand rejects blank input before calling fetch', async () => {
  let called = false;
  const result = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: '   ',
    fetchImpl: async () => {
      called = true;
      return new Response('{}');
    },
  });
  assert.equal(called, false);
  assert.equal(result.ok, false);
  assert.equal(result.errorType, 'validation');
});

test('submitIntentCommand posts { command } cleanly and normalizes backend outcomes', async () => {
  let capturedRequest = null;
  const response = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: '  Find all failed payments.  ',
    devPrincipalId: 'dev-analyst-01',
    fetchImpl: async (url, init) => {
      capturedRequest = { url, init };
      return new Response(
        JSON.stringify({
          status: 'success',
          message: 'Intent extracted, validated, planned, risk-assessed, authorised, and workflow constructed',
          data: {
            command: 'Find all failed payments.',
            extractedIntent: {
              intent: 'query_data',
              task_category: 'BACKEND_DATA_QUERY',
              entity: 'payments',
              expected_result_type: 'data_records',
              interpretation_summary: 'Retrieve all failed payment records.',
            },
            validation: { schemaValid: true, semanticValid: true },
            riskAssessment: { overallRiskLevel: 'MEDIUM', overallRiskScore: 39 },
            approval: { approvalStatus: 'NOT_REQUIRED', approvalRequestId: null },
            workflow: {
              workflowId: 'WF-abc123',
              workflowVersion: 1,
              workflowStatus: 'READY',
              blockedReasons: [],
              edges: [],
              nodes: [
                {
                  nodeId: 'node_1_fetch_data',
                  actionType: 'fetch_data',
                  toolId: 'db_query_payments',
                  toolCategory: 'BACKEND_DATA',
                  description: 'Fetch failed payments',
                  status: 'READY',
                },
              ],
            },
            eligibleForExecution: true,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  assert.equal(capturedRequest.url, 'http://localhost:5000/api/intent');
  assert.equal(capturedRequest.init.method, 'POST');
  assert.equal(capturedRequest.init.headers.Authorization, 'Bearer dev:dev-analyst-01');
  assert.deepEqual(JSON.parse(capturedRequest.init.body), {
    command: 'Find all failed payments.',
  });

  assert.equal(response.ok, true);
  assert.equal(response.result.outcomeStatus, 'success');
  assert.equal(response.result.taskCategory, 'BACKEND_DATA_QUERY');
  assert.equal(response.result.workflowStatus, 'READY');
  assert.equal(response.result.workflowId, 'WF-abc123');
  assert.equal(response.result.workflowNodes.length, 1);
  assert.equal(response.result.eligibleForExecution, true);
});

test('submitIntentCommand handles clarification_required, 401 auth errors, and network failures gracefully', async () => {
  const clarification = normalizeIntentResponse(200, {
    status: 'clarification_required',
    message: 'Clarification is required before proceeding',
    data: {
      command: 'Show revenue',
      clarificationNeeded: true,
      clarificationQuestion: 'Which date range would you like?',
      reasons: ['Timeframe missing'],
      unsupportedRequirements: [],
      extractedIntent: {
        interpretation_summary: 'Clarify timeframe for revenue.',
        task_category: 'BACKEND_DATA_QUERY',
      },
    },
  });
  assert.equal(clarification.outcomeStatus, 'clarification_required');
  assert.equal(clarification.clarificationQuestion, 'Which date range would you like?');
  assert.deepEqual(clarification.clarificationReasons, ['Timeframe missing']);

  const authFailure = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: 'Find all failed payments.',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: 'error',
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required.',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      ),
  });
  assert.equal(authFailure.ok, false);
  assert.equal(authFailure.errorType, 'authentication');
  assert.equal(authFailure.httpStatus, 401);

  const networkFailure = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: 'Find all failed payments.',
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  assert.equal(networkFailure.ok, false);
  assert.equal(networkFailure.errorType, 'network');
});

test('submitIntentCommand surfaces sanitized field details for HTTP 422 validation errors and distinguishes upstream 503', async () => {
  const validation422 = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: 'Show average bankName',
    devPrincipalId: 'dev-analyst-01',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: 'error',
          code: 'SEMANTIC_VALIDATION_ERROR',
          message: 'Extracted intent failed semantic validation against application domain rules.',
          details: [
            {
              operation: 'aggregate',
              field: 'bankName',
              message: 'Aggregation "avg" is only supported on numeric fields, not "bankName" (String).',
            },
          ],
          stack: 'SENSITIVE_INTERNAL_STACK',
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  assert.equal(validation422.ok, false);
  assert.equal(validation422.errorType, 'validation');
  assert.equal(validation422.httpStatus, 422);
  assert.equal(validation422.code, 'SEMANTIC_VALIDATION_ERROR');
  assert.deepEqual(validation422.details, [
    {
      label: 'aggregate · bankName',
      message: 'Aggregation "avg" is only supported on numeric fields, not "bankName" (String).',
    },
  ]);

  const upstream503 = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: 'Find all failed payments.',
    devPrincipalId: 'dev-analyst-01',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: 'error',
          code: 'UPSTREAM_PROVIDER_UNAVAILABLE',
          message: 'Gemini service is temporarily unavailable after bounded retries.',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  assert.equal(upstream503.ok, false);
  assert.equal(upstream503.errorType, 'upstream_provider');
  assert.equal(upstream503.httpStatus, 503);
});

test('ResponsePanel renders HTTP 422 validation details without leaking internal stack traces', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');

  const vite = await createServer({
    root: extensionRoot,
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  });

  try {
    const { ResponsePanel } = await vite.ssrLoadModule('/src/components/ResponsePanel.jsx');
    const html = renderToStaticMarkup(
      React.createElement(ResponsePanel, {
        submissionState: {
          loading: false,
          error: {
            ok: false,
            errorType: 'validation',
            httpStatus: 422,
            code: 'SEMANTIC_VALIDATION_ERROR',
            errorMessage: 'Extracted intent failed semantic validation against application domain rules.',
            details: [
              {
                label: 'aggregate · bankName',
                message: 'Aggregation "avg" is only supported on numeric fields.',
              },
            ],
          },
          data: null,
        },
        onOpenSettings: () => { },
      })
    );

    assert.match(html, /Validation Error/);
    assert.match(html, /HTTP 422/);
    assert.match(html, /SEMANTIC_VALIDATION_ERROR/);
    assert.match(html, /Validation Details \(1\)/);
    assert.match(html, /aggregate · bankName/);
    assert.match(html, /Aggregation &quot;avg&quot; is only supported on numeric fields\./);
  } finally {
    await vite.close();
  }
});

test('Milestone 13 browserContext handles active tab detection, extraction, restricted pages, navigation mismatch, and backend-only classification', async () => {
  const {
    buildBrowserContextPayload,
    detectActiveTabSnapshot,
    extractActivePageContent,
    extractActivePageSnapshot,
    isRestrictedBrowserUrl,
    shouldAttachBrowserContext,
  } = await import('../src/services/browserContext.js');

  // Restricted URLs check (Scenario E)
  assert.equal(isRestrictedBrowserUrl('chrome://settings').restricted, true);
  assert.equal(isRestrictedBrowserUrl('chrome-extension://abcdef/panel.html').restricted, true);
  assert.equal(isRestrictedBrowserUrl('https://chromewebstore.google.com/detail/xyz').restricted, true);
  assert.equal(isRestrictedBrowserUrl('file:///C:/secret.txt').restricted, true);
  assert.equal(isRestrictedBrowserUrl('https://www.samsung.com/in/smartphones/galaxy-s25/').restricted, false);

  // Backend-only commands MUST NOT attach page content in auto mode (Scenario D)
  assert.equal(shouldAttachBrowserContext('Find all failed payments.'), false);
  assert.equal(shouldAttachBrowserContext('Calculate total revenue.'), false);
  assert.equal(shouldAttachBrowserContext('Find the top five customers by total spending.'), false);
  assert.equal(shouldAttachBrowserContext('Show pending orders.'), false);

  // Page-aware commands DO attach browser context
  assert.equal(shouldAttachBrowserContext('Summarise this page.'), true);
  assert.equal(shouldAttachBrowserContext('Extract the product specifications from this page.'), true);
  assert.equal(shouldAttachBrowserContext('Compare this product with the latest iPhone Pro.'), true);
  assert.equal(shouldAttachBrowserContext('Summarise this page.', { shareMode: 'off' }), false);

  // Active tab detection (Scenario A)
  const mockChromeActive = {
    tabs: {
      async query(queryInfo) {
        assert.equal(queryInfo.active, true);
        return [
          {
            id: 42,
            windowId: 7,
            url: 'https://shop.example/samsung-s25',
            title: 'Samsung Galaxy S25 Specs',
            status: 'complete',
            favIconUrl: 'https://shop.example/favicon.ico',
          },
        ];
      },
    },
    scripting: {
      async executeScript({ target }) {
        assert.equal(target.tabId, 42);
        return [
          {
            result: {
              ok: true,
              data: {
                url: 'https://shop.example/samsung-s25',
                title: 'Samsung Galaxy S25 Specs',
                metaDescription: 'Flagship phone overview.',
                canonicalUrl: 'https://shop.example/samsung-s25',
                selectedText: '12GB RAM, 256GB storage',
                headings: [{ level: 'h1', text: 'Samsung Galaxy S25' }],
                links: [{ text: 'Specs', url: 'https://shop.example/samsung-s25#specs' }],
                structuredData: { price: '79999', currency: 'INR' },
                extractedContent: 'Samsung Galaxy S25 flagship specifications.',
                contentSizeBytes: 42,
                truncated: false,
              },
            },
          },
        ];
      },
    },
  };

  const tabSnap = await detectActiveTabSnapshot({ chromeApi: mockChromeActive });
  assert.equal(tabSnap.status, 'detected');
  assert.equal(tabSnap.url, 'https://shop.example/samsung-s25');
  assert.equal(tabSnap.domain, 'shop.example');

  const extracted = await extractActivePageContent(tabSnap, { chromeApi: mockChromeActive });
  assert.equal(extracted.status, 'extracted');
  assert.equal(extracted.data.headings[0].text, 'Samsung Galaxy S25');
  assert.equal(extracted.data.selectedText, '12GB RAM, 256GB storage');

  const ctxPayload = buildBrowserContextPayload({
    tabSnapshot: tabSnap,
    extractionResult: extracted,
  });
  assert.equal(ctxPayload.activeTab.url, 'https://shop.example/samsung-s25');
  assert.equal(ctxPayload.activeTab.metadata.extractionStatus, 'extracted');
  assert.equal(ctxPayload.sources.length, 1);

  // Attach to POST /api/intent cleanly
  let sentBody = null;
  const submitted = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: 'Summarise this page.',
    devPrincipalId: 'dev-analyst-01',
    browserContext: ctxPayload,
    fetchImpl: async (_url, init) => {
      sentBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ status: 'success', message: 'ok', data: { command: 'Summarise this page.' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  assert.equal(submitted.ok, true);
  assert.equal(sentBody.browserContext.activeTab.url, 'https://shop.example/samsung-s25');
  assert.equal(submitted.result.contextAttachment.domain, 'shop.example');

  // Navigation race guard: if extracted origin !== detected origin, refuse stale mix (Scenario F)
  const mismatchedExtract = await extractActivePageContent(tabSnap, {
    chromeApi: {
      scripting: {
        async executeScript() {
          return [{ result: { ok: true, data: { url: 'https://other-site.example/page', extractedContent: 'stale' } } }];
        },
      },
    },
  });
  assert.equal(mismatchedExtract.status, 'failed');
  assert.match(mismatchedExtract.errorMessage, /navigated during extraction/i);

  // Restricted tab snapshot (Scenario E) never fabricates a URL
  const restrictedSnap = await detectActiveTabSnapshot({
    chromeApi: {
      tabs: {
        async query() {
          return [{ id: 99, url: 'chrome://extensions', title: 'Extensions' }];
        },
      },
    },
  });
  assert.equal(restrictedSnap.status, 'restricted');
  assert.equal(restrictedSnap.url, null);
  const restrictedCtx = buildBrowserContextPayload({ tabSnapshot: restrictedSnap });
  assert.equal(restrictedCtx.activeTab, null);
  assert.equal(restrictedCtx.availability.status, 'restricted');

  // Verify self-contained DOM extractor excludes passwords/forms/inputs (Scenario H security)
  const fnSource = extractActivePageSnapshot.toString();
  assert.match(fnSource, /\[type="password"\]/);
  assert.match(fnSource, /input, textarea, select/);
});

test('BrowserContextBar renders detected, restricted, permission_required, and not_required states safely', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');

  const vite = await createServer({
    root: extensionRoot,
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  });

  try {
    const { BrowserContextBar } = await vite.ssrLoadModule('/src/components/BrowserContextBar.jsx');

    const extractedHtml = renderToStaticMarkup(
      React.createElement(BrowserContextBar, {
        tabState: {
          detecting: false,
          status: 'detected',
          title: 'Samsung Galaxy S25 Ultra',
          domain: 'samsung.com',
          contextRequiredForInput: true,
        },
        extractionState: {
          status: 'extracted',
          data: { headings: [{ level: 'h1', text: 'Specs' }], selectedText: '5000mAh' },
        },
        shareMode: 'auto',
        commandInput: 'Summarise this page.',
        onToggleShareMode: () => { },
        onRefreshContext: () => { },
        onGrantAccess: () => { },
        onQuickSummarize: () => { },
      })
    );
    assert.match(extractedHtml, /Page content available/);
    assert.match(extractedHtml, /Samsung Galaxy S25 Ultra/);
    assert.match(extractedHtml, /samsung\.com/);
    assert.match(extractedHtml, /1 headings · selection/);

    const restrictedHtml = renderToStaticMarkup(
      React.createElement(BrowserContextBar, {
        tabState: {
          detecting: false,
          status: 'restricted',
          reason: 'Internal Chrome pages cannot be inspected.',
        },
        extractionState: { status: 'restricted', errorMessage: null },
        shareMode: 'auto',
        commandInput: '',
        onToggleShareMode: () => { },
        onRefreshContext: () => { },
        onGrantAccess: () => { },
        onQuickSummarize: () => { },
      })
    );
    assert.match(restrictedHtml, /Restricted page/);
    assert.match(restrictedHtml, /Internal Chrome pages cannot be inspected\./);

    const notReqHtml = renderToStaticMarkup(
      React.createElement(BrowserContextBar, {
        tabState: {
          detecting: false,
          status: 'detected',
          title: 'Example Page',
          domain: 'example.com',
          contextRequiredForInput: false,
        },
        extractionState: { status: 'metadata_only', data: null },
        shareMode: 'auto',
        commandInput: 'Find all failed payments.',
        onToggleShareMode: () => { },
        onRefreshContext: () => { },
        onGrantAccess: () => { },
        onQuickSummarize: () => { },
      })
    );
    assert.match(notReqHtml, /Context not required/);

    const permNeededHtml = renderToStaticMarkup(
      React.createElement(BrowserContextBar, {
        tabState: {
          detecting: false,
          status: 'permission_required',
          reason: 'The "tabs" permission is not active yet.',
        },
        extractionState: { status: 'permission_required', errorMessage: null },
        shareMode: 'auto',
        commandInput: 'Summarise this page.',
        onToggleShareMode: () => { },
        onRefreshContext: () => { },
        onGrantAccess: () => { },
        onQuickSummarize: () => { },
      })
    );
    assert.match(permNeededHtml, /Permission needed/);
    assert.doesNotMatch(permNeededHtml, /Restricted page/);

    const failedHtml = renderToStaticMarkup(
      React.createElement(BrowserContextBar, {
        tabState: {
          detecting: false,
          status: 'detected',
          title: 'Public Article',
          domain: 'en.wikipedia.org',
          contextRequiredForInput: true,
        },
        extractionState: {
          status: 'failed',
          errorMessage: 'Webpage DOM access failed.',
          data: null,
        },
        shareMode: 'auto',
        commandInput: 'Summarise this page.',
        onToggleShareMode: () => { },
        onRefreshContext: () => { },
        onGrantAccess: () => { },
        onQuickSummarize: () => { },
      })
    );
    assert.match(failedHtml, /Extraction failed/);
    assert.match(failedHtml, /en\.wikipedia\.org/);
    assert.doesNotMatch(failedHtml, /Restricted page/);
  } finally {
    await vite.close();
  }
});

test('M13 Bugfix Regression: stripped/missing tab.url never triggers Restricted page; recovers via scripting or marks permission_required', async () => {
  const {
    buildBrowserContextPayload,
    detectActiveTabSnapshot,
    isRestrictedBrowserUrl,
  } = await import('../src/services/browserContext.js');

  // Empty/missing URL must NOT return restricted: true
  const emptyCheck = isRestrictedBrowserUrl('');
  assert.equal(emptyCheck.restricted, false);
  assert.equal(emptyCheck.missingUrl, true);

  // Case 1: Chrome strips tab.url on tabs.query, but service worker / activeTab scripting recovers real public URL
  const recoveredSnap = await detectActiveTabSnapshot({
    chromeApi: {
      tabs: {
        async query() {
          return [{ id: 77, windowId: 1, active: true, status: 'complete' }];
        },
      },
      scripting: {
        async executeScript() {
          return [
            {
              result: {
                ok: true,
                data: {
                  url: 'https://en.wikipedia.org/wiki/Sunil_Chhetri',
                  title: 'Sunil Chhetri - Wikipedia',
                  headings: [{ level: 'h1', text: 'Sunil Chhetri' }],
                  extractedContent: 'Sunil Chhetri is an Indian professional footballer.',
                  contentSizeBytes: 51,
                },
              },
            },
          ];
        },
      },
    },
  });
  assert.equal(recoveredSnap.status, 'detected');
  assert.equal(recoveredSnap.url, 'https://en.wikipedia.org/wiki/Sunil_Chhetri');
  assert.equal(recoveredSnap.domain, 'en.wikipedia.org');
  assert.equal(recoveredSnap.recoveredExtraction?.status, 'extracted');

  // Case 2: Chrome strips tab.url AND scripting cannot run -> must report permission_required, NOT restricted
  const permSnap = await detectActiveTabSnapshot({
    chromeApi: {
      tabs: {
        async query() {
          return [{ id: 88, windowId: 1, active: true, status: 'complete' }];
        },
      },
      permissions: {
        async contains() {
          return false;
        },
      },
    },
  });
  assert.equal(permSnap.status, 'permission_required');
  assert.notEqual(permSnap.status, 'restricted');
  const permPayload = buildBrowserContextPayload({ tabSnapshot: permSnap });
  assert.equal(permPayload.availability.status, 'permission_required');
  assert.equal(permPayload.activeTab, null);

  // Case 3: Genuine restricted URL still produces status: 'restricted'
  const chromeInternal = await detectActiveTabSnapshot({
    chromeApi: {
      tabs: {
        async query() {
          return [{ id: 99, url: 'chrome://settings', title: 'Settings', status: 'complete' }];
        },
      },
    },
  });
  assert.equal(chromeInternal.status, 'restricted');
});

test('Milestone 13.1 normalizes and renders executed browser workflow finalResponse and node statuses', async () => {
  const { submitIntentCommand } = await import('../src/services/apiClient.js');

  const executedResp = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: 'What is the colour of this watch?',
    devPrincipalId: 'dev-analyst-01',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: 'success',
          message: 'Read-only browser workflow executed and final response generated',
          data: {
            command: 'What is the colour of this watch?',
            extractedIntent: {
              task_category: 'BROWSER_RESEARCH',
              intent: 'browser_task',
              entity: 'browser',
              expected_result_type: 'answer',
            },
            validation: { schemaValid: true, semanticValid: true },
            workflow: {
              workflowId: 'WF-EXEC-1',
              workflowVersion: 1,
              workflowStatus: 'READY',
              nodes: [
                {
                  nodeId: 'node_1',
                  actionType: 'GET_ACTIVE_TAB',
                  toolId: 'browser.get_active_tab',
                  toolCategory: 'BROWSER',
                  status: 'READY',
                  description: 'Get active tab metadata',
                },
                {
                  nodeId: 'node_2',
                  actionType: 'READ_PAGE',
                  toolId: 'browser.read_page',
                  toolCategory: 'BROWSER',
                  status: 'READY',
                  description: 'Read visible webpage content',
                },
              ],
              edges: [{ from: 'node_1', to: 'node_2' }],
            },
            eligibleForExecution: true,
            execution: {
              executed: true,
              executionStatus: 'COMPLETED',
              executionId: 'EXE-123',
              durationMs: 42,
              nodeResults: [
                { nodeId: 'node_1', status: 'COMPLETED', durationMs: 2 },
                { nodeId: 'node_2', status: 'COMPLETED', durationMs: 4 },
              ],
            },
            finalResponse: {
              answer: 'The currently selected watch colour is Jet Black. Available options are Jet Black, Rose Pink, Forest Green, and Silver Grey.',
              sourceUrl: 'https://www.amazon.in/dp/B0EXAMPLEWATCH',
              foundRequestedInfo: true,
              selectedVariant: 'Jet Black',
              availableOptions: ['Jet Black', 'Rose Pink', 'Forest Green', 'Silver Grey'],
              groundedInExecution: true,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  assert.equal(executedResp.ok, true);
  assert.equal(executedResp.result.execution.executionStatus, 'COMPLETED');
  assert.equal(executedResp.result.finalResponse.selectedVariant, 'Jet Black');

  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');

  const vite = await createServer({
    root: extensionRoot,
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  });

  try {
    const { ResponsePanel } = await vite.ssrLoadModule('/src/components/ResponsePanel.jsx');
    const html = renderToStaticMarkup(
      React.createElement(ResponsePanel, {
        submissionState: { loading: false, error: null, data: executedResp.result },
        onOpenSettings: () => { },
      })
    );
    assert.match(html, /Workflow Executed/);
    assert.match(html, /Final Answer/);
    assert.match(html, /Jet Black/);
    assert.match(html, /https:\/\/www\.amazon\.in\/dp\/B0EXAMPLEWATCH/);
    assert.match(html, /Executed \(42ms\)/);
  } finally {
    await vite.close();
  }
});

test('Milestone 14 parses multi-URLs, builds multi-source context, and renders comparison table and sources', async () => {
  const { buildBrowserContextPayload, parseResearchUrls } = await import(
    '../src/services/browserContext.js'
  );
  const { normalizeIntentResponse } = await import('../src/services/apiClient.js');

  const urls = parseResearchUrls(
    'Compare https://example.com/watch-a, https://example.com/watch-b and chrome://settings and https://example.com/watch-a'
  );
  assert.deepEqual(urls, ['https://example.com/watch-a', 'https://example.com/watch-b']);

  const payload = buildBrowserContextPayload({
    tabSnapshot: {
      status: 'detected',
      tabId: '10',
      url: 'https://example.com/active-watch',
      domain: 'example.com',
      origin: 'https://example.com',
      title: 'Active Watch',
    },
    extractionResult: {
      status: 'extracted',
      data: { url: 'https://example.com/active-watch', title: 'Active Watch', extractedContent: 'Price ₹1,499' },
    },
    explicitUrls: urls,
  });

  assert.deepEqual(payload.explicitUrls, urls);
  assert.equal(payload.activeTab.url, 'https://example.com/active-watch');

  const normalized = normalizeIntentResponse(200, {
    status: 'success',
    message: 'Read-only browser workflow executed and final response generated',
    data: {
      command: 'Compare these watches',
      workflow: { workflowId: 'WF-M14', workflowVersion: 1, workflowStatus: 'READY', nodes: [], edges: [] },
      execution: { executed: true, executionStatus: 'COMPLETED', executionId: 'EXE-M14', durationMs: 85, nodeResults: [] },
      finalResponse: {
        answer: 'Compared 3 watches.',
        sourceUrl: 'https://example.com/active-watch',
        sourceUrls: ['https://example.com/active-watch', ...urls],
        sources: [
          { sourceId: 'SRC-1', url: 'https://example.com/active-watch', title: 'Active Watch', extractionStatus: 'extracted' },
          { sourceId: 'SRC-2', url: 'https://example.com/watch-a', title: 'Watch A', extractionStatus: 'extracted' },
          { sourceId: 'SRC-3', url: 'https://example.com/watch-b', title: 'Watch B', extractionStatus: 'failed' },
        ],
        comparisonTable: {
          columns: ['Criteria', 'Active Watch', 'Watch A'],
          rows: [
            {
              criterion: 'Price',
              values: [
                { sourceLabel: 'Active Watch', value: '₹1,499', status: 'found' },
                { sourceLabel: 'Watch A', value: '₹2,999', status: 'found' },
              ],
            },
          ],
        },
        conflicts: ['Watch A battery differs across sections.'],
        missingInformation: ['Watch B could not be extracted.'],
        groundedInExecution: true,
      },
    },
  });

  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');

  const vite = await createServer({
    root: extensionRoot,
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  });

  try {
    const { ResponsePanel } = await vite.ssrLoadModule('/src/components/ResponsePanel.jsx');
    const html = renderToStaticMarkup(
      React.createElement(ResponsePanel, {
        submissionState: { loading: false, error: null, data: normalized },
        onOpenSettings: () => {},
      })
    );
    assert.match(html, /Active Watch/);
    assert.match(html, /₹1,499/);
    assert.match(html, /Conflicting Information/);
    assert.match(html, /Missing \/ Unmentioned Information/);
    assert.match(html, /Research Sources \(3\)/);
  } finally {
    await vite.close();
  }
});

test('Milestone 15 opens background research tabs safely, supports cancellation, and renders search/tab telemetry', async () => {
  const { openAndExtractResearchTabs, closeWorkflowCreatedTabs } = await import(
    '../src/services/browserContext.js'
  );
  const { submitIntentCommand } = await import('../src/services/apiClient.js');

  const createdCalls = [];
  const removedCalls = [];
  const mockChrome = {
    tabs: {
      async create(opts) {
        createdCalls.push(opts);
        return { id: 100 + createdCalls.length, url: opts.url, title: `Tab ${opts.url}`, status: 'complete' };
      },
      async remove(ids) {
        removedCalls.push(ids);
      },
    },
  };

  const tabRun = await openAndExtractResearchTabs({
    urls: ['https://react.dev/reference/rsc/server-components', 'chrome://settings'],
    chromeApi: mockChrome,
  });

  assert.equal(createdCalls.length, 1);
  assert.equal(createdCalls[0].active, false); // User's active tab stays untouched
  assert.deepEqual(tabRun.openedTabIds, [101]);

  const closedCount = await closeWorkflowCreatedTabs({
    tabIds: tabRun.openedTabIds,
    chromeApi: mockChrome,
  });
  assert.equal(closedCount, 1);
  assert.deepEqual(removedCalls, [[101]]);

  const abortController = new AbortController();
  abortController.abort();
  const cancelledResp = await submitIntentCommand({
    baseUrl: 'http://localhost:5000',
    command: 'Find recent developments in AI agents.',
    signal: abortController.signal,
  });
  assert.equal(cancelledResp.ok, false);
  assert.equal(cancelledResp.errorType, 'cancelled');

  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');

  const vite = await createServer({
    root: extensionRoot,
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  });

  try {
    const { ResponsePanel } = await vite.ssrLoadModule('/src/components/ResponsePanel.jsx');
    const loadingHtml = renderToStaticMarkup(
      React.createElement(ResponsePanel, {
        submissionState: { loading: true, error: null, data: null },
        onOpenSettings: () => {},
        onCancelExecution: () => {},
      })
    );
    assert.match(loadingHtml, /Cancel/);
    assert.match(loadingHtml, /Searching &amp; validating sources/);

    // M15.1 Comparison Table rendering check for 4 subjects, long names, and missing/unavailable indicators
    const tableHtml = renderToStaticMarkup(
      React.createElement(ResponsePanel, {
        submissionState: {
          loading: false,
          error: null,
          data: {
            outcomeStatus: 'success',
            message: 'Completed',
            workflowId: 'WF-TBL',
            workflowNodes: [],
            clarificationReasons: [],
            unsupportedRequirements: [],
            blockedReasons: [],
            authorizationDeniedReasons: [],
            execution: { executed: true, executionStatus: 'COMPLETED', durationMs: 30, nodeResults: [] },
            finalResponse: {
              answer: 'Comparison across 4 products.',
              foundRequestedInfo: true,
              comparisonTable: {
                columns: [
                  'Criteria',
                  'Ultra Long Smartwatch Name Pro Max (amazon.in)',
                  'Ultra Long Smartwatch Name Pro Max (flipkart.com)',
                  'Third Watch Model With Extended Name',
                  'Fourth Watch Model With Extended Name',
                ],
                subjectColumns: [
                  { sourceId: 'SRC-1', label: 'Ultra Long Smartwatch Name Pro Max (amazon.in)', sourceUrl: 'https://amazon.in/p1', domain: 'amazon.in' },
                  { sourceId: 'SRC-2', label: 'Ultra Long Smartwatch Name Pro Max (flipkart.com)', sourceUrl: 'https://flipkart.com/p2', domain: 'flipkart.com' },
                  { sourceId: 'SRC-3', label: 'Third Watch Model With Extended Name', sourceUrl: 'https://third.example/p3', domain: 'third.example' },
                  { sourceId: 'SRC-4', label: 'Fourth Watch Model With Extended Name', sourceUrl: 'https://fourth.example/p4', domain: 'fourth.example' },
                ],
                rows: [
                  {
                    criterion: 'Battery Life & Fast Charging Support',
                    values: [
                      { sourceId: 'SRC-1', value: 'Up to 10 days typical usage with magnetic fast charging', status: 'found' },
                      { sourceId: 'SRC-2', value: 'Not found in sources', status: 'not_mentioned' },
                      { sourceId: 'SRC-3', value: 'Explicitly unavailable', status: 'unavailable' },
                      { sourceId: 'SRC-4', value: '7 days', status: 'found' },
                    ],
                  },
                ],
              },
              sources: [],
            },
          },
        },
        onOpenSettings: () => {},
      })
    );
    assert.match(tableHtml, /overflow-x-auto/);
    assert.match(tableHtml, /min-w-\[125px\]/);
    assert.match(tableHtml, /min-w-\[155px\]/);
    assert.match(tableHtml, /Not found in sources/);
    assert.match(tableHtml, /Explicitly unavailable/);
    assert.match(tableHtml, /Comparison \(4 sources\)/);
  } finally {
    await vite.close();
  }
});
