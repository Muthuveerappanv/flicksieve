// Backward-compatible barrel re-exporting service clients and storage helpers.
// Prefer importing directly from `src/services/*` in new modules.

import { createStorageAdapter } from '../services/storageAdapter.js';

export {
  isTauriRuntime as isTauri,
  isSafeExternalUrl,
  openExternalUrl,
} from '../services/storageAdapter.js';

export {
  searchImdb,
  fetchLiveImdbRating,
  fetchImdbDetails,
  fetchLetterboxd,
  fetchRottenTomatoes,
} from '../services/metadataClient.js';

export {
  fetchDiscoverAtHome,
  fetchDiscoverIndian,
  fetch91Mobiles,
} from '../services/discoveryClient.js';

export async function getDataFolder() {
  return await createStorageAdapter().getDataFolder();
}

export async function setDataFolder(path) {
  return await createStorageAdapter().setDataFolder(path);
}

export async function loadDataFile(filename) {
  return await createStorageAdapter().loadFile(filename);
}

export async function saveDataFile(filename, content) {
  return await createStorageAdapter().saveFile(filename, content);
}
