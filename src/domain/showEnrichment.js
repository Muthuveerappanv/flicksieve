// Unified show enrichment pipeline replacing triplicated logic across App.jsx and AddTitleModal.jsx.
// Accepts injectable `sources` for deterministic testing without network calls.

import * as defaultMetadataClient from '../services/metadataClient.js';

const hasNumeric = (v) =>
  (typeof v === 'number' && !Number.isNaN(v)) ||
  (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)));

const isBlankString = (v) => !v || !String(v).trim();
const isBlankOverview = (v) => isBlankString(v) || v === 'No overview available.';

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

function makeAbortError() {
  const err = new Error('Enrichment aborted');
  err.name = 'AbortError';
  return err;
}

function abortableDelay(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(makeAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * Extracts the Rotten Tomatoes Tomatometer integer percentage from OMDb's
 * `Ratings` array (or an imdbData object containing `.ratings`).
 * Preserves 0% scores; returns `null` when unavailable.
 */
export function extractOmdbRtScore(omdbRatings) {
  const list = Array.isArray(omdbRatings) ? omdbRatings : omdbRatings?.ratings;
  if (!Array.isArray(list)) return null;
  const rtEntry = list.find(
    (r) => r?.Source === 'Rotten Tomatoes' && typeof r?.Value === 'string'
  );
  if (!rtEntry) return null;
  const parsed = parseInt(rtEntry.Value.replace('%', '').trim(), 10);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Fetches IMDb, Letterboxd, and Rotten Tomatoes metadata for a single show and
 * computes a normalized patch plus any source warnings.
 *
 * - Fetches IMDb first when `imdbId` is missing so Letterboxd can use its fast
 *   `/imdb/<id>/` redirect; runs all 3 in parallel when `imdbId` is already known.
 * - Backfills blank `language` from IMDb (fixes At-Home imports having empty language).
 * - Preserves numeric `0` ratings via `hasNumeric` / nullish checks.
 * - When `overwriteExisting` is `false`, keeps existing user `posterUrl`, `overview`,
 *   `genres`, `language`, and `year` while updating ratings, seasons, and missing fields.
 */
export async function enrichShow(
  show,
  { sources = defaultMetadataClient, overwriteExisting = false, signal } = {}
) {
  if (signal?.aborted) throw makeAbortError();

  const updatedRatings = { ...(show.ratings || {}) };
  let currentImdbId = show.imdbId || null;
  let currentOverview = show.overview ?? '';
  let currentPosterUrl = show.posterUrl || null;
  let currentGenres = Array.isArray(show.genres) ? show.genres : [];
  let currentYear = show.year ?? null;
  let currentLanguage = show.language || '';
  let currentReleaseDate = show.releaseDate || null;
  let currentSlug = show.letterboxdSlug || null;
  let currentRtUrl = show.rottenTomatoesUrl || null;
  let currentSeasons = show.seasons || null;
  let currentTotalSeasons = show.totalSeasons ?? null;

  const isTv = show.type === 'tv';

  let imdbResult;
  let lbResult;
  let rtResult;

  if (currentImdbId) {
    [imdbResult, lbResult, rtResult] = await Promise.allSettled([
      sources.fetchImdbDetails(currentImdbId, show.title, currentYear, '', {
        signal,
        type: show.type || 'movie',
      }),
      sources.fetchLetterboxd(show.title, currentYear, currentImdbId, isTv, { signal }),
      sources.fetchRottenTomatoes(show.title, currentYear, isTv, { signal }),
    ]);
  } else {
    const [settledImdb] = await Promise.allSettled([
      sources.fetchImdbDetails(null, show.title, currentYear, '', {
        signal,
        type: show.type || 'movie',
      }),
    ]);
    imdbResult = settledImdb;
    if (signal?.aborted) throw makeAbortError();

    const resolvedId =
      imdbResult.status === 'fulfilled' ? imdbResult.value?.imdbId || null : null;
    const resolvedYear =
      (imdbResult.status === 'fulfilled' && imdbResult.value?.year) || currentYear || '';

    [lbResult, rtResult] = await Promise.allSettled([
      sources.fetchLetterboxd(show.title, resolvedYear, resolvedId, isTv, { signal }),
      sources.fetchRottenTomatoes(show.title, resolvedYear, isTv, { signal }),
    ]);
  }

  if (signal?.aborted) throw makeAbortError();

  const warnings = [];
  let omdbRtFallback = null;
  let imdbSetOverview = false;
  let imdbSetPoster = false;
  let imdbSetGenres = false;

  // 1. IMDb / OMDb
  if (imdbResult.status === 'fulfilled' && imdbResult.value) {
    const imdbData = imdbResult.value;
    omdbRtFallback = extractOmdbRtScore(imdbData.ratings);

    if (!isBlankString(imdbData.imdbId) && (overwriteExisting || !currentImdbId)) {
      currentImdbId = imdbData.imdbId;
    }
    if (hasNumeric(imdbData.rating)) {
      updatedRatings.imdb = Number(imdbData.rating);
    }
    if (!isBlankString(imdbData.overview) && (overwriteExisting || isBlankOverview(currentOverview))) {
      currentOverview = imdbData.overview;
      imdbSetOverview = true;
    }
    if (!isBlankString(imdbData.posterUrl) && (overwriteExisting || isBlankString(currentPosterUrl))) {
      currentPosterUrl = imdbData.posterUrl;
      imdbSetPoster = true;
    }
    if (
      Array.isArray(imdbData.genres) &&
      imdbData.genres.length > 0 &&
      (overwriteExisting || currentGenres.length === 0)
    ) {
      currentGenres = imdbData.genres;
      imdbSetGenres = true;
    }
    if (hasNumeric(imdbData.year) && (overwriteExisting || !currentYear)) {
      currentYear = Number(imdbData.year);
    }
    if (!isBlankString(imdbData.language) && (overwriteExisting || isBlankString(currentLanguage))) {
      currentLanguage = imdbData.language;
    }
    if (
      !isBlankString(imdbData.releaseDate) &&
      (overwriteExisting || isBlankString(currentReleaseDate))
    ) {
      currentReleaseDate = imdbData.releaseDate;
    }
    if (hasNumeric(imdbData.totalSeasons) && (overwriteExisting || !currentTotalSeasons)) {
      currentTotalSeasons = parseInt(imdbData.totalSeasons, 10);
    }
  } else if (imdbResult.status === 'rejected' && !isAbortError(imdbResult.reason)) {
    warnings.push('IMDb');
  }

  // 2. Letterboxd
  if (lbResult.status === 'fulfilled' && lbResult.value && !lbResult.value.error) {
    const lbData = lbResult.value;
    if (hasNumeric(lbData.rating)) {
      updatedRatings.letterboxd = parseFloat(lbData.rating);
    }
    if (!isBlankString(lbData.slug)) {
      currentSlug = lbData.slug;
    }
    if (
      !isBlankString(lbData.description) &&
      (isBlankOverview(currentOverview) || (overwriteExisting && !imdbSetOverview))
    ) {
      currentOverview = lbData.description;
    }
    if (
      !isBlankString(lbData.poster) &&
      (isBlankString(currentPosterUrl) || (overwriteExisting && !imdbSetPoster))
    ) {
      currentPosterUrl = lbData.poster;
    }
    if (
      Array.isArray(lbData.genres) &&
      lbData.genres.length > 0 &&
      (currentGenres.length === 0 || (overwriteExisting && !imdbSetGenres))
    ) {
      currentGenres = lbData.genres;
    }
    if (!isBlankString(lbData.imdb_id) && !currentImdbId) {
      currentImdbId = lbData.imdb_id;
    }
  } else if (lbResult.status === 'rejected' && !isAbortError(lbResult.reason)) {
    warnings.push('Letterboxd');
  }

  // 3. Rotten Tomatoes (with OMDb Tomatometer fallback)
  if (rtResult.status === 'fulfilled' && rtResult.value && !rtResult.value.error) {
    const rtData = rtResult.value;
    if (hasNumeric(rtData.criticScore)) {
      updatedRatings.rottenTomatoes = parseInt(rtData.criticScore, 10);
    } else if (omdbRtFallback !== null && updatedRatings.rottenTomatoes == null) {
      updatedRatings.rottenTomatoes = omdbRtFallback;
    }
    if (hasNumeric(rtData.audienceScore)) {
      updatedRatings.rottenTomatoesAudience = parseInt(rtData.audienceScore, 10);
    }
    if (!isBlankString(rtData.url)) {
      currentRtUrl = rtData.url;
    }
    if (Array.isArray(rtData.seasons) && rtData.seasons.length > 0) {
      currentSeasons = rtData.seasons;
      if (!currentTotalSeasons) {
        currentTotalSeasons = rtData.seasons.length;
      }
    }
  } else {
    if (omdbRtFallback !== null && updatedRatings.rottenTomatoes == null) {
      updatedRatings.rottenTomatoes = omdbRtFallback;
    }
    if (rtResult.status === 'rejected' && !isAbortError(rtResult.reason)) {
      warnings.push('Rotten Tomatoes');
    }
  }

  const patch = {
    imdbId: currentImdbId,
    ratings: updatedRatings,
    overview: currentOverview,
    genres: currentGenres,
    year: currentYear,
    language: currentLanguage,
    releaseDate: currentReleaseDate,
    posterUrl: currentPosterUrl,
    letterboxdSlug: currentSlug,
    rottenTomatoesUrl: currentRtUrl,
    seasons: currentSeasons,
    totalSeasons: currentTotalSeasons,
  };

  return { patch, warnings };
}

/**
 * Pure immutable merge of an enrichment patch into an existing show record.
 */
export function applyShowPatch(show, patch) {
  if (!show || !patch) return show;
  const mergedRatings = patch.ratings
    ? { ...(show.ratings || {}), ...patch.ratings }
    : show.ratings;

  return {
    ...show,
    ...patch,
    ratings: mergedRatings,
  };
}

/**
 * Enriches a batch of shows with bounded concurrency, optional pacing delay,
 * AbortSignal support (resolving with already-completed entries on cancel),
 * and per-item progress callbacks.
 *
 * @returns {Promise<Map<string, { patch: object, warnings: string[] }>>}
 */
export async function enrichShowsBatch(
  shows = [],
  {
    sources = defaultMetadataClient,
    overwriteExisting = false,
    concurrency = 3,
    delayMs = 0,
    signal,
    onProgress,
  } = {}
) {
  const results = new Map();
  if (!Array.isArray(shows) || shows.length === 0) return results;
  if (signal?.aborted) return results;

  const limit = Math.max(1, Math.min(concurrency, shows.length));
  let nextIndex = 0;
  let completed = 0;

  async function worker() {
    while (nextIndex < shows.length) {
      if (signal?.aborted) return;
      const idx = nextIndex++;
      const show = shows[idx];

      try {
        const result = await enrichShow(show, { sources, overwriteExisting, signal });
        if (signal?.aborted) return;
        results.set(show.id, result);
        completed++;
        onProgress?.({
          completed,
          total: shows.length,
          current: completed,
          title: show.title,
          show,
          result,
        });
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) return;
        completed++;
        onProgress?.({
          completed,
          total: shows.length,
          current: completed,
          title: show.title,
          show,
          error: err,
        });
      }

      if (delayMs > 0 && nextIndex < shows.length && !signal?.aborted) {
        try {
          await abortableDelay(delayMs, signal);
        } catch (err) {
          if (isAbortError(err)) return;
          throw err;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}
