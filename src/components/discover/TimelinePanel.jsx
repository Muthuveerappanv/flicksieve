import React, { useMemo, useState } from 'react';
import { Bookmark, Calendar, ExternalLink, Film, Play, Search, Tv, X } from 'lucide-react';
import {
  formatSieveScore,
  matchesMediaType,
  showIdentityKey,
} from '../../domain/sieve.js';
import { openExternalUrl } from '../../services/storageAdapter.js';
import { DiscoverPoster } from './DiscoverResults.jsx';

function parseLocalDate(str) {
  if (!str || typeof str !== 'string') return null;
  const parts = str.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d);
}

function getLocalTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Timeline source: dated titles already in the database, grouped by local release date.
 */
export default function TimelinePanel({
  shows = [],
  mediaType = 'movie',
  watchlist = [],
  watchlistKeys: watchlistKeysProp,
  onToggleWatchlist,
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const todayStr = getLocalTodayStr();
  const todayLocal = useMemo(() => parseLocalDate(todayStr), [todayStr]);

  const watchlistKeys = useMemo(
    () =>
      watchlistKeysProp instanceof Set
        ? watchlistKeysProp
        : new Set((watchlist || []).map(showIdentityKey).filter(Boolean)),
    [watchlistKeysProp, watchlist]
  );

  const watchlistIds = useMemo(
    () => new Set((watchlist || []).map((item) => item?.id).filter((id) => id != null)),
    [watchlist]
  );

  const datedShows = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return (shows || [])
      .filter((s) => Boolean(s?.releaseDate) && matchesMediaType(s, mediaType))
      .filter((s) => !query || String(s.title || '').toLowerCase().includes(query))
      .sort((a, b) => {
        const dateA = parseLocalDate(a.releaseDate);
        const dateB = parseLocalDate(b.releaseDate);
        if (dateA && dateB) return dateB.getTime() - dateA.getTime();
        return String(b.releaseDate || '').localeCompare(String(a.releaseDate || ''));
      });
  }, [shows, searchTerm, mediaType]);

  const groupedShows = useMemo(() => {
    const groups = [];
    const byDate = new Map();
    for (const show of datedShows) {
      let bucket = byDate.get(show.releaseDate);
      if (!bucket) {
        bucket = [];
        byDate.set(show.releaseDate, bucket);
        groups.push([show.releaseDate, bucket]);
      }
      bucket.push(show);
    }
    return groups;
  }, [datedShows]);

  const isWatchlisted = (show) => {
    if (!show) return false;
    if (show.id != null && watchlistIds.has(show.id)) return true;
    const key = showIdentityKey(show);
    return Boolean(key) && watchlistKeys.has(key);
  };

  const formatDateLabel = (dateStr) => {
    const parsed = parseLocalDate(dateStr);
    const formatted = parsed
      ? parsed.toLocaleDateString('en-US', {
          weekday: 'long',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : dateStr;

    if (dateStr === todayStr) {
      return (
        <>
          {formatted} <span className="today-badge">Today&apos;s Release</span>
        </>
      );
    }
    if (parsed && todayLocal && parsed.getTime() > todayLocal.getTime()) {
      return (
        <>
          {formatted} <span className="today-badge">Upcoming</span>
        </>
      );
    }
    return formatted;
  };

  return (
    <div>
      <div className="discover-controls">
        <div className="search-box">
          <Search size={16} />
          <input
            type="text"
            placeholder={`Search ${mediaType === 'tv' ? 'TV releases' : 'movie releases'}…`}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          {searchTerm && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setSearchTerm('')}
              aria-label="Clear search"
              title="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="tracker-timeline">
        {groupedShows.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Calendar size={20} />
            </div>
            <h3>No Releases Listed</h3>
            <p>
              No dated {mediaType === 'tv' ? 'series' : 'movies'} in your library match this
              search.
            </p>
          </div>
        ) : (
          groupedShows.map(([dateStr, showsInDate]) => (
            <section className="timeline-section" key={dateStr}>
              <h3 className="timeline-date-header">
                <Calendar size={18} style={{ color: 'var(--accent-primary)' }} />
                {formatDateLabel(dateStr)}
              </h3>

              <div className="tracker-grid">
                {showsInDate.map((show) => {
                  const watchlisted = isWatchlisted(show);
                  const isTv = (show.type || 'movie') === 'tv';
                  const trailerUrl =
                    show.youtubeTrailer ||
                    `https://www.youtube.com/results?search_query=${encodeURIComponent(
                      `review ${show.title}`
                    )}`;
                  const reviewSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(
                    `${show.title} ${isTv ? 'series' : 'movie'} review`
                  )}`;

                  return (
                    <div
                      className="compact-show-card"
                      key={show.id}
                      id={`tracker-item-${show.id}`}
                    >
                      {show.posterUrl ? (
                        <DiscoverPoster
                          posterUrl={show.posterUrl}
                          title={show.title}
                          language={show.language}
                          mediaType={isTv ? 'tv' : 'movie'}
                          className="compact-poster-thumb"
                        />
                      ) : (
                        <div className="compact-icon" aria-hidden="true">
                          {isTv ? <Tv size={18} /> : <Film size={18} />}
                        </div>
                      )}

                      <div className="compact-details">
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            gap: '0.5rem',
                          }}
                        >
                          <h4 className="compact-title">{show.title}</h4>
                          <span className="compact-score-badge">
                            ★ {formatSieveScore(show)}
                          </span>
                        </div>

                        <p className="compact-meta">
                          {show.language && <span>{show.language}</span>}
                          {show.language && show.platform && <span>·</span>}
                          {show.platform && (
                            <span style={{ color: 'var(--accent-text)' }}>
                              {show.platform}
                            </span>
                          )}
                        </p>

                        <div
                          style={{
                            display: 'flex',
                            gap: '0.45rem',
                            marginTop: '0.65rem',
                            alignItems: 'center',
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-secondary btn-icon"
                            onClick={() => onToggleWatchlist?.(show)}
                            title={
                              watchlisted ? 'Remove from Watchlist' : 'Add to Watchlist'
                            }
                            aria-label={
                              watchlisted ? 'Remove from Watchlist' : 'Add to Watchlist'
                            }
                            style={{ padding: '0.35rem 0.5rem', minHeight: '30px', minWidth: '30px' }}
                          >
                            <Bookmark
                              size={12}
                              fill={watchlisted ? 'currentColor' : 'none'}
                              style={{ color: watchlisted ? 'var(--success)' : 'inherit' }}
                            />
                          </button>

                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openExternalUrl(trailerUrl)}
                          >
                            <Play size={10} fill="currentColor" />
                            Trailers
                          </button>

                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openExternalUrl(reviewSearchUrl)}
                            title="Search web reviews"
                            aria-label={`Search web reviews for ${show.title}`}
                          >
                            <ExternalLink size={11} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
