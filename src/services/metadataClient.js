// Metadata client for IMDb, OMDb, Letterboxd, and Rotten Tomatoes.
// Encodes all query parameters, surfaces server error bodies, and forwards AbortSignals.

import { invoke } from '@tauri-apps/api/core';
import { pickBestImdbMatch } from '../utils/imdbMatch.js';
import { isTauriRuntime } from './storageAdapter.js';

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

export async function extractHttpError(res) {
  try {
    if (typeof res.json === 'function') {
      const body = await res.json();
      if (body && typeof body.error === 'string' && body.error.trim()) {
        return new Error(body.error);
      }
    }
  } catch {
    // Non-JSON error body; fall through to status-based message.
  }
  return new Error(`HTTP error! status: ${res.status}`);
}

/**
 * Fetches Letterboxd rating & metadata details.
 */
export async function fetchLetterboxd(
  title,
  year = '',
  imdbId = '',
  isTv = false,
  { signal } = {}
) {
  if (isTauriRuntime()) {
    const resultJson = await invoke('run_letterboxd_scraper', {
      query: title,
      year: year ? String(year) : 'None',
      imdbId: imdbId ? String(imdbId) : 'None',
      isTv,
    });
    return JSON.parse(resultJson);
  }

  const parts = [`query=${encodeURIComponent(title)}`];
  if (year !== '' && year !== null && year !== undefined) {
    parts.push(`year=${encodeURIComponent(String(year))}`);
  }
  if (imdbId) {
    parts.push(`imdb_id=${encodeURIComponent(String(imdbId))}`);
  }
  parts.push(`is_tv=${encodeURIComponent(isTv ? 'true' : 'false')}`);

  const res = await fetch(`/api/letterboxd?${parts.join('&')}`, { signal });
  if (!res.ok) throw await extractHttpError(res);
  return await res.json();
}

/**
 * Fetches Rotten Tomatoes rating & season details.
 */
export async function fetchRottenTomatoes(title, year = '', isTv = false, { signal } = {}) {
  if (isTauriRuntime()) {
    const resultJson = await invoke('run_rottentomatoes_scraper', {
      query: title,
      year: year ? String(year) : 'None',
      isTv,
    });
    return JSON.parse(resultJson);
  }

  const parts = [`query=${encodeURIComponent(title)}`];
  if (year !== '' && year !== null && year !== undefined) {
    parts.push(`year=${encodeURIComponent(String(year))}`);
  }
  parts.push(`is_tv=${encodeURIComponent(isTv ? 'true' : 'false')}`);

  const res = await fetch(`/api/rottentomatoes?${parts.join('&')}`, { signal });
  if (!res.ok) throw await extractHttpError(res);
  return await res.json();
}

/**
 * Searches IMDb for titles using IMDb's suggestion API.
 */
export async function searchImdb(query, { signal } = {}) {
  if (!query || !query.trim()) return [];
  const cleanQuery = query.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  const firstChar = cleanQuery.charAt(0) || 'a';
  try {
    const res = await fetch(
      `https://v3.sg.media-imdb.com/suggestion/${encodeURIComponent(firstChar)}/${encodeURIComponent(cleanQuery)}.json`,
      { signal }
    );
    if (!res.ok) return [];
    const data = await res.json();
    if (!data || !Array.isArray(data.d)) return [];
    return data.d
      .filter((item) => item.id && item.id.startsWith('tt'))
      .map((item) => ({
        id: item.id,
        primaryTitle: item.l || '',
        title: item.l || '',
        startYear: item.y || (item.yr ? parseInt(item.yr.split('-')[0], 10) : null),
        year: item.y || (item.yr ? parseInt(item.yr.split('-')[0], 10) : null),
        type: item.qid === 'tvSeries' || item.qid === 'tvMiniSeries' ? 'tvSeries' : 'movie',
        primaryImage: item.i ? { url: item.i.imageUrl } : null,
        posterUrl: item.i ? item.i.imageUrl : null,
        actors: item.s || '',
      }));
  } catch (err) {
    if (isAbortError(err)) throw err;
    console.error('Error querying IMDb suggestions:', err);
    return [];
  }
}

function formatOmdbData(data, resolvedImdbId, title, year) {
  let ratingNum = null;
  if (data.imdbRating && data.imdbRating !== 'N/A') {
    const parsed = parseFloat(data.imdbRating);
    if (!Number.isNaN(parsed)) ratingNum = parsed;
  }

  const parsedYear = data.Year ? parseInt(data.Year, 10) : year ? parseInt(year, 10) : null;
  const parsedSeasons = data.totalSeasons ? parseInt(data.totalSeasons, 10) : null;

  return {
    imdbId: data.imdbID || resolvedImdbId || null,
    title: data.Title || title,
    type: data.Type === 'series' ? 'tv' : 'movie',
    totalSeasons: parsedSeasons !== null && !Number.isNaN(parsedSeasons) ? parsedSeasons : null,
    yearSpan: data.Year || null,
    year: parsedYear !== null && !Number.isNaN(parsedYear) ? parsedYear : null,
    rating: ratingNum,
    overview: data.Plot && data.Plot !== 'N/A' ? data.Plot : '',
    genres:
      data.Genre && data.Genre !== 'N/A'
        ? data.Genre.split(',').map((g) => g.trim()).filter(Boolean)
        : [],
    language:
      data.Language && data.Language !== 'N/A'
        ? data.Language.split(',')[0].trim()
        : '',
    posterUrl: data.Poster && data.Poster !== 'N/A' ? data.Poster : null,
    releaseDate: data.Released && data.Released !== 'N/A' ? data.Released : null,
    actors: data.Actors && data.Actors !== 'N/A' ? data.Actors : '',
    director: data.Director && data.Director !== 'N/A' ? data.Director : '',
    ratings: Array.isArray(data.Ratings) ? data.Ratings : [],
  };
}

const IMDB_GQL_URL = 'https://caching.graphql.imdb.com/';
const IMDB_GQL_TITLE_QUERY = `
  query ($id: ID!) {
    title(id: $id) {
      ratingsSummary {
        aggregateRating
        voteCount
      }
      titleGenres {
        genres {
          genre {
            text
          }
        }
      }
    }
  }
`;

/**
 * Fetches live real-time IMDb rating & genres via IMDb's public GraphQL endpoint.
 */
export async function fetchLiveImdbRating(imdbId, { signal } = {}) {
  if (!imdbId || !imdbId.startsWith('tt')) return null;
  try {
    const res = await fetch(IMDB_GQL_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-imdb-client-name': 'imdb-web-next-localized',
      },
      body: JSON.stringify({
        query: IMDB_GQL_TITLE_QUERY,
        variables: { id: imdbId },
      }),
      signal,
    });
    if (!res.ok) return null;
    const payload = await res.json();
    if (!payload || payload.errors) return null;
    const titleNode = payload.data?.title;
    if (!titleNode) return null;

    const rawRating = titleNode.ratingsSummary?.aggregateRating;
    const rating =
      typeof rawRating === 'number' && !Number.isNaN(rawRating)
        ? rawRating
        : null;

    const rawGenres = titleNode.titleGenres?.genres;
    const genres = Array.isArray(rawGenres)
      ? rawGenres.map((g) => g?.genre?.text).filter(Boolean)
      : [];

    return { rating, genres };
  } catch (err) {
    if (isAbortError(err)) throw err;
    console.error('Error fetching live IMDb rating:', err);
    return null;
  }
}

/**
 * Fetches full IMDb & OMDb metadata (including live IMDb rating, plot, genres, language, release date).
 * Resolves missing IMDb IDs via `pickBestImdbMatch` from `imdbMatch.js`.
 */
export async function fetchImdbDetails(
  imdbId,
  title = '',
  year = '',
  apiKey = '',
  { signal, type = 'movie' } = {}
) {
  const key = apiKey || 'trilogy';
  try {
    let resolvedImdbId = imdbId;

    if (!resolvedImdbId || !resolvedImdbId.startsWith('tt')) {
      if (title) {
        const matches = await searchImdb(title, { signal });
        if (matches.length > 0) {
          const parsedYear = year ? parseInt(year, 10) : null;
          const bestMatch = pickBestImdbMatch(matches, {
            title: title.trim(),
            year: parsedYear !== null && !Number.isNaN(parsedYear) ? parsedYear : null,
            type,
          });
          if (bestMatch?.id) {
            resolvedImdbId = bestMatch.id;
          }
        }
      }
    }

    const [liveResult, omdbResult] = await Promise.allSettled([
      resolvedImdbId ? fetchLiveImdbRating(resolvedImdbId, { signal }) : Promise.resolve(null),
      (async () => {
        let url;
        if (resolvedImdbId && resolvedImdbId.startsWith('tt')) {
          url = `https://www.omdbapi.com/?i=${encodeURIComponent(resolvedImdbId)}&apikey=${encodeURIComponent(key)}`;
        } else if (title) {
          const yearParam =
            year !== '' && year !== null && year !== undefined
              ? `&y=${encodeURIComponent(String(year))}`
              : '';
          url = `https://www.omdbapi.com/?t=${encodeURIComponent(title.trim())}${yearParam}&apikey=${encodeURIComponent(key)}`;
        } else {
          return null;
        }

        const res = await fetch(url, { signal });
        if (!res.ok) return null;
        const data = await res.json();
        if (data.Response === 'False') {
          if (year && title) {
            const fallbackRes = await fetch(
              `https://www.omdbapi.com/?t=${encodeURIComponent(title.trim())}&apikey=${encodeURIComponent(key)}`,
              { signal }
            );
            if (fallbackRes.ok) {
              const fallbackData = await fallbackRes.json();
              if (fallbackData.Response !== 'False') {
                return formatOmdbData(fallbackData, resolvedImdbId, title, year);
              }
            }
          }
          return null;
        }
        return formatOmdbData(data, resolvedImdbId, title, year);
      })(),
    ]);

    if (
      (liveResult.status === 'rejected' && isAbortError(liveResult.reason)) ||
      (omdbResult.status === 'rejected' && isAbortError(omdbResult.reason))
    ) {
      throw liveResult.status === 'rejected' ? liveResult.reason : omdbResult.reason;
    }

    const liveData = liveResult.status === 'fulfilled' ? liveResult.value : null;
    const omdbData = omdbResult.status === 'fulfilled' ? omdbResult.value : null;

    if (!liveData && !omdbData) return null;

    const parsedYear = year ? parseInt(year, 10) : null;
    const finalResult = omdbData || {
      imdbId: resolvedImdbId,
      title,
      type: type === 'tv' ? 'tv' : 'movie',
      totalSeasons: null,
      yearSpan: null,
      year: parsedYear !== null && !Number.isNaN(parsedYear) ? parsedYear : null,
      rating: null,
      overview: '',
      genres: [],
      language: '',
      posterUrl: null,
      releaseDate: null,
      actors: '',
      director: '',
      ratings: [],
    };

    if (liveData && liveData.rating !== null && liveData.rating !== undefined) {
      finalResult.rating = liveData.rating;
      if (
        Array.isArray(liveData.genres) &&
        liveData.genres.length > 0 &&
        (!finalResult.genres || finalResult.genres.length === 0)
      ) {
        finalResult.genres = liveData.genres;
      }
    }

    return finalResult;
  } catch (err) {
    if (isAbortError(err)) throw err;
    console.error('Error in fetchImdbDetails:', err);
    return null;
  }
}
