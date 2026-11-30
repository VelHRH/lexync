'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type ToastTone = 'success' | 'error';

type Toast = { id: number; tone: ToastTone; message: string };

type ToastApi = { success: (message: string) => void; error: (message: string) => void };

const MAX_VISIBLE = 3;
const DURATION_MS: Record<ToastTone, number> = { success: 4000, error: 8000 };

const ToastContext = createContext<ToastApi | null>(null);

export function useToast() {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside a ToastProvider.');
  return api;
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const remaining = useRef(DURATION_MS[toast.tone]);
  const startedAt = useRef(0);
  const timer = useRef(0);
  const holds = useRef(new Set<string>());

  const resume = useCallback(() => {
    window.clearTimeout(timer.current);
    startedAt.current = Date.now();
    timer.current = window.setTimeout(() => onDismiss(toast.id), remaining.current);
  }, [onDismiss, toast.id]);

  useEffect(() => {
    resume();
    return () => window.clearTimeout(timer.current);
  }, [resume]);

  function hold(reason: string) {
    if (toast.tone !== 'error') return;
    if (holds.current.size === 0) {
      window.clearTimeout(timer.current);
      remaining.current = Math.max(remaining.current - (Date.now() - startedAt.current), 0);
    }
    holds.current.add(reason);
  }

  function release(reason: string) {
    if (!holds.current.delete(reason) || holds.current.size > 0) return;
    resume();
  }

  return <div
    className="lexync-toast"
    data-tone={toast.tone}
    data-ui="toast"
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) release('focus'); }}
    onFocus={() => hold('focus')}
    onPointerEnter={() => hold('pointer')}
    onPointerLeave={() => release('pointer')}
  >
    <span aria-hidden="true" className="lexync-toast-icon">
      {toast.tone === 'error'
        ? <svg focusable="false" viewBox="0 0 16 16"><path d="M8 4.5v4M8 11.2v.1" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
        : <svg focusable="false" viewBox="0 0 16 16"><path d="m4 8.5 2.6 2.6L12 5.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>}
    </span>
    <p className="lexync-toast-message">{toast.message}</p>
    {toast.tone === 'error' && <button aria-label="Dismiss" className="lexync-toast-close" type="button" onClick={() => onDismiss(toast.id)}>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" /></svg>
    </button>}
  </div>;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback((tone: ToastTone, message: string) => {
    const id = ++nextId.current;
    setToasts((current) => [...current, { id, tone, message }].slice(-MAX_VISIBLE));
  }, []);

  const api = useMemo<ToastApi>(() => ({
    success: (message) => push('success', message),
    error: (message) => push('error', message),
  }), [push]);

  const list = (tone: ToastTone) => toasts.filter((toast) => toast.tone === tone).map((toast) => <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />);

  return <ToastContext.Provider value={api}>
    {children}
    <section aria-label="Notifications" className="lexync-toast-region" data-ui="toast-region">
      <div aria-live="polite" className="lexync-toast-list" role="status">{list('success')}</div>
      <div aria-live="assertive" className="lexync-toast-list" role="alert">{list('error')}</div>
    </section>
  </ToastContext.Provider>;
}
