import React, { useReducer, useRef, useEffect, useMemo } from 'react';
import {
  Film,
  Tv,
  Plus,
  Pencil,
  Sparkles,
  Search,
  X,
  Loader2,
  Check,
  AlertCircle,
} from 'lucide-react';
import { searchImdb } from '../services/metadataClient.js';
import { enrichShow } from '../domain/showEnrichment.js';
import { createShowRecord } from '../domain/libraryData.js';
import { showIdentityKey } from '../domain/sieve.js';
import { useModalBehavior } from '../hooks/useModalBehavior.js';

const KNOWN_LANGUAGES = ['Tamil', 'Malayalam', 'Hindi', 'English'];
const KNOWN_PLATFORMS = [
  'Netflix',
  'Prime Video',
  'JioCinema',
  'Disney+ Hotstar',
  'SonyLIV',
  'Rent',
];

function matchKnownOption(value, options, fallback) {
  if (!value) return { selected: fallback, custom: '' };
  const lower = String(value).trim().toLowerCase();
  const match = options.find((opt) => opt.toLowerCase() === lower);
  if (match) return { selected: match, custom: '' };
  return { selected: 'Other', custom: String(value).trim() };
}

function normalizeDateInput(val) {
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const parsed = Date.parse(val);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed).toISOString().slice(0, 10);
}

function createInitialState({ defaultMediaType = 'movie', editingShow = null } = {}) {
  if (editingShow) {
    const lang = matchKnownOption(editingShow.language, KNOWN_LANGUAGES, 'Tamil');
    const plat = matchKnownOption(editingShow.platform, KNOWN_PLATFORMS, 'Netflix');
    const r = editingShow.ratings || {};
    return {
      title: editingShow.title || '',
      type: editingShow.type === 'tv' ? 'tv' : 'movie',
      language: lang.selected,
      customLanguage: lang.custom,
      year:
        editingShow.year !== null && editingShow.year !== undefined
          ? String(editingShow.year)
          : String(new Date().getFullYear()),
      platform: plat.selected,
      customPlatform: plat.custom,
      releaseDate: normalizeDateInput(editingShow.releaseDate),
      genres: Array.isArray(editingShow.genres) ? editingShow.genres.join(', ') : '',
      overview:
        editingShow.overview && editingShow.overview !== 'No overview available.'
          ? editingShow.overview
          : '',
      ratingImdb: r.imdb !== null && r.imdb !== undefined ? String(r.imdb) : '',
      ratingRT:
        r.rottenTomatoes !== null && r.rottenTomatoes !== undefined
          ? String(r.rottenTomatoes)
          : '',
      ratingRTAudience:
        r.rottenTomatoesAudience !== null && r.rottenTomatoesAudience !== undefined
          ? String(r.rottenTomatoesAudience)
          : '',
      ratingLboxd:
        r.letterboxd !== null && r.letterboxd !== undefined ? String(r.letterboxd) : '',
      totalSeasons:
        editingShow.totalSeasons !== null && editingShow.totalSeasons !== undefined
          ? String(editingShow.totalSeasons)
          : '',
      seasons: Array.isArray(editingShow.seasons) ? editingShow.seasons : [],
      posterUrl: editingShow.posterUrl || '',
      imdbId: editingShow.imdbId || '',
      letterboxdSlug: editingShow.letterboxdSlug || '',
      rottenTomatoesUrl: editingShow.rottenTomatoesUrl || '',
      trailerUrl: editingShow.youtubeTrailer || '',
      imgError: false,
      searchQuery: '',
      searchResults: [],
      isSearching: false,
      searchError: '',
      isFetchingDetails: false,
    };
  }

  return {
    title: '',
    type: defaultMediaType === 'tv' ? 'tv' : 'movie',
    language: 'Tamil',
    customLanguage: '',
    year: String(new Date().getFullYear()),
    platform: 'Netflix',
    customPlatform: '',
    releaseDate: '',
    genres: '',
    overview: '',
    ratingImdb: '',
    ratingRT: '',
    ratingRTAudience: '',
    ratingLboxd: '',
    totalSeasons: '',
    seasons: [],
    posterUrl: '',
    imdbId: '',
    letterboxdSlug: '',
    rottenTomatoesUrl: '',
    trailerUrl: '',
    imgError: false,
    searchQuery: '',
    searchResults: [],
    isSearching: false,
    searchError: '',
    isFetchingDetails: false,
  };
}

function addTitleReducer(state, action) {
  switch (action.type) {
    case 'SET_FIELD':
      return {
        ...state,
        [action.field]: action.value,
        ...(action.field === 'posterUrl' ? { imgError: false } : null),
      };
    case 'SET_IMG_ERROR':
      return { ...state, imgError: action.value };
    case 'SEARCH_START':
      return { ...state, isSearching: true, searchError: '', searchResults: [] };
    case 'SEARCH_SUCCESS':
      return {
        ...state,
        isSearching: false,
        searchResults: action.results,
        searchError:
          action.results.length === 0
            ? 'No titles found on IMDb matching your query.'
            : '',
      };
    case 'SEARCH_ERROR':
      return {
        ...state,
        isSearching: false,
        searchError: action.error || 'Error searching IMDb. Please try again.',
      };
    case 'SELECT_SEARCH_RESULT':
      return {
        ...state,
        searchResults: [],
        searchQuery: '',
        searchError: '',
        title: action.title,
        type: action.isTv ? 'tv' : 'movie',
        year: action.year ? String(action.year) : state.year,
        posterUrl: action.posterUrl || '',
        imgError: false,
        imdbId: action.imdbId || '',
        letterboxdSlug: '',
        rottenTomatoesUrl: '',
        ratingImdb: '',
        ratingRT: '',
        ratingRTAudience: '',
        ratingLboxd: '',
        totalSeasons: '',
        seasons: [],
        isFetchingDetails: true,
      };
    case 'APPLY_ENRICHMENT': {
      const p = action.patch || {};
      const r = p.ratings || {};
      const nextLang = p.language
        ? matchKnownOption(p.language, KNOWN_LANGUAGES, state.language)
        : { selected: state.language, custom: state.customLanguage };
      const nextPoster = p.posterUrl || state.posterUrl;
      return {
        ...state,
        isFetchingDetails: false,
        imdbId: p.imdbId || state.imdbId,
        year: p.year ? String(p.year) : state.year,
        overview: p.overview || state.overview,
        genres:
          Array.isArray(p.genres) && p.genres.length > 0
            ? p.genres.join(', ')
            : state.genres,
        language: nextLang.selected,
        customLanguage: nextLang.custom,
        releaseDate: normalizeDateInput(p.releaseDate) || state.releaseDate,
        posterUrl: nextPoster,
        imgError: nextPoster !== state.posterUrl ? false : state.imgError,
        letterboxdSlug: p.letterboxdSlug || state.letterboxdSlug,
        rottenTomatoesUrl: p.rottenTomatoesUrl || state.rottenTomatoesUrl,
        seasons: Array.isArray(p.seasons) && p.seasons.length > 0 ? p.seasons : state.seasons,
        totalSeasons:
          p.totalSeasons !== null && p.totalSeasons !== undefined
            ? String(p.totalSeasons)
            : state.totalSeasons,
        ratingImdb:
          r.imdb !== null && r.imdb !== undefined ? String(r.imdb) : state.ratingImdb,
        ratingRT:
          r.rottenTomatoes !== null && r.rottenTomatoes !== undefined
            ? String(r.rottenTomatoes)
            : state.ratingRT,
        ratingRTAudience:
          r.rottenTomatoesAudience !== null && r.rottenTomatoesAudience !== undefined
            ? String(r.rottenTomatoesAudience)
            : state.ratingRTAudience,
        ratingLboxd:
          r.letterboxd !== null && r.letterboxd !== undefined
            ? String(r.letterboxd)
            : state.ratingLboxd,
      };
    }
    case 'ENRICHMENT_DONE':
      return { ...state, isFetchingDetails: false };
    default:
      return state;
  }
}

function AddTitleModalInner({
  onClose,
  onAddShow,
  onUpdateShow,
  editingShow,
  existingShows,
  onEditExisting,
  defaultMediaType,
}) {
  const isEditMode = Boolean(editingShow);
  const [state, dispatch] = useReducer(
    addTitleReducer,
    { defaultMediaType, editingShow },
    createInitialState
  );

  const searchInputRef = useRef(null);
  const titleInputRef = useRef(null);
  const searchAbortRef = useRef(null);
  const detailsAbortRef = useRef(null);
  const requestIdRef = useRef(0);

  useModalBehavior({
    isOpen: true,
    onClose,
    initialFocusRef: isEditMode ? titleInputRef : searchInputRef,
  });

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      detailsAbortRef.current?.abort();
    };
  }, []);

  // Build O(1) duplicate lookup map across existing library shows
  const existingLookup = useMemo(() => {
    const byKey = new Map();
    const byImdb = new Map();
    for (const s of existingShows) {
      if (!s) continue;
      if (editingShow && s.id === editingShow.id) continue;
      const key = showIdentityKey(s);
      if (key) byKey.set(key, s);
      if (s.imdbId) byImdb.set(String(s.imdbId).trim().toLowerCase(), s);
    }
    return { byKey, byImdb };
  }, [existingShows, editingShow]);

  const findDuplicate = (candidate) => {
    if (!candidate) return null;
    if (candidate.imdbId) {
      const hit = existingLookup.byImdb.get(String(candidate.imdbId).trim().toLowerCase());
      if (hit) return hit;
    }
    const key = showIdentityKey(candidate);
    return key ? existingLookup.byKey.get(key) || null : null;
  };

  const formDuplicate = useMemo(() => {
    if (isEditMode || (!state.title.trim() && !state.imdbId.trim())) return null;
    const candidate = {
      imdbId: state.imdbId.trim() || null,
      title: state.title.trim(),
      year: state.year.trim(),
    };
    if (candidate.imdbId) {
      const hit = existingLookup.byImdb.get(candidate.imdbId.toLowerCase());
      if (hit) return hit;
    }
    const key = showIdentityKey(candidate);
    return key ? existingLookup.byKey.get(key) || null : null;
  }, [isEditMode, state.title, state.year, state.imdbId, existingLookup]);

  const setField = (field) => (e) => {
    dispatch({ type: 'SET_FIELD', field, value: e.target.value });
  };

  const handleAutofillSearch = async () => {
    const query = state.searchQuery.trim();
    if (!query) return;

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    dispatch({ type: 'SEARCH_START' });
    try {
      const matches = await searchImdb(query, { signal: controller.signal });
      if (controller.signal.aborted) return;

      const sorted = [...matches];
      if (state.type === 'tv') {
        sorted.sort((a, b) => {
          const aTv = a.type === 'tvSeries' || a.type === 'tvMiniSeries';
          const bTv = b.type === 'tvSeries' || b.type === 'tvMiniSeries';
          return aTv === bTv ? 0 : aTv ? -1 : 1;
        });
      }
      dispatch({ type: 'SEARCH_SUCCESS', results: sorted });
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      console.error('Error searching IMDb:', err);
      dispatch({ type: 'SEARCH_ERROR', error: 'Error searching IMDb. Please try again.' });
    }
  };

  const handleSelectSearchResult = async (result) => {
    detailsAbortRef.current?.abort();
    const controller = new AbortController();
    detailsAbortRef.current = controller;
    const reqId = ++requestIdRef.current;

    const title = result.title || result.primaryTitle || '';
    const year = result.year || result.startYear || '';
    const isTv =
      result.type === 'tvSeries' ||
      result.type === 'tvMiniSeries' ||
      result.type === 'tv' ||
      state.type === 'tv';
    const posterUrl = result.posterUrl || result.primaryImage?.url || '';

    dispatch({
      type: 'SELECT_SEARCH_RESULT',
      title,
      year,
      isTv,
      posterUrl,
      imdbId: result.id || '',
    });

    try {
      const { patch } = await enrichShow(
        {
          title,
          year: year ? Number(year) : null,
          type: isTv ? 'tv' : 'movie',
          imdbId: result.id || null,
          posterUrl: posterUrl || null,
        },
        { overwriteExisting: true, signal: controller.signal }
      );
      if (reqId !== requestIdRef.current || controller.signal.aborted) return;
      dispatch({ type: 'APPLY_ENRICHMENT', patch });
    } catch (err) {
      if (err?.name === 'AbortError' || reqId !== requestIdRef.current) return;
      console.error('Error enriching selected title:', err);
      dispatch({ type: 'ENRICHMENT_DONE' });
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!state.title.trim()) return;

    const record = createShowRecord(
      {
        title: state.title,
        type: state.type,
        language: state.language,
        customLanguage: state.customLanguage,
        year: state.year,
        platform: state.platform,
        customPlatform: state.customPlatform,
        releaseDate: state.releaseDate,
        genres: state.genres,
        overview: state.overview,
        ratingImdb: state.ratingImdb,
        ratingRT: state.ratingRT,
        ratingRTAudience: state.ratingRTAudience,
        ratingLboxd: state.ratingLboxd,
        totalSeasons: state.totalSeasons,
        seasons: state.seasons,
        posterUrl: state.posterUrl,
        imdbId: state.imdbId,
        letterboxdSlug: state.letterboxdSlug,
        rottenTomatoesUrl: state.rottenTomatoesUrl,
        trailerUrl: state.trailerUrl,
      },
      { existingShow: editingShow || null }
    );

    if (isEditMode) {
      onUpdateShow?.(record);
    } else {
      onAddShow?.(record);
    }
    onClose();
  };

  return (
    <div
      className="scrape-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-title-modal-heading"
    >
      <div
        className="scrape-modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '660px' }}
      >
        <div className="scrape-modal-header">
          <h3 id="add-title-modal-heading">
            {isEditMode ? <Pencil size={17} /> : <Plus size={18} />}
            <span>{isEditMode ? 'Edit Title' : 'Add Title to Library'}</span>
          </h3>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="scrape-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Smart IMDb Autofill */}
          <div className="autofill-box">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.35rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <Sparkles size={14} style={{ color: 'var(--accent-text)' }} />
                Smart IMDb Autofill
              </h4>
              {state.isFetchingDetails && (
                <span className="enrichment-pill">
                  <Loader2 size={13} className="is-spinning" />
                  Fetching IMDb, RT &amp; Letterboxd…
                </span>
              )}
            </div>
            <p style={{ margin: '0 0 0.7rem 0', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              Search for any movie or TV series to populate synopsis, year, genres, poster, and ratings automatically.
            </p>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                ref={searchInputRef}
                type="text"
                placeholder="e.g. Maharaja, Inception, Breaking Bad..."
                className="form-input"
                value={state.searchQuery}
                onChange={setField('searchQuery')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAutofillSearch();
                  }
                }}
              />
              <button
                type="button"
                onClick={handleAutofillSearch}
                className="btn btn-secondary"
                disabled={state.isSearching || !state.searchQuery.trim()}
              >
                {state.isSearching ? (
                  <Loader2 size={14} className="is-spinning" />
                ) : (
                  <Search size={14} />
                )}
                {state.isSearching ? 'Searching…' : 'Search'}
              </button>
            </div>

            {state.searchError && (
              <p style={{ color: 'var(--error)', fontSize: '0.76rem', margin: '0.5rem 0 0 0' }}>
                {state.searchError}
              </p>
            )}

            {state.searchResults.length > 0 && (
              <div className="imdb-search-results">
                {state.searchResults.map((result) => {
                  const duplicate = findDuplicate({
                    imdbId: result.id,
                    title: result.primaryTitle || result.title,
                    year: result.startYear || result.year,
                  });
                  const thumb = result.primaryImage?.url || result.posterUrl;
                  return (
                    <div
                      key={result.id}
                      className="imdb-search-result"
                      role="button"
                      tabIndex={0}
                      onClick={() => handleSelectSearchResult(result)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectSearchResult(result);
                        }
                      }}
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt=""
                          style={{ width: '28px', height: '42px', objectFit: 'cover', borderRadius: '3px', flexShrink: 0 }}
                        />
                      ) : (
                        <div
                          style={{
                            width: '28px',
                            height: '42px',
                            borderRadius: '3px',
                            backgroundColor: 'var(--bg-tertiary)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--text-muted)',
                            flexShrink: 0,
                          }}
                        >
                          {result.type === 'tvSeries' ? <Tv size={13} /> : <Film size={13} />}
                        </div>
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                          {result.primaryTitle}
                          <span style={{ color: 'var(--text-muted)', fontWeight: 400, marginLeft: '0.4rem' }}>
                            ({result.startYear || 'N/A'}) • {result.type === 'tvSeries' ? 'TV' : 'Movie'}
                          </span>
                        </div>
                        {result.actors && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {result.actors}
                          </div>
                        )}
                      </div>
                      {duplicate && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
                          <span className="badge" style={{ color: 'var(--warning)', borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-soft)' }}>
                            Already in library
                          </span>
                          {onEditExisting && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditExisting(duplicate);
                              }}
                            >
                              Edit existing
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {formDuplicate && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                padding: '0.65rem 0.85rem',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--warning-soft)',
                border: '1px solid var(--warning-border)',
                fontSize: '0.8rem',
                color: 'var(--text-primary)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                <AlertCircle size={15} style={{ color: 'var(--warning)', flexShrink: 0 }} />
                <span>
                  <strong>{formDuplicate.title}</strong> ({formDuplicate.year}) is already in your library.
                </span>
              </span>
              {onEditExisting && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onEditExisting(formDuplicate)}
                >
                  Edit existing
                </button>
              )}
            </div>
          )}

          {/* Main Form */}
          <form onSubmit={handleSubmit} className="modal-form-grid">
            <div className="form-group form-col-full">
              <label className="form-label" htmlFor="modal-show-title">Title *</label>
              <input
                ref={titleInputRef}
                type="text"
                id="modal-show-title"
                className="form-input"
                required
                placeholder="e.g. Maharaja"
                value={state.title}
                onChange={setField('title')}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="modal-show-type">Format</label>
              <select
                id="modal-show-type"
                className="form-input"
                value={state.type}
                onChange={setField('type')}
              >
                <option value="movie">Movie</option>
                <option value="tv">TV Series</option>
              </select>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="modal-show-year">Release Year</label>
              <input
                type="number"
                id="modal-show-year"
                className="form-input"
                min="1880"
                max="2100"
                value={state.year}
                onChange={setField('year')}
              />
            </div>

            {state.type === 'tv' && (
              <div className="form-group">
                <label className="form-label" htmlFor="modal-show-seasons">Total Seasons</label>
                <input
                  type="number"
                  id="modal-show-seasons"
                  className="form-input"
                  min="1"
                  placeholder="e.g. 5"
                  value={state.totalSeasons}
                  onChange={setField('totalSeasons')}
                />
              </div>
            )}

            {state.type === 'tv' && state.seasons.length > 0 && (
              <div
                className="form-group form-col-full"
                style={{
                  padding: '0.6rem 0.75rem',
                  background: 'var(--accent-soft)',
                  border: '1px solid var(--accent-border)',
                  borderRadius: 'var(--radius-md)',
                  fontSize: '0.78rem',
                }}
              >
                <span style={{ fontWeight: 600, color: 'var(--accent-text)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Check size={14} /> Rotten Tomatoes Season Ratings Loaded
                </span>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
                  {state.seasons.map((s, idx) => (
                    <span key={s.season ?? idx} className="badge">
                      {s.season}:
                      {s.criticScore !== null && s.criticScore !== undefined ? ` Critics ${s.criticScore}%` : ''}
                      {s.audienceScore !== null && s.audienceScore !== undefined ? ` · Aud ${s.audienceScore}%` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="form-group">
              <label className="form-label" htmlFor="modal-show-lang">Language</label>
              <select
                id="modal-show-lang"
                className="form-input"
                value={state.language}
                onChange={setField('language')}
              >
                <option value="Tamil">Tamil (Native)</option>
                <option value="Malayalam">Malayalam</option>
                <option value="Hindi">Hindi</option>
                <option value="English">English</option>
                <option value="Other">Other Language…</option>
              </select>
              {state.language === 'Other' && (
                <input
                  type="text"
                  placeholder="Type language..."
                  className="form-input"
                  style={{ marginTop: '0.4rem' }}
                  value={state.customLanguage}
                  onChange={setField('customLanguage')}
                  required
                />
              )}
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="modal-show-platform">Streaming Platform</label>
              <select
                id="modal-show-platform"
                className="form-input"
                value={state.platform}
                onChange={setField('platform')}
              >
                <option value="Netflix">Netflix</option>
                <option value="Prime Video">Prime Video</option>
                <option value="JioCinema">JioCinema</option>
                <option value="Disney+ Hotstar">Disney+ Hotstar</option>
                <option value="SonyLIV">SonyLIV</option>
                <option value="Rent">Rent (YouTube/Google Play)</option>
                <option value="Other">Other Platform…</option>
              </select>
              {state.platform === 'Other' && (
                <input
                  type="text"
                  placeholder="Type platform..."
                  className="form-input"
                  style={{ marginTop: '0.4rem' }}
                  value={state.customPlatform}
                  onChange={setField('customPlatform')}
                  required
                />
              )}
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="modal-show-date">Release Date</label>
              <input
                type="date"
                id="modal-show-date"
                className="form-input"
                value={state.releaseDate}
                onChange={setField('releaseDate')}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="modal-show-genres">Genres (comma separated)</label>
              <input
                type="text"
                id="modal-show-genres"
                className="form-input"
                placeholder="e.g. Action, Thriller, Drama"
                value={state.genres}
                onChange={setField('genres')}
              />
            </div>

            <div className="form-group form-col-full">
              <span className="form-label">Ratings</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.5rem' }}>
                <div>
                  <label className="form-label" htmlFor="modal-rating-imdb" style={{ fontSize: '0.7rem' }}>IMDb (/10)</label>
                  <input id="modal-rating-imdb" type="number" step="0.1" min="0" max="10" className="form-input" placeholder="8.3" value={state.ratingImdb} onChange={setField('ratingImdb')} />
                </div>
                <div>
                  <label className="form-label" htmlFor="modal-rating-rt" style={{ fontSize: '0.7rem' }}>RT Critics (%)</label>
                  <input id="modal-rating-rt" type="number" min="0" max="100" className="form-input" placeholder="95" value={state.ratingRT} onChange={setField('ratingRT')} />
                </div>
                <div>
                  <label className="form-label" htmlFor="modal-rating-rta" style={{ fontSize: '0.7rem' }}>RT Aud (%)</label>
                  <input id="modal-rating-rta" type="number" min="0" max="100" className="form-input" placeholder="90" value={state.ratingRTAudience} onChange={setField('ratingRTAudience')} />
                </div>
                <div>
                  <label className="form-label" htmlFor="modal-rating-lb" style={{ fontSize: '0.7rem' }}>Letterboxd (/5)</label>
                  <input id="modal-rating-lb" type="number" step="0.01" min="0" max="5" className="form-input" placeholder="4.1" value={state.ratingLboxd} onChange={setField('ratingLboxd')} />
                </div>
              </div>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="modal-imdb-id">IMDb ID</label>
              <input id="modal-imdb-id" type="text" className="form-input form-input-mono" placeholder="tt26548265" value={state.imdbId} onChange={setField('imdbId')} />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="modal-lb-slug">Letterboxd Slug</label>
              <input id="modal-lb-slug" type="text" className="form-input form-input-mono" placeholder="maharaja-2024" value={state.letterboxdSlug} onChange={setField('letterboxdSlug')} />
            </div>

            <div className="form-group form-col-full">
              <label className="form-label" htmlFor="modal-poster-url">Poster URL</label>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <div className="watchlist-poster-thumb" style={{ width: '40px', height: '60px' }}>
                  {state.posterUrl && !state.imgError ? (
                    <img
                      src={state.posterUrl}
                      alt=""
                      onError={() => dispatch({ type: 'SET_IMG_ERROR', value: true })}
                    />
                  ) : state.type === 'tv' ? (
                    <Tv size={16} />
                  ) : (
                    <Film size={16} />
                  )}
                </div>
                <input
                  id="modal-poster-url"
                  type="url"
                  className="form-input"
                  placeholder="https://..."
                  value={state.posterUrl}
                  onChange={setField('posterUrl')}
                />
              </div>
            </div>

            <div className="form-group form-col-full">
              <label className="form-label" htmlFor="modal-trailer-url">Trailer Link (YouTube)</label>
              <input
                id="modal-trailer-url"
                type="url"
                className="form-input"
                placeholder="https://..."
                value={state.trailerUrl}
                onChange={setField('trailerUrl')}
              />
            </div>

            <div className="form-group form-col-full">
              <label className="form-label" htmlFor="modal-overview">Synopsis / Plot</label>
              <textarea
                id="modal-overview"
                className="form-input"
                rows="2"
                placeholder="Describe the title..."
                value={state.overview}
                onChange={setField('overview')}
              />
            </div>

            <div className="form-col-full" style={{ display: 'flex', flexDirection: 'row', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '0.25rem' }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                {state.isFetchingDetails ? (
                  <>
                    <Loader2 size={14} className="is-spinning" />
                    Fetching ratings…
                  </>
                ) : isEditMode ? (
                  'Save Changes'
                ) : (
                  'Add Title'
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export default function AddTitleModal({
  isOpen,
  onClose,
  onAddShow,
  onUpdateShow,
  editingShow = null,
  existingShows = [],
  onEditExisting,
  defaultMediaType = 'movie',
}) {
  if (!isOpen) return null;
  const modalKey = editingShow ? `edit-${editingShow.id}` : `add-${defaultMediaType}`;
  return (
    <AddTitleModalInner
      key={modalKey}
      onClose={onClose}
      onAddShow={onAddShow}
      onUpdateShow={onUpdateShow}
      editingShow={editingShow}
      existingShows={existingShows}
      onEditExisting={onEditExisting}
      defaultMediaType={defaultMediaType}
    />
  );
}
