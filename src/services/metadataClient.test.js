import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  fetchLetterboxd,
  fetchRottenTomatoes,
  fetchImdbDetails,
} from './metadataClient.js';
import { fetch91Mobiles } from './discoveryClient.js';
import { isSafeExternalUrl, openExternalUrl } from './storageAdapter.js';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('metadataClient', () => {
  it('encodes all query params (query, year, imdb_id) with encodeURIComponent and forwards signal', async () => {
    const controller = new AbortController();
    const spy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ rating: 4.1, slug: 'a-b' }),
    });
    global.fetch = spy;

    await fetchLetterboxd('Rock & Roll', '2024&evil=1', 'tt123&x=2', true, {
      signal: controller.signal,
    });

    const [url, init] = spy.mock.calls[0];
    expect(url).toContain('query=Rock%20%26%20Roll');
    expect(url).toContain('year=2024%26evil%3D1');
    expect(url).toContain('imdb_id=tt123%26x%3D2');
    expect(url).toContain('is_tv=true');
    expect(init.signal).toBe(controller.signal);
  });

  it('surfaces { error } JSON body on non-OK HTTP responses', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Rate limited by Rotten Tomatoes' }),
    });

    await expect(fetchRottenTomatoes('Maharaja', 2024)).rejects.toThrow(
      'Rate limited by Rotten Tomatoes'
    );
  });

  it('resolves missing imdbId using pickBestImdbMatch (year + type + title scoring)', async () => {
    const spy = vi.fn(async (url) => {
      if (url.includes('v3.sg.media-imdb.com/suggestion')) {
        return {
          ok: true,
          json: async () => ({
            d: [
              { id: 'tt0000010', l: 'Dune', y: 1984, qid: 'movie' },
              { id: 'tt0000020', l: 'Dune', y: 2021, qid: 'movie' },
            ],
          }),
        };
      }
      if (url.includes('caching.graphql.imdb.com')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              title: {
                ratingsSummary: { aggregateRating: 8.0, voteCount: 1000 },
                titleGenres: { genres: [{ genre: { text: 'Sci-Fi' } }, { genre: { text: 'Adventure' } }] },
              },
            },
          }),
        };
      }
      if (url.includes('omdbapi.com')) {
        return {
          ok: true,
          json: async () => ({
            Response: 'True',
            imdbID: 'tt0000020',
            Title: 'Dune',
            Year: '2021',
            imdbRating: '8.0',
            Language: 'English, Mandarin',
            Plot: 'A noble family...',
            Genre: 'Action, Adventure',
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    global.fetch = spy;

    const details = await fetchImdbDetails(null, 'Dune', 2021);
    expect(details.imdbId).toBe('tt0000020');
    expect(details.language).toBe('English');
    expect(details.rating).toBe(8.0);
    // Confirm OMDb was queried with the best match ID tt0000020 (not the 1984 movie)
    const omdbCall = spy.mock.calls.find(([u]) => u.includes('omdbapi.com'));
    expect(omdbCall[0]).toContain('i=tt0000020');
  });

  it('uses live IMDb GraphQL rating when OMDb returns imdbRating N/A', async () => {
    const spy = vi.fn(async (url, init) => {
      if (url.includes('caching.graphql.imdb.com')) {
        expect(init.method).toBe('POST');
        expect(init.headers['x-imdb-client-name']).toBe('imdb-web-next-localized');
        return {
          ok: true,
          json: async () => ({
            data: {
              title: {
                ratingsSummary: { aggregateRating: 9.2, voteCount: 306 },
                titleGenres: { genres: [{ genre: { text: 'Drama' } }] },
              },
            },
          }),
        };
      }
      if (url.includes('omdbapi.com')) {
        return {
          ok: true,
          json: async () => ({
            Response: 'True',
            imdbID: 'tt26439541',
            Title: 'Irandu Vaanam',
            Year: '2026',
            imdbRating: 'N/A',
            Language: 'Tamil',
            Genre: 'Drama, Romance',
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    global.fetch = spy;

    const details = await fetchImdbDetails('tt26439541', 'Irandu Vaanam', 2026);
    expect(details.imdbId).toBe('tt26439541');
    expect(details.rating).toBe(9.2);
    expect(details.genres).toEqual(['Drama', 'Romance']);
  });
});

describe('discoveryClient.fetch91Mobiles', () => {
  it('throws on non-OK HTTP responses on the web branch (surfacing error body)', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ error: '91mobiles scraper failed' }),
    });

    await expect(fetch91Mobiles()).rejects.toThrow('91mobiles scraper failed');
  });

  it('returns parsed shows JSON on OK response', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ shows: [{ title: 'Release 1' }] }),
    });

    const data = await fetch91Mobiles();
    expect(data.shows).toEqual([{ title: 'Release 1' }]);
  });
});

describe('storageAdapter URL scheme guard', () => {
  it('allows only http and https schemes and blocks javascript/data/file URLs', async () => {
    expect(isSafeExternalUrl('https://www.imdb.com/title/tt123/')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('data:text/html,<h1>x</h1>')).toBe(false);
    expect(isSafeExternalUrl('not-a-url')).toBe(false);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const opened = await openExternalUrl('javascript:alert(1)');
    expect(opened).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });
});
