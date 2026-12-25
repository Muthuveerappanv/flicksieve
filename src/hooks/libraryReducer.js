// Pure library state reducer supporting CRUD, Undo restoration, Discover↔Library
// watchlist deduplication, batch enrichment patches, and persistence dirty-slice mapping.

import { showIdentityKey } from '../domain/sieve.js';
import { migrateReviewers } from '../domain/libraryData.js';
import { applyShowPatch } from '../domain/showEnrichment.js';

export function createInitialLibraryState({
  shows = [],
  reviewers = [],
  watchlist = [],
  watchedHistory = [],
  theme = 'amethyst',
  dataFolder = '',
  isLoading = true,
} = {}) {
  return {
    shows,
    reviewers: migrateReviewers(reviewers),
    watchlist,
    watchedHistory,
    theme,
    dataFolder,
    isLoading,
  };
}

function matchesShowIdentity(item, targetId, targetKey) {
  if (!item) return false;
  if (targetId != null && item.id === targetId) return true;
  if (targetKey) {
    const itemKey = showIdentityKey(item);
    if (itemKey && itemKey === targetKey) return true;
  }
  return false;
}

function insertAt(list, item, index) {
  if (typeof index === 'number' && index >= 0 && index <= list.length) {
    const next = [...list];
    next.splice(index, 0, item);
    return next;
  }
  return [item, ...list];
}

function lookupPatch(patches, id) {
  if (!patches) return undefined;
  if (patches instanceof Map) return patches.get(id);
  return patches[id];
}

/**
 * Returns the list of persistence slice names dirtied by a reducer action.
 * Boot (`HYDRATE`) and folder-switch (`FOLDER_SWITCHED`) actions return `[]`
 * so no unnecessary writes are triggered.
 */
export function getDirtySlicesForAction(action) {
  if (!action || !action.type) return [];
  switch (action.type) {
    case 'HYDRATE':
    case 'FOLDER_SWITCHED':
      return [];
    case 'SET_THEME':
      return ['theme'];
    case 'ADD_SHOW':
    case 'UPDATE_SHOW':
    case 'PATCH_SHOWS':
      return ['shows'];
    case 'DELETE_SHOW':
    case 'RESTORE_SHOW':
      return ['shows', 'watchlist'];
    case 'TOGGLE_WATCHLIST':
    case 'REMOVE_WATCHLIST':
    case 'RESTORE_WATCHLIST_ITEM':
    case 'UPDATE_WATCHLIST_PROGRESS':
      return ['watchlist'];
    case 'LOG_WATCHED':
      return action.removeFromWatchlist ? ['watchedHistory', 'watchlist'] : ['watchedHistory'];
    case 'DELETE_HISTORY':
    case 'RESTORE_HISTORY_ITEM':
      return ['watchedHistory'];
    case 'ADD_REVIEWER':
    case 'UPDATE_REVIEWER':
    case 'DELETE_REVIEWER':
    case 'RESTORE_REVIEWER':
      return ['reviewers'];
    case 'IMPORT_BUNDLE': {
      const b = action.bundle || {};
      const slices = [];
      if (Array.isArray(b.shows)) slices.push('shows');
      if (Array.isArray(b.reviewers)) slices.push('reviewers');
      if (Array.isArray(b.watchlist)) slices.push('watchlist');
      if (Array.isArray(b.watchedHistory)) slices.push('watchedHistory');
      return slices;
    }
    case 'RESET_ALL':
      return ['shows', 'reviewers', 'watchlist', 'watchedHistory'];
    default:
      return [];
  }
}

export function libraryReducer(state, action) {
  switch (action.type) {
    case 'HYDRATE':
    case 'FOLDER_SWITCHED': {
      const p = action.payload || {};
      return {
        ...state,
        shows: Array.isArray(p.shows) ? p.shows : state.shows,
        reviewers: Array.isArray(p.reviewers) ? migrateReviewers(p.reviewers) : state.reviewers,
        watchlist: Array.isArray(p.watchlist) ? p.watchlist : state.watchlist,
        watchedHistory: Array.isArray(p.watchedHistory) ? p.watchedHistory : state.watchedHistory,
        theme: typeof p.theme === 'string' && p.theme ? p.theme : state.theme,
        dataFolder: p.dataFolder !== undefined ? p.dataFolder : state.dataFolder,
        isLoading: false,
      };
    }

    case 'SET_THEME':
      return {
        ...state,
        theme: action.theme || state.theme,
      };

    case 'ADD_SHOW': {
      if (Array.isArray(action.shows)) {
        if (action.shows.length === 0) return state;
        return {
          ...state,
          shows: [...action.shows, ...state.shows],
        };
      }
      if (!action.show) return state;
      return {
        ...state,
        shows: [action.show, ...state.shows],
      };
    }

    case 'UPDATE_SHOW': {
      if (!action.show) return state;
      let changed = false;
      const nextShows = state.shows.map((s) => {
        if (s.id === action.show.id) {
          changed = true;
          return { ...s, ...action.show };
        }
        return s;
      });
      return changed ? { ...state, shows: nextShows } : state;
    }

    case 'PATCH_SHOWS': {
      const patches = action.patches
        ? action.patches
        : action.id && action.patch
          ? { [action.id]: action.patch }
          : null;
      if (!patches) return state;

      let changed = false;
      const nextShows = state.shows.map((s) => {
        const entry = lookupPatch(patches, s.id);
        if (!entry) return s;
        const patch = entry.patch ? entry.patch : entry;
        changed = true;
        return applyShowPatch(s, patch);
      });
      return changed ? { ...state, shows: nextShows } : state;
    }

    case 'DELETE_SHOW': {
      const target = state.shows.find((s) => s.id === action.id);
      if (!target) return state;
      const targetKey = showIdentityKey(target);
      return {
        ...state,
        shows: state.shows.filter((s) => s.id !== action.id),
        watchlist: state.watchlist.filter(
          (item) => !matchesShowIdentity(item, action.id, targetKey)
        ),
      };
    }

    case 'RESTORE_SHOW': {
      const { show, index, watchlistItem, watchlistIndex } = action;
      if (!show) return state;

      const alreadyInShows = state.shows.some((s) => s.id === show.id);
      const nextShows = alreadyInShows ? state.shows : insertAt(state.shows, show, index);

      let nextWatchlist = state.watchlist;
      if (watchlistItem) {
        const wlKey = showIdentityKey(watchlistItem);
        const alreadyInWatchlist = state.watchlist.some((w) =>
          matchesShowIdentity(w, watchlistItem.id, wlKey)
        );
        if (!alreadyInWatchlist) {
          nextWatchlist = insertAt(state.watchlist, watchlistItem, watchlistIndex);
        }
      }

      return {
        ...state,
        shows: nextShows,
        watchlist: nextWatchlist,
      };
    }

    case 'TOGGLE_WATCHLIST': {
      const { show } = action;
      if (!show) return state;
      const key = showIdentityKey(show);
      const exists = state.watchlist.some((item) => matchesShowIdentity(item, show.id, key));
      if (exists) {
        return {
          ...state,
          watchlist: state.watchlist.filter((item) => !matchesShowIdentity(item, show.id, key)),
        };
      }
      return {
        ...state,
        watchlist: [...state.watchlist, show],
      };
    }

    case 'REMOVE_WATCHLIST': {
      const targetKey = action.key || '';
      const next = state.watchlist.filter(
        (item) => !matchesShowIdentity(item, action.id, targetKey)
      );
      return next.length === state.watchlist.length ? state : { ...state, watchlist: next };
    }

    case 'RESTORE_WATCHLIST_ITEM': {
      const { item, index } = action;
      if (!item) return state;
      const key = showIdentityKey(item);
      if (state.watchlist.some((w) => matchesShowIdentity(w, item.id, key))) {
        return state;
      }
      return {
        ...state,
        watchlist: insertAt(state.watchlist, item, index),
      };
    }

    case 'UPDATE_WATCHLIST_PROGRESS': {
      const targetId = action.id ?? action.show?.id;
      if (targetId == null) return state;

      let changed = false;
      const nextWatchlist = state.watchlist.map((item) => {
        if (item.id !== targetId) return item;
        changed = true;

        if (action.show && action.seasonDelta === undefined && action.episodeDelta === undefined) {
          return {
            ...item,
            ...action.show,
            currentSeason: Math.max(1, action.show.currentSeason ?? item.currentSeason ?? 1),
            currentEpisode: Math.max(1, action.show.currentEpisode ?? item.currentEpisode ?? 1),
          };
        }

        const prevSeason = item.currentSeason || 1;
        const prevEpisode = item.currentEpisode || 1;

        let nextSeason =
          action.currentSeason !== undefined
            ? action.currentSeason
            : prevSeason + (action.seasonDelta || 0);
        nextSeason = Math.max(1, nextSeason);

        let nextEpisode;
        if (action.currentEpisode !== undefined) {
          nextEpisode = action.currentEpisode;
        } else if (action.seasonDelta && !action.episodeDelta) {
          nextEpisode = 1;
        } else {
          nextEpisode = prevEpisode + (action.episodeDelta || 0);
        }
        nextEpisode = Math.max(1, nextEpisode);

        return {
          ...item,
          currentSeason: nextSeason,
          currentEpisode: nextEpisode,
        };
      });

      return changed ? { ...state, watchlist: nextWatchlist } : state;
    }

    case 'LOG_WATCHED': {
      const entry = action.entry || action.logEntry;
      if (!entry) return state;

      let nextWatchlist = state.watchlist;
      if (action.removeFromWatchlist) {
        const key = showIdentityKey(entry);
        nextWatchlist = state.watchlist.filter(
          (item) => !matchesShowIdentity(item, entry.id, key)
        );
      }

      return {
        ...state,
        watchedHistory: [entry, ...state.watchedHistory],
        watchlist: nextWatchlist,
      };
    }

    case 'DELETE_HISTORY': {
      const next = state.watchedHistory.filter((item) => item.logId !== action.logId);
      return next.length === state.watchedHistory.length
        ? state
        : { ...state, watchedHistory: next };
    }

    case 'RESTORE_HISTORY_ITEM': {
      const { item, index } = action;
      if (!item) return state;
      if (state.watchedHistory.some((h) => h.logId === item.logId)) return state;
      return {
        ...state,
        watchedHistory: insertAt(state.watchedHistory, item, index),
      };
    }

    case 'ADD_REVIEWER': {
      if (!action.reviewer) return state;
      return {
        ...state,
        reviewers: [...state.reviewers, action.reviewer],
      };
    }

    case 'UPDATE_REVIEWER': {
      if (!action.reviewer) return state;
      let changed = false;
      const next = state.reviewers.map((r) => {
        if (r.id === action.reviewer.id) {
          changed = true;
          return action.reviewer;
        }
        return r;
      });
      return changed ? { ...state, reviewers: next } : state;
    }

    case 'DELETE_REVIEWER': {
      const next = state.reviewers.filter((r) => r.id !== action.id);
      return next.length === state.reviewers.length ? state : { ...state, reviewers: next };
    }

    case 'RESTORE_REVIEWER': {
      const { reviewer, index } = action;
      if (!reviewer) return state;
      if (state.reviewers.some((r) => r.id === reviewer.id)) return state;
      return {
        ...state,
        reviewers: insertAt(state.reviewers, reviewer, index),
      };
    }

    case 'IMPORT_BUNDLE': {
      const bundle = action.bundle;
      if (!bundle || typeof bundle !== 'object') return state;
      return {
        ...state,
        shows: Array.isArray(bundle.shows) ? bundle.shows : state.shows,
        reviewers: Array.isArray(bundle.reviewers)
          ? migrateReviewers(bundle.reviewers)
          : state.reviewers,
        watchlist: Array.isArray(bundle.watchlist) ? bundle.watchlist : state.watchlist,
        watchedHistory: Array.isArray(bundle.watchedHistory)
          ? bundle.watchedHistory
          : state.watchedHistory,
      };
    }

    case 'RESET_ALL': {
      const defaults = action.defaults || {};
      return {
        ...state,
        shows: Array.isArray(defaults.shows) ? defaults.shows : [],
        reviewers: migrateReviewers(defaults.reviewers || []),
        watchlist: [],
        watchedHistory: [],
      };
    }

    default:
      return state;
  }
}
