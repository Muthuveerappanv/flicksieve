import { execFile } from 'child_process';
import path from 'path';
import url from 'url';
import fs from 'fs';

import { scoreImdbMatch } from '../src/utils/imdbMatch.js';
import {
  expandTilde,
  resolveConfigPath,
  resolveDataFolder,
  writeFileAtomic,
} from './_fs.js';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');

/**
 * Path to the project's virtualenv Python interpreter, platform-aware.
 * Mirrors scripts/setup_python.js which creates `.venv\Scripts\` on Windows
 * and `.venv/bin/` everywhere else.
 */
export function venvPython() {
  return process.platform === 'win32'
    ? path.join(rootDir, '.venv', 'Scripts', 'python.exe')
    : path.join(rootDir, '.venv', 'bin', 'python3');
}

function scriptPath(name) {
  return path.join(rootDir, 'scripts', name);
}

function isValidFilename(filename) {
  if (!filename || typeof filename !== 'string') return false;
  if (filename.includes('\0') || filename.includes('/') || filename.includes('\\')) return false;
  if (filename === '.' || filename === '..') return false;
  return true;
}

function scraperEnv() {
  const env = {
    ...process.env,
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
  };
  const reviewersPath = path.join(resolveDataFolder(), 'reviewers.json');
  if (fs.existsSync(reviewersPath)) {
    env.FLICKSIEVE_REVIEWERS = reviewersPath;
  }
  return env;
}

function sendMethodNotAllowed(res, allowed) {
  res.statusCode = 405;
  res.setHeader('Allow', allowed);
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'Method Not Allowed' }));
}

/**
 * Vite dev-server plugin exposing the local `/api/*` routes that proxy the
 * Python scrapers and read/write the user's data folder. Only active in `vite`
 * / `vite dev`; the packaged Tauri app serves the same routes natively.
 */
export function devApiPlugin() {
  return {
    name: 'flicksieve-dev-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqUrl = new URL(req.url, 'http://localhost');
        const params = reqUrl.searchParams;

        if (reqUrl.pathname === '/api/config') {
          if (req.method === 'GET') {
            res.setHeader('Content-Type', 'application/json');
            const dataFolder = resolveDataFolder();
            res.end(JSON.stringify({ dataFolder }));
            return;
          }
          if (req.method === 'POST') {
            res.setHeader('Content-Type', 'application/json');
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => {
              try {
                const { dataFolder } = JSON.parse(body);
                if (!dataFolder || typeof dataFolder !== 'string' || !dataFolder.trim() || dataFolder.includes('\0')) {
                  res.statusCode = 400;
                  res.end(JSON.stringify({ error: 'dataFolder is required' }));
                  return;
                }

                const expandedPath = expandTilde(dataFolder);
                fs.mkdirSync(expandedPath, { recursive: true });

                const configPath = resolveConfigPath();
                let existing = {};
                if (fs.existsSync(configPath)) {
                  try {
                    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                      existing = parsed;
                    }
                  } catch {
                    existing = {};
                  }
                }
                existing.dataFolder = dataFolder;

                writeFileAtomic(configPath, JSON.stringify(existing, null, 2));
                res.end(JSON.stringify({ success: true }));
              } catch (e) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: e.message }));
              }
            });
            return;
          }
          sendMethodNotAllowed(res, 'GET, POST');
          return;
        }

        if (reqUrl.pathname === '/api/data') {
          if (req.method !== 'GET' && req.method !== 'POST') {
            sendMethodNotAllowed(res, 'GET, POST');
            return;
          }

          const filename = params.get('file');
          if (!isValidFilename(filename)) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid filename' }));
            return;
          }

          const folder = resolveDataFolder();
          const filePath = path.join(folder, filename);

          if (req.method === 'GET') {
            if (!fs.existsSync(filePath)) {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'NOT_FOUND' }));
              return;
            }
            res.setHeader('Content-Type', 'application/json');
            res.end(fs.readFileSync(filePath, 'utf-8'));
            return;
          }

          let body = '';
          req.on('data', chunk => { body += chunk; });
          req.on('end', () => {
            try {
              writeFileAtomic(filePath, body);
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: true }));
            } catch (e) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: e.message }));
            }
          });
          return;
        }

        if (reqUrl.pathname === '/api/letterboxd') {
          const query = params.get('query');
          const year = params.get('year') || '';
          const imdbId = params.get('imdb_id') || '';
          const isTv = params.get('is_tv') || 'false';

          if (!query) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Missing query parameter' }));
            return;
          }

          execFile(
            venvPython(),
            [scriptPath('fetch_letterboxd.py'), query, year, imdbId, isTv],
            { timeout: 30_000, maxBuffer: 5 * 1024 * 1024, env: scraperEnv() },
            (err, stdout, stderr) => {
              res.setHeader('Content-Type', 'application/json');
              if (err) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: err.message, stderr }));
                return;
              }
              res.end(stdout);
            }
          );
          return;
        }

        if (reqUrl.pathname === '/api/rottentomatoes') {
          const query = params.get('query');
          const year = params.get('year') || '';
          const isTv = params.get('is_tv') || 'false';

          if (!query) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Missing query parameter' }));
            return;
          }

          execFile(
            venvPython(),
            [scriptPath('fetch_rottentomatoes.py'), query, year, isTv],
            { timeout: 30_000, maxBuffer: 5 * 1024 * 1024, env: scraperEnv() },
            (err, stdout, stderr) => {
              res.setHeader('Content-Type', 'application/json');
              if (err) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: err.message, stderr }));
                return;
              }
              res.end(stdout);
            }
          );
          return;
        }

        if (reqUrl.pathname === '/api/discover-at-home') {
          const days = params.get('days') || 'None';
          const minAudience = params.get('min_audience') || 'None';
          const sort = params.get('sort') || 'None';
          const mediaType = params.get('media_type') || 'movie';

          execFile(
            venvPython(),
            [scriptPath('discover_at_home.py'), days, minAudience, sort, mediaType],
            { timeout: 300_000, maxBuffer: 10 * 1024 * 1024, env: scraperEnv() },
            (err, stdout, stderr) => {
              res.setHeader('Content-Type', 'application/json');
              if (err) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: err.message, stderr }));
                return;
              }
              res.end(stdout);
            }
          );
          return;
        }

        if (reqUrl.pathname === '/api/discover-indian') {
          const windowDays = params.get('window_days') || '90';
          const languages = params.get('languages') || '';
          const minRating = params.get('min_rating') || '';
          const minCritics = params.get('min_critics') || '1';
          const includeYoutube = params.get('include_youtube') || 'false';

          execFile(
            venvPython(),
            [scriptPath('discover_indian.py'), windowDays, languages, minRating, minCritics, includeYoutube],
            { timeout: 300_000, maxBuffer: 20 * 1024 * 1024, env: scraperEnv() },
            (err, stdout, stderr) => {
              res.setHeader('Content-Type', 'application/json');
              if (err) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: err.message, stderr }));
                return;
              }
              res.end(stdout);
            }
          );
          return;
        }

        if (reqUrl.pathname === '/api/scrape-91mobiles') {
          execFile(
            venvPython(),
            [scriptPath('scrape_91mobiles.py')],
            { timeout: 30_000, maxBuffer: 5 * 1024 * 1024, env: scraperEnv() },
            async (err, stdout, stderr) => {
              res.setHeader('Content-Type', 'application/json');
              if (err) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: err.message, stderr }));
                return;
              }

              try {
                const data = JSON.parse(stdout.trim());
                if (data.error) {
                  res.statusCode = 500;
                  res.end(JSON.stringify({ error: data.error }));
                  return;
                }

                const shows = data.shows || [];

                // Resolve IMDb details sequentially to prevent Cloudflare rate limits
                const enrichedShows = [];
                for (let i = 0; i < shows.length; i++) {
                  const show = shows[i];
                  try {
                    // Small delay to pace requests
                    await new Promise(resolve => setTimeout(resolve, 150));

                    const scrapedYear = show.releaseDate ? parseInt(show.releaseDate.split('-')[0], 10) : null;
                    const scrapedType = show.type; // 'movie' or 'tv'

                    const cleanQuery = show.title.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
                    const firstChar = cleanQuery.charAt(0) || 'a';
                    const searchRes = await fetch(`https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleanQuery)}.json`);
                    let matches = [];
                    if (searchRes.ok) {
                      const searchData = await searchRes.json();
                      matches = (searchData.d || [])
                        .filter(item => item.id && item.id.startsWith('tt'))
                        .map(item => ({
                          id: item.id,
                          primaryTitle: item.l || '',
                          title: item.l || '',
                          startYear: item.y || (item.yr ? parseInt(item.yr.split('-')[0], 10) : null),
                          type: item.qid === 'tvSeries' || item.qid === 'tvMiniSeries' ? 'tvSeries' : 'movie',
                          posterUrl: item.i ? item.i.imageUrl : null,
                        }));
                    }

                    let match = null;
                    if (matches.length > 0) {
                      let highestScore = -1000;
                      for (const m of matches) {
                        const score = scoreImdbMatch(m, { title: show.title, year: scrapedYear, type: scrapedType });
                        if (score > highestScore) {
                          highestScore = score;
                          match = m;
                        }
                      }
                    }

                    if (match) {
                      show.imdbId = match.id;
                      show.posterUrl = match.posterUrl || show.posterUrl;
                      if (match.startYear) {
                        show.year = match.startYear;
                      }
                    }
                  } catch (e) {
                    console.error(`Error resolving IMDb metadata for ${show.title}:`, e.message);
                  }
                  enrichedShows.push(show);
                }

                res.end(JSON.stringify({ shows: enrichedShows }));
              } catch (parseErr) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: parseErr.message }));
              }
            }
          );
          return;
        }
        next();
      });
    },
  };
}
