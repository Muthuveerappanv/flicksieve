import React, { useEffect, useMemo, useRef, useState } from 'react';
import { matchesMediaType, showIdentityKey } from '../../domain/sieve.js';
import { fetch91Mobiles } from '../../services/discoveryClient.js';
import { useToast } from '../../context/ToastContext.jsx';
import DiscoverResults, { DiscoverPoster } from './DiscoverResults.jsx';

const PREFERRED_LANGUAGES = ['tamil', 'malayalam', 'hindi', 'english'];
const NON_PREFERRED_GENRES = [
  'documentary',
  'reality',
  'reality-tv',
  'animation',
  'talk-show',
  'news',
  'game-show',
];

/**
 * "Weekly" source: 91mobiles OTT release calendar scrape, enriched with IMDb IDs.
 */
export default function WeeklyPanel({
  existingKeys,
  watchlistKeys: watchlistKeysProp,
  mediaType = 'movie',
  onImportNewShows,
  onToggleWatchlist,
  watchlist = [],
}) {
  const { triggerToast } = useToast();
  const noun = mediaType === 'tv' ? 'TV releases' : 'movie releases';

  const [isScanning, setIsScanning] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [progress, setProgress] = useState('');
  const [scraped, setScraped] = useState([]);
  const [showAllLanguages, setShowAllLanguages] = useState(false);
  const [showNonPreferredGenres, setShowNonPreferredGenres] = useState(false);

  const abortRef = useRef(null);

  // Synchronously clear stale rows when mediaType changes so movie rows are never imported as TV
  const [seenMediaType, setSeenMediaType] = useState(mediaType);
  if (seenMediaType !== mediaType) {
    setSeenMediaType(mediaType);
    setScraped([]);
    setHasScanned(false);
    setIsScanning(false);
    setProgress('');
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

  const visibleRows = useMemo(() => {
    return scraped.filter((show) => {
      if (!matchesMediaType(show, mediaType)) return false;
      const lang = (show.language || '').toLowerCase();
      if (!showAllLanguages && !PREFERRED_LANGUAGES.includes(lang)) return false;
      const genres = (show.genres || []).map((g) => g.toLowerCase());
      if (!showNonPreferredGenres && genres.some((g) => NON_PREFERRED_GENRES.includes(g))) {
        return false;
      }
      return true;
    });
  }, [scraped, showAllLanguages, showNonPreferredGenres, mediaType]);

  const handleScan = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsScanning(true);
    setProgress('Connecting…');
    setScraped([]);

    try {
      const data = await fetch91Mobiles(
        (current, total, title) => {
          if (controller.signal.aborted) return;
          setProgress(total === 0 ? title : `Resolving (${current}/${total}): ${title}`);
        },
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;

      setHasScanned(true);
      if (data.shows && data.shows.length > 0) {
        setScraped(data.shows);
        setShowAllLanguages(false);
        setShowNonPreferredGenres(false);
      } else if (data.error) {
        triggerToast(`Scan error: ${data.error}`, 'error');
      } else {
        triggerToast('No releases found for this week.', 'error');
      }
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') return;
      console.error(err);
      setHasScanned(true);
      triggerToast(
        `Error scanning weekly releases: ${err.message}. Make sure the Python virtual environment is set up.`,
        'error'
      );
    } finally {
      if (abortRef.current === controller) {
        setIsScanning(false);
        setProgress('');
      }
    }
  };

  const handleImport = (selected) => {
    if (selected.length && onImportNewShows) {
      onImportNewShows(
        selected.map((s) => ({
          ...s,
          type: s.type || mediaType,
        }))
      );
    }
  };

  return (
    <div>
      <div className="discover-controls">
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleScan}
          disabled={isScanning}
        >
          {isScanning ? progress || 'Scanning…' : `Scan weekly ${noun}`}
        </button>

        <label className="control-checkbox">
          <input
            type="checkbox"
            checked={showAllLanguages}
            onChange={(e) => setShowAllLanguages(e.target.checked)}
          />
          <span>Show all languages</span>
        </label>

        <label className="control-checkbox">
          <input
            type="checkbox"
            checked={showNonPreferredGenres}
            onChange={(e) => setShowNonPreferredGenres(e.target.checked)}
          />
          <span>Include reality, documentary &amp; animation</span>
        </label>
      </div>

      <DiscoverResults
        rows={visibleRows}
        existingKeys={existingKeys}
        onImport={handleImport}
        importLabel="Import"
        searchPlaceholder={`Filter ${noun}…`}
        emptyText="No releases match your current language and genre filters."
        isLoading={isScanning}
        loadingCaption={progress || 'Scanning weekly OTT releases…'}
        hasScanned={hasScanned}
        idleBrief={`Fetch this week's new Indian & international OTT ${noun} from 91mobiles, automatically matched with IMDb metadata.`}
        idleActionLabel={`Scan weekly ${noun}`}
        onIdleAction={handleScan}
        onWatchlist={
          onToggleWatchlist
            ? (s) =>
                onToggleWatchlist({
                  ...s,
                  type: s.type || mediaType,
                  id: showIdentityKey(s),
                })
            : undefined
        }
        isWatchlisted={(s) => watchlistKeys.has(showIdentityKey(s))}
        renderRow={(show) => {
          const imdb = show.ratings?.imdb ?? null;
          let ratingClass = 'rating-low';
          if (imdb >= 7.5) ratingClass = 'rating-high';
          else if (imdb >= 6.0) ratingClass = 'rating-mid';

          return (
            <>
              <DiscoverPoster
                posterUrl={show.posterUrl}
                title={show.title}
                language={show.language}
                mediaType={show.type || mediaType}
              />
              <div className="discover-info">
                <div className="discover-title">
                  <span>{show.title}</span>
                  {show.year && <span className="muted">({show.year})</span>}
                </div>
                <div className="verdict-row">
                  {imdb != null ? (
                    <span className={`scrape-show-rating ${ratingClass}`}>
                      ★ {Number(imdb).toFixed(1)}
                    </span>
                  ) : (
                    <span className="scrape-show-rating">Rating NA</span>
                  )}
                  <span className="tag-language">{show.language || '—'}</span>
                  <span className="tag-platform">{show.platform || '—'}</span>
                  <span className="muted">{show.releaseDate || 'Date TBD'}</span>
                </div>
              </div>
            </>
          );
        }}
      />
    </div>
  );
}
