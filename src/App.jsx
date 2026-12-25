import React, { useState, useMemo, useCallback, useRef } from 'react';
import {
  Compass,
  RotateCw,
  Bookmark,
  Settings as SettingsIcon,
  Sparkles,
  EyeOff,
  Film,
  Tv,
  Plus,
  X,
  Loader2,
  Star,
  CheckCircle2,
} from 'lucide-react';
import { initialShows, initialReviewers } from './data/shows';
import { useLibraryStore } from './hooks/useLibraryStore.js';
import { useShowFilters } from './hooks/useShowFilters.js';
import { useShowEnrichment } from './hooks/useShowEnrichment.js';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts.js';
import { useModalBehavior } from './hooks/useModalBehavior.js';
import { isShowSievedOut, matchesMediaType, showIdentityKey } from './domain/sieve.js';
import { createHistoryEntry } from './domain/libraryData.js';
import DeciderWheel from './components/DeciderWheel';
import OttTracker from './components/OttTracker';
import Watchlist from './components/Watchlist';
import Settings from './components/Settings';
import AddTitleModal from './components/AddTitleModal';
import FilterBar from './components/FilterBar';
import ShowGrid from './components/ShowGrid';
import { useToast } from './context/ToastContext';

const NAV_ITEMS = [
  { id: 'recommendations', btnId: 'nav-btn-feed', label: 'Recommendations', Icon: Sparkles },
  { id: 'sieved-out', btnId: 'nav-btn-sieved-out', label: 'Sieved Out', Icon: EyeOff, badgeKey: 'sieved' },
  { id: 'discover', btnId: 'nav-btn-tracker', label: 'Discover', Icon: Compass },
  { id: 'decider', btnId: 'nav-btn-wheel', label: 'Decider Wheel', Icon: RotateCw },
  { id: 'watchlist', btnId: 'nav-btn-watchlist', label: 'Watchlist & Log', Icon: Bookmark, badgeKey: 'watchlist' },
  { id: 'settings', btnId: 'nav-btn-settings', label: 'Settings', Icon: SettingsIcon },
];

const TAB_IDS = NAV_ITEMS.map((item) => item.id);

function getHeaderCopy(tab, mediaType, minSieveScore, includeUnrated) {
  const isTv = mediaType === 'tv';
  switch (tab) {
    case 'recommendations':
      return {
        title: isTv ? 'Sieved TV Recommendations' : 'Sieved Movie Recommendations',
        subtitle: isTv
          ? `Aggregating IMDb, RT Audience, and RT Critics. Showing titles above ${minSieveScore}/5.`
          : `Aggregating IMDb, Rotten Tomatoes, and Letterboxd. Showing titles above ${minSieveScore}/5.`,
      };
    case 'sieved-out':
      return {
        title: isTv ? 'Sieved Out TV Shows' : 'Sieved Out Movies',
        subtitle: `Titles scoring at or below ${minSieveScore}/5${includeUnrated ? '' : ' or currently unrated'}.`,
      };
    case 'discover':
      return {
        title: 'Discover',
        subtitle: isTv
          ? 'Weekly streaming season premieres and new TV series.'
          : 'Weekly digital premieres and streaming releases.',
      };
    case 'decider':
      return {
        title: 'Decision Paralysis Solver',
        subtitle: `Spin the wheel across your current sieved ${isTv ? 'TV series' : 'movies'}.`,
      };
    case 'watchlist':
      return {
        title: 'Watchlist & Log',
        subtitle: isTv
          ? 'Track episode progress and log completed seasons or series.'
          : 'Track what to watch next and keep a log of completed films.',
      };
    default:
      return {
        title: 'Settings',
        subtitle: 'Configure storage, themes, trusted reviewers, library sync, and backups.',
      };
  }
}

function BrandMark() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="22" height="22" rx="6" stroke="currentColor" strokeWidth="1.75" />
      <path d="M6.5 8.5h13l-4.5 5.2v4.8l-4-2v-2.8L6.5 8.5Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="13" cy="6.2" r="1.1" fill="currentColor" />
    </svg>
  );
}

function ConfirmDeleteModal({ show, onClose, onConfirm }) {
  const cancelBtnRef = useRef(null);
  useModalBehavior({ isOpen: true, onClose, initialFocusRef: cancelBtnRef });

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="confirm-delete-title">
      <div className="modal-content modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 id="confirm-delete-title">Confirm Deletion</h3>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.5, fontSize: '0.88rem' }}>
            Remove <strong style={{ color: 'var(--text-primary)' }}>&ldquo;{show.title}&rdquo;</strong> from your library? You can undo right after from the toast notification.
          </p>
        </div>
        <div className="modal-footer">
          <button ref={cancelBtnRef} type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-danger-solid" onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </div>
  );
}

function QuickLogModal({ show, onClose, onSubmit }) {
  const isTv = show.type === 'tv';
  const [rating, setRating] = useState(4);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [scope, setScope] = useState('full');
  const [seasonNum, setSeasonNum] = useState(show.currentSeason || 1);
  const submitBtnRef = useRef(null);

  useModalBehavior({ isOpen: true, onClose, initialFocusRef: submitBtnRef });

  const handleSubmit = (e) => {
    e.preventDefault();
    const targetShow = isTv && scope === 'season' ? { ...show, currentSeason: seasonNum } : show;
    const entry = createHistoryEntry(targetShow, { rating, review: note, date, scope });
    onSubmit(entry, { removeFromWatchlist: !isTv || scope === 'full' });
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="quick-log-title">
      <div className="modal-content modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 id="quick-log-title">
            <CheckCircle2 size={17} style={{ color: 'var(--success)' }} /> Log Watched
          </h3>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              {show.title} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>({show.year})</span>
            </div>
            <div className="form-group">
              <span className="form-label">Your Rating</span>
              <div className="star-rating-picker" style={{ justifyContent: 'flex-start' }}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    className="star-rating-btn"
                    onClick={() => setRating(star)}
                    aria-label={`Rate ${star} out of 5`}
                    aria-pressed={rating === star}
                  >
                    <Star size={22} fill={star <= rating ? 'currentColor' : 'none'} />
                  </button>
                ))}
                <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginLeft: '0.35rem' }}>{rating}/5</span>
              </div>
            </div>
            {isTv && (
              <div className="form-group">
                <span className="form-label">Scope</span>
                <div className="filter-pills-row">
                  <button type="button" className={`chip ${scope === 'full' ? 'active' : ''}`} onClick={() => setScope('full')}>
                    Full Series
                  </button>
                  <button type="button" className={`chip ${scope === 'season' ? 'active' : ''}`} onClick={() => setScope('season')}>
                    Season
                  </button>
                  {scope === 'season' && (
                    <input
                      type="number"
                      min="1"
                      max={show.totalSeasons || 50}
                      className="form-input"
                      style={{ width: '72px', padding: '0.3rem 0.5rem' }}
                      value={seasonNum}
                      onChange={(e) => setSeasonNum(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      aria-label="Season number"
                    />
                  )}
                </div>
              </div>
            )}
            <div className="form-group">
              <label className="form-label" htmlFor="quick-log-date">Watched Date</label>
              <input id="quick-log-date" type="date" className="form-input" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="quick-log-note">Note (optional)</label>
              <textarea id="quick-log-note" className="form-input" rows="2" placeholder="Quick thoughts..." value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button ref={submitBtnRef} type="submit" className="btn btn-primary">Save Log</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function App() {
  const { triggerToast } = useToast();
  const store = useLibraryStore({ initialShows, initialReviewers });
  const filters = useShowFilters(store.shows, { watchedHistory: store.watchedHistory });
  const { refreshShow, importAndEnrichShows, importProgress, bulkRefresh } = useShowEnrichment({
    onAddShows: store.addShows,
    onPatchShows: store.patchShows,
  });

  const [activeTab, setActiveTab] = useState('recommendations');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingShow, setEditingShow] = useState(null);
  const [showToDelete, setShowToDelete] = useState(null);
  const [quickLogShow, setQuickLogShow] = useState(null);
  const searchInputRef = useRef(null);

  const openAddModal = useCallback(() => {
    setEditingShow(null);
    setIsAddModalOpen(true);
  }, []);

  const openEditModal = useCallback((show) => {
    setEditingShow(show);
    setIsAddModalOpen(true);
  }, []);

  const closeAddModal = useCallback(() => {
    setIsAddModalOpen(false);
    setEditingShow(null);
  }, []);

  const focusSearch = useCallback(() => {
    setActiveTab((prev) => (prev === 'recommendations' || prev === 'sieved-out' ? prev : 'recommendations'));
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }, []);

  useKeyboardShortcuts({
    enabled: !isAddModalOpen && !showToDelete && !quickLogShow,
    searchInputRef,
    onFocusSearch: focusSearch,
    onClearSearch: () => filters.setSearchTerm(''),
    onAddTitle: openAddModal,
    onSelectTab: setActiveTab,
    tabIds: TAB_IDS,
  });

  const watchlistKeys = useMemo(() => {
    const keys = new Set();
    for (const item of store.watchlist) {
      if (!item) continue;
      if (item.id != null) {
        keys.add(item.id);
        keys.add(String(item.id));
      }
      const key = showIdentityKey(item);
      if (key) keys.add(key);
    }
    return keys;
  }, [store.watchlist]);

  const watchedMap = useMemo(() => {
    const map = new Map();
    for (const entry of store.watchedHistory) {
      if (!entry) continue;
      if (entry.id != null && !map.has(String(entry.id))) map.set(String(entry.id), entry);
      const key = showIdentityKey(entry);
      if (key && !map.has(key)) map.set(key, entry);
    }
    return map;
  }, [store.watchedHistory]);

  const watchedCount = useMemo(
    () =>
      filters.mediaShows.filter((s) => {
        const key = showIdentityKey(s);
        return (s.id != null && filters.watchedKeys.has(String(s.id))) || (key && filters.watchedKeys.has(key));
      }).length,
    [filters.mediaShows, filters.watchedKeys]
  );

  const mediaWatchlistCount = useMemo(
    () => store.watchlist.filter((item) => matchesMediaType(item, filters.activeMediaType)).length,
    [store.watchlist, filters.activeMediaType]
  );

  const handleAddShow = useCallback(
    (newShow) => {
      store.addShow(newShow);
      if (newShow.type && newShow.type !== filters.activeMediaType) {
        filters.setActiveMediaType(newShow.type);
      }
      if (isShowSievedOut(newShow, { minSieveScore: filters.minSieveScore, includeUnrated: filters.includeUnrated })) {
        triggerToast(`Added "${newShow.title}" — currently sieved out below ${filters.minSieveScore}/5.`, 'info', {
          actionLabel: 'View in Sieved Out',
          onAction: () => setActiveTab('sieved-out'),
        });
      } else {
        triggerToast(`Added "${newShow.title}" to library.`, 'success');
      }
    },
    [store, filters, triggerToast]
  );

  const handleUpdateShow = useCallback(
    (updated) => {
      store.updateShow(updated);
      triggerToast(`Updated "${updated.title}".`, 'success');
    },
    [store, triggerToast]
  );

  const handleRequestDeleteShow = useCallback(
    (showOrId) => {
      const target = typeof showOrId === 'object' ? showOrId : store.shows.find((s) => s.id === showOrId);
      if (target) setShowToDelete(target);
    },
    [store.shows]
  );

  const handleConfirmDeleteShow = useCallback(() => {
    if (!showToDelete) return;
    const { changed, removedItem, snapshot } = store.deleteShow(showToDelete.id);
    setShowToDelete(null);
    if (changed && removedItem) {
      triggerToast(`Deleted "${removedItem.title}".`, 'info', {
        actionLabel: 'Undo',
        onAction: () => store.restoreShow(snapshot),
      });
    }
  }, [showToDelete, store, triggerToast]);

  const handleToggleWatchlist = useCallback(
    (show) => {
      const res = store.toggleWatchlist(show);
      if (!res.changed) return;
      if (res.added) {
        triggerToast(`Added "${show.title}" to watchlist.`, 'success');
      } else {
        triggerToast(`Removed "${res.removedItem?.title || show.title}" from watchlist.`, 'info', {
          actionLabel: 'Undo',
          onAction: () => store.restoreWatchlistItem(res.snapshot),
        });
      }
    },
    [store, triggerToast]
  );

  const handleRemoveFromWatchlist = useCallback(
    (showId) => {
      const res = store.removeFromWatchlist(showId);
      if (res.changed && res.removedItem) {
        triggerToast(`Removed "${res.removedItem.title}" from watchlist.`, 'info', {
          actionLabel: 'Undo',
          onAction: () => store.restoreWatchlistItem(res.snapshot),
        });
      }
    },
    [store, triggerToast]
  );

  const handleLogWatched = useCallback(
    (entry, opts = {}) => {
      store.logWatched(entry, opts);
      triggerToast(`Logged "${entry.title}" to watched history.`, 'success');
    },
    [store, triggerToast]
  );

  const handleDeleteHistory = useCallback(
    (logId) => {
      const res = store.deleteHistory(logId);
      if (res.changed && res.removedItem) {
        triggerToast(`Removed "${res.removedItem.title}" from history.`, 'info', {
          actionLabel: 'Undo',
          onAction: () => store.restoreHistoryItem(res.snapshot),
        });
      }
    },
    [store, triggerToast]
  );

  const handleAddReviewer = useCallback(
    (rev) => {
      store.addReviewer(rev);
      triggerToast(`Added reviewer "${rev.name}".`, 'success');
    },
    [store, triggerToast]
  );

  const handleDeleteReviewer = useCallback(
    (reviewerId) => {
      const res = store.deleteReviewer(reviewerId);
      if (res.changed && res.removedItem) {
        triggerToast(`Deleted reviewer "${res.removedItem.name}".`, 'info', {
          actionLabel: 'Undo',
          onAction: () => store.restoreReviewer(res.snapshot),
        });
      }
    },
    [store, triggerToast]
  );

  const handleRefreshRatings = useCallback(
    async (showOrId) => {
      const target = typeof showOrId === 'object' ? showOrId : store.shows.find((s) => s.id === showOrId);
      if (!target) return;
      const { ok, warnings } = await refreshShow(target);
      if (!ok) {
        triggerToast(`Failed to refresh ratings for "${target.title}".`, 'error');
      } else if (warnings.length > 0) {
        triggerToast(`Updated "${target.title}", but ${warnings.join(' & ')} did not respond.`, 'error');
      } else {
        triggerToast(`Refreshed ratings for "${target.title}".`, 'success');
      }
    },
    [store.shows, refreshShow, triggerToast]
  );

  const handleImportNewShows = useCallback(
    async (newShows) => {
      if (!Array.isArray(newShows) || newShows.length === 0) return;
      triggerToast(`Imported ${newShows.length} title${newShows.length === 1 ? '' : 's'} — enriching ratings in background.`, 'success');
      await importAndEnrichShows(newShows);
    },
    [importAndEnrichShows, triggerToast]
  );

  const handleImportData = useCallback(
    (parsed) => {
      const { changed } = store.importBundle(parsed);
      if (!changed) {
        triggerToast('Import failed: unrecognized backup format.', 'error');
        return false;
      }
      triggerToast('Backup imported successfully.', 'success');
      return true;
    },
    [store, triggerToast]
  );

  const handleResetData = useCallback(() => {
    store.resetAll();
    triggerToast('Library reset to factory defaults.', 'success');
  }, [store, triggerToast]);

  const handleUpdateDataFolder = useCallback(
    async (newFolder) => {
      try {
        await store.updateDataFolder(newFolder);
        triggerToast(`Data folder updated to ${newFolder}`, 'success');
      } catch (err) {
        triggerToast(`Failed to update data folder: ${err?.message || 'Unknown error'}`, 'error');
        throw err;
      }
    },
    [store, triggerToast]
  );

  const isGridTab = activeTab === 'recommendations' || activeTab === 'sieved-out';
  const showEnrichmentPill = importProgress.active || bulkRefresh.isRunning;
  const enrichmentLabel = importProgress.active
    ? `Enriching ${importProgress.completed}/${importProgress.total}…`
    : `Refreshing ${bulkRefresh.progress.current}/${bulkRefresh.progress.total}…`;
  const headerCopy = getHeaderCopy(activeTab, filters.activeMediaType, filters.minSieveScore, filters.includeUnrated);
  const badgeCounts = { sieved: filters.sievedOutCount, watchlist: mediaWatchlistCount };

  const filterBarProps = {
    searchTerm: filters.searchTerm,
    setSearchTerm: filters.setSearchTerm,
    searchInputRef,
    selectedLanguage: filters.selectedLanguage,
    setSelectedLanguage: filters.setSelectedLanguage,
    selectedPlatform: filters.selectedPlatform,
    setSelectedPlatform: filters.setSelectedPlatform,
    uniquePlatforms: filters.uniquePlatforms,
    minSieveScore: filters.minSieveScore,
    setMinSieveScore: filters.setMinSieveScore,
    includeUnrated: filters.includeUnrated,
    setIncludeUnrated: filters.setIncludeUnrated,
    sortBy: filters.sortBy,
    setSortBy: filters.setSortBy,
    hideWatched: filters.hideWatched,
    setHideWatched: filters.setHideWatched,
    watchedCount,
    isFiltered: filters.isFiltered,
    onClearFilters: filters.clearFilters,
    hideSieveLimit: false,
  };

  const gridSharedProps = {
    isLoading: store.isLoading,
    minSieveScore: filters.minSieveScore,
    includeUnrated: filters.includeUnrated,
    reviewers: store.reviewers,
    watchlistKeys,
    watchedMap,
    onToggleWatchlist: handleToggleWatchlist,
    onEditShow: openEditModal,
    onLogWatched: setQuickLogShow,
    onDeleteShow: handleRequestDeleteShow,
    onRefreshRatings: handleRefreshRatings,
  };

  return (
    <div className="app-container">
      <aside className="sidebar">
        <button type="button" className="logo-container" onClick={() => setActiveTab('recommendations')}>
          <span className="logo-mark"><BrandMark /></span>
          <span className="logo-text">FlickSieve</span>
        </button>

        <div className="media-mode-switcher" role="group" aria-label="Media mode">
          <button
            id="media-mode-movie-btn"
            type="button"
            className={`media-mode-btn ${filters.activeMediaType === 'movie' ? 'active' : ''}`}
            aria-pressed={filters.activeMediaType === 'movie'}
            onClick={() => filters.setActiveMediaType('movie')}
          >
            <Film size={15} /><span>Movies</span>
          </button>
          <button
            id="media-mode-tv-btn"
            type="button"
            className={`media-mode-btn ${filters.activeMediaType === 'tv' ? 'active' : ''}`}
            aria-pressed={filters.activeMediaType === 'tv'}
            onClick={() => filters.setActiveMediaType('tv')}
          >
            <Tv size={15} /><span>TV Shows</span>
          </button>
        </div>

        <nav aria-label="Primary navigation">
          <ul className="nav-menu">
            {NAV_ITEMS.map((item) => {
              const NavIcon = item.Icon;
              const badge = item.badgeKey ? badgeCounts[item.badgeKey] : 0;
              return (
                <li key={item.id}>
                  <button
                    id={item.btnId}
                    type="button"
                    className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
                    onClick={() => setActiveTab(item.id)}
                  >
                    <NavIcon />
                    <span className="nav-label">{item.label}</span>
                    {badge > 0 && <span className="nav-badge">{badge}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="sidebar-actions">
          {showEnrichmentPill && (
            <div className="enrichment-pill" role="status" aria-live="polite">
              <Loader2 size={14} className="is-spinning" />
              <span className="enrichment-pill-text">{enrichmentLabel}</span>
            </div>
          )}
          <button id="sidebar-add-title-btn" type="button" className="btn btn-primary sidebar-add-btn" onClick={openAddModal}>
            <Plus size={16} />
            <span className="sidebar-btn-label">Add Title</span>
          </button>
        </div>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="avatar">M</div>
            <div className="user-info">
              <span className="user-name">Muthu</span>
              <span className="user-lang">Tamil • Native</span>
            </div>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="content-header">
          <div className="header-title-container">
            <h1>{headerCopy.title}</h1>
            <p className="header-subtitle">{headerCopy.subtitle}</p>
          </div>
          {isGridTab && (
            <div className="header-metrics">
              <button
                type="button"
                className={`header-metric-pill ${activeTab === 'recommendations' ? 'active' : ''}`}
                aria-pressed={activeTab === 'recommendations'}
                onClick={() => setActiveTab('recommendations')}
              >
                <span>{filters.activeMediaType === 'tv' ? 'TV in DB' : 'Movies in DB'}</span>
                <span className="header-metric-value">{filters.totalBeforeFilters}</span>
              </button>
              <button
                type="button"
                className={`header-metric-pill is-sieved-out ${activeTab === 'sieved-out' ? 'active' : ''}`}
                aria-pressed={activeTab === 'sieved-out'}
                onClick={() => setActiveTab('sieved-out')}
              >
                <span>Sieved Out</span>
                <span className="header-metric-value">{filters.sievedOutCount}</span>
              </button>
            </div>
          )}
        </header>

        {activeTab === 'recommendations' && (
          <div>
            <FilterBar {...filterBarProps} shownCount={filters.passed.length} totalCount={filters.totalBeforeFilters} />
            <ShowGrid
              {...gridSharedProps}
              shows={filters.passed}
              emptyState={{
                title: 'All Content Sieved Out',
                description: `Nothing matched your filters above ${filters.minSieveScore}/5.`,
                actionLabel: filters.isFiltered ? 'Reset Filters' : 'Add Title',
                onAction: filters.isFiltered ? filters.clearFilters : openAddModal,
              }}
            />
          </div>
        )}

        {activeTab === 'sieved-out' && (
          <div>
            <FilterBar {...filterBarProps} shownCount={filters.sieved.length} totalCount={filters.sievedOutCount} />
            <ShowGrid
              {...gridSharedProps}
              shows={filters.sieved}
              emptyState={{
                title: 'No Sieved Out Titles',
                description: `No titles in this subset sit at or below ${filters.minSieveScore}/5.`,
                actionLabel: filters.isFiltered ? 'Reset Filters' : undefined,
                onAction: filters.isFiltered ? filters.clearFilters : undefined,
              }}
            />
          </div>
        )}

        {activeTab === 'discover' && (
          <OttTracker
            shows={store.shows}
            activeMediaType={filters.activeMediaType}
            onImportShows={handleImportNewShows}
            watchlist={store.watchlist}
            onToggleWatchlist={handleToggleWatchlist}
            onJumpToAdd={openAddModal}
          />
        )}

        {activeTab === 'decider' && (
          <DeciderWheel
            shows={filters.passed}
            watchlist={store.watchlist}
            watchedKeys={filters.watchedKeys}
            activeMediaType={filters.activeMediaType}
            activeFilters={[
              filters.searchTerm.trim() && `Search: "${filters.searchTerm.trim()}"`,
              filters.selectedLanguage !== 'All' && filters.selectedLanguage,
              filters.selectedPlatform !== 'All' && filters.selectedPlatform,
              filters.minSieveScore !== 3.0 && `Score ≥ ${filters.minSieveScore}`,
              !filters.includeUnrated && 'Rated only',
              filters.hideWatched && 'Hide watched',
            ].filter(Boolean)}
            onResetFilters={filters.clearFilters}
            watchlistKeys={watchlistKeys}
            onToggleWatchlist={handleToggleWatchlist}
          />
        )}

        {activeTab === 'watchlist' && (
          <Watchlist
            watchlist={store.watchlist}
            watchedHistory={store.watchedHistory}
            activeMediaType={filters.activeMediaType}
            onRemoveFromWatchlist={handleRemoveFromWatchlist}
            onUpdateProgress={store.updateWatchlistProgress}
            onLogWatched={handleLogWatched}
            onDeleteHistory={handleDeleteHistory}
            onNavigateToFeed={() => setActiveTab('recommendations')}
          />
        )}

        {activeTab === 'settings' && (
          <Settings
            reviewers={store.reviewers}
            onAddReviewer={handleAddReviewer}
            onUpdateReviewer={store.updateReviewer}
            onDeleteReviewer={handleDeleteReviewer}
            shows={store.shows}
            watchlist={store.watchlist}
            watchedHistory={store.watchedHistory}
            onDeleteShow={handleRequestDeleteShow}
            onImportData={handleImportData}
            onResetData={handleResetData}
            theme={store.theme}
            onChangeTheme={store.setTheme}
            dataFolder={store.dataFolder}
            onUpdateDataFolder={handleUpdateDataFolder}
            bulkRefresh={bulkRefresh}
          />
        )}
      </main>

      <AddTitleModal
        isOpen={isAddModalOpen}
        onClose={closeAddModal}
        onAddShow={handleAddShow}
        onUpdateShow={handleUpdateShow}
        editingShow={editingShow}
        existingShows={store.shows}
        onEditExisting={openEditModal}
        defaultMediaType={filters.activeMediaType}
      />

      {showToDelete && (
        <ConfirmDeleteModal
          show={showToDelete}
          onClose={() => setShowToDelete(null)}
          onConfirm={handleConfirmDeleteShow}
        />
      )}

      {quickLogShow && (
        <QuickLogModal
          show={quickLogShow}
          onClose={() => setQuickLogShow(null)}
          onSubmit={handleLogWatched}
        />
      )}
    </div>
  );
}
