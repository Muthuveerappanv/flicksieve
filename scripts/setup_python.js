import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');
const venvDir = path.join(rootDir, '.venv');
const venvPython = process.platform === 'win32'
  ? path.join(venvDir, 'Scripts', 'python.exe')
  : path.join(venvDir, 'bin', 'python3');

const REQUIRED_IMPORTS = 'import requests, bs4, curl_cffi, letterboxdpy';

function pythonReady(pyPath) {
  if (!fs.existsSync(pyPath)) return false;
  try {
    execFileSync(pyPath, ['-c', REQUIRED_IMPORTS], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function resolveSystemPython() {
  const candidates = process.platform === 'win32'
    ? ['python', 'py']
    : ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', 'python3'];
  for (const cmd of candidates) {
    try {
      execFileSync(cmd, ['--version'], { stdio: 'ignore' });
      return cmd;
    } catch {
      // try next candidate
    }
  }
  return null;
}

if (pythonReady(venvPython)) {
  console.log('✅ Python virtual environment is already healthy.');
  process.exit(0);
}

const sysPython = resolveSystemPython();
if (!sysPython) {
  console.warn('\n⚠️  [FlickSieve Warning]: Could not find python3 on your system. Scrapers might fail.');
  process.exit(0);
}

try {
  console.log('⚡ Creating/repairing Python virtual environment (.venv)...');
  execFileSync(sysPython, ['-m', 'venv', '--clear', venvDir], { cwd: rootDir, stdio: 'inherit' });

  console.log('⚡ Installing Python scraping dependencies from requirements.txt...');
  execFileSync(venvPython, ['-m', 'pip', 'install', '-r', path.join(rootDir, 'requirements.txt')], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  console.log('✅ Python virtual environment and dependencies configured successfully!');
} catch (err) {
  console.warn('\n⚠️  [FlickSieve Warning]: Failed to configure Python virtual environment. Scrapers might fail.');
  console.warn(err.message);
}
