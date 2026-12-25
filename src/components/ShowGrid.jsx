import React from 'react';
import { SlidersHorizontal, Sparkles } from 'lucide-react';
import ShowCard from './ShowCard.jsx';
import { showIdentityKey } from '../domain/sieve.js';

function hasInCollection(collection, value) {
  if (!collection || value == null || value === '') return false;
  if (typeof collection.has === 'function') return collection.has(value);
  if (Array.isArray(collection)) return collection.includes(value);
  return false;
}

function renderEmptyIcon(iconProp, headingText) {
  if (React.isValidElement(iconProp)) {
    return iconProp;
  }
  if (
    typeof iconProp === 'function' ||
    (typeof iconProp === 'object' && iconProp !== null)
  ) {
    const IconComponent = iconProp;
    return <IconComponent size={20} />;
  }
  if (
    typeof headingText === 'string' &&
    headingText.toLowerCase().includes('no sieved out')
  ) {
    return <Sparkles size={20} />;
  }
  return <SlidersHorizontal size={20} />;
}

/**
 * Shared results grid for the Recommendations and Sieved Out tabs: renders
 * matching ShowCard items, 6 geometry-matched skeletons while loading, or a
 * calm empty state.
 */
export default function ShowGrid({
  shows = [],
  isLoading = false,
  minSieveScore,
  includeUnrated = true,
  reviewers = [],
  watchlistKeys,
  watchlistIds,
  watchedMap,
  onToggleWatchlist,
  onEditShow,
  onLogWatched,
  onDeleteShow,
  onRefreshRatings,
  onRefreshShowRatings,
  emptyState,
  emptyTitle,
  emptyText,
  onClearFilters,
}) {
  if (isLoading) {
    return (
      <div className="shows-grid" aria-busy="true" aria-label="Loading titles">
        {Array.from({ length: 6 }, (_, idx) => (
          <div key={idx} className="show-card-skeleton" aria-hidden="true">
            <div
              style={{
                display: 'flex',
                gap: '0.8rem',
                alignItems: 'flex-start',
              }}
            >
              <div className="skeleton-poster" />
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                  paddingTop: '0.15rem',
                }}
              >
                <div className="skeleton-line-sm" />
                <div className="skeleton-line-lg" />
                <div className="skeleton-line-sm" style={{ width: '40%' }} />
              </div>
            </div>
            <div className="skeleton-line" />
            <div className="skeleton-line" style={{ width: '82%' }} />
            <div className="skeleton-ledger" />
          </div>
        ))}
      </div>
    );
  }

  if (!Array.isArray(shows) || shows.length === 0) {
    const resolvedTitle =
      emptyState?.title ||
      emptyState?.heading ||
      emptyTitle ||
      'No Matching Titles';
    const resolvedDescription =
      emptyState?.description ||
      emptyState?.text ||
      emptyText ||
      'Try adjusting your search query or sieve filters.';
    const resolvedAction = emptyState ? emptyState.onAction : onClearFilters;
    const resolvedActionLabel = emptyState?.actionLabel || 'Reset All Filters';

    return (
      <div className="empty-state">
        <div className="empty-icon" aria-hidden="true">
          {renderEmptyIcon(emptyState?.icon, resolvedTitle)}
        </div>
        <h3>{resolvedTitle}</h3>
        <p>{resolvedDescription}</p>
        {typeof resolvedAction === 'function' && (
          <div className="empty-state-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={resolvedAction}
            >
              {resolvedActionLabel}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="shows-grid">
      {shows.map((show) => {
        const key = showIdentityKey(show);
        const isWatchlisted =
          hasInCollection(watchlistKeys, key) ||
          (show.id != null &&
            hasInCollection(watchlistKeys, String(show.id))) ||
          hasInCollection(watchlistIds, show.id);

        const watchedEntry =
          (key && watchedMap?.get?.(key)) ||
          (show.id != null ? watchedMap?.get?.(String(show.id)) : undefined) ||
          null;

        return (
          <ShowCard
            key={show.id || key}
            show={show}
            minSieveScore={minSieveScore}
            includeUnrated={includeUnrated}
            reviewers={reviewers}
            isWatchlisted={isWatchlisted}
            watchedEntry={watchedEntry}
            onToggleWatchlist={onToggleWatchlist}
            onEditShow={onEditShow}
            onLogWatched={onLogWatched}
            onDeleteShow={onDeleteShow}
            onRefreshRatings={onRefreshRatings}
            onRefreshShowRatings={onRefreshShowRatings}
          />
        );
      })}
    </div>
  );
}
