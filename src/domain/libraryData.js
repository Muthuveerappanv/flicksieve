// Pure library data normalization, serialization, record builders, and watchlist reconciliation.

import { showIdentityKey } from './sieve.js';

export const DEFAULT_REVIEWER_LANGUAGES = ['tamil', 'telugu', 'malayalam', 'hindi'];

/**
 * Ensures every reviewer record carries a valid `languages` array.
 */
export function migrateReviewers(list) {
  if (!Array.isArray(list)) return [];
  return list.map((rev) => {
    if (!rev || typeof rev !== 'object') return rev;
    if (!Array.isArray(rev.languages)) {
      return {
        ...rev,
        languages: [...DEFAULT_REVIEWER_LANGUAGES],
      };
    }
    return rev;
  });
}

/**
 * Validates and normalizes an imported JSON backup bundle (string or object).
 * Returns `{ shows?, reviewers?, watchlist?, watchedHistory? }` when at least one
 * recognized array slice is present, or `null` on invalid shape / malformed JSON.
 */
export function normalizeImportedBundle(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const normalized = {};
  let hasAnySlice = false;

  if (Array.isArray(parsed.shows)) {
    normalized.shows = parsed.shows;
    hasAnySlice = true;
  }
  if (Array.isArray(parsed.reviewers)) {
    normalized.reviewers = migrateReviewers(parsed.reviewers);
    hasAnySlice = true;
  }
  if (Array.isArray(parsed.watchlist)) {
    normalized.watchlist = parsed.watchlist;
    hasAnySlice = true;
  }
  if (Array.isArray(parsed.watchedHistory)) {
    normalized.watchedHistory = parsed.watchedHistory;
    hasAnySlice = true;
  }

  return hasAnySlice ? normalized : null;
}

/**
 * Serializes library state to a pretty-printed backup JSON string.
 */
export function serializeBundle(state = {}) {
  return JSON.stringify(
    {
      shows: Array.isArray(state.shows) ? state.shows : [],
      reviewers: Array.isArray(state.reviewers) ? state.reviewers : [],
      watchlist: Array.isArray(state.watchlist) ? state.watchlist : [],
      watchedHistory: Array.isArray(state.watchedHistory) ? state.watchedHistory : [],
    },
    null,
    2
  );
}

function parseOptionalFloat(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = parseFloat(val);
  return Number.isNaN(num) ? null : num;
}

function parseOptionalInt(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = parseInt(val, 10);
  return Number.isNaN(num) ? null : num;
}

function cleanString(val) {
  if (typeof val !== 'string') return '';
  return val.trim();
}

/**
 * Builds a clean, validated show record from Add/Edit form state.
 * Guards against NaN years, handles custom language/platform fields, preserves 0 ratings,
 * and cleans empty strings to `null` where appropriate.
 */
export function createShowRecord(formState = {}, { existingShow = null, now = Date.now() } = {}) {
  const title = cleanString(formState.title ?? formState.showTitle ?? existingShow?.title ?? '');
  const type = formState.type ?? formState.showType ?? existingShow?.type ?? 'movie';

  const rawLanguage = formState.language ?? formState.showLanguage ?? existingShow?.language ?? 'English';
  const customLanguage = cleanString(formState.customLanguage ?? '');
  const finalLanguage =
    rawLanguage === 'Other' ? customLanguage : cleanString(String(rawLanguage));

  const rawPlatform = formState.platform ?? formState.showPlatform ?? existingShow?.platform ?? 'Other';
  const customPlatform = cleanString(formState.customPlatform ?? '');
  const finalPlatform =
    rawPlatform === 'Other' ? customPlatform : cleanString(String(rawPlatform));

  const parsedYear = parseInt(formState.year ?? formState.showYear, 10);
  const fallbackYear = existingShow?.year ?? new Date(now).getFullYear();
  const safeYear =
    !Number.isNaN(parsedYear) && parsedYear >= 1880 && parsedYear <= 2100
      ? parsedYear
      : fallbackYear;

  const rawGenres = formState.genres ?? formState.showGenres;
  let genresArray;
  if (Array.isArray(rawGenres)) {
    genresArray = rawGenres.map((g) => cleanString(String(g))).filter(Boolean);
  } else if (typeof rawGenres === 'string' && rawGenres.trim()) {
    genresArray = rawGenres
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
  } else {
    genresArray = [];
  }
  if (genresArray.length === 0) {
    genresArray = ['Drama'];
  }

  const rawRatings = formState.ratings || {};
  const imdbVal = formState.ratingImdb !== undefined ? formState.ratingImdb : rawRatings.imdb;
  const rtVal = formState.ratingRT !== undefined ? formState.ratingRT : rawRatings.rottenTomatoes;
  const rtAudVal =
    formState.ratingRTAudience !== undefined
      ? formState.ratingRTAudience
      : rawRatings.rottenTomatoesAudience;
  const lbVal = formState.ratingLboxd !== undefined ? formState.ratingLboxd : rawRatings.letterboxd;

  const seasons = Array.isArray(formState.seasons)
    ? formState.seasons
    : Array.isArray(formState.seasonsData)
      ? formState.seasonsData
      : existingShow?.seasons || [];

  const parsedSeasons = parseOptionalInt(formState.totalSeasons);
  const totalSeasons =
    parsedSeasons !== null && parsedSeasons > 0
      ? parsedSeasons
      : seasons.length > 0
        ? seasons.length
        : null;

  const overview = cleanString(formState.overview ?? formState.showOverview ?? '');
  const releaseDate = cleanString(formState.releaseDate ?? formState.showReleaseDate ?? '') || null;
  const posterUrl = cleanString(formState.posterUrl ?? '') || null;
  const imdbId = cleanString(formState.imdbId ?? '') || null;
  const letterboxdSlug = cleanString(formState.letterboxdSlug ?? '') || null;
  const rottenTomatoesUrl = cleanString(formState.rottenTomatoesUrl ?? '') || null;
  const rawTrailer = cleanString(formState.youtubeTrailer ?? formState.trailerUrl ?? '');
  const youtubeTrailer =
    rawTrailer ||
    (title
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(title)}+trailer`
      : null);

  return {
    ...(existingShow || {}),
    id: existingShow?.id || formState.id || `custom-${now}`,
    title,
    type: type === 'tv' ? 'tv' : 'movie',
    language: finalLanguage || 'English',
    year: safeYear,
    platform: finalPlatform || 'Other',
    releaseDate,
    genres: genresArray,
    overview: overview || 'No overview available.',
    ratings: {
      imdb: parseOptionalFloat(imdbVal),
      rottenTomatoes: parseOptionalInt(rtVal),
      rottenTomatoesAudience: parseOptionalInt(rtAudVal),
      letterboxd: parseOptionalFloat(lbVal),
    },
    totalSeasons,
    seasons,
    posterUrl,
    imdbId,
    letterboxdSlug,
    rottenTomatoesUrl,
    featured: existingShow?.featured ?? Boolean(formState.featured),
    youtubeTrailer,
    addedAt: existingShow?.addedAt ?? formState.addedAt ?? now,
  };
}

/**
 * Builds a watched-history log entry for a completed movie, series, or season.
 */
export function createHistoryEntry(
  show,
  { rating = 5, review = '', date, scope = 'full', now = Date.now() } = {}
) {
  const isTv = show?.type === 'tv';
  let scopeLabel = '';
  if (isTv) {
    if (scope === 'season') {
      scopeLabel = `Season ${show.currentSeason || 1}`;
    } else if (scope === 'full') {
      scopeLabel = 'Full Series';
    } else if (typeof scope === 'string') {
      scopeLabel = scope;
    }
  }

  const parsedRating = parseOptionalFloat(rating);
  const loggedRating = parsedRating !== null ? parsedRating : 5;
  const loggedDate = cleanString(date || '') || new Date(now).toISOString().slice(0, 10);

  return {
    ...show,
    loggedRating,
    loggedReview: typeof review === 'string' ? review.trim() : '',
    loggedDate,
    loggedScope: scopeLabel,
    logId: `${show?.id ?? 'entry'}-${now}`,
  };
}

function mapLookup(collection, key) {
  if (!collection || key == null || key === '') return undefined;
  if (collection instanceof Map) return collection.get(key);
  return collection[key];
}

/**
 * Dynamically merges fresh metadata (poster, ratings, seasons, synopsis, etc.)
 * from the live library into a watchlist item while preserving watchlist-owned
 * fields like `id`, `currentSeason`, and `currentEpisode`.
 */
export function reconcileWatchlistItem(item, showsById, showsByKey) {
  if (!item) return item;
  const live =
    mapLookup(showsById, item.id) || mapLookup(showsByKey, showIdentityKey(item));
  if (!live) return item;

  const mergedRatings = { ...(item.ratings || {}), ...(live.ratings || {}) };
  for (const field of ['imdb', 'rottenTomatoes', 'rottenTomatoesAudience', 'letterboxd']) {
    if (live.ratings?.[field] !== undefined && live.ratings?.[field] !== null) {
      mergedRatings[field] = live.ratings[field];
    } else if (item.ratings?.[field] !== undefined && item.ratings?.[field] !== null) {
      mergedRatings[field] = item.ratings[field];
    }
  }

  const liveOverviewValid =
    live.overview && live.overview !== 'No overview available.';

  return {
    ...item,
    title: live.title || item.title,
    type: live.type || item.type,
    language: live.language || item.language,
    year: live.year ?? item.year,
    platform: live.platform || item.platform,
    releaseDate: live.releaseDate || item.releaseDate || null,
    genres: Array.isArray(live.genres) && live.genres.length > 0 ? live.genres : item.genres || [],
    overview: liveOverviewValid ? live.overview : item.overview,
    posterUrl: live.posterUrl || item.posterUrl || null,
    imdbId: live.imdbId || item.imdbId || null,
    letterboxdSlug: live.letterboxdSlug || item.letterboxdSlug || null,
    rottenTomatoesUrl: live.rottenTomatoesUrl || item.rottenTomatoesUrl || null,
    youtubeTrailer: live.youtubeTrailer || item.youtubeTrailer || null,
    seasons: Array.isArray(live.seasons) && live.seasons.length > 0 ? live.seasons : item.seasons || null,
    totalSeasons: live.totalSeasons ?? item.totalSeasons ?? null,
    ratings: mergedRatings,
    // Keep watchlist identity & TV watch progress authoritative on the watchlist item
    id: item.id,
    ...(item.currentSeason != null ? { currentSeason: item.currentSeason } : {}),
    ...(item.currentEpisode != null ? { currentEpisode: item.currentEpisode } : {}),
  };
}

/**
 * Reconciles an entire watchlist against the live library in O(N + M).
 */
export function reconcileWatchlist(watchlist = [], shows = []) {
  if (!Array.isArray(watchlist) || watchlist.length === 0) return [];
  if (!Array.isArray(shows) || shows.length === 0) return watchlist;

  const showsById = new Map();
  const showsByKey = new Map();
  for (const show of shows) {
    if (!show) continue;
    if (show.id != null) showsById.set(show.id, show);
    const key = showIdentityKey(show);
    if (key) showsByKey.set(key, show);
  }

  return watchlist.map((item) => reconcileWatchlistItem(item, showsById, showsByKey));
}
