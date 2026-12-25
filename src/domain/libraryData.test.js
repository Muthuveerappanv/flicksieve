import { describe, it, expect } from 'vitest';
import {
  DEFAULT_REVIEWER_LANGUAGES,
  migrateReviewers,
  normalizeImportedBundle,
  serializeBundle,
  createShowRecord,
  createHistoryEntry,
  reconcileWatchlistItem,
  reconcileWatchlist,
} from './libraryData.js';

describe('migrateReviewers', () => {
  it('adds default languages to legacy reviewers missing languages', () => {
    const migrated = migrateReviewers([
      { id: 'r1', name: 'Legacy' },
      { id: 'r2', name: 'Modern', languages: ['malayalam'] },
    ]);
    expect(migrated[0].languages).toEqual(DEFAULT_REVIEWER_LANGUAGES);
    expect(migrated[1].languages).toEqual(['malayalam']);
  });

  it('returns empty array for non-array input', () => {
    expect(migrateReviewers(null)).toEqual([]);
    expect(migrateReviewers(undefined)).toEqual([]);
  });
});

describe('normalizeImportedBundle & serializeBundle', () => {
  it('normalizes partial or full JSON strings and objects and migrates reviewers', () => {
    const raw = JSON.stringify({
      shows: [{ id: 's1', title: 'Test' }],
      reviewers: [{ id: 'r1', name: 'Critic' }],
      extraIgnored: true,
    });
    const bundle = normalizeImportedBundle(raw);
    expect(bundle).toEqual({
      shows: [{ id: 's1', title: 'Test' }],
      reviewers: [{ id: 'r1', name: 'Critic', languages: DEFAULT_REVIEWER_LANGUAGES }],
    });
  });

  it('returns null for invalid JSON, arrays, primitives, or bundles with no recognized slices', () => {
    expect(normalizeImportedBundle('{bad json')).toBeNull();
    expect(normalizeImportedBundle([])).toBeNull();
    expect(normalizeImportedBundle(null)).toBeNull();
    expect(normalizeImportedBundle({ foo: 'bar' })).toBeNull();
    expect(normalizeImportedBundle({ shows: 'not-an-array' })).toBeNull();
  });

  it('round-trips through serializeBundle', () => {
    const json = serializeBundle({
      shows: [{ id: '1' }],
      reviewers: [],
      watchlist: [{ id: '1' }],
      watchedHistory: [],
    });
    expect(normalizeImportedBundle(json)).toEqual({
      shows: [{ id: '1' }],
      reviewers: [],
      watchlist: [{ id: '1' }],
      watchedHistory: [],
    });
  });
});

describe('createShowRecord', () => {
  const fixedNow = Date.UTC(2025, 4, 15);

  it('guards against NaN / blank year and falls back safely', () => {
    const rec = createShowRecord(
      { title: '  Maharaja  ', year: 'not-a-year', language: 'Other', customLanguage: 'Telugu' },
      { now: fixedNow }
    );
    expect(rec.year).toBe(2025);
    expect(Number.isNaN(rec.year)).toBe(false);
    expect(rec.title).toBe('Maharaja');
    expect(rec.language).toBe('Telugu');
    expect(rec.genres).toEqual(['Drama']);
    expect(rec.overview).toBe('No overview available.');
    expect(rec.posterUrl).toBeNull();
  });

  it('preserves numeric 0 ratings and handles custom platforms and comma genres', () => {
    const rec = createShowRecord(
      {
        title: 'Zero Hero',
        type: 'tv',
        year: '2024',
        platform: 'Other',
        customPlatform: 'Apple TV+',
        genres: 'Sci-Fi, , Thriller',
        ratingImdb: '0',
        ratingRT: '0',
        ratingRTAudience: '0',
        ratingLboxd: '0',
        totalSeasons: '3',
      },
      { now: fixedNow }
    );
    expect(rec.type).toBe('tv');
    expect(rec.platform).toBe('Apple TV+');
    expect(rec.genres).toEqual(['Sci-Fi', 'Thriller']);
    expect(rec.ratings).toEqual({
      imdb: 0,
      rottenTomatoes: 0,
      rottenTomatoesAudience: 0,
      letterboxd: 0,
    });
    expect(rec.totalSeasons).toBe(3);
  });

  it('supports editing an existing show without losing id or addedAt', () => {
    const existing = { id: 'tam-1', title: 'Old', year: 2020, addedAt: 12345, featured: true };
    const updated = createShowRecord(
      { title: 'Updated', year: '', platform: 'Netflix' },
      { existingShow: existing, now: fixedNow }
    );
    expect(updated.id).toBe('tam-1');
    expect(updated.year).toBe(2020);
    expect(updated.addedAt).toBe(12345);
    expect(updated.featured).toBe(true);
  });
});

describe('createHistoryEntry', () => {
  it('formats TV season vs full series vs movie scopes cleanly', () => {
    const tv = { id: 'tv-1', title: 'Severance', type: 'tv', currentSeason: 2 };
    const seasonEntry = createHistoryEntry(tv, {
      rating: 5,
      review: '  Great finale  ',
      date: '2025-03-21',
      scope: 'season',
      now: 999,
    });
    expect(seasonEntry.loggedScope).toBe('Season 2');
    expect(seasonEntry.loggedReview).toBe('Great finale');
    expect(seasonEntry.logId).toBe('tv-1-999');

    const fullEntry = createHistoryEntry(tv, { scope: 'full', now: 1000 });
    expect(fullEntry.loggedScope).toBe('Full Series');

    const movieEntry = createHistoryEntry({ id: 'm-1', title: 'Dune', type: 'movie' }, { now: 1001 });
    expect(movieEntry.loggedScope).toBe('');
  });
});

describe('reconcileWatchlistItem / reconcileWatchlist', () => {
  it('merges fresh poster, ratings, and seasons from library while preserving watchlist progress and id', () => {
    const staleWatchlistItem = {
      id: 'tt9999', // added from Discover before import
      imdbId: 'tt9999',
      title: 'Severance',
      type: 'tv',
      posterUrl: null,
      ratings: { imdb: null, rottenTomatoesAudience: 85 },
      currentSeason: 2,
      currentEpisode: 4,
    };
    const liveShow = {
      id: 'imported-1',
      imdbId: 'TT9999',
      title: 'Severance',
      type: 'tv',
      language: 'English',
      posterUrl: 'https://img/severance.jpg',
      ratings: { imdb: 8.7, rottenTomatoes: 97, rottenTomatoesAudience: 90 },
      seasons: [{ season: 'Season 1', criticScore: 97, audienceScore: 87 }],
      totalSeasons: 2,
    };

    const reconciled = reconcileWatchlist([staleWatchlistItem], [liveShow]);
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0].id).toBe('tt9999');
    expect(reconciled[0].posterUrl).toBe('https://img/severance.jpg');
    expect(reconciled[0].ratings.imdb).toBe(8.7);
    expect(reconciled[0].ratings.rottenTomatoesAudience).toBe(90);
    expect(reconciled[0].seasons).toHaveLength(1);
    expect(reconciled[0].totalSeasons).toBe(2);
    expect(reconciled[0].currentSeason).toBe(2);
    expect(reconciled[0].currentEpisode).toBe(4);
  });

  it('returns item unchanged when no matching library show exists', () => {
    const item = { id: 'wl-1', title: 'Standalone', ratings: { imdb: 7.5 } };
    expect(reconcileWatchlistItem(item, new Map(), new Map())).toBe(item);
  });
});
