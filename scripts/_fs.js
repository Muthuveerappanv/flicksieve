import fs from 'fs';
import os from 'os';
import path from 'path';

let tempCounter = 0;

/**
 * Expand a leading `~` or `~/` (or `~\` on Windows) to the user's home directory.
 */
export function expandTilde(filepath) {
  if (!filepath || typeof filepath !== 'string') return filepath;
  const homedir = os.homedir();
  if (filepath === '~') return homedir;
  if (filepath.startsWith('~/') || (process.platform === 'win32' && filepath.startsWith('~\\'))) {
    return path.join(homedir, filepath.slice(2));
  }
  return filepath;
}

/**
 * Path to the FlickSieve config file (~/.flicksieve/config.json).
 */
export function resolveConfigPath() {
  return path.join(os.homedir(), '.flicksieve', 'config.json');
}

/**
 * Resolve the user's configured data folder, falling back to ~/.flicksieve.
 */
export function resolveDataFolder() {
  const configPath = resolveConfigPath();
  if (fs.existsSync(configPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (config && typeof config.dataFolder === 'string' && config.dataFolder.trim()) {
        return expandTilde(config.dataFolder);
      }
    } catch (err) {
      console.error('Could not read ~/.flicksieve/config.json:', err.message);
    }
  }
  return path.join(os.homedir(), '.flicksieve');
}

/**
 * Resolve the live library shows.json path, falling back to `seedPath` if absent.
 */
export function resolveLibraryPath(seedPath) {
  const livePath = path.join(resolveDataFolder(), 'shows.json');
  if (fs.existsSync(livePath)) return livePath;
  return seedPath;
}

/**
 * Atomically write UTF-8 content to `filePath` via a temp file in the same
 * directory, fsync, and rename.
 */
export function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  fs.mkdirSync(dir, { recursive: true });

  tempCounter += 1;
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${Date.now()}.${tempCounter}.tmp`);
  let fd;
  try {
    fd = fs.openSync(tmpPath, 'wx');
    fs.writeFileSync(fd, content, 'utf-8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch { /* ignore */ }
    throw err;
  }
}
