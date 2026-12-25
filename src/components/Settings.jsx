import React, { useState, useMemo } from 'react';
import {
  Plus,
  Trash2,
  Download,
  Upload,
  RotateCcw,
  RotateCw,
  AlertTriangle,
  Film,
  Tv,
  Search,
  X,
  FileJson,
} from 'lucide-react';
import { formatSieveScore, isUnrated } from '../domain/sieve.js';
import { serializeBundle } from '../domain/libraryData.js';
import { useToast } from '../context/ToastContext';

const THEMES = [
  { id: 'amethyst', name: 'Amethyst', desc: 'Vibrant Purple & Pink', primary: '#8b5cf6', secondary: '#d946ef' },
  { id: 'cyberpunk', name: 'Cyberpunk', desc: 'Neon Indigo & Cyan', primary: '#6366f1', secondary: '#06b6d4' },
  { id: 'sunset', name: 'Sunset Glow', desc: 'Amber Gold & Rose Red', primary: '#f59e0b', secondary: '#f43f5e' },
  { id: 'emerald', name: 'Emerald Breeze', desc: 'Lush Green & Mint', primary: '#10b981', secondary: '#2dd4bf' },
  { id: 'crimson', name: 'Crimson Cinema', desc: 'Sleek Theater Red & Pink', primary: '#e50914', secondary: '#f43f5e' },
];

const REVIEWER_LANGUAGES = ['Tamil', 'Telugu', 'Malayalam', 'Hindi', 'English'];
const DEFAULT_NEW_REVIEWER_LANGS = ['Tamil', 'English'];

function DataFolderSection({ dataFolder, onUpdateDataFolder }) {
  const { triggerToast } = useToast();
  const [draftFolder, setDraftFolder] = useState(null);
  const [isSaving, setIsSaving] = useState(false);

  const folderValue = draftFolder !== null ? draftFolder : dataFolder || '';
  const isDirty = draftFolder !== null && draftFolder.trim() !== (dataFolder || '').trim();

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = folderValue.trim();
    if (!trimmed || !isDirty || isSaving) return;
    setIsSaving(true);
    try {
      await onUpdateDataFolder?.(trimmed);
      setDraftFolder(null);
    } catch (err) {
      triggerToast(`Failed to update data folder: ${err?.message || 'Unknown error'}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="settings-card" id="settings-data-folder-card">
      <div className="settings-card-header">
        <h2>Data Folder Location</h2>
        {isDirty && <span className="settings-dirty-pill">Unsaved change</span>}
      </div>
      <p className="settings-card-subtitle">
        Configure the local folder where FlickSieve stores your library, reviewers, watchlist, and history. Shared between the macOS app and web app.
      </p>

      <form onSubmit={handleSubmit} className="add-channel-form" id="data-folder-form">
        <div className="form-group form-col-span-2">
          <label className="form-label" htmlFor="data-folder-input">Local Folder Path</label>
          <input
            type="text"
            id="data-folder-input"
            className="form-input form-input-mono"
            value={folderValue}
            onChange={(e) => setDraftFolder(e.target.value)}
            placeholder="e.g. ~/.flicksieve"
            required
          />
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          {isDirty && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDraftFolder(null)}
              disabled={isSaving}
            >
              Reset
            </button>
          )}
          <button
            type="submit"
            id="btn-update-data-folder"
            className="btn btn-primary"
            disabled={!isDirty || !folderValue.trim() || isSaving}
          >
            {isSaving ? 'Updating…' : 'Update Folder'}
          </button>
        </div>
      </form>
    </section>
  );
}

function AppearanceSection({ theme, onChangeTheme }) {
  return (
    <section className="settings-card" id="settings-appearance-card">
      <h2>Appearance &amp; Theme</h2>
      <p className="settings-card-subtitle">
        Personalize the look and feel of your FlickSieve dashboard by choosing a curated color theme.
      </p>

      <div className="theme-grid">
        {THEMES.map((t) => {
          const isActive = theme === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`theme-option ${isActive ? 'active' : ''}`}
              aria-pressed={isActive}
              onClick={() => onChangeTheme?.(t.id)}
              style={{ '--theme-primary': t.primary, '--theme-secondary': t.secondary }}
            >
              <div className="theme-preview">
                <span className="theme-dot primary" />
                <span className="theme-dot secondary" />
              </div>
              <div className="theme-details">
                <span className="theme-name">{t.name}</span>
                <span className="theme-desc">{t.desc}</span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ReviewersSection({ reviewers, onAddReviewer, onUpdateReviewer, onDeleteReviewer }) {
  const [revName, setRevName] = useState('');
  const [revLanguages, setRevLanguages] = useState(DEFAULT_NEW_REVIEWER_LANGS);

  const allSelected = REVIEWER_LANGUAGES.every((lang) =>
    revLanguages.some((l) => l.toLowerCase() === lang.toLowerCase())
  );

  const toggleNewLang = (lang) => {
    setRevLanguages((prev) => {
      const exists = prev.some((l) => l.toLowerCase() === lang.toLowerCase());
      return exists
        ? prev.filter((l) => l.toLowerCase() !== lang.toLowerCase())
        : [...prev, lang];
    });
  };

  const handleToggleAllNew = () => {
    setRevLanguages(allSelected ? [] : [...REVIEWER_LANGUAGES]);
  };

  const handleAddSubmit = (e) => {
    e.preventDefault();
    const trimmed = revName.trim();
    if (!trimmed || revLanguages.length === 0) return;

    onAddReviewer?.({
      id: `rev-${Date.now()}`,
      name: trimmed,
      urlPattern: `https://www.youtube.com/results?search_query=${encodeURIComponent(trimmed)}+{title}`,
      languages: revLanguages.map((l) => l.toLowerCase()),
    });
    setRevName('');
    setRevLanguages(DEFAULT_NEW_REVIEWER_LANGS);
  };

  const handleToggleExistingLanguage = (reviewer, lang) => {
    const langLower = lang.toLowerCase();
    const current = Array.isArray(reviewer.languages) ? reviewer.languages : [];
    const exists = current.some((l) => l.toLowerCase() === langLower);
    const nextLangs = exists
      ? current.filter((l) => l.toLowerCase() !== langLower)
      : [...current, langLower];
    onUpdateReviewer?.({ ...reviewer, languages: nextLangs });
  };

  return (
    <section className="settings-card" id="settings-reviewers-card">
      <h2>Trusted YouTube Reviewers</h2>
      <p className="settings-card-subtitle">
        Manage YouTube channels surfaced on title cards for instant review lookups, filtered by language.
      </p>

      <div className="channel-list">
        {reviewers.map((rev) => {
          const langs = Array.isArray(rev.languages) ? rev.languages : [];
          return (
            <div
              className="channel-item"
              key={rev.id}
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.55rem' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
                <div>
                  <span className="channel-name">{rev.name}</span>
                  <div className="channel-pattern">Search: &ldquo;{rev.name} [title] review&rdquo;</div>
                </div>
                <button
                  id={`btn-del-reviewer-${rev.id}`}
                  type="button"
                  className="btn-icon"
                  onClick={() => onDeleteReviewer?.(rev.id)}
                  title={`Delete ${rev.name}`}
                  aria-label={`Delete ${rev.name}`}
                >
                  <Trash2 size={14} style={{ color: 'var(--error)' }} />
                </button>
              </div>

              <div className="filter-pills-row" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '0.5rem' }}>
                <span className="pill-group-label">Languages</span>
                {REVIEWER_LANGUAGES.map((lang) => {
                  const isTagged = langs.some((l) => l.toLowerCase() === lang.toLowerCase());
                  return (
                    <button
                      key={lang}
                      type="button"
                      className={`chip ${isTagged ? 'active' : ''}`}
                      aria-pressed={isTagged}
                      onClick={() => handleToggleExistingLanguage(rev, lang)}
                    >
                      {lang}
                    </button>
                  );
                })}
                {langs.length === 0 && (
                  <span className="settings-dirty-pill" style={{ marginLeft: 'auto' }}>
                    <AlertTriangle size={12} /> No languages selected
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <form onSubmit={handleAddSubmit} className="add-channel-form" id="add-reviewer-form">
        <div className="form-group form-col-span-2">
          <label className="form-label" htmlFor="reviewer-name-input">Reviewer / Channel Name</label>
          <input
            type="text"
            id="reviewer-name-input"
            className="form-input"
            placeholder="e.g. Tried & Refused Productions"
            value={revName}
            onChange={(e) => setRevName(e.target.value)}
            required
          />
        </div>
        <button
          type="submit"
          id="btn-add-reviewer"
          className="btn btn-primary"
          disabled={!revName.trim() || revLanguages.length === 0}
        >
          <Plus size={15} /> Add Channel
        </button>

        <div className="form-group form-col-span-3">
          <span className="form-label">Languages</span>
          <div className="filter-pills-row">
            <button
              type="button"
              className={`chip ${allSelected ? 'active' : ''}`}
              aria-pressed={allSelected}
              onClick={handleToggleAllNew}
            >
              All
            </button>
            {REVIEWER_LANGUAGES.map((lang) => {
              const isSelected = revLanguages.some((l) => l.toLowerCase() === lang.toLowerCase());
              return (
                <button
                  key={lang}
                  type="button"
                  className={`chip ${isSelected ? 'active' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => toggleNewLang(lang)}
                >
                  {lang}
                </button>
              );
            })}
          </div>
          {revLanguages.length === 0 && (
            <span style={{ fontSize: '0.75rem', color: 'var(--warning)', marginTop: '0.2rem' }}>
              Select at least one language to add this channel.
            </span>
          )}
        </div>
      </form>
    </section>
  );
}

function ManageLibrarySection({ shows, onDeleteShow }) {
  const [query, setQuery] = useState('');

  const movieCount = useMemo(
    () => shows.filter((s) => (s.type || 'movie') === 'movie').length,
    [shows]
  );
  const tvCount = shows.length - movieCount;

  const matchedShows = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];
    return shows.filter(
      (show) =>
        String(show.title || '').toLowerCase().includes(trimmed) ||
        (Array.isArray(show.genres) &&
          show.genres.some((g) => String(g).toLowerCase().includes(trimmed)))
    );
  }, [shows, query]);

  return (
    <section className="settings-card" id="settings-manage-shows-card">
      <h2>Manage Library Titles</h2>
      <p className="settings-card-subtitle">
        Search and remove movies or TV series from your database, including titles currently sieved out.
      </p>

      <div className="db-stats-row">
        <span className="db-stat-chip">
          <Film size={13} /> Movies: <strong style={{ color: 'var(--text-primary)' }}>{movieCount}</strong>
        </span>
        <span className="db-stat-chip">
          <Tv size={13} /> TV Shows: <strong style={{ color: 'var(--accent-text)' }}>{tvCount}</strong>
        </span>
        <span className="db-stat-chip">
          Total: <strong style={{ color: 'var(--text-primary)' }}>{shows.length}</strong>
        </span>
      </div>

      <div className="search-wrapper" style={{ marginBottom: query.trim() ? '0.9rem' : 0 }}>
        <Search className="search-icon" />
        <input
          type="text"
          className="search-input"
          placeholder="Search titles or genres to manage..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="search-clear-btn"
            onClick={() => setQuery('')}
            aria-label="Clear search"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {query.trim() && (
        <div className="db-title-results">
          {matchedShows.length === 0 ? (
            <p style={{ padding: '1rem', color: 'var(--text-muted)', textAlign: 'center', fontSize: '0.84rem', margin: 0 }}>
              No library titles match &ldquo;{query}&rdquo;
            </p>
          ) : (
            matchedShows.map((show) => {
              const formatted = formatSieveScore(show);
              const scoreLabel = formatted === 'N/A' ? 'Unrated' : `${formatted}/5`;
              return (
                <div key={show.id} className="db-title-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
                      {show.title}{' '}
                      <span style={{ fontSize: '0.76rem', fontWeight: 400, color: 'var(--text-muted)' }}>
                        ({show.year})
                      </span>
                      {show.totalSeasons ? (
                        <span className="badge" style={{ marginLeft: '0.4rem' }}>
                          {show.totalSeasons}S
                        </span>
                      ) : null}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {show.language} • {show.platform} • {show.type === 'tv' ? 'TV Series' : 'Movie'} • Sieve {scoreLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => onDeleteShow?.(show.id)}
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}

function BulkRefreshSection({ shows, bulkRefresh }) {
  const unratedCount = useMemo(() => shows.filter(isUnrated).length, [shows]);
  const isRunning = Boolean(bulkRefresh?.isRunning);
  const progress = bulkRefresh?.progress || { current: 0, total: 0, title: '' };
  const ratio = progress.total > 0 ? Math.min(1, progress.current / progress.total) : 0;

  return (
    <section className="settings-card" id="settings-bulk-refresh-card">
      <h2>Bulk Ratings Sync</h2>
      <p className="settings-card-subtitle">
        Refresh IMDb, Rotten Tomatoes (including TV seasons), and Letterboxd scores in the background. You can switch tabs freely while sync runs.
      </p>

      {isRunning ? (
        <div className="bulk-progress-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', fontSize: '0.84rem' }}>
            <span style={{ fontWeight: 600, color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
              <RotateCw size={14} className="is-spinning" style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Refreshing &ldquo;{progress.title || 'titles'}&rdquo;
              </span>
            </span>
            <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>
              {progress.current} / {progress.total}
            </span>
          </div>

          <div className="bulk-progress-track">
            <div
              className="bulk-progress-fill"
              style={{
                width: '100%',
                transformOrigin: 'left center',
                transform: `scaleX(${ratio})`,
                transition: 'transform 200ms var(--ease-out)',
              }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => bulkRefresh?.cancel?.()}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={unratedCount === 0}
            onClick={() => bulkRefresh?.start?.(shows, { onlyUnrated: true })}
          >
            <RotateCw size={15} />
            Refresh Missing / Unrated Only ({unratedCount})
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={shows.length === 0}
            onClick={() => bulkRefresh?.start?.(shows, { onlyUnrated: false })}
          >
            <RotateCw size={15} />
            Refresh All ({shows.length})
          </button>
        </div>
      )}
    </section>
  );
}

function BackupResetSection({
  shows,
  reviewers,
  watchlist,
  watchedHistory,
  onImportData,
  onResetData,
}) {
  const { triggerToast } = useToast();
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const handleExportClick = () => {
    const dataStr = serializeBundle({ shows, reviewers, watchlist, watchedHistory });
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `flicksieve-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    triggerToast('Backup JSON exported.', 'success');
  };

  const applyImportedText = (text) => {
    try {
      const parsed = JSON.parse(text);
      const ok = onImportData?.(parsed);
      if (ok) {
        setImportJson('');
        setShowPasteBox(false);
      }
      return Boolean(ok);
    } catch {
      triggerToast('Invalid JSON file. Please check the format and try again.', 'error');
      return false;
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        applyImportedText(reader.result);
      }
    };
    reader.onerror = () => {
      triggerToast('Could not read the selected file.', 'error');
    };
    reader.readAsText(file);
  };

  const handlePasteImport = (e) => {
    e.preventDefault();
    if (!importJson.trim()) return;
    applyImportedText(importJson);
  };

  return (
    <section className="settings-card" id="settings-sync-card">
      <h2>Backup, Restore &amp; Reset</h2>
      <p className="settings-card-subtitle">
        Export your complete FlickSieve library, reviewers, watchlist, and history to a JSON file, or restore from a previous backup.
      </p>

      <div className="db-sync-grid">
        <div className="db-sync-box">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Download size={18} style={{ color: 'var(--accent-text)' }} />
            <h4>Export Backup</h4>
          </div>
          <p>Download all shows, reviewers, watchlist progress, and watch logs as a portable JSON file.</p>
          <button id="btn-export-db" type="button" className="btn btn-secondary" onClick={handleExportClick}>
            <Download size={14} /> Export JSON
          </button>
        </div>

        <div className="db-sync-box">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Upload size={18} style={{ color: 'var(--accent-text)' }} />
            <h4>Restore Backup</h4>
          </div>
          <p>Import a previously exported FlickSieve JSON backup file.</p>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="file-upload-btn">
              <Upload size={14} />
              Choose JSON File
              <input type="file" accept=".json,application/json" onChange={handleFileChange} />
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowPasteBox((v) => !v)}
            >
              <FileJson size={13} /> {showPasteBox ? 'Hide paste' : 'Paste JSON'}
            </button>
          </div>

          {showPasteBox && (
            <form onSubmit={handlePasteImport} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <textarea
                className="form-input form-input-mono"
                rows="3"
                placeholder="Paste backup JSON content here..."
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
              />
              <button
                id="btn-import-db"
                type="submit"
                className="btn btn-secondary btn-sm"
                disabled={!importJson.trim()}
              >
                Import Pasted JSON
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="danger-zone-row">
        <div>
          <h4 style={{ color: 'var(--error)', display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.92rem' }}>
            <AlertTriangle size={15} /> Danger Zone
          </h4>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
            Reset all application data back to factory defaults.
          </p>
        </div>

        {showResetConfirm ? (
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowResetConfirm(false)}
            >
              Cancel
            </button>
            <button
              id="btn-confirm-reset"
              type="button"
              className="btn btn-danger-solid btn-sm"
              onClick={() => {
                onResetData?.();
                setShowResetConfirm(false);
              }}
            >
              Yes, Reset All
            </button>
          </div>
        ) : (
          <button
            id="btn-trigger-reset"
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => setShowResetConfirm(true)}
          >
            <RotateCcw size={13} /> Reset All Data
          </button>
        )}
      </div>
    </section>
  );
}

export default function Settings({
  reviewers = [],
  onAddReviewer,
  onUpdateReviewer,
  onDeleteReviewer,
  shows = [],
  watchlist = [],
  watchedHistory = [],
  onDeleteShow,
  onImportData,
  onResetData,
  theme = 'amethyst',
  onChangeTheme,
  dataFolder = '',
  onUpdateDataFolder,
  bulkRefresh,
}) {
  return (
    <div className="settings-container">
      <DataFolderSection dataFolder={dataFolder} onUpdateDataFolder={onUpdateDataFolder} />
      <AppearanceSection theme={theme} onChangeTheme={onChangeTheme} />
      <ReviewersSection
        reviewers={reviewers}
        onAddReviewer={onAddReviewer}
        onUpdateReviewer={onUpdateReviewer}
        onDeleteReviewer={onDeleteReviewer}
      />
      <ManageLibrarySection shows={shows} onDeleteShow={onDeleteShow} />
      <BulkRefreshSection shows={shows} bulkRefresh={bulkRefresh} />
      <BackupResetSection
        shows={shows}
        reviewers={reviewers}
        watchlist={watchlist}
        watchedHistory={watchedHistory}
        onImportData={onImportData}
        onResetData={onResetData}
      />
    </div>
  );
}
