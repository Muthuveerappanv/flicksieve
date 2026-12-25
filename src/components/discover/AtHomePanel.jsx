import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { showIdentityKey } from '../../domain/sieve.js';
import { fetchDiscoverAtHome } from '../../services/discoveryClient.js';
import { openExternalUrl } from '../../services/storageAdapter.js';
import { useToast } from '../../context/ToastContext.jsx';
import DiscoverResults, { DiscoverPoster } from './DiscoverResults.jsx';

const WINDOW_OPTIONS = [
  { label: '3 months', value: 90 },
  { label: '6 months', value: 180 },
  { label: '12 months', value: 365 },
];
const AUDIENCE_OPTIONS = [60, 70, 80, 90];

/**
 * "At Home" source: Rotten Tomatoes titles that recently started streaming with
 * a strong audience score.
 */
export default function AtHomePanel({
  existingKeys,
  watchlistKeys: watchlistKeysProp,
  mediaType = 'movie',
  onImportNewShows,
  onToggleWatchlist,
  watchlist = [],
}) {
  const { triggerToast } = useToast();
  const noun = mediaType === 'tv' ? 'TV series' : 'movies';

  const [days, setDays] = useState(90);
  const [minAudience, setMinAudience] = useState(70);
  const [sort, setSort] = useState('audience'); // 'audience' | 'date'
  const [isLoading, setIsLoading] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);

  const abortRef = useRef(null);

  // Synchronously clear stale rows when mediaType switches so movie rows are never imported as TV
  const [seenMediaType, setSeenMediaType] = useState(mediaType);
  if (seenMediaType !== mediaType) {
    setSeenMediaType(mediaType);
    setRows([]);
    setMeta(null);
    setHasScanned(false);
    setIsLoading(false);
  }

  // Abort any in-flight scan when mediaType changes or component unmounts
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [mediaType]);

  const watchlistKeys = useMemo(
    () =>
      watchlistKeysProp instanceof Set
        ? watchlistKeysProp
        : new Set((watchlist || []).map(showIdentityKey).filter(Boolean)),
    [watchlistKeysProp, watchlist]
  );

  const sortedRows = useMemo(() => {
    const list = [...rows];
    if (sort === 'date') {
      list.sort(
        (a, b) =>
          (b.streamingDate || '').localeCompare(a.streamingDate || '') ||
          (b.audienceScore ?? -1) - (a.audienceScore ?? -1)
      );
    } else {
      list.sort(
        (a, b) =>
          (b.audienceScore ?? -1) - (a.audienceScore ?? -1) ||
          (b.criticScore ?? -1) - (a.criticScore ?? -1) ||
          (b.streamingDate || '').localeCompare(a.streamingDate || '')
      );
    }
    return list;
  }, [rows, sort]);

  const handleDiscover = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestedMediaType = mediaType;

    setIsLoading(true);
    setRows([]);
    setMeta(null);

    try {
      const data = await fetchDiscoverAtHome(days, minAudience, sort, requestedMediaType, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setHasScanned(true);
      if (data.error) {
        triggerToast(`Discovery error: ${data.error}`, 'error');
        return;
      }

      const items = data.shows || data.movies || [];
      setRows(items);
      setMeta({
        windowDays: data.windowDays,
        minAudience: data.minAudience,
        failedPages: data.failedPages || 0,
        count: data.count ?? items.length,
      });
      if (items.length === 0) {
        triggerToast(
          `No new at-home ${noun} matched. Try a wider window or a lower audience threshold.`,
          'error'
        );
      }
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') return;
      console.error(err);
      setHasScanned(true);
      triggerToast(
        `Error discovering at-home ${noun}. Make sure the Python virtual environment is set up.`,
        'error'
      );
    } finally {
      if (abortRef.current === controller) {
        setIsLoading(false);
      }
    }
  };

  const toShow = (m) => ({
    title: m.title,
    type: mediaType,
    language: '',
    genres: [],
    platform: '',
    year: m.year ?? null,
    releaseDate: m.streamingDate || null,
    overview: '',
    posterUrl: m.posterUrl || null,
    imdbId: m.imdbId || null,
    rottenTomatoesUrl: m.url || null,
    ratings: {
      imdb: null,
      rottenTomatoes: m.criticScore ?? null,
      letterboxd: null,
      rottenTomatoesAudience: m.audienceScore ?? null,
    },
  });

  const handleImport = (selected) => {
    if (selected.length && onImportNewShows) {
      onImportNewShows(selected.map(toShow));
    }
  };

  return (
    <div>
      <div className="discover-controls">
        <label className="control-group">
          Window
          <select
            className="filter-select"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {WINDOW_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="control-group">
          Audience &ge;
          <select
            className="filter-select"
            value={minAudience}
            onChange={(e) => setMinAudience(Number(e.target.value))}
          >
            {AUDIENCE_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v}%
              </option>
            ))}
          </select>
        </label>

        <label className="control-group">
          Sort
          <select
            className="filter-select"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="audience">Audience score</option>
            <option value="date">Streaming date</option>
          </select>
        </label>

        <button
          type="button"
          className="btn btn-primary"
          onClick={handleDiscover}
          disabled={isLoading}
        >
          {isLoading ? 'Discovering…' : `Discover at-home ${noun}`}
        </button>
      </div>

      {meta && (
        <div className="discover-meta">
          <span>
            {meta.count} {noun}
          </span>
          {meta.failedPages > 0 && (
            <span
              className="warn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
            >
              <AlertTriangle size={13} />
              {meta.failedPages} page(s) rate-limited by Rotten Tomatoes — results may be
              partial.
            </span>
          )}
        </div>
      )}

      <DiscoverResults
        rows={sortedRows}
        existingKeys={existingKeys}
        onImport={handleImport}
        importLabel="Import"
        searchPlaceholder={`Filter ${noun}…`}
        emptyText={`No at-home ${noun} match your filter.`}
        isLoading={isLoading}
        hasScanned={hasScanned}
        idleBrief={`Scan Rotten Tomatoes for ${noun} that recently started streaming at home with strong audience scores.`}
        idleActionLabel={`Scan at-home ${noun}`}
        onIdleAction={handleDiscover}
        onWatchlist={
          onToggleWatchlist
            ? (m) => onToggleWatchlist({ ...toShow(m), id: showIdentityKey(m) })
            : undefined
        }
        isWatchlisted={(m) => watchlistKeys.has(showIdentityKey(m))}
        renderRow={(m) => {
          const audience = m.audienceScore ?? null;
          let ratingClass = 'rating-low';
          if ((audience ?? 0) >= 85) ratingClass = 'rating-high';
          else if ((audience ?? 0) >= 70) ratingClass = 'rating-mid';

          return (
            <>
              <DiscoverPoster
                posterUrl={m.posterUrl}
                title={m.title}
                mediaType={mediaType}
              />
              <div className="discover-info">
                <div className="discover-title">
                  <span>{m.title}</span>
                  {m.year && <span className="muted">({m.year})</span>}
                  {m.url && (
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => openExternalUrl(m.url)}
                      title="Open on Rotten Tomatoes"
                      aria-label={`Open ${m.title} on Rotten Tomatoes`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '0.15rem 0.3rem',
                        borderRadius: 'var(--radius-xs)',
                        cursor: 'pointer',
                      }}
                    >
                      <ExternalLink size={12} />
                    </button>
                  )}
                </div>
                <div className="verdict-row">
                  <span className={`scrape-show-rating ${ratingClass}`}>
                    <span
                      className={
                        (audience ?? 0) >= 60 ? 'rt-dot-fresh' : 'rt-dot-rotten'
                      }
                      aria-hidden="true"
                    />
                    Audience {audience != null ? `${audience}%` : 'NA'}
                  </span>
                  <span className="verdict-count">
                    Critics {m.criticScore != null ? `${m.criticScore}%` : 'NA'}
                  </span>
                  {m.streamingDate && (
                    <span className="muted">Streaming {m.streamingDate}</span>
                  )}
                </div>
              </div>
            </>
          );
        }}
      />
    </div>
  );
}
