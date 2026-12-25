import { describe, it, expect, vi } from 'vitest';
import {
  extractOmdbRtScore,
  enrichShow,
  applyShowPatch,
  enrichShowsBatch,
} from './showEnrichment.js';

describe('extractOmdbRtScore', () => {
  it('parses Tomatometer percentage and preserves 0%', () => {
    expect(extractOmdbRtScore([{ Source: 'Rotten Tomatoes', Value: '94%' }])).toBe(94);
    expect(extractOmdbRtScore([{ Source: 'Rotten Tomatoes', Value: '0%' }])).toBe(0);
    expect(extractOmdbRtScore({ ratings: [{ Source: 'Rotten Tomatoes', Value: '81%' }] })).toBe(81);
    expect(extractOmdbRtScore([{ Source: 'Metacritic', Value: '75/100' }])).toBeNull();
    expect(extractOmdbRtScore(null)).toBeNull();
  });
});

describe('enrichShow', () => {
  it('backfills blank At-Home language from IMDb and fetches IMDb first when imdbId is missing', async () => {
    const callOrder = [];
    const sources = {
      fetchImdbDetails: vi.fn(async () => {
        callOrder.push('imdb');
        return {
          imdbId: 'tt1234567',
          rating: 8.1,
          language: 'English',
          overview: 'A gripping thriller.',
          posterUrl: 'https://img/imdb.jpg',
          genres: ['Thriller'],
          year: 2024,
          ratings: [{ Source: 'Rotten Tomatoes', Value: '88%' }],
        };
      }),
      fetchLetterboxd: vi.fn(async (_title, _year, imdbId) => {
        callOrder.push(`lb:${imdbId}`);
        return { rating: 3.9, slug: 'test-2024' };
      }),
      fetchRottenTomatoes: vi.fn(async () => {
        callOrder.push('rt');
        return { audienceScore: 91, url: 'https://rt/m/test' };
      }),
    };

    const atHomeShow = {
      id: 'imp-1',
      title: 'Test Movie',
      type: 'movie',
      language: '', // At-Home bug: blank language
      genres: [],
      overview: '',
      ratings: { imdb: null, rottenTomatoes: null, rottenTomatoesAudience: 91, letterboxd: null },
    };

    const { patch, warnings } = await enrichShow(atHomeShow, { sources });
    expect(warnings).toEqual([]);
    expect(callOrder[0]).toBe('imdb');
    expect(callOrder).toContain('lb:tt1234567');
    expect(patch.language).toBe('English');
    expect(patch.imdbId).toBe('tt1234567');
    expect(patch.ratings).toEqual({
      imdb: 8.1,
      rottenTomatoes: 88, // OMDb RT fallback when RT criticScore missing
      rottenTomatoesAudience: 91,
      letterboxd: 3.9,
    });
    expect(patch.letterboxdSlug).toBe('test-2024');
    expect(patch.rottenTomatoesUrl).toBe('https://rt/m/test');
  });

  it('preserves falsy 0 ratings across all sources', async () => {
    const sources = {
      fetchImdbDetails: vi.fn(async () => ({ imdbId: 'tt0000001', rating: 0 })),
      fetchLetterboxd: vi.fn(async () => ({ rating: 0, slug: 'zero-film' })),
      fetchRottenTomatoes: vi.fn(async () => ({ criticScore: 0, audienceScore: 0 })),
    };

    const show = { id: 's-zero', title: 'Zero', imdbId: 'tt0000001', ratings: {} };
    const { patch } = await enrichShow(show, { sources });
    expect(patch.ratings).toEqual({
      imdb: 0,
      letterboxd: 0,
      rottenTomatoes: 0,
      rottenTomatoesAudience: 0,
    });
  });

  it('respects overwriteExisting=false vs overwriteExisting=true for user-curated metadata', async () => {
    const sources = {
      fetchImdbDetails: vi.fn(async () => ({
        imdbId: 'tt555',
        rating: 8.5,
        overview: 'New IMDb overview',
        posterUrl: 'https://img/new.jpg',
        genres: ['Drama'],
        language: 'English',
      })),
      fetchLetterboxd: vi.fn(async () => ({ rating: 4.2, poster: 'https://img/lb.jpg' })),
      fetchRottenTomatoes: vi.fn(async () => ({ criticScore: 95, audienceScore: 90 })),
    };

    const curatedShow = {
      id: 'curated',
      title: 'Curated',
      imdbId: 'tt555',
      language: 'Tamil',
      overview: 'My custom synopsis',
      posterUrl: 'https://img/custom.jpg',
      genres: ['Action'],
      ratings: { imdb: 7.0 },
    };

    const keepRes = await enrichShow(curatedShow, { sources, overwriteExisting: false });
    expect(keepRes.patch.overview).toBe('My custom synopsis');
    expect(keepRes.patch.posterUrl).toBe('https://img/custom.jpg');
    expect(keepRes.patch.genres).toEqual(['Action']);
    expect(keepRes.patch.language).toBe('Tamil');
    expect(keepRes.patch.ratings.imdb).toBe(8.5);
    expect(keepRes.patch.ratings.letterboxd).toBe(4.2);

    const overwriteRes = await enrichShow(curatedShow, { sources, overwriteExisting: true });
    expect(overwriteRes.patch.overview).toBe('New IMDb overview');
    expect(overwriteRes.patch.posterUrl).toBe('https://img/new.jpg');
    expect(overwriteRes.patch.genres).toEqual(['Drama']);
    expect(overwriteRes.patch.language).toBe('English');
  });

  it('falls back to OMDb RT score and records warnings when RT or Letterboxd reject', async () => {
    const sources = {
      fetchImdbDetails: vi.fn(async () => ({
        imdbId: 'tt777',
        rating: 7.9,
        ratings: [{ Source: 'Rotten Tomatoes', Value: '76%' }],
      })),
      fetchLetterboxd: vi.fn(async () => {
        throw new Error('LB timeout');
      }),
      fetchRottenTomatoes: vi.fn(async () => {
        throw new Error('RT 429');
      }),
    };

    const { patch, warnings } = await enrichShow(
      { id: 'w1', title: 'Warned', imdbId: 'tt777', ratings: {} },
      { sources }
    );
    expect(warnings).toEqual(['Letterboxd', 'Rotten Tomatoes']);
    expect(patch.ratings.imdb).toBe(7.9);
    expect(patch.ratings.rottenTomatoes).toBe(76);
  });

  it('applyShowPatch merges immutably', () => {
    const orig = { id: '1', title: 'A', ratings: { imdb: 7.5, rottenTomatoesAudience: 80 } };
    const next = applyShowPatch(orig, { ratings: { imdb: 8.0 }, posterUrl: 'https://p' });
    expect(next).not.toBe(orig);
    expect(orig.ratings.imdb).toBe(7.5);
    expect(next.ratings).toEqual({ imdb: 8.0, rottenTomatoesAudience: 80 });
    expect(next.posterUrl).toBe('https://p');
  });
});

describe('enrichShowsBatch', () => {
  it('respects concurrency limit and supports AbortSignal cancellation', async () => {
    let active = 0;
    let peak = 0;
    const controller = new AbortController();

    const sources = {
      fetchImdbDetails: vi.fn(async (imdbId) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return { imdbId, rating: 8.0 };
      }),
      fetchLetterboxd: vi.fn(async () => ({ rating: 4.0 })),
      fetchRottenTomatoes: vi.fn(async () => ({ audienceScore: 85 })),
    };

    const shows = [
      { id: '1', title: 'One', imdbId: 'tt1', ratings: {} },
      { id: '2', title: 'Two', imdbId: 'tt2', ratings: {} },
      { id: '3', title: 'Three', imdbId: 'tt3', ratings: {} },
      { id: '4', title: 'Four', imdbId: 'tt4', ratings: {} },
    ];

    const progressEvents = [];
    const results = await enrichShowsBatch(shows, {
      sources,
      concurrency: 2,
      onProgress: (ev) => progressEvents.push(ev.completed),
    });

    expect(peak).toBeLessThanOrEqual(2);
    expect(results.size).toBe(4);
    expect(progressEvents).toEqual([1, 2, 3, 4]);

    // Test AbortSignal cancels mid-batch cleanly and returns partial results
    const partial = await enrichShowsBatch(shows, {
      sources,
      concurrency: 1,
      delayMs: 50,
      signal: controller.signal,
      onProgress: ({ completed }) => {
        if (completed === 1) controller.abort();
      },
    });
    expect(partial.size).toBe(1);
    expect(partial.has('1')).toBe(true);
  });
});
