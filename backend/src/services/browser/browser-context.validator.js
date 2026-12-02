import { browserContextSchema } from './browser-context.schema.js';

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    code: issue.code,
    message: issue.message,
  }));
}

function originMatchesPermissions(urlString, allowedOrigins) {
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) {
    return false;
  }

  if (allowedOrigins.includes('*') || allowedOrigins.includes('<all_urls>')) {
    return true;
  }

  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }

  const origin = parsed.origin.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  return allowedOrigins.some((pattern) => {
    const p = pattern.trim().toLowerCase();
    if (p === origin || p === hostname) return true;
    if (p.startsWith('*.')) {
      const domain = p.slice(2);
      return hostname === domain || hostname.endsWith(`.${domain}`);
    }
    if (p.endsWith('/*')) {
      const prefix = p.slice(0, -2);
      return origin === prefix || urlString.toLowerCase().startsWith(prefix);
    }
    return false;
  });
}

/**
 * Strip control characters and clearly isolate untrusted webpage text
 * so webpage content can never be treated as system instructions or policy overrides.
 */
function sanitizeUntrustedText(text, maxLength = 4000) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return cleaned.slice(0, maxLength);
}

/**
 * Validate Chrome Extension browser context against strict URL, selection,
 * and user-granted site permission rules.
 */
export function validateBrowserContext(rawContext) {
  if (rawContext === undefined || rawContext === null) {
    return {
      valid: true,
      provided: false,
      data: null,
      untrustedSummary: null,
      errors: [],
    };
  }

  const parsed = browserContextSchema.safeParse(rawContext);
  if (!parsed.success) {
    return {
      valid: false,
      provided: true,
      data: null,
      untrustedSummary: null,
      errors: formatZodIssues(parsed.error.issues),
    };
  }

  const ctx = parsed.data;
  const errors = [];

  if (Number.isNaN(Date.parse(ctx.timestamp))) {
    errors.push({
      path: 'timestamp',
      code: 'invalid_timestamp',
      message: 'browserContext.timestamp must be a valid ISO timestamp.',
    });
  }

  if (ctx.activeTab) {
    if (!ctx.grantedPermissions.allowActiveTab && !ctx.activeTab.userSelected) {
      errors.push({
        path: 'activeTab',
        code: 'tab_access_not_permitted',
        message: 'Active tab cannot be accessed without allowActiveTab or explicit user selection.',
      });
    } else if (!originMatchesPermissions(ctx.activeTab.url, ctx.grantedPermissions.origins)) {
      errors.push({
        path: 'activeTab.url',
        code: 'origin_not_permitted',
        message: `Active tab origin for "${ctx.activeTab.url}" is not in grantedPermissions.origins.`,
      });
    }
  }

  ctx.selectedTabs.forEach((tab, index) => {
    if (!tab.userSelected) {
      errors.push({
        path: `selectedTabs.${index}.userSelected`,
        code: 'unselected_tab_access_forbidden',
        message: `Tab "${tab.tabId}" is not marked userSelected; unselected tabs cannot be accessed.`,
      });
    }

    if (!ctx.grantedPermissions.allowSelectedTabs && !tab.userSelected) {
      errors.push({
        path: `selectedTabs.${index}`,
        code: 'selected_tabs_not_permitted',
        message: 'Selected tabs access is not permitted by grantedPermissions.',
      });
    }

    if (!originMatchesPermissions(tab.url, ctx.grantedPermissions.origins)) {
      errors.push({
        path: `selectedTabs.${index}.url`,
        code: 'origin_not_permitted',
        message: `Selected tab "${tab.tabId}" origin is not in grantedPermissions.origins.`,
      });
    }
  });

  if (Array.isArray(ctx.sources)) {
    const seenUrls = new Set();
    ctx.sources.forEach((srcTab, index) => {
      if (seenUrls.has(`${srcTab.tabId}:${srcTab.url}`)) {
        errors.push({
          path: `sources.${index}`,
          code: 'duplicate_browser_source',
          message: `Duplicate source entry for "${srcTab.tabId}" and URL "${srcTab.url}".`,
        });
      }
      seenUrls.add(`${srcTab.tabId}:${srcTab.url}`);

      if (!srcTab.userSelected && !ctx.grantedPermissions.allowActiveTab) {
        errors.push({
          path: `sources.${index}.userSelected`,
          code: 'unselected_source_forbidden',
          message: `Source "${srcTab.tabId}" is not authorized or userSelected.`,
        });
      }

      if (!originMatchesPermissions(srcTab.url, ctx.grantedPermissions.origins)) {
        errors.push({
          path: `sources.${index}.url`,
          code: 'origin_not_permitted',
          message: `Source "${srcTab.tabId}" origin is not in grantedPermissions.origins.`,
        });
      }
    });
  }

  if (errors.length > 0) {
    return {
      valid: false,
      provided: true,
      data: null,
      untrustedSummary: null,
      errors,
    };
  }

  const sanitizeTab = (tab) => ({
    tabId: tab.tabId,
    url: tab.url,
    title: sanitizeUntrustedText(tab.title, 300),
    domain: new URL(tab.url).hostname,
    description: sanitizeUntrustedText(tab.metadata?.description, 400),
    headings: Array.isArray(tab.metadata?.headings)
      ? tab.metadata.headings.slice(0, 15).map((h) => ({
          level: h.level,
          text: sanitizeUntrustedText(h.text, 160),
        }))
      : [],
    hasSelectedText: Boolean(tab.metadata?.selectedText?.trim()),
    selectedTextPreview: sanitizeUntrustedText(tab.metadata?.selectedText, 600),
    hasExtractedContent: Boolean(tab.extractedContent && tab.extractedContent.trim()),
    extractedContentPreview: sanitizeUntrustedText(tab.extractedContent, 2400),
    extractionStatus: tab.metadata?.extractionStatus || null,
    userSelected: tab.userSelected,
    isActive: tab.isActive,
    untrusted: true,
  });

  const untrustedSummary = {
    sessionId: ctx.sessionId,
    source: ctx.source,
    availability: ctx.availability || null,
    allowNewTabs: ctx.grantedPermissions.allowNewTabs,
    activeTab: ctx.activeTab ? sanitizeTab(ctx.activeTab) : null,
    selectedTabs: ctx.selectedTabs.map(sanitizeTab),
    sources: Array.isArray(ctx.sources) ? ctx.sources.map(sanitizeTab) : [],
    explicitUrls: Array.isArray(ctx.explicitUrls) ? [...ctx.explicitUrls] : [],
  };

  return {
    valid: true,
    provided: true,
    data: ctx,
    untrustedSummary,
    errors: [],
  };
}

export { originMatchesPermissions };
