# Changelog

All notable changes to FlickSieve are documented here.

## [0.2.1] - 2026-11-28

### Fixed
- **Rotten Tomatoes audience & season scores**: Updated `fetch_rottentomatoes.py` to read RT's `scorePercent` field (with `score`, `overlay`, and DOM `rt-text` fallbacks) so Popcornmeter audience scores, Tomatometer scores, and TV season breakdowns populate reliably again, and added Unicode-normalized title + year-proximity matching.
- **Letterboxd lookup & false-positive prevention**: Replaced slow multi-request `letterboxdpy` scraping in `fetch_letterboxd.py` and `discover_indian.py` with direct `curl_cffi` IMDb redirect resolution (`/imdb/<id>/`) and single-request JSON-LD parsing, eliminating false-positive short-film matches on TV shows and restoring missing `year` and `genres`.
- **Packaged macOS app & Python `.venv` resilience**: Fixed `src-tauri/src/lib.rs` to check Tauri v2's `_up_/scripts/` resource directory, validate Python module imports before selecting an interpreter, and auto-bootstrap `~/.flicksieve/venv` from bundled `requirements.txt` in release builds; updated `scripts/setup_python.js` to repair `.venv` after system Python upgrades.
- **Frontend & CLI sync**: Resolved missing `imdbId` prior to Letterboxd lookups, added OMDb Rotten Tomatoes critic fallback, capped batch import concurrency to 3 workers, surfaced warning toast notifications when scrapers fail, added Rotten Tomatoes syncing to `npm run sync-ratings`, routed `ShowCard` YouTube review links through `openExternalUrl`, fixed hardcoded year/month filters in `discover_at_home.py` and `scrape_91mobiles.py`, and resolved all ESLint warnings.

## [0.2.0] - 2026-09-06

### Added
- **Sieve India** — critic-first discovery of Tamil, Telugu, Malayalam and Hindi
  films from 11 handpicked press outlets (The Indian Express, 123Telugu, Bollywood
  Hungama, NDTV, News18, MovieCrow, OnManorama, and the four Times of India
  language desks). Ranked by professional critic star ratings across a 3- or
  6-month window; searchable and filterable by verdict, language and outlet count.
  IMDb and Letterboxd are shown as context only. YouTube reviewers are an opt-in
  supplement.
- **TV series as a first-class media type** — per-season Rotten Tomatoes critic
  and audience scores, a season-ratings drawer on the show card, TV-aware Sieve
  scoring, and media-type-scoped watchlist / history.
- **Rotten Tomatoes "at home" discovery** — surfaces movies and TV that recently
  started streaming with a strong audience score.
- **Unified Discover surface** — one screen with four source tabs (Timeline · At
  Home · Weekly · India), replacing the previous split between the OTT tracker and
  a separate Sieve India tab.
- Test and lint harness: Vitest unit tests, a Python `unittest` suite, ESLint with
  `react-hooks`, and a CI workflow running all of them plus the build.
- `requirements.txt` as the single source of truth for Python scraper dependencies.
- `CHANGELOG.md`.

### Changed
- Upgraded to **React 19** and **Vite 8** (`@vitejs/plugin-react` 6, `lucide-react`
  1). `npm audit` is now clean.
- One canonical Sieve Score implementation (`src/utils/score.js`), replacing seven
  copies — one of which used the Rotten Tomatoes critics score where the others
  used the audience score, so the same title showed different stars on different
  tabs.
- The dev-server API middleware moved out of `vite.config.js` into
  `scripts/dev-api-plugin.js`; Python interpreter resolution is now
  cross-platform.
- Consolidated `App.jsx`: the duplicated Recommendations / Sieved Out views share
  `FilterBar` and `ShowGrid`; persistence writes are debounced; bulk imports flush
  in a single state update.
- App-wide toast notifications via context (replacing scattered `alert()` calls).
- CSS consistency pass: added classes that were referenced but never defined
  (Sieve India rendered partly unstyled), removed dead rules, and hoisted
  theme-breaking inline styles.

### Fixed
- Discover timeline "Today" / "Upcoming" badges used a hard-coded date and were
  permanently wrong.
- "At home" imports fabricated `language`, `genres` and `platform` for every
  title instead of letting the resolver fill them in.
- Same-named films from different years collided in the import selection state.
- Letterboxd lookups for TV shows could return an unrelated film's rating.
- The packaged desktop binary contained a hard-coded path to the developer's
  working tree and could prefer it over its own bundle.
- `npm run sync-ratings` wrote to the committed seed fixture instead of the live
  library.

## [0.1.4] and earlier

See the Git history.

[0.2.1]: https://github.com/Muthuveerappanv/flicksieve/releases/tag/v0.2.1
[0.2.0]: https://github.com/Muthuveerappanv/flicksieve/releases/tag/v0.2.0
