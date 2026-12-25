import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, MonitorPlay, Newspaper } from 'lucide-react';
import { showIdentityKey } from '../domain/sieve.js';
import { fetchDiscoverIndian } from '../services/discoveryClient.js';
import { openExternalUrl } from '../services/storageAdapter.js';
import { useToast } from '../context/ToastContext.jsx';
import DiscoverResults, { DiscoverPoster } from './discover/DiscoverResults.jsx';

const WINDOW_OPTIONS = [
  { label: 'Last 3 months', value: 90 },
  { label: 'Last 6 months', value: 180 },
];

const ALL_LANGUAGES = ['Tamil', 'Telugu', 'Malayalam', 'Hindi'];

/**
 * India source panel: critic-first discovery of Indian-language films.
 */
export default function SieveIndia({
  shows = [],
  mediaType = 'movie',
  onImportNewShows,
  onToggleWatchlist,
  watchlist = [],
  existingKeys: existingKeysProp,
  watchlistKeys: watchlistKeysProp,
}) {
  const { triggerToast } = useToast();

  const [windowDays, setWindowDays] = useState(90);
  const [selectedLanguages, setSelectedLanguages] = useState([...ALL_LANGUAGES]);
  const [minRating, setMinRating] = useState(0);
  const [includeYoutube, setIncludeYoutube] = useState(false);
  const [sortBy, setSortBy] = useState('score');

  const [isLoading, setIsLoading] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [meta, setMeta] = useState(null);
  const [films, setFilms] = useState([]);

  const abortRef = useRef(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const existingKeys = useMemo(
    () =>
      existingKeysProp instanceof Set
        ? existingKeysProp
        : new Set((shows || []).map(showIdentityKey).filter(Boolean)),
    [existingKeysProp, shows]
  );

  const watchlistKeys = useMemo(
    () =>
      watchlistKeysProp instanceof Set
        ? watchlistKeysProp
        : new Set((watchlist || []).map(showIdentityKey).filter(Boolean)),
    [watchlistKeysProp, watchlist]
  );

  const sortedFilms = useMemo(() => {
    const sorters = {
      score: (a, b) => b.score - a.score,
      rating: (a, b) => (b.avgStars ?? -1) - (a.avgStars ?? -1),
      critics: (a, b) => b.criticCount - a.criticCount,
      newest: (a, b) => (a.ageDays ?? 9999) - (b.ageDays ?? 9999),
    };
    return [...films].sort(sorters[sortBy] || sorters.score);
  }, [films, sortBy]);

  const handleDiscover = async () => {
    if (selectedLanguages.length === 0) {
      triggerToast('Select at least one language to discover Indian films.', 'error');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setFilms([]);
    setMeta(null);

    try {
      const data = await fetchDiscoverIndian({
        windowDays,
        languages: selectedLanguages,
        minRating: minRating > 0 ? minRating : null,
        includeYoutube,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setHasScanned(true);
      if (data.error) {
        triggerToast(data.error, 'error');
        return;
      }

      setFilms(data.films || []);
      setMeta({
        count: data.count,
        criticReviewCount: data.criticReviewCount,
        youtubeReviewCount: data.youtubeReviewCount,
        outletsUsed: data.outletsUsed || [],
        failedOutlets: data.failedOutlets || [],
        failedReviewers: data.failedReviewers || [],
      });
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') return;
      setHasScanned(true);
      triggerToast(`Discovery failed: ${err.message}`, 'error');
    } finally {
      if (abortRef.current === controller) {
        setIsLoading(false);
      }
    }
  };

  const toShow = (f) => ({
    title: f.film,
    type: mediaType,
    language: f.language || '',
    year: f.year,
    genres: f.genres || [],
    overview: f.overview || '',
    platform: f.platform || 'Other',
    posterUrl: f.posterUrl || null,
    imdbId: f.imdbId || null,
    ratings: {
      imdb: f.imdbRating ?? null,
      rottenTomatoes: null,
      letterboxd: f.letterboxdRating ?? null,
    },
  });

  const handleImport = (selected) => {
    if (selected.length && onImportNewShows) {
      onImportNewShows(selected.map(toShow));
    }
  };

  return (
    <div>
      <p className="section-subtitle">
        Handpicked Indian film journalism across Tamil, Telugu, Malayalam, and Hindi cinema.
        Ranked by professional critic verdicts, with IMDb and Letterboxd shown for context.
      </p>

      <div className="discover-controls">
        <label className="control-group">
          Window
          <select
            className="filter-select"
            value={windowDays}
            onChange={(e) => setWindowDays(Number(e.target.value))}
          >
            {WINDOW_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <div className="control-group">
          <span>Languages</span>
          <div className="language-chips">
            {ALL_LANGUAGES.map((lang) => {
              const active = selectedLanguages.includes(lang);
              return (
                <button
                  key={lang}
                  type="button"
                  className={`reviewer-chip ${active ? 'active' : ''}`}
                  onClick={() =>
                    setSelectedLanguages((prev) =>
                      active ? prev.filter((l) => l !== lang) : [...prev, lang]
                    )
                  }
                >
                  {lang}
                </button>
              );
            })}
          </div>
        </div>

        <label className="rating-slider">
          <span>Min rating: {minRating === 0 ? 'Any' : `★ ${minRating}`}</span>
          <input
            type="range"
            min="0"
            max="5"
            step="0.5"
            value={minRating}
            onChange={(e) => setMinRating(Number(e.target.value))}
          />
        </label>

        <label className="control-group">
          Sort
          <select
            className="filter-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="score">Best reviewed</option>
            <option value="rating">Highest rated</option>
            <option value="critics">Most reviewed</option>
            <option value="newest">Newest</option>
          </select>
        </label>

        <label
          className="control-checkbox"
          title="Checks FlickSieve's curated Indian YouTube film-critic roster (separate from your custom YouTube reviewer channels in Settings)."
        >
          <input
            type="checkbox"
            checked={includeYoutube}
            onChange={(e) => setIncludeYoutube(e.target.checked)}
          />
          <span>Include curated YouTube film critics</span>
        </label>

        <button
          type="button"
          className="btn btn-primary"
          onClick={handleDiscover}
          disabled={isLoading}
        >
          {isLoading ? 'Checking reviews…' : 'Discover films'}
        </button>
      </div>

      {meta && (
        <div className="discover-meta">
          <span>{meta.count} films</span>
          <span>{meta.criticReviewCount} press reviews</span>
          {meta.youtubeReviewCount > 0 && (
            <span>{meta.youtubeReviewCount} YouTube reviews</span>
          )}
          {meta.failedOutlets?.length > 0 && (
            <span
              className="warn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
            >
              <AlertTriangle size={13} />
              Unreachable outlets: {meta.failedOutlets.join(', ')}
            </span>
          )}
          {meta.failedReviewers?.length > 0 && (
            <span
              className="warn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
            >
              <AlertTriangle size={13} />
              Unreachable critics: {meta.failedReviewers.join(', ')}
            </span>
          )}
        </div>
      )}

      <DiscoverResults
        rows={sortedFilms}
        existingKeys={existingKeys}
        onImport={handleImport}
        importLabel="Import"
        searchPlaceholder="Filter films…"
        getText={(f) => f.film || ''}
        emptyText="No films match your filter."
        isLoading={isLoading}
        hasScanned={hasScanned}
        idleBrief="Aggregate recent Tamil, Telugu, Malayalam, and Hindi reviews from trusted Indian film publications."
        idleActionLabel="Discover Indian films"
        onIdleAction={handleDiscover}
        onWatchlist={
          onToggleWatchlist
            ? (f) => onToggleWatchlist({ ...toShow(f), id: showIdentityKey(f) })
            : undefined
        }
        isWatchlisted={(f) => watchlistKeys.has(showIdentityKey(f))}
        renderRow={(f) => (
          <>
            <DiscoverPoster
              posterUrl={f.posterUrl}
              title={f.film}
              language={f.language}
              mediaType="movie"
            />
            <div className="discover-info">
              <div className="discover-title">
                <span>{f.film}</span>
                {f.year && <span className="muted">({f.year})</span>}
              </div>

              <div className="verdict-row">
                <span className="verdict-stars">
                  {f.avgStars ? `★ ${f.avgStars}/5` : '★ —'}
                </span>
                <span className="verdict-count">
                  {f.criticCount} critic{f.criticCount === 1 ? '' : 's'}
                </span>
                {f.language && <span className="tag-language">{f.language}</span>}
              </div>

              <div className="reviewer-links">
                {(f.criticReviews || []).map((c) => (
                  <button
                    key={c.url}
                    type="button"
                    className="reviewer-chip is-press"
                    onClick={() => openExternalUrl(c.url)}
                    title={c.headline}
                  >
                    <Newspaper size={12} />
                    {c.outlet}
                    {c.stars ? ` ★${c.stars}` : ''}
                  </button>
                ))}
                {(f.youtubeReviews || []).map((y) => (
                  <button
                    key={y.url}
                    type="button"
                    className="reviewer-chip"
                    onClick={() => openExternalUrl(y.url)}
                  >
                    <MonitorPlay size={12} />
                    {y.reviewer}
                  </button>
                ))}
              </div>

              <div className="context-ratings">
                <span>IMDb {f.imdbRating ?? '—'}</span>
                <span>Letterboxd {f.letterboxdRating ? `${f.letterboxdRating}/5` : '—'}</span>
                {f.platform && f.platform !== 'Other' && (
                  <span className="tag-platform">{f.platform}</span>
                )}
              </div>

              {f.overview && <p className="discover-overview">{f.overview}</p>}
            </div>
          </>
        )}
      />
    </div>
  );
}
