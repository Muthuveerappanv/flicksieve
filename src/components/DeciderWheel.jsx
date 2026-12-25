import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Play, RotateCw, Shuffle, Sparkles, Star } from 'lucide-react';
import {
  formatSieveScore,
  matchesMediaType,
  showIdentityKey,
} from '../domain/sieve.js';
import { openExternalUrl } from '../services/storageAdapter.js';

const CANVAS_SIZE = 308;
const BASE_FRAME_MS = 16.667;
const MAX_DT_MS = 50;
const FRICTION_PER_FRAME = 0.985;

function toKeySet(collection) {
  if (!collection) return null;
  if (collection instanceof Set) return collection;
  if (Array.isArray(collection)) return new Set(collection);
  return null;
}

function isShowWatched(show, watchedSet) {
  if (!show || !watchedSet || watchedSet.size === 0) return false;
  if (show.id != null && show.id !== '' && watchedSet.has(String(show.id))) {
    return true;
  }
  const key = showIdentityKey(show);
  return Boolean(key) && watchedSet.has(key);
}

function formatFilterChip(filter) {
  if (typeof filter === 'string') return filter;
  if (filter && typeof filter === 'object') {
    return (
      filter.label ||
      filter.text ||
      (filter.name && filter.value ? `${filter.name}: ${filter.value}` : filter.value) ||
      ''
    );
  }
  return '';
}

function readWheelThemeTokens() {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return {
      bgPrimary: '#090a0f',
      bgSecondary: '#11131c',
      bgTertiary: '#181b27',
      bgElevated: '#202434',
      borderColor: '#25283a',
      borderStrong: '#383d56',
      textPrimary: '#f2f3f8',
      textMuted: '#858aa3',
      accentPrimary: '#8b5cf6',
      accentPrimaryRgb: '139, 92, 246',
      accentSecondaryRgb: '217, 70, 239',
      ratingGold: '#f59e0b',
      ratingGoldRgb: '245, 158, 11',
      fontSans: 'Inter, -apple-system, sans-serif',
    };
  }

  const styles = getComputedStyle(document.documentElement);
  const read = (prop, fallback) => styles.getPropertyValue(prop).trim() || fallback;

  return {
    bgPrimary: read('--bg-primary', '#090a0f'),
    bgSecondary: read('--bg-secondary', '#11131c'),
    bgTertiary: read('--bg-tertiary', '#181b27'),
    bgElevated: read('--bg-elevated', '#202434'),
    borderColor: read('--border-color', '#25283a'),
    borderStrong: read('--border-strong', '#383d56'),
    textPrimary: read('--text-primary', '#f2f3f8'),
    textMuted: read('--text-muted', '#858aa3'),
    accentPrimary: read('--accent-primary', '#8b5cf6'),
    accentPrimaryRgb: read('--accent-primary-rgb', '139, 92, 246'),
    accentSecondaryRgb: read('--accent-secondary-rgb', '217, 70, 239'),
    ratingGold: read('--rating-gold', '#f59e0b'),
    ratingGoldRgb: read('--rating-gold-rgb', '245, 158, 11'),
    fontSans: read('--font-sans', 'Inter, -apple-system, sans-serif'),
  };
}

export default function DeciderWheel({
  shows,
  matchingShows,
  watchlist = [],
  watchedKeys,
  activeFilters = [],
  onResetFilters,
  watchlistKeys,
  watchlistIds,
  onToggleWatchlist,
  activeMediaType,
  mediaType,
}) {
  const canvasRef = useRef(null);
  const [poolMode, setPoolMode] = useState('filter'); // 'filter' | 'watchlist'
  const [isSpinning, setIsSpinning] = useState(false);
  const [selectedShow, setSelectedShow] = useState(null);
  const [shuffleSeed, setShuffleSeed] = useState(0);

  const effectiveMediaType = activeMediaType || mediaType || null;

  const watchedSet = useMemo(() => toKeySet(watchedKeys), [watchedKeys]);
  const wlKeySet = useMemo(() => toKeySet(watchlistKeys), [watchlistKeys]);
  const wlIdSet = useMemo(() => toKeySet(watchlistIds), [watchlistIds]);

  const { filterPool, filterExcludedWatched } = useMemo(() => {
    const rawFilterShows = shows !== undefined ? shows : matchingShows || [];
    const safe = Array.isArray(rawFilterShows) ? rawFilterShows : [];
    if (!watchedSet || watchedSet.size === 0) {
      return { filterPool: safe, filterExcludedWatched: 0 };
    }
    const unwatched = safe.filter((s) => !isShowWatched(s, watchedSet));
    return {
      filterPool: unwatched,
      filterExcludedWatched: safe.length - unwatched.length,
    };
  }, [shows, matchingShows, watchedSet]);

  const { watchlistPool, watchlistExcludedWatched } = useMemo(() => {
    const safe = Array.isArray(watchlist) ? watchlist : [];
    const scoped = effectiveMediaType
      ? safe.filter((s) => matchesMediaType(s, effectiveMediaType))
      : safe;
    if (!watchedSet || watchedSet.size === 0) {
      return { watchlistPool: scoped, watchlistExcludedWatched: 0 };
    }
    const unwatched = scoped.filter((s) => !isShowWatched(s, watchedSet));
    return {
      watchlistPool: unwatched,
      watchlistExcludedWatched: scoped.length - unwatched.length,
    };
  }, [watchlist, effectiveMediaType, watchedSet]);

  const activePool = poolMode === 'watchlist' ? watchlistPool : filterPool;
  const excludedWatchedCount =
    poolMode === 'watchlist' ? watchlistExcludedWatched : filterExcludedWatched;

  // Choose up to 8 shows to show on the wheel for legibility
  const wheelShows = useMemo(() => {
    if (activePool.length === 0) return [];
    if (activePool.length <= 8) return activePool;

    const shuffled = [...activePool];
    let seed = shuffleSeed + 1;
    const nextRand = () => {
      const x = Math.sin(seed++) * 10000;
      return x - Math.floor(x);
    };

    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      const tmp = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = tmp;
    }

    return shuffled.slice(0, 8);
  }, [activePool, shuffleSeed]);

  // Reset selected show when active pool or shuffle subset changes
  const [prevCandidates, setPrevCandidates] = useState(wheelShows);
  if (prevCandidates !== wheelShows) {
    setPrevCandidates(wheelShows);
    setSelectedShow(null);
    if (isSpinning) {
      setIsSpinning(false);
    }
  }

  const numSlices = wheelShows.length;

  // Animation refs (never read/mutated during render)
  const animationRef = useRef(null);
  const lastFrameTimeRef = useRef(null);
  const rotationAngle = useRef(0);
  const angularVelocity = useRef(0);
  const spinShowsRef = useRef([]);

  const drawWheel = useCallback(
    (currentAngle = 0) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr =
        typeof window !== 'undefined' && window.devicePixelRatio
          ? Math.min(window.devicePixelRatio, 2)
          : 1;
      const targetPixelSize = Math.round(CANVAS_SIZE * dpr);
      if (canvas.width !== targetPixelSize || canvas.height !== targetPixelSize) {
        canvas.width = targetPixelSize;
        canvas.height = targetPixelSize;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const width = CANVAS_SIZE;
      const height = CANVAS_SIZE;
      const centerX = width / 2;
      const centerY = height / 2;
      const radius = Math.min(centerX, centerY) - 8;

      const tokens = readWheelThemeTokens();

      ctx.clearRect(0, 0, width, height);

      // Base screening-room disc
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, 2 * Math.PI);
      ctx.fillStyle = tokens.bgSecondary;
      ctx.fill();

      if (numSlices === 0) {
        ctx.strokeStyle = tokens.borderColor;
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.fillStyle = tokens.textMuted;
        ctx.font = `500 13px ${tokens.fontSans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          poolMode === 'watchlist' ? 'Watchlist pool is empty' : 'No titles match filters',
          centerX,
          centerY
        );
        ctx.restore();
        return;
      }

      const arcAngle = (2 * Math.PI) / numSlices;
      const sliceOverlays = [
        `rgba(${tokens.accentPrimaryRgb}, 0.34)`,
        tokens.bgTertiary,
        `rgba(${tokens.accentSecondaryRgb}, 0.25)`,
        tokens.bgElevated,
        `rgba(${tokens.ratingGoldRgb}, 0.22)`,
        `rgba(${tokens.accentPrimaryRgb}, 0.18)`,
        tokens.bgTertiary,
        `rgba(${tokens.accentSecondaryRgb}, 0.16)`,
      ];

      for (let i = 0; i < numSlices; i++) {
        const angle = currentAngle + i * arcAngle;

        ctx.beginPath();
        ctx.moveTo(centerX, centerY);
        ctx.arc(centerX, centerY, radius, angle, angle + arcAngle);
        ctx.closePath();

        // Opaque dark base + theme-harmonized tint so text contrast stays crisp on every theme
        ctx.fillStyle = tokens.bgSecondary;
        ctx.fill();
        ctx.fillStyle = sliceOverlays[i % sliceOverlays.length];
        ctx.fill();

        ctx.strokeStyle = tokens.borderColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Slice title
        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.rotate(angle + arcAngle / 2);

        ctx.fillStyle = tokens.textPrimary;
        ctx.font = `600 11.5px ${tokens.fontSans}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';

        const showTitle = String(wheelShows[i]?.title || '');
        const truncatedTitle =
          showTitle.length > 16 ? `${showTitle.slice(0, 15)}…` : showTitle;
        ctx.fillText(truncatedTitle, radius - 18, 0);
        ctx.restore();
      }

      // Outer structural rim
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, 2 * Math.PI);
      ctx.strokeStyle = tokens.borderStrong;
      ctx.lineWidth = 5;
      ctx.stroke();

      // Subtle rim pins
      for (let i = 0; i < numSlices * 2; i++) {
        const dotAngle = currentAngle + (i * Math.PI) / numSlices;
        const dotX = centerX + (radius - 3) * Math.cos(dotAngle);
        const dotY = centerY + (radius - 3) * Math.sin(dotAngle);

        ctx.beginPath();
        ctx.arc(dotX, dotY, 2.2, 0, 2 * Math.PI);
        ctx.fillStyle = i % 2 === 0 ? tokens.textPrimary : tokens.accentPrimary;
        ctx.fill();
      }

      // Center hub
      ctx.beginPath();
      ctx.arc(centerX, centerY, 32, 0, 2 * Math.PI);
      ctx.fillStyle = tokens.bgPrimary;
      ctx.fill();
      ctx.strokeStyle = tokens.ratingGold;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = tokens.ratingGold;
      ctx.font = `700 9.5px ${tokens.fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SIEVE', centerX, centerY);

      ctx.restore();
    },
    [numSlices, wheelShows, poolMode]
  );

  // Cancel any in-flight spin when candidates change, and redraw at current angle (never reset to 0)
  useEffect(() => {
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
    lastFrameTimeRef.current = null;
    angularVelocity.current = 0;
    drawWheel(rotationAngle.current);
  }, [drawWheel]);

  // Redraw immediately when active theme attribute changes on <html>
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return undefined;
    }
    const observer = new MutationObserver(() => {
      drawWheel(rotationAngle.current);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, [drawWheel]);

  // Clean up rAF on unmount
  useEffect(() => {
    return () => {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, []);

  const determineWinner = useCallback(() => {
    const list = spinShowsRef.current;
    if (list.length === 0) return;

    const arcAngle = (2 * Math.PI) / list.length;

    let normalizedRotation = rotationAngle.current % (2 * Math.PI);
    if (normalizedRotation < 0) {
      normalizedRotation += 2 * Math.PI;
    }

    let winningRelativeAngle = (1.5 * Math.PI - normalizedRotation) % (2 * Math.PI);
    if (winningRelativeAngle < 0) {
      winningRelativeAngle += 2 * Math.PI;
    }

    const winnerIndex = Math.min(
      list.length - 1,
      Math.floor(winningRelativeAngle / arcAngle)
    );
    setSelectedShow(list[winnerIndex]);
  }, []);

  const animateSpin = useCallback(() => {
    lastFrameTimeRef.current = null;

    const step = (timestamp) => {
      let dt = BASE_FRAME_MS;
      if (typeof timestamp === 'number') {
        if (lastFrameTimeRef.current !== null) {
          dt = Math.min(Math.max(timestamp - lastFrameTimeRef.current, 0), MAX_DT_MS);
        }
        lastFrameTimeRef.current = timestamp;
      }

      const frameScale = dt / BASE_FRAME_MS;
      rotationAngle.current += angularVelocity.current * frameScale;
      angularVelocity.current *= Math.pow(FRICTION_PER_FRAME, frameScale);

      drawWheel(rotationAngle.current);

      if (angularVelocity.current > 0.002) {
        animationRef.current = requestAnimationFrame(step);
      } else {
        animationRef.current = null;
        lastFrameTimeRef.current = null;
        setIsSpinning(false);
        determineWinner();
      }
    };

    animationRef.current = requestAnimationFrame(step);
  }, [drawWheel, determineWinner]);

  const startSpin = () => {
    if (isSpinning || numSlices === 0) return;

    setSelectedShow(null);
    setIsSpinning(true);
    spinShowsRef.current = wheelShows;
    angularVelocity.current = 0.35 + Math.random() * 0.15;

    animateSpin();
  };

  const handlePoolSwitch = (nextPool) => {
    if (nextPool === poolMode) return;
    setPoolMode(nextPool);
    setSelectedShow(null);
  };

  const filterChips = useMemo(
    () =>
      (Array.isArray(activeFilters) ? activeFilters : [])
        .map(formatFilterChip)
        .filter(Boolean),
    [activeFilters]
  );

  const showInWatchlist = useMemo(() => {
    if (!selectedShow) return false;
    if (wlIdSet && selectedShow.id != null && wlIdSet.has(selectedShow.id)) {
      return true;
    }
    const key = showIdentityKey(selectedShow);
    if (wlKeySet && key && wlKeySet.has(key)) {
      return true;
    }
    return watchlist.some(
      (item) =>
        item.id === selectedShow.id ||
        (Boolean(key) && showIdentityKey(item) === key)
    );
  }, [selectedShow, wlIdSet, wlKeySet, watchlist]);

  return (
    <div className="decider-container">
      <h2 className="decider-heading">The Sieve Decider</h2>
      <p className="decider-intro">
        Can&apos;t settle on tonight&apos;s watch? Pick a pool below and let the wheel break
        the tie from your highest-rated unwatched candidates.
      </p>

      {/* Pool Segmented Toggle */}
      <div className="wheel-pool-toggle" role="tablist" aria-label="Decider candidate pool">
        <button
          type="button"
          role="tab"
          aria-selected={poolMode === 'filter'}
          className={`wheel-pool-btn ${poolMode === 'filter' ? 'active' : ''}`}
          onClick={() => handlePoolSwitch('filter')}
        >
          Current Filter ({filterPool.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={poolMode === 'watchlist'}
          className={`wheel-pool-btn ${poolMode === 'watchlist' ? 'active' : ''}`}
          onClick={() => handlePoolSwitch('watchlist')}
        >
          My Watchlist ({watchlistPool.length})
        </button>
      </div>

      {/* Active Filter Context & Watched-Exclusion Caption */}
      {(excludedWatchedCount > 0 ||
        (poolMode === 'filter' && filterChips.length > 0)) && (
        <div
          className="wheel-pool-caption"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexWrap: 'wrap',
            gap: '0.45rem',
            marginTop: '-0.85rem',
            marginBottom: '1.35rem',
          }}
        >
          {poolMode === 'filter' &&
            filterChips.map((chipLabel, idx) => (
              <span key={`${chipLabel}-${idx}`} className="badge">
                {chipLabel}
              </span>
            ))}

          {poolMode === 'filter' && filterChips.length > 0 && onResetFilters && (
            <button
              type="button"
              className="inline-reset-btn"
              onClick={onResetFilters}
            >
              Reset filters
            </button>
          )}

          {excludedWatchedCount > 0 && (
            <span>
              {poolMode === 'filter' && filterChips.length > 0 ? '· ' : ''}
              {excludedWatchedCount} watched{' '}
              {excludedWatchedCount === 1 ? 'title' : 'titles'} excluded
            </span>
          )}
        </div>
      )}

      <div className="wheel-section">
        <div className="wheel-stage">
          <div className="wheel-pointer" aria-hidden="true" />
          <div className="wheel-outer">
            <canvas
              id="decider-wheel-canvas"
              ref={canvasRef}
              width={CANVAS_SIZE}
              height={CANVAS_SIZE}
              style={{ width: `${CANVAS_SIZE}px`, height: `${CANVAS_SIZE}px` }}
            />
          </div>
        </div>

        <div className="wheel-controls">
          <button
            type="button"
            id="btn-spin"
            className="btn btn-primary btn-lg"
            onClick={startSpin}
            disabled={isSpinning || numSlices === 0}
          >
            <RotateCw size={17} className={isSpinning ? 'spin-animation' : ''} />
            {isSpinning ? 'Sieving…' : 'Spin the Wheel'}
          </button>

          {activePool.length > 8 && (
            <button
              type="button"
              id="btn-shuffle-wheel"
              className="btn btn-secondary btn-lg"
              onClick={() => {
                setSelectedShow(null);
                setShuffleSeed((prev) => prev + 1);
              }}
              disabled={isSpinning}
              title="Load a different set of 8 titles"
            >
              <Shuffle size={15} />
              Shuffle
            </button>
          )}
        </div>

        {activePool.length > 8 && (
          <p className="wheel-pool-caption">
            Showing 8 of {activePool.length} eligible titles. Spin these, or click{' '}
            <strong>Shuffle</strong> for another draw.
          </p>
        )}

        {selectedShow && (
          <div className="decider-result-card" id="decider-result-card">
            <span className="result-badge">
              <Sparkles size={13} />
              Your Tonight&apos;s Pick
            </span>

            <div className="result-card-header">
              <div>
                <h3 className="result-title">{selectedShow.title}</h3>
                <span className="result-meta">
                  {[
                    selectedShow.type === 'tv' ? 'Series' : 'Movie',
                    selectedShow.year,
                    selectedShow.language,
                    selectedShow.platform,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>

              <div className="sieve-score-value">
                <Star size={16} fill="currentColor" />
                {formatSieveScore(selectedShow)}
              </div>
            </div>

            {selectedShow.overview && (
              <p className="card-overview expanded" style={{ marginBottom: '0.25rem' }}>
                {selectedShow.overview}
              </p>
            )}

            <div className="result-actions">
              <button
                type="button"
                id="btn-spin-again"
                className="btn btn-secondary"
                onClick={startSpin}
                style={{ flex: 1 }}
              >
                <RotateCw size={14} />
                Spin Again
              </button>

              {onToggleWatchlist && (
                <button
                  type="button"
                  id="btn-result-watchlist"
                  className={`btn btn-secondary ${showInWatchlist ? 'in-watchlist' : ''}`}
                  onClick={() => onToggleWatchlist(selectedShow)}
                  style={{ flex: 1.4 }}
                >
                  <Bookmark
                    size={14}
                    fill={showInWatchlist ? 'currentColor' : 'none'}
                  />
                  {showInWatchlist ? 'Watchlisted' : 'Add to Watchlist'}
                </button>
              )}

              {selectedShow.youtubeTrailer && (
                <button
                  type="button"
                  id="btn-result-trailer"
                  className="btn btn-primary"
                  onClick={() => openExternalUrl(selectedShow.youtubeTrailer)}
                >
                  <Play size={14} fill="currentColor" />
                  Trailer
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
