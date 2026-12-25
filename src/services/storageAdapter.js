// Transport & external-URL adapter hiding Tauri IPC vs Web Dev HTTP details.

import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';

export function isTauriRuntime() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

/**
 * Validates that a URL uses an allowed external scheme (`http:` or `https:`).
 */
export function isSafeExternalUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Opens an external http(s) URL in the default system browser (Tauri) or a new tab (Web).
 * Rejects unsafe schemes such as `javascript:`, `data:`, or `file:`.
 */
export async function openExternalUrl(url) {
  if (!isSafeExternalUrl(url)) {
    console.warn('Blocked unsafe external URL:', url);
    return false;
  }
  const safeUrl = url.trim();
  if (isTauriRuntime()) {
    try {
      await openUrl(safeUrl);
      return true;
    } catch (err) {
      console.error('Failed to open URL via Tauri opener plugin:', err);
      if (typeof window !== 'undefined' && window.open) {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
        return true;
      }
      return false;
    }
  }
  if (typeof window !== 'undefined' && window.open) {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

async function readErrorMessage(res) {
  try {
    if (typeof res.json === 'function') {
      const body = await res.json();
      if (body && typeof body.error === 'string' && body.error.trim()) {
        return body.error;
      }
    }
  } catch {
    // Response body is not JSON; fall through to HTTP status message.
  }
  return `HTTP error! status: ${res.status}`;
}

export function createTauriStorageAdapter({ invokeFn = invoke } = {}) {
  return {
    async getDataFolder() {
      return await invokeFn('get_data_folder');
    },
    async setDataFolder(path) {
      await invokeFn('set_data_folder', { path });
    },
    async loadFile(filename) {
      try {
        return await invokeFn('load_data_file', { filename });
      } catch (err) {
        if (typeof err === 'string' && err.includes('NOT_FOUND')) {
          return null;
        }
        throw new Error(String(err), { cause: err });
      }
    },
    async saveFile(filename, content) {
      await invokeFn('save_data_file', { filename, content });
    },
  };
}

export function createWebStorageAdapter({ fetchFn } = {}) {
  const getFetch = () => fetchFn || fetch;
  return {
    async getDataFolder() {
      const res = await getFetch()('/api/config');
      if (!res.ok) throw new Error(await readErrorMessage(res));
      const data = await res.json();
      return data.dataFolder;
    },
    async setDataFolder(path) {
      const res = await getFetch()('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataFolder: path }),
      });
      if (!res.ok) throw new Error(await readErrorMessage(res));
    },
    async loadFile(filename) {
      const res = await getFetch()(`/api/data?file=${encodeURIComponent(filename)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(await readErrorMessage(res));
      return await res.text();
    },
    async saveFile(filename, content) {
      const res = await getFetch()(`/api/data?file=${encodeURIComponent(filename)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: content,
      });
      if (!res.ok) throw new Error(await readErrorMessage(res));
    },
  };
}

/**
 * Returns the appropriate storage adapter for the current runtime (Tauri vs Web Dev).
 */
export function createStorageAdapter(options = {}) {
  return isTauriRuntime()
    ? createTauriStorageAdapter(options)
    : createWebStorageAdapter(options);
}
