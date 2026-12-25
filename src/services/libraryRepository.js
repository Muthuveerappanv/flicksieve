// Persistence repository for FlickSieve library data files.
// Handles JSON parsing, legacy bare-string theme.json, missing-file seeding, and reviewer migration.

import { migrateReviewers } from '../domain/libraryData.js';
import { createStorageAdapter } from './storageAdapter.js';

export const LIBRARY_FILES = {
  shows: 'shows.json',
  reviewers: 'reviewers.json',
  watchlist: 'watchlist.json',
  watchedHistory: 'history.json',
  theme: 'theme.json',
};

/**
 * Persists a single named slice (`shows`, `reviewers`, `watchlist`, `watchedHistory`, `theme`).
 */
export async function saveLibrarySlice(sliceName, data, storage = createStorageAdapter()) {
  const filename = LIBRARY_FILES[sliceName];
  if (!filename) {
    throw new Error(`Unknown library slice: ${sliceName}`);
  }
  await storage.saveFile(filename, JSON.stringify(data, null, 2));
}

async function loadArraySlice(filename, fallback, storage, transform = (v) => v) {
  const content = await storage.loadFile(filename);
  if (content !== null && content !== undefined) {
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed)) {
      return transform(parsed);
    }
  }
  const seeded = transform(Array.isArray(fallback) ? fallback : []);
  await storage.saveFile(filename, JSON.stringify(seeded, null, 2));
  return seeded;
}

async function loadThemeSlice(fallbackTheme, storage) {
  const content = await storage.loadFile(LIBRARY_FILES.theme);
  if (content !== null && content !== undefined) {
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      // Legacy builds wrote a bare theme name string (e.g. amethyst) without JSON quotes.
      parsed = typeof content === 'string' ? content.trim() : '';
    }
    if (typeof parsed === 'string' && parsed.trim()) {
      return parsed.trim();
    }
  }
  const seeded = fallbackTheme || 'amethyst';
  await storage.saveFile(LIBRARY_FILES.theme, JSON.stringify(seeded, null, 2));
  return seeded;
}

/**
 * Loads all library slices and the configured data folder path.
 * Seeds any missing file from `fallbacks` and migrates legacy reviewer entries.
 */
export async function loadLibrary(fallbacks = {}, storage = createStorageAdapter()) {
  const dataFolder = await storage.getDataFolder();

  const shows = await loadArraySlice(LIBRARY_FILES.shows, fallbacks.shows || [], storage);
  const reviewers = await loadArraySlice(
    LIBRARY_FILES.reviewers,
    fallbacks.reviewers || [],
    storage,
    migrateReviewers
  );
  const watchlist = await loadArraySlice(
    LIBRARY_FILES.watchlist,
    fallbacks.watchlist || [],
    storage
  );
  const watchedHistory = await loadArraySlice(
    LIBRARY_FILES.watchedHistory,
    fallbacks.watchedHistory || [],
    storage
  );
  const theme = await loadThemeSlice(fallbacks.theme || 'amethyst', storage);

  return {
    dataFolder,
    shows,
    reviewers,
    watchlist,
    watchedHistory,
    theme,
  };
}

/**
 * Switches the active data folder and loads existing files from the destination,
 * seeding any missing files from `currentSnapshot`.
 */
export async function switchDataFolder(
  newFolder,
  currentSnapshot = {},
  storage = createStorageAdapter()
) {
  await storage.setDataFolder(newFolder);
  const loaded = await loadLibrary(currentSnapshot, storage);
  return {
    ...loaded,
    dataFolder: loaded.dataFolder || newFolder,
  };
}
