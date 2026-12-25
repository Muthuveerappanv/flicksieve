import React, { useState, useRef, useEffect } from 'react';
import {
  Film,
  Tv,
  Pencil,
  RefreshCw,
  Trash2,
  BarChart3,
  ChevronDown,
  Bookmark,
  CheckCircle2,
  MonitorPlay,
  ExternalLink,
  Star,
} from 'lucide-react';
import {
  calculateSieveScore,
  isUnrated,
  formatSieveScore,
  isShowSievedOut,
  getPosterGradientClass,
} from '../domain/sieve.js';
import { openExternalUrl } from '../services/storageAdapter.js';

const hasMetric = (v) =>
  (typeof v === 'number' && !Number.isNaN(v)) ||
  (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)));

function ShowCard({
  show,
  minSieveScore = 3.0,
  includeUnrated = true,
  reviewers = [],
  isWatchlisted,
  isInWatchlist,
  watchedEntry = null,
  onToggleWatchlist,
  onEditShow,
  onLogWatched,
  onDeleteShow,
  onRefreshRatings,
  onRefreshShowRatings,
}) {
  const [showYoutubeMenu, setShowYoutubeMenu] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showSeasons, setShowSeasons] = useState(false);
  const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);
  const [failedPosterUrl, setFailedPosterUrl] = useState(null);

  const menuRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Only attach document listeners while the YouTube reviews menu is open
  useEffect(() => {
    if (!showYoutubeMenu) return undefined;

    function handleClickOutside(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setShowYoutubeMenu(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setShowYoutubeMenu(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showYoutubeMenu]);

  const {
    title = '',
    type = 'movie',
    language = '',
    year,
    genres = [],
    overview = '',
    ratings = {},
    platform = '',
    youtubeTrailer = '',
    posterUrl = '',
    imdbId = '',
    letterboxdSlug = '',
    rottenTomatoesUrl = '',
    totalSeasons,
    yearSpan,
    seasons = [],
  } = show || {};

  const watchlisted = Boolean(isWatchlisted ?? isInWatchlist);
  const isWatched = Boolean(watchedEntry);
  const refreshHandler = onRefreshRatings || onRefreshShowRatings;

  // Derived image error state automatically resets whenever posterUrl changes
  const imgError = Boolean(posterUrl) && failedPosterUrl === posterUrl;
  const hasValidPoster = Boolean(posterUrl) && !imgError;

  const unrated = isUnrated(show);
  const rawScore = calculateSieveScore(show);
  const formattedScore = formatSieveScore(show);
  const sievedOut = isShowSievedOut(show, { minSieveScore, includeUnrated });
  const sievePct = unrated ? 0 : Math.min(100, Math.max(0, (rawScore / 5) * 100));

  const posterGradientClass = getPosterGradientClass(language);
  const showLanguage = String(language || '').toLowerCase().trim();
  const isNative = showLanguage === 'tamil';

  const matchingReviewers = Array.isArray(reviewers)
    ? reviewers.filter((rev) => {
        const revLangs = (rev.languages || []).map((l) => String(l).toLowerCase());
        return revLangs.includes(showLanguage);
      })
    : [];

  const handleYoutubeReviewSearch = (reviewer) => {
    const suffix = `${title} ${type === 'tv' ? 'series ' : ''}review`.trim();
    if (
      reviewer &&
      typeof reviewer === 'object' &&
      typeof reviewer.urlPattern === 'string' &&
      reviewer.urlPattern.includes('{title}')
    ) {
      openExternalUrl(
        reviewer.urlPattern.replace('{title}', encodeURIComponent(suffix))
      );
    } else {
      const reviewerName =
        typeof reviewer === 'string' ? reviewer : reviewer?.name || 'movie review';
      const query = encodeURIComponent(`${reviewerName} ${suffix}`.trim());
      openExternalUrl(`https://www.youtube.com/results?search_query=${query}`);
    }
    setShowYoutubeMenu(false);
  };

  const handleRefresh = async (e) => {
    e.stopPropagation();
    if (!refreshHandler || isRefreshing) return;
    setFailedPosterUrl(null);
    setIsRefreshing(true);
    try {
      if (onRefreshRatings) {
        await onRefreshRatings(show);
      } else if (onRefreshShowRatings) {
        await onRefreshShowRatings(show.id);
      }
    } finally {
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  // External score ledger metrics & URLs
  const hasImdb = hasMetric(ratings?.imdb);
  const imdbUrl = imdbId
    ? `https://www.imdb.com/title/${imdbId}`
    : `https://www.imdb.com/find?q=${encodeURIComponent(title)}`;

  const hasRtCritics = hasMetric(ratings?.rottenTomatoes);
  const hasRtAudience = hasMetric(ratings?.rottenTomatoesAudience);
  const hasRt = hasRtCritics || hasRtAudience;
  const rtPrimaryVal = hasRtCritics
    ? Number(ratings.rottenTomatoes)
    : hasRtAudience
      ? Number(ratings.rottenTomatoesAudience)
      : 60;
  const rtUrl =
    rottenTomatoesUrl ||
    `https://www.rottentomatoes.com/search?search=${encodeURIComponent(title)}`;

  let rtDisplay = '—';
  let rtTooltip = 'Search on Rotten Tomatoes';
  if (hasRtCritics && hasRtAudience) {
    rtDisplay = `${ratings.rottenTomatoes}% · ${ratings.rottenTomatoesAudience}%`;
    rtTooltip = `Rotten Tomatoes — Critics: ${ratings.rottenTomatoes}%, Audience: ${ratings.rottenTomatoesAudience}%`;
  } else if (hasRtCritics) {
    rtDisplay = `${ratings.rottenTomatoes}%`;
    rtTooltip = `Rotten Tomatoes — Tomatometer (Critics): ${ratings.rottenTomatoes}%`;
  } else if (hasRtAudience) {
    rtDisplay = `${ratings.rottenTomatoesAudience}%`;
    rtTooltip = `Rotten Tomatoes — Popcornmeter (Audience): ${ratings.rottenTomatoesAudience}%`;
  }

  const hasLb = hasMetric(ratings?.letterboxd);
  const lbUrl = letterboxdSlug
    ? `https://letterboxd.com/film/${letterboxdSlug}`
    : `https://letterboxd.com/search/${encodeURIComponent(title)}`;

  const trailerUrl =
    youtubeTrailer ||
    (title
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(
          `${title} ${year || ''} official trailer`.trim()
        )}`
      : '');

  const overviewText = overview || 'No overview available.';
  const isLongOverview = Boolean(overview && overview.length > 110);
  const visibleGenres = Array.isArray(genres) ? genres.slice(0, 3) : [];
  const hasSeasons = Array.isArray(seasons) && seasons.length > 0;
  const seasonCount = totalSeasons || (hasSeasons ? seasons.length : 0);

  return (
    <article
      className={`show-card${sievedOut ? ' is-sieved-out' : ''}${isWatched ? ' is-watched' : ''}`}
      id={`show-card-${show.id}`}
    >
      {/* Editorial 2:3 Poster Lockup */}
      <div className="card-header-lockup">
        {hasValidPoster && (
          <div
            className="card-poster-ambient"
            style={{ backgroundImage: `url(${JSON.stringify(posterUrl)})` }}
            aria-hidden="true"
          />
        )}

        <div
          className={`card-poster-thumb${!hasValidPoster ? ` ${posterGradientClass}` : ''}`}
        >
          {hasValidPoster ? (
            <img
              src={posterUrl}
              alt={title}
              loading="lazy"
              onError={() => setFailedPosterUrl(posterUrl)}
            />
          ) : (
            <div
              className={`card-poster-monogram ${posterGradientClass}`}
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              aria-hidden="true"
            >
              {type === 'tv' ? (
                <Tv size={22} strokeWidth={1.6} />
              ) : (
                <Film size={22} strokeWidth={1.6} />
              )}
            </div>
          )}
        </div>

        <div className="card-meta-col">
          <div className="card-meta-top">
            <div className="card-meta-badges">
              {platform && <span className="tag-platform">{platform}</span>}
              <span className="tag-type">
                {type === 'tv' ? <Tv size={11} /> : <Film size={11} />}
                {type === 'tv' ? 'Series' : 'Movie'}
              </span>
              {isWatched && (
                <span className="watched-chip">
                  <span>✓ Watched</span>
                  {watchedEntry?.loggedRating != null && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.14rem',
                      }}
                    >
                      · <Star size={9} fill="currentColor" aria-hidden="true" />
                      {watchedEntry.loggedRating}
                    </span>
                  )}
                </span>
              )}
              {sievedOut && <span className="sieved-out-chip">Sieved Out</span>}
            </div>
          </div>

          <h3 className="card-title" title={title}>
            {title}
          </h3>

          <div className="card-submeta">
            {(yearSpan || year) && (
              <span className="tabular-nums">{yearSpan || year}</span>
            )}
            {type === 'tv' && seasonCount > 0 && (
              <span className="tabular-nums">
                · {seasonCount === 1 ? '1 Season' : `${seasonCount} Seasons`}
              </span>
            )}
            {language && (
              <span className={`lang-badge${isNative ? ' lang-native-badge' : ''}`}>
                {isNative ? `${language} · Native` : language}
              </span>
            )}
          </div>
        </div>

        <div
          className={`sieve-verdict-seal${unrated ? ' is-unrated' : ''}${sievedOut ? ' is-sieved-out' : ''}`}
          title={
            unrated
              ? 'Sieve Score: Unrated'
              : `Sieve Score: ${formattedScore} / 5`
          }
        >
          <span className="sieve-verdict-label">Sieve</span>
          <span className="sieve-verdict-num">
            {unrated ? (
              '—'
            ) : (
              <>
                {formattedScore}
                <span className="sieve-verdict-max">/5</span>
              </>
            )}
          </span>
          <div className="sieve-verdict-bar" aria-hidden="true">
            <div
              className="sieve-verdict-bar-fill"
              style={{ '--sieve-pct': `${sievePct}%` }}
            />
          </div>
        </div>

        <div
          className="card-quick-actions"
          style={{ position: 'absolute', right: '0.9rem', bottom: '0.6rem' }}
        >
          {onEditShow && (
            <button
              type="button"
              className="card-action-icon-btn card-edit-btn"
              onClick={(e) => {
                e.stopPropagation();
                onEditShow(show);
              }}
              title="Edit title"
              aria-label="Edit title"
            >
              <Pencil size={14} />
            </button>
          )}
          {refreshHandler && (
            <button
              type="button"
              className={`card-action-icon-btn card-refresh-btn${isRefreshing ? ' spinning' : ''}`}
              onClick={handleRefresh}
              disabled={isRefreshing}
              title="Refresh ratings"
              aria-label="Refresh ratings"
            >
              <RefreshCw size={14} />
            </button>
          )}
          {onDeleteShow && (
            <button
              type="button"
              className="card-action-icon-btn card-delete-btn is-danger"
              style={{ marginLeft: '0.2rem' }}
              onClick={(e) => {
                e.stopPropagation();
                onDeleteShow(show.id, show);
              }}
              title="Delete title"
              aria-label="Delete title"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Card Body */}
      <div className="card-body">
        <p
          className={`card-overview${isOverviewExpanded ? ' expanded' : ''}`}
          onClick={
            isLongOverview
              ? () => setIsOverviewExpanded((prev) => !prev)
              : undefined
          }
          style={isLongOverview ? { cursor: 'pointer' } : undefined}
        >
          {overviewText}
        </p>
        {isLongOverview && (
          <button
            type="button"
            className="card-overview-toggle"
            aria-expanded={isOverviewExpanded}
            onClick={() => setIsOverviewExpanded((prev) => !prev)}
          >
            {isOverviewExpanded ? 'Show less' : 'Read more'}
          </button>
        )}

        {visibleGenres.length > 0 && (
          <div className="card-genres">
            {visibleGenres.map((genre) => (
              <span key={genre} className="genre-tag">
                {genre}
              </span>
            ))}
          </div>
        )}

        {/* 3-Column Hairline Score Ledger */}
        <section className="score-ledger" aria-label="External ratings">
          <button
            type="button"
            className={`score-cell${hasImdb ? '' : ' is-empty'}`}
            onClick={() => openExternalUrl(imdbUrl)}
            title={
              hasImdb
                ? `IMDb: ${ratings.imdb}/10 — Open on IMDb`
                : 'Search on IMDb'
            }
          >
            <span className="score-source">
              <span className="source-tag-imdb">IMDb</span>
            </span>
            <span className="score-value">
              {hasImdb ? (
                <>
                  {ratings.imdb}
                  <span className="score-unit">/10</span>
                </>
              ) : (
                '—'
              )}
            </span>
          </button>

          <button
            type="button"
            className={`score-cell${hasRt ? '' : ' is-empty'}`}
            onClick={() => openExternalUrl(rtUrl)}
            title={rtTooltip}
          >
            <span className="score-source">
              <span
                className={rtPrimaryVal >= 60 ? 'rt-dot-fresh' : 'rt-dot-rotten'}
                style={!hasRt ? { opacity: 0.35 } : undefined}
                aria-hidden="true"
              />
              <span>RT</span>
            </span>
            <span className="score-value">{rtDisplay}</span>
          </button>

          <button
            type="button"
            className={`score-cell${hasLb ? '' : ' is-empty'}`}
            onClick={() => openExternalUrl(lbUrl)}
            title={
              hasLb
                ? `Letterboxd: ${ratings.letterboxd}/5 — Open on Letterboxd`
                : 'Search on Letterboxd'
            }
          >
            <span className="score-source">
              <span className="lboxd-dots" aria-hidden="true" />
              <span>Lboxd</span>
            </span>
            <span className="score-value">
              {hasLb ? (
                <>
                  {ratings.letterboxd}
                  <span className="score-unit">/5</span>
                </>
              ) : (
                '—'
              )}
            </span>
          </button>
        </section>

        {/* TV Season Ratings Drawer */}
        {hasSeasons && (
          <div className="seasons-breakdown-container">
            <button
              type="button"
              className="seasons-toggle-btn"
              aria-expanded={showSeasons}
              onClick={() => setShowSeasons((prev) => !prev)}
              title="View Rotten Tomatoes season-by-season ratings"
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.38rem',
                }}
              >
                <BarChart3 size={13} />
                <span>Season Ratings ({seasons.length})</span>
              </span>
              <ChevronDown size={14} className="seasons-toggle-chevron" />
            </button>
            <div
              className={`seasons-drawer-wrap${showSeasons ? ' open' : ''}`}
              aria-hidden={!showSeasons}
            >
              <div className="seasons-drawer-inner">
                <div className="seasons-drawer">
                  {seasons.map((s, idx) => (
                    <div key={s.season ?? idx} className="season-row">
                      <span className="season-label">
                        {s.season || `Season ${idx + 1}`}
                      </span>
                      <div className="season-scores">
                        {s.criticScore !== null &&
                          s.criticScore !== undefined && (
                            <span
                              className="season-score critic"
                              title="Tomatometer (Critics)"
                            >
                              <span
                                className={
                                  Number(s.criticScore) >= 60
                                    ? 'rt-dot-fresh'
                                    : 'rt-dot-rotten'
                                }
                                aria-hidden="true"
                              />
                              Crit {s.criticScore}%
                            </span>
                          )}
                        {s.audienceScore !== null &&
                          s.audienceScore !== undefined && (
                            <span
                              className="season-score audience"
                              title="Popcornmeter (Audience)"
                            >
                              Aud {s.audienceScore}%
                            </span>
                          )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Card Footer Actions */}
        <div className="card-actions">
          <button
            type="button"
            id={`btn-watch-${show.id}`}
            className={`btn btn-secondary btn-watch${watchlisted ? ' in-watchlist' : ''}`}
            onClick={() => onToggleWatchlist?.(show)}
          >
            <Bookmark size={15} fill={watchlisted ? 'currentColor' : 'none'} />
            {watchlisted ? 'Watchlisted' : 'Watchlist'}
          </button>

          <button
            type="button"
            id={`btn-log-watched-${show.id}`}
            className="btn-icon"
            title="Log as watched"
            aria-label="Log as watched"
            aria-pressed={isWatched}
            onClick={() => onLogWatched?.(show)}
            style={
              isWatched
                ? {
                    backgroundColor: 'var(--success-soft)',
                    borderColor: 'var(--success-border)',
                    color: '#6ee7b7',
                  }
                : undefined
            }
          >
            <CheckCircle2 size={15} />
          </button>

          <div className="youtube-menu-container" ref={menuRef}>
            <button
              type="button"
              id={`btn-review-${show.id}`}
              className="btn btn-secondary"
              aria-expanded={showYoutubeMenu}
              aria-haspopup="menu"
              onClick={() => setShowYoutubeMenu((prev) => !prev)}
              title="YouTube Reviews"
            >
              <MonitorPlay size={15} style={{ color: 'var(--error)' }} />
              Reviews
              <ChevronDown size={12} />
            </button>
            {showYoutubeMenu && (
              <div className="youtube-menu" role="menu">
                {matchingReviewers.length === 0 ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="youtube-menu-item"
                    onClick={() => handleYoutubeReviewSearch('movie review')}
                  >
                    Generic Review Search
                  </button>
                ) : (
                  matchingReviewers.map((rev) => (
                    <button
                      type="button"
                      role="menuitem"
                      key={rev.id}
                      className="youtube-menu-item"
                      onClick={() => handleYoutubeReviewSearch(rev)}
                    >
                      Search {rev.name}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {trailerUrl && (
            <button
              type="button"
              id={`btn-trailer-${show.id}`}
              className="btn-icon"
              title="Watch Trailer / Search"
              aria-label="Watch trailer"
              onClick={() => openExternalUrl(trailerUrl)}
            >
              <ExternalLink size={15} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export default React.memo(ShowCard);
