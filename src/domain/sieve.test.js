import { describe, it, expect } from 'vitest';
import {
  calculateSieveScore,
  isUnrated,
  formatSieveScore,
  isShowSievedOut,
  matchesMediaType,
  showIdentityKey,
  buildWatchedKeys,
  getPosterGradientClass,
  partitionShows,
} from './sieve.js';

describe('calculateSieveScore / isUnrated / formatSieveScore', () => {
  it('averages available movie pillars and preserves 0 ratings', () => {
    const show = {
      type: 'movie',
      ratings: { imdb: 0, rottenTomatoesAudience: 100, letterboxd: 2.5 },
    };
    // 0 + 5 + 2.5 = 7.5 / 3 = 2.5
    expect(calculateSieveScore(show)).toBeCloseTo(2.5, 5);
    expect(isUnrated({ ratings: { imdb: 0 } })).toBe(false);
    expect(isUnrated({ ratings: {} })).toBe(true);
    expect(formatSieveScore({ ratings: {} })).toBe('N/A');
  });

  it('uses RT critics as fallback for TV when Letterboxd is absent', () => {
    const tv = {
      type: 'tv',
      ratings: { imdb: 8, rottenTomatoesAudience: 80, rottenTomatoes: 90 },
    };
    // (4 + 4 + 4.5) / 3 = 4.1666...
    expect(calculateSieveScore(tv)).toBeCloseTo(4.1667, 3);
    expect(formatSieveScore(tv)).toBe('4.17');
  });
});

describe('isShowSievedOut rounding boundary', () => {
  it('uses raw unrounded score so 3.004 > 3.0 is NOT sieved out even though formatSieveScore rounds to 3.00', () => {
    // 6.008 / 2 = 3.004 -> toFixed(2) === '3.00'
    const show = { type: 'movie', ratings: { imdb: 6.008 } };
    expect(formatSieveScore(show)).toBe('3.00');
    expect(calculateSieveScore(show)).toBeCloseTo(3.004, 4);
    expect(isShowSievedOut(show, { minSieveScore: 3.0, includeUnrated: true })).toBe(false);
  });

  it('sieves out exact threshold (3.00 <= 3.0)', () => {
    const show = { type: 'movie', ratings: { imdb: 6.0 } };
    expect(isShowSievedOut(show, { minSieveScore: 3.0 })).toBe(true);
  });

  it('respects includeUnrated flag', () => {
    const unrated = { type: 'movie', ratings: {} };
    expect(isShowSievedOut(unrated, { minSieveScore: 3.0, includeUnrated: true })).toBe(false);
    expect(isShowSievedOut(unrated, { minSieveScore: 3.0, includeUnrated: false })).toBe(true);
  });
});

describe('matchesMediaType / showIdentityKey / getPosterGradientClass', () => {
  it('defaults missing type to movie', () => {
    expect(matchesMediaType({ title: 'A' }, 'movie')).toBe(true);
    expect(matchesMediaType({ title: 'A' }, 'tv')).toBe(false);
    expect(matchesMediaType({ title: 'B', type: 'tv' }, 'tv')).toBe(true);
  });

  it('prefers lowercase imdbId and falls back to normalized title + year', () => {
    expect(showIdentityKey({ imdbId: ' TT26548265 ', title: 'Maharaja', year: 2024 })).toBe(
      'tt26548265'
    );
    expect(showIdentityKey({ title: '  Dune:   Part Two ', year: 2024 })).toBe(
      'dune: part two__2024'
    );
    expect(showIdentityKey({ film: 'Meiyazhagan', releaseYear: 2024 })).toBe('meiyazhagan__2024');
    expect(showIdentityKey(null)).toBe('');
  });

  it('maps poster gradient classes by language', () => {
    expect(getPosterGradientClass('Tamil')).toBe('poster-gradient-tamil');
    expect(getPosterGradientClass('malayalam')).toBe('poster-gradient-malayalam');
    expect(getPosterGradientClass('ENGLISH')).toBe('poster-gradient-english');
    expect(getPosterGradientClass('Hindi')).toBe('poster-gradient-hindi');
    expect(getPosterGradientClass('Korean')).toBe('poster-gradient-other');
    expect(getPosterGradientClass('')).toBe('poster-gradient-other');
  });
});

describe('partitionShows', () => {
  const sampleShows = [
    {
      id: 'm1',
      title: 'Zebra Hit',
      type: 'movie',
      language: 'Tamil',
      platform: 'Netflix',
      year: 2022,
      genres: ['Action', 'Thriller'],
      imdbId: 'tt0001',
      ratings: { imdb: 8.6 }, // 4.3
      addedAt: 1000,
    },
    {
      id: 'm2',
      title: 'Alpha Sleeper',
      type: 'movie',
      language: 'English',
      platform: 'Prime Video',
      year: 2024,
      genres: ['Drama'],
      imdbId: 'tt0002',
      ratings: { imdb: 7.4 }, // 3.7
      addedAt: 3000,
    },
    {
      id: 'm3',
      title: 'Low Rated Flick',
      type: 'movie',
      language: 'Hindi',
      platform: 'Netflix',
      year: 2023,
      genres: ['Comedy'],
      imdbId: 'tt0003',
      ratings: { imdb: 4.0 }, // 2.0 -> sieved out
      addedAt: 2000,
    },
    {
      id: 'm4',
      title: 'Korean Mystery',
      type: 'movie',
      language: 'Korean',
      platform: 'Disney+ Hotstar',
      year: 2021,
      genres: ['Mystery'],
      ratings: {}, // unrated
      addedAt: 500,
    },
    {
      id: 'tv1',
      title: 'TV Series',
      type: 'tv',
      language: 'English',
      platform: 'Netflix',
      year: 2024,
      genres: ['Drama'],
      ratings: { imdb: 9.0 },
    },
  ];

  it('partitions by mediaType, computes uniquePlatforms and sievedOutCount, and defaults to sieve_desc', () => {
    const res = partitionShows(sampleShows, { mediaType: 'movie', minSieveScore: 3.0 });
    expect(res.totalBeforeFilters).toBe(4);
    expect(res.sievedOutCount).toBe(1);
    expect(res.uniquePlatforms).toEqual(['Netflix', 'Prime Video', 'Disney+ Hotstar']);
    expect(res.passed.map((s) => s.id)).toEqual(['m1', 'm2', 'm4']);
    expect(res.sieved.map((s) => s.id)).toEqual(['m3']);
  });

  it('supports year_desc, added_desc, and title_asc sorting modes', () => {
    const byYear = partitionShows(sampleShows, { mediaType: 'movie', sortBy: 'year_desc' });
    expect(byYear.passed.map((s) => s.id)).toEqual(['m2', 'm1', 'm4']);

    const byAdded = partitionShows(sampleShows, { mediaType: 'movie', sortBy: 'added_desc' });
    expect(byAdded.passed.map((s) => s.id)).toEqual(['m2', 'm1', 'm4']);

    const byTitle = partitionShows(sampleShows, { mediaType: 'movie', sortBy: 'title_asc' });
    expect(byTitle.passed.map((s) => s.id)).toEqual(['m2', 'm4', 'm1']);
  });

  it('lets direct title search bypass the sieve threshold, while genre search does not', () => {
    const titleHit = partitionShows(sampleShows, {
      mediaType: 'movie',
      searchTerm: 'Low Rated',
      minSieveScore: 3.0,
    });
    expect(titleHit.passed.map((s) => s.id)).toEqual(['m3']);
    expect(titleHit.sieved).toEqual([]);

    const genreHit = partitionShows(sampleShows, {
      mediaType: 'movie',
      searchTerm: 'Comedy',
      minSieveScore: 3.0,
    });
    expect(genreHit.passed).toEqual([]);
    expect(genreHit.sieved.map((s) => s.id)).toEqual(['m3']);
  });

  it('filters out watched titles by id or showIdentityKey when hideWatched is enabled', () => {
    const watchedKeys = buildWatchedKeys([
      { id: 'different-id', imdbId: 'TT0001', title: 'Zebra Hit', year: 2022 },
      { id: 'm4', title: 'Korean Mystery', year: 2021 },
    ]);
    const res = partitionShows(sampleShows, {
      mediaType: 'movie',
      hideWatched: true,
      watchedKeys,
    });
    expect(res.passed.map((s) => s.id)).toEqual(['m2']);
    expect(res.sieved.map((s) => s.id)).toEqual(['m3']);
  });

  it('filters "Other" language accurately', () => {
    const res = partitionShows(sampleShows, { mediaType: 'movie', language: 'Other' });
    expect(res.passed.map((s) => s.id)).toEqual(['m4']);
  });
});
