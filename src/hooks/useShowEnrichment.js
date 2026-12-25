// Hook orchestrating single-show refresh, background import enrichment, and
// cancellable bulk refresh backed by AbortController refs.

import { useState, useRef, useCallback, useEffect } from 'react';
import { isUnrated } from '../domain/sieve.js';
import { enrichShow, enrichShowsBatch } from '../domain/showEnrichment.js';

export function useShowEnrichment({ onAddShows, onPatchShows, sources } = {}) {
  const [importProgress, setImportProgress] = useState({
    active: false,
    completed: 0,
    total: 0,
  });

  const [isBulkRunning, setIsBulkRunning] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({
    current: 0,
    total: 0,
    title: '',
  });

  const importAbortRef = useRef(null);
  const bulkAbortRef = useRef(null);

  useEffect(() => {
    return () => {
      importAbortRef.current?.abort();
      bulkAbortRef.current?.abort();
    };
  }, []);

  const refreshShow = useCallback(
    async (show, { overwriteExisting = false } = {}) => {
      if (!show) return { ok: false, warnings: [], patch: null };
      try {
        const { patch, warnings } = await enrichShow(show, {
          sources,
          overwriteExisting,
        });
        onPatchShows?.(new Map([[show.id, patch]]));
        return { ok: true, patch, warnings };
      } catch (err) {
        console.error(`Error refreshing ratings for ${show.title}:`, err);
        return { ok: false, error: err, warnings: [], patch: null };
      }
    },
    [onPatchShows, sources]
  );

  const importAndEnrichShows = useCallback(
    async (newShows = [], { concurrency = 3 } = {}) => {
      if (!Array.isArray(newShows) || newShows.length === 0) {
        return { importedShows: [], enrichedCount: 0 };
      }

      const stamp = Date.now();
      const showsToImport = newShows.map((show, i) => ({
        ...show,
        id: `imported-${stamp}-${i}-${Math.random().toString(36).slice(2, 11)}`,
        featured: false,
        addedAt: show.addedAt ?? stamp,
      }));

      onAddShows?.(showsToImport);

      const controller = new AbortController();
      importAbortRef.current = controller;

      setImportProgress({ active: true, completed: 0, total: showsToImport.length });

      try {
        const results = await enrichShowsBatch(showsToImport, {
          sources,
          concurrency,
          signal: controller.signal,
          onProgress: ({ completed, total }) => {
            setImportProgress({ active: true, completed, total });
          },
        });

        if (results.size > 0) {
          const patchMap = new Map();
          for (const [id, entry] of results.entries()) {
            if (entry?.patch) patchMap.set(id, entry.patch);
          }
          if (patchMap.size > 0) {
            onPatchShows?.(patchMap);
          }
        }

        return { importedShows: showsToImport, enrichedCount: results.size };
      } finally {
        if (importAbortRef.current === controller) {
          importAbortRef.current = null;
          setImportProgress({ active: false, completed: 0, total: 0 });
        }
      }
    },
    [onAddShows, onPatchShows, sources]
  );

  const startBulkRefresh = useCallback(
    async (shows = [], { onlyUnrated = false, concurrency = 1, delayMs = 500 } = {}) => {
      const targets = onlyUnrated ? shows.filter(isUnrated) : [...shows];
      if (targets.length === 0) {
        return { completed: 0, total: 0, cancelled: false };
      }

      bulkAbortRef.current?.abort();
      const controller = new AbortController();
      bulkAbortRef.current = controller;

      setIsBulkRunning(true);
      setBulkProgress({
        current: 0,
        total: targets.length,
        title: targets[0]?.title || '',
      });

      try {
        const results = await enrichShowsBatch(targets, {
          sources,
          concurrency,
          delayMs,
          signal: controller.signal,
          onProgress: ({ completed, total, title, show, result }) => {
            setBulkProgress({ current: completed, total, title });
            if (result?.patch && show) {
              onPatchShows?.(new Map([[show.id, result.patch]]));
            }
          },
        });

        return {
          completed: results.size,
          total: targets.length,
          cancelled: controller.signal.aborted,
        };
      } finally {
        if (bulkAbortRef.current === controller) {
          bulkAbortRef.current = null;
          setIsBulkRunning(false);
          setBulkProgress({ current: 0, total: 0, title: '' });
        }
      }
    },
    [onPatchShows, sources]
  );

  const cancelBulkRefresh = useCallback(() => {
    bulkAbortRef.current?.abort();
    bulkAbortRef.current = null;
    setIsBulkRunning(false);
    setBulkProgress({ current: 0, total: 0, title: '' });
  }, []);

  return {
    refreshShow,
    importAndEnrichShows,
    importProgress,
    bulkRefresh: {
      isRunning: isBulkRunning,
      progress: bulkProgress,
      start: startBulkRefresh,
      cancel: cancelBulkRefresh,
    },
  };
}
