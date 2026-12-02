import {
  DEFAULT_BACKEND_URL,
  DEFAULT_DEV_PRINCIPAL_ID,
  STORAGE_KEYS,
} from '../constants.js';

/**
 * Normalizes and validates an HTTP/HTTPS backend base URL.
 * Rejects non-HTTP(S) schemes so unsafe URLs are never persisted or fetched.
 */
export function normalizeBackendUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { valid: false, error: 'Backend URL must be a string.', url: null };
  }

  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: false, error: 'Backend URL cannot be empty.', url: null };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: 'Enter a valid HTTP or HTTPS URL (for example, http://localhost:5000).',
      url: null,
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: 'Only http:// and https:// backend URLs are supported.',
      url: null,
    };
  }

  return {
    valid: true,
    error: null,
    url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ''),
  };
}

function hasChromeStorageLocal() {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.storage?.local?.get) &&
    Boolean(chrome.storage?.local?.set)
  );
}

/**
 * Loads non-secret UI settings from chrome.storage.local (with localStorage fallback
 * when previewed in a regular browser tab).
 */
export async function loadExtensionSettings() {
  const defaults = {
    backendUrl: DEFAULT_BACKEND_URL,
    devPrincipalId: DEFAULT_DEV_PRINCIPAL_ID,
  };

  if (hasChromeStorageLocal()) {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.BACKEND_URL,
      STORAGE_KEYS.DEV_PRINCIPAL_ID,
    ]);
    const urlCheck = normalizeBackendUrl(stored[STORAGE_KEYS.BACKEND_URL] || defaults.backendUrl);
    return {
      backendUrl: urlCheck.valid ? urlCheck.url : defaults.backendUrl,
      devPrincipalId:
        typeof stored[STORAGE_KEYS.DEV_PRINCIPAL_ID] === 'string'
          ? stored[STORAGE_KEYS.DEV_PRINCIPAL_ID]
          : defaults.devPrincipalId,
    };
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    const rawUrl = window.localStorage.getItem(STORAGE_KEYS.BACKEND_URL);
    const rawPrincipal = window.localStorage.getItem(STORAGE_KEYS.DEV_PRINCIPAL_ID);
    const urlCheck = normalizeBackendUrl(rawUrl || defaults.backendUrl);
    return {
      backendUrl: urlCheck.valid ? urlCheck.url : defaults.backendUrl,
      devPrincipalId:
        typeof rawPrincipal === 'string' ? rawPrincipal : defaults.devPrincipalId,
    };
  }

  return defaults;
}

/**
 * Saves non-secret UI settings (backend base URL and optional local-dev role selector).
 */
export async function saveExtensionSettings({ backendUrl, devPrincipalId }) {
  const urlCheck = normalizeBackendUrl(backendUrl);
  if (!urlCheck.valid) {
    return { ok: false, error: urlCheck.error };
  }

  const normalizedPrincipal = typeof devPrincipalId === 'string' ? devPrincipalId.trim() : '';

  if (hasChromeStorageLocal()) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.BACKEND_URL]: urlCheck.url,
      [STORAGE_KEYS.DEV_PRINCIPAL_ID]: normalizedPrincipal,
    });
  } else if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEYS.BACKEND_URL, urlCheck.url);
    window.localStorage.setItem(STORAGE_KEYS.DEV_PRINCIPAL_ID, normalizedPrincipal);
  }

  return {
    ok: true,
    settings: {
      backendUrl: urlCheck.url,
      devPrincipalId: normalizedPrincipal,
    },
  };
}
