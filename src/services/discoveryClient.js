// Discovery client for At-Home (RT), Indian Critic Reviews, and Weekly (91mobiles) feeds.

import { invoke } from '@tauri-apps/api/core';
import { pickBestImdbMatch } from '../utils/imdbMatch.js';
import { isTauriRuntime } from './storageAdapter.js';
import { searchImdb, extractHttpError } from './metadataClient.js';

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

/**
 * Discovers new titles from Rotten Tomatoes with a strong audience score.
 */
export async function fetchDiscoverAtHome(
  days = 90,
  minAudience = 70,
  sort = 'audience',
  mediaType = 'movie',
  { signal } = {}
) {
  const sortParam = sort === 'date' ? 'date' : 'audience';
  if (isTauriRuntime()) {
    const resultJson = await invoke('run_discover_at_home', {
      days: String(days),
      minAudience: minAudience ? String(minAudience) : 'None',
      sort: sortParam,
      mediaType,
    });
    return JSON.parse(resultJson);
  }

  const params = new URLSearchParams();
  params.set('days', String(days));
  if (minAudience) params.set('min_audience', String(minAudience));
  params.set('sort', sortParam);
  params.set('media_type', mediaType);

  const res = await fetch(`/api/discover-at-home?${params.toString()}`, { signal });
  if (!res.ok) throw await extractHttpError(res);
  return await res.json();
}

/**
 * Discovers Indian films from handpicked, credible critic websites.
 */
export async function fetchDiscoverIndian({
  windowDays = 90,
  languages = [],
  minRating = null,
  minCritics = 1,
  includeYoutube = false,
  signal,
} = {}) {
  const langParam = Array.isArray(languages) ? languages.join(',') : String(languages || '');
  const ratingParam = minRating === null || minRating === '' ? '' : String(minRating);

  if (isTauriRuntime()) {
    const resultJson = await invoke('run_discover_indian', {
      windowDays: String(windowDays),
      languages: langParam,
      minRating: ratingParam,
      minCritics: String(minCritics),
      includeYoutube: String(includeYoutube),
    });
    return JSON.parse(resultJson);
  }

  const params = new URLSearchParams({
    window_days: String(windowDays),
    languages: langParam,
    min_rating: ratingParam,
    min_critics: String(minCritics),
    include_youtube: String(includeYoutube),
  });
  const res = await fetch(`/api/discover-indian?${params.toString()}`, { signal });
  if (!res.ok) throw await extractHttpError(res);
  return await res.json();
}

/**
 * Scrapes 91mobiles weekly OTT releases and enriches them with IMDb IDs.
 */
export async function fetch91Mobiles(onProgress, { signal } = {}) {
  if (isTauriRuntime()) {
    if (onProgress) onProgress(0, 0, 'Fetching raw releases from 91mobiles...');
    const resultJson = await invoke('run_91mobiles_scraper');
    const data = JSON.parse(resultJson);

    if (data.error) {
      throw new Error(data.error);
    }

    const shows = data.shows || [];
    if (shows.length === 0) {
      return { shows: [] };
    }

    const enrichedShows = [];
    for (let i = 0; i < shows.length; i++) {
      if (signal?.aborted) break;
      const show = { ...shows[i] };
      if (onProgress) {
        onProgress(i + 1, shows.length, show.title);
      }

      try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (signal?.aborted) break;

        const scrapedYear = show.releaseDate
          ? parseInt(show.releaseDate.split('-')[0], 10)
          : null;
        const matches = await searchImdb(show.title, { signal });
        const match = pickBestImdbMatch(matches, {
          title: show.title,
          year: scrapedYear !== null && !Number.isNaN(scrapedYear) ? scrapedYear : null,
          type: show.type,
        });

        if (match) {
          show.imdbId = match.id;
          show.posterUrl = match.posterUrl || show.posterUrl;
          if (match.startYear) {
            show.year = match.startYear;
          }
        }
      } catch (err) {
        if (isAbortError(err)) break;
        console.error(`Error resolving metadata for ${show.title}:`, err.message);
      }
      enrichedShows.push(show);
    }

    return { shows: enrichedShows };
  }

  if (onProgress) onProgress(0, 0, 'Fetching weekly releases...');
  const res = await fetch('/api/scrape-91mobiles', { signal });
  if (!res.ok) throw await extractHttpError(res);
  return await res.json();
}
