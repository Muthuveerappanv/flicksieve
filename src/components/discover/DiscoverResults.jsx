import React, { useMemo, useState } from 'react';
import { Bookmark, Film, Search, Tv, X } from 'lucide-react';
import { getPosterGradientClass, showIdentityKey } from '../../domain/sieve.js';

/**
 * Stable canonical identity for a discovery row, delegating to `showIdentityKey`.
 */
export function rowKey(row) {
  return showIdentityKey(row);
}

/**
 * 2:3 discovery poster thumbnail with graceful `onError` fallback to language
 * gradient + Film / Tv glyph.
 */
export function DiscoverPoster({
  posterUrl,
  title,
  language,
  mediaType = 'movie',
  className = 'discover-poster',
}) {
  const [failedUrl, setFailedUrl] = useState(null);
  const hasValidPoster = Boolean(posterUrl) && failedUrl !== posterUrl;

  if (hasValidPoster) {
    return (
      <img
        className={className}
        src={posterUrl}
        alt={title || 'Poster'}
        loading="lazy"
        onError={() => setFailedUrl(posterUrl)}
      />
    );
  }

  return (
    <div
      className={`${className} ${getPosterGradientClass(language)}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text-muted)',
      }}
      aria-hidden="true"
    >
      {mediaType === 'tv' ? <Tv size={18} /> : <Film size={18} />}
    </div>
  );
}

/**
 * Shared results surface for every Discover source: loading skeletons, calm pre-scan
 * source brief, filter box with inline clear, select-all, per-row checkboxes,
 * reactive "In database" badge, watchlist toggle, and "Import N" action.
 */
export default function DiscoverResults({
  rows = [],
  existingKeys,
  onImport,
  renderRow,
  importLabel = 'Import',
  searchPlaceholder = 'Filter titles…',
  getText = (r) => r.title || r.film || '',
  emptyText = 'Nothing matches your filter.',
  onWatchlist,
  isWatchlisted,
  isLoading = false,
  loadingCaption = '',
  hasScanned = false,
  idleBrief = '',
  idleActionLabel = '',
  onIdleAction,
}) {
  const keys = existingKeys instanceof Set ? existingKeys : new Set();
  const [term, setTerm] = useState('');
  const [selection, setSelection] = useState({});

  // Re-seed selection whenever the row set changes: preselect everything not in DB.
  const [seenRows, setSeenRows] = useState(null);
  if (seenRows !== rows) {
    setSeenRows(rows);
    const preset = {};
    rows.forEach((r) => {
      const k = rowKey(r);
      if (k) {
        preset[k] = !keys.has(k);
      }
    });
    setSelection(preset);
  }

  const visible = useMemo(() => {
    const t = term.trim().toLowerCase();
    if (!t) return rows;
    return rows.filter((r) => getText(r).toLowerCase().includes(t));
  }, [rows, term, getText]);

  if (isLoading) {
    return (
      <div className="discover-grid" aria-busy="true" aria-live="polite">
        {loadingCaption && <div className="discover-meta">{loadingCaption}</div>}
        {Array.from({ length: 5 }, (_, idx) => (
          <div key={idx} className="discover-row-skeleton">
            <div className="discover-poster" />
            <div
              className="discover-info"
              style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
            >
              <div className="skeleton-line-lg" />
              <div className="skeleton-line-sm" />
              <div className="skeleton-line" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (rows.length === 0) {
    if (!hasScanned && idleBrief) {
      return (
        <div className="empty-state">
          <p>{idleBrief}</p>
          {onIdleAction && idleActionLabel && (
            <div className="empty-state-actions">
              <button type="button" className="btn btn-primary" onClick={onIdleAction}>
                {idleActionLabel}
              </button>
            </div>
          )}
        </div>
      );
    }
    if (hasScanned) {
      return (
        <div className="empty-state">
          <p>{emptyText}</p>
        </div>
      );
    }
    return null;
  }

  const selectableVisible = visible.filter((r) => !keys.has(rowKey(r)));
  const selectedRows = selectableVisible.filter((r) => selection[rowKey(r)]);
  const allSelected =
    selectableVisible.length > 0 && selectableVisible.every((r) => selection[rowKey(r)]);

  const toggle = (k) => setSelection((prev) => ({ ...prev, [k]: !prev[k] }));
  const setAll = (val) =>
    setSelection((prev) => {
      const next = { ...prev };
      selectableVisible.forEach((r) => {
        next[rowKey(r)] = val;
      });
      return next;
    });

  const seenReactKeys = new Set();

  return (
    <>
      <div className="discover-toolbar">
        <div className="search-box">
          <Search size={16} />
          <input
            type="text"
            placeholder={searchPlaceholder}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          {term && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setTerm('')}
              aria-label="Clear filter"
              title="Clear filter"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <label className="control-checkbox">
          <input
            type="checkbox"
            checked={allSelected}
            disabled={selectableVisible.length === 0}
            onChange={(e) => setAll(e.target.checked)}
          />
          <span>Select all</span>
        </label>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onImport(selectedRows)}
          disabled={selectedRows.length === 0}
        >
          {importLabel} {selectedRows.length}
        </button>
      </div>

      <div className="discover-grid">
        {visible.length === 0 ? (
          <div className="empty-state">
            <p>{emptyText}</p>
          </div>
        ) : (
          visible.map((row, idx) => {
            const k = rowKey(row);
            const reactKey = k && !seenReactKeys.has(k) ? k : `${k || 'row'}__${idx}`;
            if (k) seenReactKeys.add(k);

            const existing = keys.has(k);
            const watchlisted = Boolean(isWatchlisted && isWatchlisted(row));

            return (
              <div key={reactKey} className={`discover-row ${existing ? 'is-existing' : ''}`}>
                <input
                  type="checkbox"
                  checked={Boolean(selection[k]) && !existing}
                  disabled={existing}
                  onChange={() => toggle(k)}
                  aria-label={`Select ${getText(row)}`}
                />
                {renderRow(row, { existing })}
                <div className="discover-row-aside">
                  {existing && <span className="badge">In database</span>}
                  {onWatchlist && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-icon"
                      title={watchlisted ? 'Remove from Watchlist' : 'Add to Watchlist'}
                      aria-label={watchlisted ? 'Remove from Watchlist' : 'Add to Watchlist'}
                      onClick={() => onWatchlist(row)}
                      style={{ padding: '0.35rem 0.5rem' }}
                    >
                      <Bookmark size={12} fill={watchlisted ? 'currentColor' : 'none'} />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </>
  );
}
