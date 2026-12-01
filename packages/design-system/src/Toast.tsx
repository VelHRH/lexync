'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type ToastTone = 'pending' | 'success' | 'error';

type Toast = { id: number; tone: ToastTone; message: string };

export type PendingToast = { success: (message: string) => void; error: (message: string) => void; dismiss: () => void };

type ToastApi = { success: (message: string) => void; error: (message: string) => void; pending: (message: string, options?: { immediate?: boolean }) => PendingToast };

const MAX_VISIBLE = 3;
const PENDING_DELAY_MS = 500;
const DURATION_MS: Record<ToastTone, number> = { pending: 0, success: 4000, error: 8000 };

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

  useEffect(() => {
    remaining.current = DURATION_MS[toast.tone];
  }, [toast.tone]);

  const resume = useCallback(() => {
    window.clearTimeout(timer.current);
    if (toast.tone === 'pending') return;
    startedAt.current = Date.now();
    timer.current = window.setTimeout(() => onDismiss(toast.id), remaining.current);
  }, [onDismiss, toast.id, toast.tone]);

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
      {toast.tone === 'pending'
        ? <svg className="lexync-toast-spinner" focusable="false" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="1.8" /><path d="M8 3a5 5 0 0 1 5 5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
        : toast.tone === 'error'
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

  const push = useCallback((tone: ToastTone, message: string, replaces?: number) => {
    const id = ++nextId.current;
    setToasts((current) => [...current.filter((toast) => toast.id !== replaces), { id, tone, message }].slice(-MAX_VISIBLE));
  }, []);

  const pending = useCallback((message: string, options: { immediate?: boolean } = {}): PendingToast => {
    const id = ++nextId.current;
    let settled = false;
    const show = () => setToasts((current) => [...current, { id, tone: 'pending' as const, message }].slice(-MAX_VISIBLE));
    const reveal = options.immediate ? (show(), 0) : window.setTimeout(show, PENDING_DELAY_MS);
    const settle = (tone?: 'success' | 'error', outcome = '') => {
      if (settled) return;
      settled = true;
      window.clearTimeout(reveal);
      if (tone === 'success') setToasts((current) => current.some((toast) => toast.id === id)
        ? current.map((toast) => toast.id === id ? { ...toast, tone, message: outcome } : toast)
        : [...current, { id, tone, message: outcome }].slice(-MAX_VISIBLE));
      else if (tone) push(tone, outcome, id);
      else dismiss(id);
    };
    return {
      success: (outcome) => settle('success', outcome),
      error: (outcome) => settle('error', outcome),
      dismiss: () => settle(),
    };
  }, [dismiss, push]);

  const api = useMemo<ToastApi>(() => ({
    success: (message) => push('success', message),
    error: (message) => push('error', message),
    pending,
  }), [pending, push]);

  const list = (tones: ToastTone[]) => toasts.filter((toast) => tones.includes(toast.tone)).map((toast) => <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />);

  return <ToastContext.Provider value={api}>
    {children}
    <section aria-label="Notifications" className="lexync-toast-region" data-ui="toast-region">
      <div aria-live="polite" className="lexync-toast-list" role="status">{list(['pending', 'success'])}</div>
      <div aria-live="assertive" className="lexync-toast-list" role="alert">{list(['error'])}</div>
    </section>
  </ToastContext.Provider>;
}
