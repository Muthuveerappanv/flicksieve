// Core Sieve scoring, identity, filtering, and partitioning rules.
// Pure module — no DOM, network, or React dependencies.

const hasScore = (v) =>
  (typeof v === 'number' && !Number.isNaN(v)) ||
  (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)));

/**
 * Average of the available rating pillars, normalised to a 0–5 scale:
 *   - IMDb        (0–10)  → /2
 *   - RT Audience (0–100) → /20
 *   - Letterboxd  (0–5)   → as-is
 *   - For TV with no Letterboxd score, RT Critics (0–100) → /20 stands in.
 *
 * @param {object} show  a show record with a `ratings` object and a `type`
 * @returns {number} raw unrounded mean of the available pillars, or 0 when none are set
 */
export function calculateSieveScore(show) {
  const ratings = show?.ratings || {};
  let total = 0;
  let count = 0;

  if (hasScore(ratings.imdb)) {
    total += Number(ratings.imdb) / 2;
    count++;
  }
  if (hasScore(ratings.rottenTomatoesAudience)) {
    total += Number(ratings.rottenTomatoesAudience) / 20;
    count++;
  }

  if (hasScore(ratings.letterboxd)) {
    total += Number(ratings.letterboxd);
    count++;
  } else if (show?.type === 'tv' && hasScore(ratings.rottenTomatoes)) {
    total += Number(ratings.rottenTomatoes) / 20;
    count++;
  }

  return count > 0 ? total / count : 0;
}

/** True when a show has no usable rating from any source. */
export function isUnrated(show) {
  const r = show?.ratings || {};
  return (
    !hasScore(r.imdb) &&
    !hasScore(r.rottenTomatoes) &&
    !hasScore(r.rottenTomatoesAudience) &&
    !hasScore(r.letterboxd)
  );
}

/** Convenience: the score formatted to 2 decimal places, or 'N/A' when unrated. */
export function formatSieveScore(show) {
  if (isUnrated(show)) return 'N/A';
  return calculateSieveScore(show).toFixed(2);
}

/**
 * Evaluates whether a show is sieved out under the given threshold.
 * Uses the raw unrounded Sieve Score so e.g. 3.004 > 3.0 is NOT sieved out.
 */
export function isShowSievedOut(show, { minSieveScore = 3.0, includeUnrated = true } = {}) {
  if (isUnrated(show)) {
    return !includeUnrated;
  }
  return calculateSieveScore(show) <= minSieveScore;
}

/** True when `show` belongs to the given media type ('movie' | 'tv'). */
export function matchesMediaType(show, mediaType = 'movie') {
  return (show?.type || 'movie') === (mediaType || 'movie');
}

/**
 * Canonical cross-surface identity key for a show / discovery row.
 * Prefers lowercase `imdbId`; falls back to normalized `title || film` + `__` + `year`.
 */
export function showIdentityKey(show) {
  if (!show) return '';
  if (show.imdbId && String(show.imdbId).trim()) {
    return String(show.imdbId).trim().toLowerCase();
  }
  const title = String(show.title || show.film || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
  const year = show.year ?? show.releaseYear ?? '';
  if (!title && year === '') return '';
  return `${title}__${year}`;
}

/**
 * Builds a Set of lookup keys (both raw `id` and canonical `showIdentityKey`)
 * from watched history records for O(1) watched-status checks.
 */
export function buildWatchedKeys(watchedHistory) {
  const keys = new Set();
  if (!Array.isArray(watchedHistory)) return keys;
  for (const item of watchedHistory) {
    if (!item) continue;
    if (item.id != null && item.id !== '') keys.add(String(item.id));
    const identity = showIdentityKey(item);
    if (identity) keys.add(identity);
  }
  return keys;
}

/** Maps a language name to its poster gradient CSS class. */
export function getPosterGradientClass(language) {
  const lang = String(language || '').toLowerCase().trim();
  if (lang === 'tamil') return 'poster-gradient-tamil';
  if (lang === 'malayalam') return 'poster-gradient-malayalam';
  if (lang === 'english') return 'poster-gradient-english';
  if (lang === 'hindi') return 'poster-gradient-hindi';
  return 'poster-gradient-other';
}

const MAJOR_LANGUAGES = new Set(['tamil', 'english', 'malayalam', 'hindi']);

function toTimestamp(val) {
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

function sortEntries(entries, sortBy) {
  const copy = [...entries];
  if (sortBy === 'title_asc') {
    copy.sort((a, b) =>
      String(a.show.title || '').localeCompare(String(b.show.title || ''), undefined, {
        sensitivity: 'base',
      })
    );
  } else if (sortBy === 'year_desc') {
    copy.sort((a, b) => {
      const yearDiff = (Number(b.show.year) || 0) - (Number(a.show.year) || 0);
      if (yearDiff !== 0) return yearDiff;
      const scoreDiff =
        (isUnrated(b.show) ? -1 : calculateSieveScore(b.show)) -
        (isUnrated(a.show) ? -1 : calculateSieveScore(a.show));
      if (scoreDiff !== 0) return scoreDiff;
      return String(a.show.title || '').localeCompare(String(b.show.title || ''), undefined, {
        sensitivity: 'base',
      });
    });
  } else if (sortBy === 'added_desc') {
    copy.sort((a, b) => {
      const aTime = toTimestamp(a.show.addedAt);
      const bTime = toTimestamp(b.show.addedAt);
      if (aTime !== null && bTime !== null && aTime !== bTime) return bTime - aTime;
      if (aTime !== null && bTime === null) return -1;
      if (aTime === null && bTime !== null) return 1;
      // Fall back to array order (newer titles are prepended at index 0)
      return a.index - b.index;
    });
  } else {
    // Default: 'sieve_desc'
    copy.sort((a, b) => {
      const aScore = isUnrated(a.show) ? -1 : calculateSieveScore(a.show);
      const bScore = isUnrated(b.show) ? -1 : calculateSieveScore(b.show);
      if (bScore !== aScore) return bScore - aScore;
      const yearDiff = (Number(b.show.year) || 0) - (Number(a.show.year) || 0);
      if (yearDiff !== 0) return yearDiff;
      return String(a.show.title || '').localeCompare(String(b.show.title || ''), undefined, {
        sensitivity: 'base',
      });
    });
  }
  return copy.map((e) => e.show);
}

/**
 * Single-pass filter, partition (passed vs sieved), and sort for the library grid.
 *
 * A direct title-search match bypasses the sieve threshold so users can always
 * find a title by name even when it sits below `minSieveScore`.
 */
export function partitionShows(
  shows = [],
  {
    mediaType = 'movie',
    searchTerm = '',
    language = 'All',
    platform = 'All',
    minSieveScore = 3.0,
    includeUnrated = true,
    sortBy = 'sieve_desc',
    hideWatched = false,
    watchedKeys = null,
  } = {}
) {
  const safeShows = Array.isArray(shows) ? shows : [];
  const mediaShows = safeShows.filter((s) => matchesMediaType(s, mediaType));
  const totalBeforeFilters = mediaShows.length;

  const platformSet = new Set();
  let sievedOutCount = 0;

  for (const show of mediaShows) {
    if (show.platform) platformSet.add(show.platform);
    if (isShowSievedOut(show, { minSieveScore, includeUnrated })) {
      sievedOutCount++;
    }
  }

  const uniquePlatforms = Array.from(platformSet);
  const term = String(searchTerm || '').trim().toLowerCase();
  const watchedSet =
    watchedKeys instanceof Set
      ? watchedKeys
      : watchedKeys
        ? new Set(watchedKeys)
        : null;

  const passedEntries = [];
  const sievedEntries = [];

  for (let i = 0; i < mediaShows.length; i++) {
    const show = mediaShows[i];

    if (hideWatched && watchedSet && watchedSet.size > 0) {
      const idMatch = show.id != null && watchedSet.has(String(show.id));
      const key = showIdentityKey(show);
      const keyMatch = Boolean(key) && watchedSet.has(key);
      if (idMatch || keyMatch) continue;
    }

    const titleLower = String(show.title || '').toLowerCase();
    const genres = Array.isArray(show.genres) ? show.genres : [];

    if (
      term &&
      !titleLower.includes(term) &&
      !genres.some((g) => String(g).toLowerCase().includes(term))
    ) {
      continue;
    }

    if (platform && platform !== 'All' && show.platform !== platform) {
      continue;
    }

    if (language && language !== 'All') {
      const showLang = String(show.language || '').toLowerCase().trim();
      if (language === 'Other') {
        if (MAJOR_LANGUAGES.has(showLang)) continue;
      } else if (showLang !== language.toLowerCase()) {
        continue;
      }
    }

    const titleMatchesSearch = Boolean(term) && titleLower.includes(term);
    const sievedOut = !titleMatchesSearch && isShowSievedOut(show, { minSieveScore, includeUnrated });

    if (sievedOut) {
      sievedEntries.push({ show, index: i });
    } else {
      passedEntries.push({ show, index: i });
    }
  }

  return {
    mediaShows,
    passed: sortEntries(passedEntries, sortBy),
    sieved: sortEntries(sievedEntries, sortBy),
    sievedOutCount,
    uniquePlatforms,
    totalBeforeFilters,
  };
}
