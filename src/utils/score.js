// Backward-compatible barrel re-exporting Sieve scoring and domain helpers.
// The canonical implementation lives in `src/domain/sieve.js`.

export {
  calculateSieveScore,
  isUnrated,
  formatSieveScore,
  isShowSievedOut,
  matchesMediaType,
  showIdentityKey,
  buildWatchedKeys,
  getPosterGradientClass,
  partitionShows,
} from '../domain/sieve.js';
