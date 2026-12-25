// Memoized filter, sort, media-mode, and sieve partitioning hook for the library grid.

import { useState, useEffect, useMemo, useCallback } from 'react';
import { partitionShows, buildWatchedKeys } from '../domain/sieve.js';

const MEDIA_TYPE_STORAGE_KEY = 'flicksieve_active_media_type';

export const DEFAULT_FILTERS = {
  searchTerm: '',
  selectedLanguage: 'All',
  selectedPlatform: 'All',
  minSieveScore: 3.0,
  includeUnrated: true,
  sortBy: 'sieve_desc',
  hideWatched: false,
};

function readInitialMediaType(fallback = 'movie') {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(MEDIA_TYPE_STORAGE_KEY);
      if (saved === 'movie' || saved === 'tv') return saved;
    }
  } catch {
    // localStorage unavailable
  }
  return fallback;
}

export function useShowFilters(shows = [], { watchedHistory = [], initialMediaType = 'movie' } = {}) {
  const [activeMediaType, setActiveMediaType] = useState(() =>
    readInitialMediaType(initialMediaType)
  );
  const [searchTerm, setSearchTerm] = useState(DEFAULT_FILTERS.searchTerm);
  const [selectedLanguage, setSelectedLanguage] = useState(DEFAULT_FILTERS.selectedLanguage);
  const [selectedPlatform, setSelectedPlatform] = useState(DEFAULT_FILTERS.selectedPlatform);
  const [minSieveScore, setMinSieveScore] = useState(DEFAULT_FILTERS.minSieveScore);
  const [includeUnrated, setIncludeUnrated] = useState(DEFAULT_FILTERS.includeUnrated);
  const [sortBy, setSortBy] = useState(DEFAULT_FILTERS.sortBy);
  const [hideWatched, setHideWatched] = useState(DEFAULT_FILTERS.hideWatched);

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MEDIA_TYPE_STORAGE_KEY, activeMediaType);
      }
    } catch {
      // localStorage unavailable
    }
  }, [activeMediaType]);

  const watchedKeys = useMemo(() => buildWatchedKeys(watchedHistory), [watchedHistory]);

  const partition = useMemo(
    () =>
      partitionShows(shows, {
        mediaType: activeMediaType,
        searchTerm,
        language: selectedLanguage,
        platform: selectedPlatform,
        minSieveScore,
        includeUnrated,
        sortBy,
        hideWatched,
        watchedKeys,
      }),
    [
      shows,
      activeMediaType,
      searchTerm,
      selectedLanguage,
      selectedPlatform,
      minSieveScore,
      includeUnrated,
      sortBy,
      hideWatched,
      watchedKeys,
    ]
  );

  const isFiltered =
    searchTerm.trim() !== '' ||
    selectedLanguage !== DEFAULT_FILTERS.selectedLanguage ||
    selectedPlatform !== DEFAULT_FILTERS.selectedPlatform ||
    minSieveScore !== DEFAULT_FILTERS.minSieveScore ||
    includeUnrated !== DEFAULT_FILTERS.includeUnrated ||
    sortBy !== DEFAULT_FILTERS.sortBy ||
    hideWatched !== DEFAULT_FILTERS.hideWatched;

  const clearFilters = useCallback(() => {
    setSearchTerm(DEFAULT_FILTERS.searchTerm);
    setSelectedLanguage(DEFAULT_FILTERS.selectedLanguage);
    setSelectedPlatform(DEFAULT_FILTERS.selectedPlatform);
    setMinSieveScore(DEFAULT_FILTERS.minSieveScore);
    setIncludeUnrated(DEFAULT_FILTERS.includeUnrated);
    setSortBy(DEFAULT_FILTERS.sortBy);
    setHideWatched(DEFAULT_FILTERS.hideWatched);
  }, []);

  return {
    activeMediaType,
    setActiveMediaType,
    searchTerm,
    setSearchTerm,
    selectedLanguage,
    setSelectedLanguage,
    selectedPlatform,
    setSelectedPlatform,
    minSieveScore,
    setMinSieveScore,
    includeUnrated,
    setIncludeUnrated,
    sortBy,
    setSortBy,
    hideWatched,
    setHideWatched,
    isFiltered,
    clearFilters,
    watchedKeys,
    ...partition,
  };
}
