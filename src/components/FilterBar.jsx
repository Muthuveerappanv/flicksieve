import React from 'react';
import { Search, X, RotateCcw } from 'lucide-react';

const LANGUAGES = ['All', 'Tamil', 'English', 'Malayalam', 'Hindi', 'Other'];

/**
 * Unified flat filter & sort bar for the Recommendations and Sieved Out grids.
 * Supports both `set*` props (from `useShowFilters`) and legacy `on*Change` props.
 */
export default function FilterBar({
  searchTerm = '',
  setSearchTerm,
  onSearchTermChange,
  searchPlaceholder = 'Search by title, genre...',
  searchInputRef,
  selectedLanguage = 'All',
  setSelectedLanguage,
  onLanguageChange,
  selectedPlatform = 'All',
  setSelectedPlatform,
  onPlatformChange,
  uniquePlatforms = [],
  minSieveScore = 3.0,
  setMinSieveScore,
  onMinSieveScoreChange,
  includeUnrated = true,
  setIncludeUnrated,
  onIncludeUnratedChange,
  sortBy = 'sieve_desc',
  setSortBy,
  hideWatched = false,
  setHideWatched,
  watchedCount = 0,
  isFiltered = false,
  shownCount,
  totalCount,
  onClearFilters,
  hideSieveLimit = false,
}) {
  const handleSearchChange = setSearchTerm || onSearchTermChange;
  const handleLanguageChange = setSelectedLanguage || onLanguageChange;
  const handlePlatformChange = setSelectedPlatform || onPlatformChange;
  const handleMinSieveChange = setMinSieveScore || onMinSieveScoreChange;
  const handleIncludeUnratedChange = setIncludeUnrated || onIncludeUnratedChange;

  const hasSearch = Boolean(searchTerm);
  const showSieveControls = !hideSieveLimit || Boolean(setHideWatched);
  const showStatusBar = shownCount != null && totalCount != null;

  return (
    <div className="controls-bar">
      {/* Row 1: Search, Platform & Sort */}
      <div className="controls-row-top">
        <div className="search-wrapper">
          <Search className="search-icon" size={15} aria-hidden="true" />
          <input
            type="text"
            id="search-main"
            ref={searchInputRef}
            className="search-input"
            placeholder={searchPlaceholder}
            aria-label="Search titles and genres"
            value={searchTerm}
            onChange={(e) => handleSearchChange?.(e.target.value)}
          />
          <div className="search-trailing">
            {hasSearch ? (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="Clear search"
                title="Clear search"
                onClick={() => {
                  handleSearchChange?.('');
                  searchInputRef?.current?.focus?.();
                }}
              >
                <X size={14} />
              </button>
            ) : (
              <kbd className="kbd-hint" aria-hidden="true">
                /
              </kbd>
            )}
          </div>
        </div>

        <select
          id="filter-platform"
          className="filter-select"
          aria-label="Filter by streaming platform"
          value={selectedPlatform}
          onChange={(e) => handlePlatformChange?.(e.target.value)}
        >
          <option value="All">All Streaming</option>
          {uniquePlatforms.map((plat) => (
            <option key={plat} value={plat}>
              {plat}
            </option>
          ))}
        </select>

        {setSortBy && (
          <select
            id="sort-shows"
            className="sort-select"
            aria-label="Sort titles"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="sieve_desc">Sieve Score</option>
            <option value="year_desc">Newest Year</option>
            <option value="added_desc">Recently Added</option>
            <option value="title_asc">Title A–Z</option>
          </select>
        )}
      </div>

      {/* Row 2: Language Pills + Sieve Slider / Unrated / Hide Watched Toggles */}
      <div className="controls-row-bottom">
        <div className="filter-pills-row">
          <span className="pill-group-label">Languages</span>
          {LANGUAGES.map((lang) => (
            <button
              key={lang}
              type="button"
              className={`pill${lang === 'Tamil' ? ' pill-native' : ''}${selectedLanguage === lang ? ' active' : ''}`}
              aria-pressed={selectedLanguage === lang}
              onClick={() => handleLanguageChange?.(lang)}
            >
              {lang === 'Tamil' ? 'Tamil (Native)' : lang}
            </button>
          ))}
        </div>

        {showSieveControls && (
          <div className="sieve-controls-group">
            {!hideSieveLimit && (
              <>
                <div className="sieve-slider-group">
                  <label htmlFor="sieve-slider">
                    Sieve &gt;{' '}
                    <span className="sieve-slider-value tabular-nums">
                      {Number(minSieveScore).toFixed(1)}
                    </span>
                  </label>
                  <input
                    type="range"
                    id="sieve-slider"
                    className="sieve-range-input"
                    min="3.0"
                    max="4.5"
                    step="0.1"
                    value={minSieveScore}
                    onChange={(e) =>
                      handleMinSieveChange?.(parseFloat(e.target.value))
                    }
                  />
                </div>

                <label
                  className="unrated-toggle"
                  htmlFor="checkbox-include-unrated"
                >
                  <input
                    type="checkbox"
                    id="checkbox-include-unrated"
                    checked={includeUnrated}
                    onChange={(e) =>
                      handleIncludeUnratedChange?.(e.target.checked)
                    }
                  />
                  <span>Include unrated</span>
                </label>
              </>
            )}

            {setHideWatched && (
              <>
                {!hideSieveLimit && (
                  <span className="controls-divider" aria-hidden="true" />
                )}
                <label
                  className="hide-watched-toggle"
                  htmlFor="checkbox-hide-watched"
                >
                  <input
                    type="checkbox"
                    id="checkbox-hide-watched"
                    checked={hideWatched}
                    onChange={(e) => setHideWatched(e.target.checked)}
                  />
                  <span>
                    Hide watched{watchedCount > 0 ? ` (${watchedCount})` : ''}
                  </span>
                </label>
              </>
            )}
          </div>
        )}
      </div>

      {/* Row 3: Status Bar */}
      {showStatusBar && (
        <div className="filter-status-bar">
          <span className="filter-result-count tabular-nums">
            Showing {shownCount} of {totalCount}
          </span>
          {isFiltered && onClearFilters && (
            <button
              type="button"
              className="filter-reset-btn"
              onClick={onClearFilters}
            >
              <RotateCcw size={12} />
              Reset filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}
