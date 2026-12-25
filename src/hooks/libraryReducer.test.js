import { describe, it, expect } from 'vitest';
import {
  libraryReducer,
  createInitialLibraryState,
  getDirtySlicesForAction,
} from './libraryReducer.js';

describe('libraryReducer', () => {
  const movieA = {
    id: 'lib-1',
    imdbId: 'tt26548265',
    title: 'Maharaja',
    type: 'movie',
    year: 2024,
    ratings: { imdb: 8.3 },
  };

  const discoverMovieA = {
    id: 'tt26548265', // Discover panels use rowKey as id
    imdbId: 'TT26548265',
    title: 'Maharaja',
    type: 'movie',
    year: 2024,
  };

  it('deduplicates Discover ↔ Library watchlist toggling via showIdentityKey', () => {
    let state = createInitialLibraryState({ shows: [movieA], isLoading: false });

    // Watchlist from Discover
    state = libraryReducer(state, { type: 'TOGGLE_WATCHLIST', show: discoverMovieA });
    expect(state.watchlist).toHaveLength(1);

    // Toggle from Library card (different id, same imdbId) removes instead of duplicating
    state = libraryReducer(state, { type: 'TOGGLE_WATCHLIST', show: movieA });
    expect(state.watchlist).toHaveLength(0);
  });

  it('DELETE_SHOW removes matching watchlist items by showIdentityKey and RESTORE_SHOW undoes cleanly', () => {
    const initial = createInitialLibraryState({
      shows: [movieA, { id: 'lib-2', title: 'Vikram', year: 2022 }],
      watchlist: [discoverMovieA],
      isLoading: false,
    });

    const deleted = libraryReducer(initial, { type: 'DELETE_SHOW', id: 'lib-1' });
    expect(deleted.shows.map((s) => s.id)).toEqual(['lib-2']);
    expect(deleted.watchlist).toHaveLength(0);

    const restored = libraryReducer(deleted, {
      type: 'RESTORE_SHOW',
      show: movieA,
      index: 0,
      watchlistItem: discoverMovieA,
      watchlistIndex: 0,
    });
    expect(restored.shows.map((s) => s.id)).toEqual(['lib-1', 'lib-2']);
    expect(restored.watchlist).toEqual([discoverMovieA]);

    // Restoring again does not duplicate
    const restoredAgain = libraryReducer(restored, {
      type: 'RESTORE_SHOW',
      show: movieA,
      index: 0,
      watchlistItem: discoverMovieA,
      watchlistIndex: 0,
    });
    expect(restoredAgain.shows).toHaveLength(2);
    expect(restoredAgain.watchlist).toHaveLength(1);
  });

  it('supports UPDATE_SHOW and PATCH_SHOWS immutably', () => {
    let state = createInitialLibraryState({ shows: [movieA], isLoading: false });
    state = libraryReducer(state, {
      type: 'UPDATE_SHOW',
      show: { ...movieA, platform: 'Prime Video' },
    });
    expect(state.shows[0].platform).toBe('Prime Video');

    state = libraryReducer(state, {
      type: 'PATCH_SHOWS',
      patches: new Map([['lib-1', { ratings: { letterboxd: 3.9 }, posterUrl: 'https://p' }]]),
    });
    expect(state.shows[0].ratings).toEqual({ imdb: 8.3, letterboxd: 3.9 });
    expect(state.shows[0].posterUrl).toBe('https://p');
  });

  it('supports +1 and -1 season/episode watchlist progress with lower-bound clamping at 1', () => {
    const tv = { id: 'tv-1', title: 'Severance', type: 'tv', currentSeason: 1, currentEpisode: 1 };
    let state = createInitialLibraryState({ watchlist: [tv], isLoading: false });

    state = libraryReducer(state, {
      type: 'UPDATE_WATCHLIST_PROGRESS',
      id: 'tv-1',
      episodeDelta: 1,
    });
    expect(state.watchlist[0].currentEpisode).toBe(2);

    state = libraryReducer(state, {
      type: 'UPDATE_WATCHLIST_PROGRESS',
      id: 'tv-1',
      episodeDelta: -5,
    });
    expect(state.watchlist[0].currentEpisode).toBe(1);

    state = libraryReducer(state, {
      type: 'UPDATE_WATCHLIST_PROGRESS',
      id: 'tv-1',
      seasonDelta: 1,
    });
    expect(state.watchlist[0].currentSeason).toBe(2);
    expect(state.watchlist[0].currentEpisode).toBe(1);

    state = libraryReducer(state, {
      type: 'UPDATE_WATCHLIST_PROGRESS',
      id: 'tv-1',
      seasonDelta: -1,
    });
    expect(state.watchlist[0].currentSeason).toBe(1);
  });

  it('handles IMPORT_BUNDLE and RESET_ALL', () => {
    let state = createInitialLibraryState({ shows: [movieA], isLoading: false });
    state = libraryReducer(state, {
      type: 'IMPORT_BUNDLE',
      bundle: {
        shows: [{ id: 'imp-1', title: 'Imported' }],
        reviewers: [{ id: 'r1', name: 'Legacy' }],
        watchlist: [{ id: 'imp-1' }],
      },
    });
    expect(state.shows.map((s) => s.id)).toEqual(['imp-1']);
    expect(state.reviewers[0].languages).toEqual(['tamil', 'telugu', 'malayalam', 'hindi']);
    expect(state.watchlist).toHaveLength(1);

    state = libraryReducer(state, {
      type: 'RESET_ALL',
      defaults: { shows: [movieA], reviewers: [] },
    });
    expect(state.shows).toEqual([movieA]);
    expect(state.watchlist).toEqual([]);
    expect(state.watchedHistory).toEqual([]);
  });

  it('marks zero dirty slices on HYDRATE and FOLDER_SWITCHED', () => {
    expect(getDirtySlicesForAction({ type: 'HYDRATE', payload: {} })).toEqual([]);
    expect(getDirtySlicesForAction({ type: 'FOLDER_SWITCHED', payload: {} })).toEqual([]);
    expect(getDirtySlicesForAction({ type: 'DELETE_SHOW', id: '1' })).toEqual([
      'shows',
      'watchlist',
    ]);
    expect(getDirtySlicesForAction({ type: 'SET_THEME', theme: 'sunset' })).toEqual(['theme']);
  });
});
