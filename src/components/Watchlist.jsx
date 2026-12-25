import React, { useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Calendar,
  CheckCircle2,
  Film,
  Minus,
  Plus,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import {
  formatSieveScore,
  getPosterGradientClass,
  matchesMediaType,
} from '../domain/sieve.js';
import { createHistoryEntry } from '../domain/libraryData.js';
import { useModalBehavior } from '../hooks/useModalBehavior.js';

function getLocalTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function WatchlistPosterThumb({ show }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const posterUrl = show?.posterUrl || null;
  const hasValidPoster = Boolean(posterUrl) && failedUrl !== posterUrl;
  const isTv = (show?.type || 'movie') === 'tv';

  return (
    <div
      className={`watchlist-poster-thumb ${
        !hasValidPoster ? getPosterGradientClass(show?.language) : ''
      }`}
    >
      {hasValidPoster ? (
        <img
          src={posterUrl}
          alt={show?.title || 'Poster'}
          loading="lazy"
          onError={() => setFailedUrl(posterUrl)}
        />
      ) : isTv ? (
        <Tv size={20} aria-hidden="true" />
      ) : (
        <Film size={20} aria-hidden="true" />
      )}
    </div>
  );
}

export default function Watchlist({
  watchlist = [],
  watchedHistory = [],
  activeMediaType,
  mediaType = 'movie',
  onRemoveFromWatchlist,
  onUpdateProgress,
  onUpdateWatchlistShow,
  onLogWatched,
  onAddToHistory,
  onDeleteHistory,
  onRemoveFromHistory,
  onNavigateToFeed,
}) {
  const effectiveMediaType = activeMediaType || mediaType || 'movie';
  const [activeTab, setActiveTab] = useState('towatch'); // 'towatch' | 'watched'
  const [loggingShow, setLoggingShow] = useState(null);

  // Rating & review form states
  const [userRating, setUserRating] = useState(5);
  const [userReview, setUserReview] = useState('');
  const [watchDate, setWatchDate] = useState(getLocalTodayStr);
  const [logScope, setLogScope] = useState('full'); // 'full' | 'season'

  const closeBtnRef = useRef(null);

  const handleCloseLogModal = () => {
    setLoggingShow(null);
  };

  useModalBehavior({
    isOpen: Boolean(loggingShow),
    onClose: handleCloseLogModal,
    initialFocusRef: closeBtnRef,
  });

  const currentWatchlist = useMemo(
    () => (watchlist || []).filter((item) => matchesMediaType(item, effectiveMediaType)),
    [watchlist, effectiveMediaType]
  );

  const currentHistory = useMemo(
    () => (watchedHistory || []).filter((item) => matchesMediaType(item, effectiveMediaType)),
    [watchedHistory, effectiveMediaType]
  );

  const hasProgressHandler = Boolean(onUpdateProgress || onUpdateWatchlistShow);
  const handleRemoveHistory = onDeleteHistory || onRemoveFromHistory;

  const dispatchProgressPatch = (show, patch) => {
    if (onUpdateProgress) {
      if (onUpdateProgress.length === 1) {
        onUpdateProgress({ id: show.id, ...patch });
      } else {
        onUpdateProgress(show.id, patch);
      }
      return;
    }
    if (onUpdateWatchlistShow) {
      onUpdateWatchlistShow({
        ...show,
        currentSeason: patch.currentSeason,
        currentEpisode: patch.currentEpisode,
      });
    }
  };

  const handleStepSeason = (show, delta) => {
    const curSeason = show.currentSeason || 1;
    const nextSeason = Math.max(1, curSeason + delta);
    if (nextSeason === curSeason) return;
    dispatchProgressPatch(show, {
      seasonDelta: delta,
      currentSeason: nextSeason,
      currentEpisode: 1,
    });
  };

  const handleStepEpisode = (show, delta) => {
    const curSeason = show.currentSeason || 1;
    const curEpisode = show.currentEpisode || 1;
    const nextEpisode = Math.max(1, curEpisode + delta);
    if (nextEpisode === curEpisode) return;
    dispatchProgressPatch(show, {
      episodeDelta: delta,
      currentSeason: curSeason,
      currentEpisode: nextEpisode,
    });
  };

  const handleOpenLogModal = (show) => {
    setUserRating(5);
    setUserReview('');
    setWatchDate(getLocalTodayStr());
    setLogScope(show.type === 'tv' ? 'season' : 'full');
    setLoggingShow(show);
  };

  const handleSubmitLog = (e) => {
    e.preventDefault();
    if (!loggingShow) return;

    const isTv = loggingShow.type === 'tv';
    const shouldRemove = !isTv || logScope === 'full';
    const logEntry = createHistoryEntry(loggingShow, {
      rating: userRating,
      review: userReview,
      date: watchDate,
      scope: logScope,
    });

    if (onLogWatched) {
      onLogWatched(logEntry, { removeFromWatchlist: shouldRemove });
    } else if (onAddToHistory) {
      onAddToHistory(logEntry);
      if (shouldRemove && onRemoveFromWatchlist) {
        onRemoveFromWatchlist(loggingShow.id);
      }
    }

    handleCloseLogModal();
  };

  const handleStarKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(5, userRating + 1);
      setUserRating(next);
      document.getElementById(`star-btn-${next}`)?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const prev = Math.max(1, userRating - 1);
      setUserRating(prev);
      document.getElementById(`star-btn-${prev}`)?.focus();
    }
  };

  return (
    <div className="watchlist-container">
      {/* Sub-tabs */}
      <div className="subtabs" role="tablist" aria-label="Watchlist views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'towatch'}
          className={`subtab ${activeTab === 'towatch' ? 'active' : ''}`}
          id="btn-tab-towatch"
          onClick={() => setActiveTab('towatch')}
        >
          <Bookmark size={15} />
          To Watch ({currentWatchlist.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'watched'}
          className={`subtab ${activeTab === 'watched' ? 'active' : ''}`}
          id="btn-tab-watched"
          onClick={() => setActiveTab('watched')}
        >
          <CheckCircle2 size={15} />
          Watched History ({currentHistory.length})
        </button>
      </div>

      {activeTab === 'towatch' ? (
        currentWatchlist.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              {effectiveMediaType === 'tv' ? <Tv size={20} /> : <Film size={20} />}
            </div>
            <h3>
              {effectiveMediaType === 'tv'
                ? 'TV Watchlist is Empty'
                : 'Movie Watchlist is Empty'}
            </h3>
            <p>
              Save titles from Recommendations or Discover to build your personal watch queue.
            </p>
            {onNavigateToFeed && (
              <div className="empty-state-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onNavigateToFeed}
                >
                  Browse Recommendations
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="shows-grid">
            {currentWatchlist.map((show) => {
              const curSeason = show.currentSeason || 1;
              const curEpisode = show.currentEpisode || 1;
              const isTv = (show.type || 'movie') === 'tv';

              return (
                <article
                  className="show-card"
                  key={show.id}
                  id={`watchlist-item-${show.id}`}
                >
                  <div className="card-header-lockup">
                    <WatchlistPosterThumb show={show} />
                    <div className="card-meta-col">
                      <div className="card-meta-top">
                        <div className="card-meta-badges">
                          {show.platform && (
                            <span className="tag-platform">{show.platform}</span>
                          )}
                          <span className="tag-type">{isTv ? 'Series' : 'Movie'}</span>
                        </div>
                        <span className="compact-score-badge">
                          <Star
                            size={11}
                            fill="currentColor"
                            style={{
                              display: 'inline',
                              verticalAlign: '-1px',
                              marginRight: '0.2rem',
                            }}
                          />
                          {formatSieveScore(show)}
                        </span>
                      </div>

                      <h3 className="card-title">{show.title}</h3>

                      <div className="card-submeta">
                        {show.year && <span>{show.year}</span>}
                        {show.language && (
                          <span className="tag-language">{show.language}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="card-body">
                    {show.overview && <p className="card-overview">{show.overview}</p>}

                    {isTv && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.4rem',
                        }}
                      >
                        <div className="stepper-group">
                          <span className="stepper-label">
                            Season <span className="stepper-value">S{curSeason}</span>
                            {show.totalSeasons ? (
                              <span className="muted">of {show.totalSeasons}</span>
                            ) : null}
                          </span>
                          {hasProgressHandler && (
                            <div className="stepper-controls">
                              <button
                                type="button"
                                className="stepper-btn"
                                disabled={curSeason <= 1}
                                onClick={() => handleStepSeason(show, -1)}
                                title="Previous season"
                                aria-label={`Previous season for ${show.title}`}
                              >
                                <Minus size={12} />
                              </button>
                              <button
                                type="button"
                                className="stepper-btn"
                                onClick={() => handleStepSeason(show, 1)}
                                title="Next season"
                                aria-label={`Next season for ${show.title}`}
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="stepper-group">
                          <span className="stepper-label">
                            Episode <span className="stepper-value">E{curEpisode}</span>
                          </span>
                          {hasProgressHandler && (
                            <div className="stepper-controls">
                              <button
                                type="button"
                                className="stepper-btn"
                                disabled={curEpisode <= 1}
                                onClick={() => handleStepEpisode(show, -1)}
                                title="Previous episode"
                                aria-label={`Previous episode for ${show.title}`}
                              >
                                <Minus size={12} />
                              </button>
                              <button
                                type="button"
                                className="stepper-btn"
                                onClick={() => handleStepEpisode(show, 1)}
                                title="Next episode"
                                aria-label={`Next episode for ${show.title}`}
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        gap: '0.5rem',
                        marginTop: 'auto',
                        paddingTop: '0.25rem',
                      }}
                    >
                      <button
                        type="button"
                        id={`btn-mark-watched-${show.id}`}
                        className="btn btn-primary"
                        onClick={() => handleOpenLogModal(show)}
                        style={{ flex: 1 }}
                      >
                        <CheckCircle2 size={15} />
                        Mark Watched
                      </button>
                      <button
                        type="button"
                        id={`btn-remove-watch-${show.id}`}
                        className="btn-icon"
                        onClick={() => onRemoveFromWatchlist?.(show.id)}
                        title="Remove from watchlist"
                        aria-label={`Remove ${show.title} from watchlist`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : currentHistory.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            {effectiveMediaType === 'tv' ? <Tv size={20} /> : <Film size={20} />}
          </div>
          <h3>
            {effectiveMediaType === 'tv'
              ? 'No TV Watched History Yet'
              : 'No Movie Watched History Yet'}
          </h3>
          <p>
            Mark titles watched from your queue to record your ratings and personal notes.
          </p>
        </div>
      ) : (
        <div className="history-list">
          {currentHistory.map((entry) => (
            <div
              className="history-item"
              key={entry.logId}
              id={`history-item-${entry.id}`}
            >
              <WatchlistPosterThumb show={entry} />

              <div className="history-item-body">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <h4 className="history-item-title">{entry.title}</h4>
                    {entry.loggedScope && (
                      <span className="tag-type">{entry.loggedScope}</span>
                    )}
                  </div>

                  <div
                    style={{
                      display: 'inline-flex',
                      gap: '0.2rem',
                      color: 'var(--rating-gold)',
                    }}
                    aria-label={`Rated ${entry.loggedRating} out of 5 stars`}
                  >
                    {[1, 2, 3, 4, 5].map((starIdx) => (
                      <Star
                        key={starIdx}
                        size={14}
                        fill={starIdx <= entry.loggedRating ? 'currentColor' : 'none'}
                      />
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '0.6rem',
                    fontSize: '0.75rem',
                    color: 'var(--text-muted)',
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                    }}
                  >
                    <Calendar size={12} />
                    Watched {entry.loggedDate}
                  </span>
                  {entry.language && (
                    <span className="tag-language">{entry.language}</span>
                  )}
                  {entry.platform && (
                    <span className="tag-platform">{entry.platform}</span>
                  )}
                </div>

                {entry.loggedReview && (
                  <div className="history-review-note">
                    <span>{entry.loggedReview}</span>
                  </div>
                )}
              </div>

              {handleRemoveHistory && (
                <button
                  type="button"
                  id={`btn-remove-history-${entry.id}`}
                  className="btn-icon"
                  onClick={() => handleRemoveHistory(entry.logId)}
                  title="Remove from history"
                  aria-label={`Delete ${entry.title} log entry`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* RATING & LOG MODAL */}
      {loggingShow && (
        <div
          className="modal-overlay"
          id="log-modal-overlay"
          onClick={handleCloseLogModal}
        >
          <div
            className="modal-content modal-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="log-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="log-modal-title">Log Watched Title</h3>
              <button
                ref={closeBtnRef}
                type="button"
                className="modal-close-btn"
                onClick={handleCloseLogModal}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitLog} className="modal-body">
              <div style={{ marginBottom: '1.15rem', textAlign: 'center' }}>
                <h4
                  className="font-editorial"
                  style={{
                    fontSize: '1.25rem',
                    color: 'var(--text-primary)',
                    marginBottom: '0.2rem',
                  }}
                >
                  {loggingShow.title}
                </h4>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {[loggingShow.year, loggingShow.language, loggingShow.platform]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>

              {loggingShow.type === 'tv' && (
                <div className="form-group" style={{ marginBottom: '1.15rem' }}>
                  <span className="form-label">Log Scope</span>
                  <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.15rem' }}>
                    <button
                      type="button"
                      className={`pill ${logScope === 'season' ? 'active' : ''}`}
                      onClick={() => setLogScope('season')}
                      style={{ flex: 1 }}
                    >
                      Season {loggingShow.currentSeason || 1}
                    </button>
                    <button
                      type="button"
                      className={`pill ${logScope === 'full' ? 'active' : ''}`}
                      onClick={() => setLogScope('full')}
                      style={{ flex: 1 }}
                    >
                      Full Series
                    </button>
                  </div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    {logScope === 'season'
                      ? 'Logs this season and keeps the series in your active watchlist.'
                      : 'Logs the complete series and removes it from your watchlist.'}
                  </span>
                </div>
              )}

              <div className="form-group" style={{ marginBottom: '1.15rem' }}>
                <span className="form-label">Your Rating</span>
                <div
                  className="star-rating-picker"
                  role="radiogroup"
                  aria-label="Your rating from 1 to 5 stars"
                >
                  {[1, 2, 3, 4, 5].map((starVal) => {
                    const isChecked = userRating === starVal;
                    return (
                      <button
                        key={starVal}
                        type="button"
                        id={`star-btn-${starVal}`}
                        className="star-rating-btn"
                        role="radio"
                        aria-checked={isChecked}
                        aria-label={`${starVal} ${starVal === 1 ? 'star' : 'stars'}`}
                        tabIndex={isChecked ? 0 : -1}
                        onClick={() => setUserRating(starVal)}
                        onKeyDown={handleStarKeyDown}
                      >
                        <Star
                          size={30}
                          fill={starVal <= userRating ? 'currentColor' : 'none'}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '1.15rem' }}>
                <label className="form-label" htmlFor="log-watch-date">
                  Watch Date
                </label>
                <input
                  type="date"
                  id="log-watch-date"
                  className="form-input"
                  value={watchDate}
                  onChange={(e) => setWatchDate(e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '1.35rem' }}>
                <label className="form-label" htmlFor="log-review-notes">
                  Review Notes (Optional)
                </label>
                <textarea
                  id="log-review-notes"
                  className="form-input"
                  rows="3"
                  placeholder="Screenwriting, performances, pacing, standout moments…"
                  value={userReview}
                  onChange={(e) => setUserReview(e.target.value)}
                  style={{ resize: 'vertical' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '0.65rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleCloseLogModal}
                  style={{ flex: 1 }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  id="btn-submit-log"
                  className="btn btn-primary"
                  style={{ flex: 1.4 }}
                >
                  Save Log Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
