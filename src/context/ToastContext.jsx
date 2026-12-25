import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useRef,
  useEffect,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

const EXIT_DURATION_MS = 200;
const DEFAULT_DURATION_MS = 3500;
const ACTION_DURATION_MS = 5000;
const MIN_RESUME_MS = 200;

function renderToastIcon(type) {
  if (type === 'error') return <AlertCircle size={16} />;
  if (type === 'info') return <Info size={16} />;
  return <CheckCircle2 size={16} />;
}

/**
 * Provides the app-wide toast queue plus a stable
 * `triggerToast(message, type = 'success', options = {})` callback.
 *
 * `options` supports `{ actionLabel, onAction, duration }`.
 * `useToast()` returns `{ triggerToast }`.
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());
  const exitTimersRef = useRef(new Map());

  const dismissToast = useCallback((id) => {
    if (exitTimersRef.current.has(id)) return;

    const timerEntry = timersRef.current.get(id);
    if (timerEntry) {
      if (timerEntry.timeoutId !== null) {
        clearTimeout(timerEntry.timeoutId);
      }
      timersRef.current.delete(id);
    }

    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, closing: true } : t))
    );

    const exitTimeoutId = setTimeout(() => {
      exitTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, EXIT_DURATION_MS);

    exitTimersRef.current.set(id, exitTimeoutId);
  }, []);

  const startTimer = useCallback(
    (id) => {
      const entry = timersRef.current.get(id);
      if (
        !entry ||
        exitTimersRef.current.has(id) ||
        entry.timeoutId !== null ||
        entry.remainingMs <= 0
      ) {
        return;
      }
      if (entry.hovered || (typeof document !== 'undefined' && document.hidden)) {
        return;
      }

      entry.startedAt = Date.now();
      entry.timeoutId = setTimeout(() => {
        entry.timeoutId = null;
        entry.remainingMs = 0;
        dismissToast(id);
      }, entry.remainingMs);
    },
    [dismissToast]
  );

  const pauseTimer = useCallback((id) => {
    const entry = timersRef.current.get(id);
    if (!entry || entry.timeoutId === null) return;

    clearTimeout(entry.timeoutId);
    entry.timeoutId = null;
    const elapsed = Date.now() - (entry.startedAt ?? Date.now());
    entry.remainingMs = Math.max(MIN_RESUME_MS, entry.remainingMs - elapsed);
    entry.startedAt = null;
  }, []);

  const triggerToast = useCallback(
    (message, type = 'success', options = {}) => {
      const normalizedType =
        type === 'error' || type === 'info' ? type : 'success';
      const { actionLabel, onAction, duration } = options || {};
      const hasAction = Boolean(actionLabel && typeof onAction === 'function');
      const resolvedDuration =
        typeof duration === 'number'
          ? duration
          : hasAction
            ? ACTION_DURATION_MS
            : DEFAULT_DURATION_MS;

      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

      setToasts((prev) => [
        ...prev,
        {
          id,
          message,
          type: normalizedType,
          actionLabel: hasAction ? actionLabel : null,
          onAction: hasAction ? onAction : null,
          closing: false,
        },
      ]);

      if (resolvedDuration > 0) {
        timersRef.current.set(id, {
          timeoutId: null,
          remainingMs: resolvedDuration,
          startedAt: null,
          hovered: false,
        });
        startTimer(id);
      }

      return id;
    },
    [startTimer]
  );

  const handleMouseEnter = useCallback(
    (id) => {
      const entry = timersRef.current.get(id);
      if (!entry) return;
      entry.hovered = true;
      pauseTimer(id);
    },
    [pauseTimer]
  );

  const handleMouseLeave = useCallback(
    (id) => {
      const entry = timersRef.current.get(id);
      if (!entry) return;
      entry.hovered = false;
      startTimer(id);
    },
    [startTimer]
  );

  const handleActionClick = useCallback(
    (toast) => {
      if (toast.closing || exitTimersRef.current.has(toast.id)) return;
      if (typeof toast.onAction === 'function') {
        toast.onAction();
      }
      dismissToast(toast.id);
    },
    [dismissToast]
  );

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        for (const id of timersRef.current.keys()) {
          pauseTimer(id);
        }
      } else {
        for (const id of timersRef.current.keys()) {
          startTimer(id);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [pauseTimer, startTimer]);

  useEffect(() => {
    const timers = timersRef.current;
    const exitTimers = exitTimersRef.current;
    return () => {
      for (const entry of timers.values()) {
        if (entry.timeoutId !== null) {
          clearTimeout(entry.timeoutId);
        }
      }
      timers.clear();

      for (const exitTimeoutId of exitTimers.values()) {
        clearTimeout(exitTimeoutId);
      }
      exitTimers.clear();
    };
  }, []);

  const contextValue = useMemo(() => ({ triggerToast }), [triggerToast]);

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div className="toast-container" role="region" aria-label="Notifications">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            aria-live="polite"
            className={`toast toast-${t.type}${t.closing ? ' toast-closing' : ''}`}
            onMouseEnter={() => handleMouseEnter(t.id)}
            onMouseLeave={() => handleMouseLeave(t.id)}
          >
            <span className="toast-icon" aria-hidden="true">
              {renderToastIcon(t.type)}
            </span>
            <span className="toast-message">{t.message}</span>
            {t.actionLabel && t.onAction && (
              <button
                type="button"
                className="toast-action-btn"
                onClick={() => handleActionClick(t)}
              >
                {t.actionLabel}
              </button>
            )}
            <button
              type="button"
              className="toast-close-btn"
              aria-label="Dismiss notification"
              onClick={() => dismissToast(t.id)}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Returns `{ triggerToast }`. Must be called under a <ToastProvider>. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast() must be used within a <ToastProvider>');
  }
  return ctx;
}

export default ToastContext;
