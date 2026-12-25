// React store hook wrapping `libraryReducer` with safe dirty-slice persistence,
// zero boot writes, folder-switch race protection, unload flushing, and Undo snapshots.

import { useReducer, useEffect, useRef, useMemo, useCallback } from 'react';
import { showIdentityKey } from '../domain/sieve.js';
import {
  normalizeImportedBundle,
  serializeBundle,
  reconcileWatchlist,
} from '../domain/libraryData.js';
import { createStorageAdapter } from '../services/storageAdapter.js';
import {
  loadLibrary,
  switchDataFolder,
  saveLibrarySlice,
} from '../services/libraryRepository.js';
import {
  libraryReducer,
  createInitialLibraryState,
  getDirtySlicesForAction,
} from './libraryReducer.js';

export function useLibraryStore({
  initialShows = [],
  initialReviewers = [],
  initialTheme = 'amethyst',
  storage: storageProp,
  debounceMs = 500,
} = {}) {
  const storage = useMemo(() => storageProp || createStorageAdapter(), [storageProp]);

  const [state, dispatch] = useReducer(
    libraryReducer,
    {
      shows: initialShows,
      reviewers: initialReviewers,
      theme: initialTheme,
      isLoading: true,
    },
    createInitialLibraryState
  );

  // Refs synced strictly inside effects / callbacks (never during render)
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const defaultsRef = useRef({
    shows: initialShows,
    reviewers: initialReviewers,
    theme: initialTheme,
  });
  useEffect(() => {
    defaultsRef.current = {
      shows: initialShows,
      reviewers: initialReviewers,
      theme: initialTheme,
    };
  }, [initialShows, initialReviewers, initialTheme]);

  const dirtySlicesRef = useRef(new Set());
  const timersRef = useRef(new Map());
  const isPausedRef = useRef(true);

  const cancelAllPendingSaves = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      clearTimeout(timer);
    }
    timersRef.current.clear();
    dirtySlicesRef.current.clear();
  }, []);

  const flushDirtySlices = useCallback(() => {
    if (isPausedRef.current) return Promise.resolve();
    const pending = Array.from(dirtySlicesRef.current);
    if (pending.length === 0) return Promise.resolve();

    for (const slice of pending) {
      const existing = timersRef.current.get(slice);
      if (existing) {
        clearTimeout(existing);
        timersRef.current.delete(slice);
      }
      dirtySlicesRef.current.delete(slice);
    }

    const current = stateRef.current;
    return Promise.all(
      pending.map((slice) =>
        saveLibrarySlice(slice, current[slice], storage).catch((err) => {
          console.error(`Error saving ${slice}:`, err);
        })
      )
    );
  }, [storage]);

  const scheduleSliceSave = useCallback(
    (slice) => {
      if (isPausedRef.current) return;
      dirtySlicesRef.current.add(slice);

      const existing = timersRef.current.get(slice);
      if (existing) clearTimeout(existing);

      const timer = setTimeout(() => {
        timersRef.current.delete(slice);
        if (isPausedRef.current || !dirtySlicesRef.current.has(slice)) return;
        dirtySlicesRef.current.delete(slice);
        saveLibrarySlice(slice, stateRef.current[slice], storage).catch((err) => {
          console.error(`Error saving ${slice}:`, err);
        });
      }, debounceMs);

      timersRef.current.set(slice, timer);
    },
    [debounceMs, storage]
  );

  const dispatchAndTrack = useCallback(
    (action) => {
      // Update stateRef eagerly using the pure reducer so immediate flushes
      // or back-to-back calls in the same tick see consistent state.
      const nextState = libraryReducer(stateRef.current, action);
      stateRef.current = nextState;
      dispatch(action);

      const slices = getDirtySlicesForAction(action);
      for (const slice of slices) {
        scheduleSliceSave(slice);
      }
      return nextState;
    },
    [scheduleSliceSave]
  );

  // Initial boot hydration (never marks any slice dirty → 0 redundant writes on boot)
  useEffect(() => {
    let cancelled = false;
    isPausedRef.current = true;

    loadLibrary(
      {
        shows: defaultsRef.current.shows,
        reviewers: defaultsRef.current.reviewers,
        watchlist: [],
        watchedHistory: [],
        theme: defaultsRef.current.theme,
      },
      storage
    )
      .then((loaded) => {
        if (cancelled) return;
        dispatch({ type: 'HYDRATE', payload: loaded });
        stateRef.current = libraryReducer(stateRef.current, { type: 'HYDRATE', payload: loaded });
        isPausedRef.current = false;
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Error loading FlickSieve data:', err);
        dispatch({ type: 'HYDRATE', payload: {} });
        isPausedRef.current = false;
      });

    return () => {
      cancelled = true;
    };
  }, [storage]);

  // Apply theme immediately to document element
  useEffect(() => {
    if (typeof document === 'undefined') return;
    try {
      document.documentElement.setAttribute('data-theme', state.theme);
    } catch (err) {
      console.error('Error setting theme attribute:', err);
    }
  }, [state.theme]);

  // Flush dirty slices on page hide / unload and unmount
  useEffect(() => {
    const handleBeforeUnload = () => {
      flushDirtySlices();
    };
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        flushDirtySlices();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', handleBeforeUnload);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      flushDirtySlices();
    };
  }, [flushDirtySlices]);

  const updateDataFolder = useCallback(
    async (newFolder) => {
      // Cancel pending debounced writes and pause persistence to prevent folder-switch clobbering
      cancelAllPendingSaves();
      isPausedRef.current = true;
      try {
        const snapshot = {
          shows: stateRef.current.shows,
          reviewers: stateRef.current.reviewers,
          watchlist: stateRef.current.watchlist,
          watchedHistory: stateRef.current.watchedHistory,
          theme: stateRef.current.theme,
        };
        const loaded = await switchDataFolder(newFolder, snapshot, storage);
        const action = { type: 'FOLDER_SWITCHED', payload: loaded };
        stateRef.current = libraryReducer(stateRef.current, action);
        dispatch(action);
        return { ok: true, dataFolder: loaded.dataFolder };
      } finally {
        isPausedRef.current = false;
      }
    },
    [cancelAllPendingSaves, storage]
  );

  const setTheme = useCallback(
    (theme) => {
      if (!theme || theme === stateRef.current.theme) {
        return { changed: false };
      }
      dispatchAndTrack({ type: 'SET_THEME', theme });
      return { changed: true, theme };
    },
    [dispatchAndTrack]
  );

  const addShow = useCallback(
    (show) => {
      if (!show) return { changed: false };
      dispatchAndTrack({ type: 'ADD_SHOW', show });
      return { changed: true, show };
    },
    [dispatchAndTrack]
  );

  const addShows = useCallback(
    (shows) => {
      if (!Array.isArray(shows) || shows.length === 0) return { changed: false };
      dispatchAndTrack({ type: 'ADD_SHOW', shows });
      return { changed: true, shows };
    },
    [dispatchAndTrack]
  );

  const updateShow = useCallback(
    (show) => {
      if (!show) return { changed: false };
      const previousShow = stateRef.current.shows.find((s) => s.id === show.id) || null;
      if (!previousShow) return { changed: false };
      dispatchAndTrack({ type: 'UPDATE_SHOW', show });
      return { changed: true, show, previousShow };
    },
    [dispatchAndTrack]
  );

  const patchShows = useCallback(
    (patches) => {
      if (!patches) return { changed: false };
      const size = patches instanceof Map ? patches.size : Object.keys(patches).length;
      if (size === 0) return { changed: false };
      dispatchAndTrack({ type: 'PATCH_SHOWS', patches });
      return { changed: true };
    },
    [dispatchAndTrack]
  );

  const deleteShow = useCallback(
    (showId) => {
      const current = stateRef.current;
      const index = current.shows.findIndex((s) => s.id === showId);
      if (index === -1) return { changed: false, removedItem: null, snapshot: null };

      const removedItem = current.shows[index];
      const key = showIdentityKey(removedItem);
      const watchlistIndex = current.watchlist.findIndex(
        (w) => w.id === showId || (key && showIdentityKey(w) === key)
      );
      const removedWatchlistItem =
        watchlistIndex >= 0 ? current.watchlist[watchlistIndex] : null;

      const snapshot = {
        show: removedItem,
        index,
        watchlistItem: removedWatchlistItem,
        watchlistIndex: watchlistIndex >= 0 ? watchlistIndex : undefined,
      };

      dispatchAndTrack({ type: 'DELETE_SHOW', id: showId });
      return { changed: true, removedItem, snapshot };
    },
    [dispatchAndTrack]
  );

  const restoreShow = useCallback(
    (snapshot) => {
      if (!snapshot?.show) return { changed: false };
      dispatchAndTrack({ type: 'RESTORE_SHOW', ...snapshot });
      return { changed: true, show: snapshot.show };
    },
    [dispatchAndTrack]
  );

  const toggleWatchlist = useCallback(
    (show) => {
      if (!show) return { changed: false, added: false };
      const current = stateRef.current.watchlist;
      const key = showIdentityKey(show);
      const existingIndex = current.findIndex(
        (item) => item.id === show.id || (key && showIdentityKey(item) === key)
      );

      dispatchAndTrack({ type: 'TOGGLE_WATCHLIST', show });

      if (existingIndex >= 0) {
        const removedItem = current[existingIndex];
        return {
          changed: true,
          added: false,
          removedItem,
          snapshot: { item: removedItem, index: existingIndex },
        };
      }
      return { changed: true, added: true, item: show };
    },
    [dispatchAndTrack]
  );

  const removeFromWatchlist = useCallback(
    (showId) => {
      const current = stateRef.current.watchlist;
      const index = current.findIndex((item) => item.id === showId);
      if (index === -1) return { changed: false, removedItem: null, snapshot: null };

      const removedItem = current[index];
      const snapshot = { item: removedItem, index };
      dispatchAndTrack({ type: 'REMOVE_WATCHLIST', id: showId, key: showIdentityKey(removedItem) });
      return { changed: true, removedItem, snapshot };
    },
    [dispatchAndTrack]
  );

  const restoreWatchlistItem = useCallback(
    (snapshot) => {
      if (!snapshot?.item) return { changed: false };
      dispatchAndTrack({ type: 'RESTORE_WATCHLIST_ITEM', ...snapshot });
      return { changed: true, item: snapshot.item };
    },
    [dispatchAndTrack]
  );

  const updateWatchlistProgress = useCallback(
    (payload) => {
      if (!payload) return { changed: false };
      const action =
        payload.seasonDelta !== undefined ||
        payload.episodeDelta !== undefined ||
        payload.currentSeason !== undefined ||
        payload.currentEpisode !== undefined
          ? { type: 'UPDATE_WATCHLIST_PROGRESS', ...payload }
          : { type: 'UPDATE_WATCHLIST_PROGRESS', show: payload, id: payload.id };
      dispatchAndTrack(action);
      return { changed: true };
    },
    [dispatchAndTrack]
  );

  const logWatched = useCallback(
    (entry, { removeFromWatchlist: shouldRemove = false } = {}) => {
      if (!entry) return { changed: false };
      dispatchAndTrack({
        type: 'LOG_WATCHED',
        entry,
        removeFromWatchlist: shouldRemove,
      });
      return { changed: true, entry };
    },
    [dispatchAndTrack]
  );

  const deleteHistory = useCallback(
    (logId) => {
      const current = stateRef.current.watchedHistory;
      const index = current.findIndex((item) => item.logId === logId);
      if (index === -1) return { changed: false, removedItem: null, snapshot: null };

      const removedItem = current[index];
      const snapshot = { item: removedItem, index };
      dispatchAndTrack({ type: 'DELETE_HISTORY', logId });
      return { changed: true, removedItem, snapshot };
    },
    [dispatchAndTrack]
  );

  const restoreHistoryItem = useCallback(
    (snapshot) => {
      if (!snapshot?.item) return { changed: false };
      dispatchAndTrack({ type: 'RESTORE_HISTORY_ITEM', ...snapshot });
      return { changed: true, item: snapshot.item };
    },
    [dispatchAndTrack]
  );

  const addReviewer = useCallback(
    (reviewer) => {
      if (!reviewer) return { changed: false };
      dispatchAndTrack({ type: 'ADD_REVIEWER', reviewer });
      return { changed: true, reviewer };
    },
    [dispatchAndTrack]
  );

  const updateReviewer = useCallback(
    (reviewer) => {
      if (!reviewer) return { changed: false };
      dispatchAndTrack({ type: 'UPDATE_REVIEWER', reviewer });
      return { changed: true, reviewer };
    },
    [dispatchAndTrack]
  );

  const deleteReviewer = useCallback(
    (reviewerId) => {
      const current = stateRef.current.reviewers;
      const index = current.findIndex((r) => r.id === reviewerId);
      if (index === -1) return { changed: false, removedItem: null, snapshot: null };

      const removedItem = current[index];
      const snapshot = { reviewer: removedItem, index };
      dispatchAndTrack({ type: 'DELETE_REVIEWER', id: reviewerId });
      return { changed: true, removedItem, snapshot };
    },
    [dispatchAndTrack]
  );

  const restoreReviewer = useCallback(
    (snapshot) => {
      if (!snapshot?.reviewer) return { changed: false };
      dispatchAndTrack({ type: 'RESTORE_REVIEWER', ...snapshot });
      return { changed: true, reviewer: snapshot.reviewer };
    },
    [dispatchAndTrack]
  );

  const importBundle = useCallback(
    (raw) => {
      const bundle = normalizeImportedBundle(raw);
      if (!bundle) return { changed: false, bundle: null };
      dispatchAndTrack({ type: 'IMPORT_BUNDLE', bundle });
      return { changed: true, bundle };
    },
    [dispatchAndTrack]
  );

  const exportBundleJSON = useCallback(() => serializeBundle(stateRef.current), []);

  const resetAll = useCallback(() => {
    const snapshot = {
      shows: stateRef.current.shows,
      reviewers: stateRef.current.reviewers,
      watchlist: stateRef.current.watchlist,
      watchedHistory: stateRef.current.watchedHistory,
    };
    dispatchAndTrack({
      type: 'RESET_ALL',
      defaults: {
        shows: defaultsRef.current.shows,
        reviewers: defaultsRef.current.reviewers,
      },
    });
    return { changed: true, snapshot };
  }, [dispatchAndTrack]);

  // Live-reconciled watchlist so poster/ratings/seasons stay fresh with library updates
  const reconciledWatchlist = useMemo(
    () => reconcileWatchlist(state.watchlist, state.shows),
    [state.watchlist, state.shows]
  );

  return {
    shows: state.shows,
    reviewers: state.reviewers,
    watchlist: reconciledWatchlist,
    rawWatchlist: state.watchlist,
    watchedHistory: state.watchedHistory,
    theme: state.theme,
    dataFolder: state.dataFolder,
    isLoading: state.isLoading,

    setTheme,
    addShow,
    addShows,
    updateShow,
    patchShows,
    deleteShow,
    restoreShow,
    toggleWatchlist,
    removeFromWatchlist,
    restoreWatchlistItem,
    updateWatchlistProgress,
    logWatched,
    deleteHistory,
    restoreHistoryItem,
    addReviewer,
    updateReviewer,
    deleteReviewer,
    restoreReviewer,
    importBundle,
    exportBundleJSON,
    resetAll,
    updateDataFolder,
    flushSaves: flushDirtySlices,
  };
}
