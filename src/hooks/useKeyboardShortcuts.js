// Global desktop keyboard shortcuts for FlickSieve:
//   - `/` or `⌘K` / `Ctrl+K`  → focus search
//   - `⌘N` / `Ctrl+N`         → open Add Title modal
//   - `⌘1`–`⌘6` / `Ctrl+1`–`6`→ switch sidebar tabs
//   - `Escape` (when search focused) → clear search
// Cleanly ignored when typing inside inputs, textareas, selects, or contenteditable elements.

import { useEffect, useRef } from 'react';

export const DEFAULT_TAB_IDS = [
  'recommendations',
  'sieved_out',
  'tracker',
  'wheel',
  'watchlist',
  'settings',
];

export function isEditableElement(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function useKeyboardShortcuts({
  enabled = true,
  onFocusSearch,
  onClearSearch,
  searchInputRef = null,
  onAddTitle,
  onSelectTab,
  tabIds = DEFAULT_TAB_IDS,
} = {}) {
  const handlersRef = useRef({
    onFocusSearch,
    onClearSearch,
    onAddTitle,
    onSelectTab,
    tabIds,
  });

  useEffect(() => {
    handlersRef.current = {
      onFocusSearch,
      onClearSearch,
      onAddTitle,
      onSelectTab,
      tabIds,
    };
  }, [onFocusSearch, onClearSearch, onAddTitle, onSelectTab, tabIds]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleKeyDown = (event) => {
      const {
        onFocusSearch: focusSearch,
        onClearSearch: clearSearch,
        onAddTitle: addTitle,
        onSelectTab: selectTab,
        tabIds: tabs,
      } = handlersRef.current;

      const isMeta = event.metaKey || event.ctrlKey;
      const key = event.key;
      const editable = isEditableElement(event.target);

      // Escape clears search when the search input is focused
      if (key === 'Escape') {
        const isSearchFocused =
          (searchInputRef?.current && event.target === searchInputRef.current) ||
          (event.target?.dataset && event.target.dataset.shortcutRole === 'search');
        if (isSearchFocused && clearSearch) {
          event.preventDefault();
          clearSearch();
        }
        return;
      }

      // Meta/Ctrl shortcuts
      if (isMeta && !event.altKey) {
        const lower = key.toLowerCase();
        if (lower === 'k' && !event.shiftKey) {
          event.preventDefault();
          focusSearch?.();
          return;
        }
        if (lower === 'n' && !event.shiftKey) {
          event.preventDefault();
          addTitle?.();
          return;
        }
        if (!event.shiftKey && key >= '1' && key <= '9') {
          const idx = Number(key) - 1;
          if (idx >= 0 && idx < tabs.length) {
            event.preventDefault();
            selectTab?.(tabs[idx]);
          }
          return;
        }
      }

      // Plain-key shortcuts are ignored while typing in editable elements
      if (editable) return;

      if (key === '/' && !isMeta && !event.altKey) {
        event.preventDefault();
        focusSearch?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, searchInputRef]);
}
