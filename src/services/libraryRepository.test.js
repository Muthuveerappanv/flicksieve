import { describe, it, expect, vi } from 'vitest';
import {
  LIBRARY_FILES,
  loadLibrary,
  switchDataFolder,
  saveLibrarySlice,
} from './libraryRepository.js';
import { DEFAULT_REVIEWER_LANGUAGES } from '../domain/libraryData.js';

function createMemoryStorage(initialFolders = { '/default': {} }, initialFolder = '/default') {
  let currentFolder = initialFolder;
  const folders = {};
  for (const [k, v] of Object.entries(initialFolders)) {
    folders[k] = { ...v };
  }
  const writes = [];

  return {
    writes,
    getFiles: (folder = currentFolder) => folders[folder] || {},
    async getDataFolder() {
      return currentFolder;
    },
    async setDataFolder(path) {
      currentFolder = path;
      if (!folders[path]) folders[path] = {};
    },
    async loadFile(filename) {
      const dir = folders[currentFolder] || {};
      return Object.prototype.hasOwnProperty.call(dir, filename) ? dir[filename] : null;
    },
    async saveFile(filename, content) {
      if (!folders[currentFolder]) folders[currentFolder] = {};
      folders[currentFolder][filename] = content;
      writes.push({ folder: currentFolder, filename, content });
    },
  };
}

describe('libraryRepository', () => {
  it('seeds missing files on first boot and migrates legacy reviewers', async () => {
    const storage = createMemoryStorage();
    const loaded = await loadLibrary(
      {
        shows: [{ id: 's1', title: 'Maharaja' }],
        reviewers: [{ id: 'r1', name: 'Legacy Critic' }],
        watchlist: [],
        watchedHistory: [],
        theme: 'sunset',
      },
      storage
    );

    expect(loaded.dataFolder).toBe('/default');
    expect(loaded.shows).toEqual([{ id: 's1', title: 'Maharaja' }]);
    expect(loaded.reviewers[0].languages).toEqual(DEFAULT_REVIEWER_LANGUAGES);
    expect(loaded.theme).toBe('sunset');
    expect(storage.writes.map((w) => w.filename)).toEqual([
      LIBRARY_FILES.shows,
      LIBRARY_FILES.reviewers,
      LIBRARY_FILES.watchlist,
      LIBRARY_FILES.watchedHistory,
      LIBRARY_FILES.theme,
    ]);
  });

  it('loads existing files without redundant writes and parses legacy bare-string theme.json', async () => {
    const storage = createMemoryStorage({
      '/data': {
        'shows.json': JSON.stringify([{ id: 's2', title: 'Vikram' }]),
        'reviewers.json': JSON.stringify([{ id: 'r1', name: 'OldRev' }]),
        'watchlist.json': JSON.stringify([{ id: 's2' }]),
        'history.json': JSON.stringify([]),
        'theme.json': 'emerald', // legacy bare string (not valid JSON)
      },
    }, '/data');

    const loaded = await loadLibrary({ shows: [], reviewers: [], theme: 'amethyst' }, storage);
    expect(loaded.shows).toEqual([{ id: 's2', title: 'Vikram' }]);
    expect(loaded.reviewers[0].languages).toEqual(DEFAULT_REVIEWER_LANGUAGES);
    expect(loaded.theme).toBe('emerald');
    expect(storage.writes).toHaveLength(0);
  });

  it('switchDataFolder loads destination files and seeds only missing ones from currentSnapshot', async () => {
    const storage = createMemoryStorage(
      {
        '/old': {
          'shows.json': JSON.stringify([{ id: 'old-1' }]),
        },
        '/new': {
          'shows.json': JSON.stringify([{ id: 'existing-in-new' }]),
          'theme.json': JSON.stringify('crimson'),
        },
      },
      '/old'
    );

    const result = await switchDataFolder(
      '/new',
      {
        shows: [{ id: 'old-1' }],
        reviewers: [{ id: 'r1', name: 'Critic', languages: ['tamil'] }],
        watchlist: [{ id: 'w1' }],
        watchedHistory: [],
        theme: 'amethyst',
      },
      storage
    );

    expect(result.dataFolder).toBe('/new');
    // Existing destination shows.json and theme.json are NOT clobbered
    expect(result.shows).toEqual([{ id: 'existing-in-new' }]);
    expect(result.theme).toBe('crimson');
    // Missing files in /new are seeded from currentSnapshot
    expect(result.watchlist).toEqual([{ id: 'w1' }]);
    expect(storage.writes.map((w) => w.filename)).toEqual([
      'reviewers.json',
      'watchlist.json',
      'history.json',
    ]);
  });

  it('saveLibrarySlice validates slice names and saves formatted JSON', async () => {
    const storage = { saveFile: vi.fn(async () => {}) };
    await saveLibrarySlice('watchedHistory', [{ logId: '1' }], storage);
    expect(storage.saveFile).toHaveBeenCalledWith(
      'history.json',
      JSON.stringify([{ logId: '1' }], null, 2)
    );
    await expect(saveLibrarySlice('unknownSlice', [], storage)).rejects.toThrow(/Unknown library slice/);
  });
});
