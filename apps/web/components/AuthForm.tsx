'use client';

import { type FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BrandArtwork } from './BrandArtwork';
import { DriftingGround } from './DriftingGround';
import { supabase } from '../lib/supabase';
import { usernameAvailable, usernameProblem } from '../lib/username';

type AuthMode = 'sign-in' | 'sign-up' | 'forgot-password';

export function AuthForm({ mode, nextPath = '/' }: { mode: AuthMode; nextPath?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'error' | 'success'>('error');
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    setNoticeTone('error');
    const normalizedEmail = email.trim();

    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setNotice('Enter a valid email address.');
      document.getElementById('email')?.focus();
      return;
    }
    if (mode === 'sign-up' && usernameProblem(username)) {
      setNotice(usernameProblem(username));
      document.getElementById('username')?.focus();
      return;
    }
    if (mode !== 'forgot-password' && password.length < 6) {
      setNotice('Password must contain at least 6 characters.');
      return;
    }
    if (mode === 'sign-up' && password !== confirmPassword) {
      setNotice('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'forgot-password') {
        const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
          redirectTo: `${window.location.origin}/auth/callback?type=recovery`,
        });
        if (error) throw error;
        setNoticeTone('success');
        setNotice('Check your email for a password reset link.');
      } else if (mode === 'sign-up') {
        if (!await usernameAvailable(username)) {
          setNotice('That username is taken.');
          document.getElementById('username')?.focus();
          return;
        }
        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: { data: { username: username.trim() }, emailRedirectTo: `${window.location.origin}/auth/callback` },
        });
        if (error) throw error;
        if (data.session) window.location.assign('/');
        else {
          setNoticeTone('success');
          setNotice('Check your email to confirm your account.');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
        if (error) throw error;
        router.replace(nextPath);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Authentication could not be completed.');
    } finally {
      setSubmitting(false);
    }
  }

  const title = mode === 'sign-up' ? 'Create your private library' : mode === 'forgot-password' ? 'Reset your password' : 'Welcome back';
  const submitLabel = mode === 'sign-up' ? 'Create account' : mode === 'forgot-password' ? 'Send reset link' : 'Sign in';

  return (
    <main className="auth-page" data-design="auth-surface" data-ui="auth-surface">
      {mode !== 'forgot-password' && <DriftingGround />}
      <aside className="auth-aside" data-ui="auth-fox-panel">
        <Link className="auth-aside-brand" href="/" aria-label="Lexync home"><BrandArtwork background="dark" /></Link>
        <div>
          <p className="auth-aside-quote">The words you notice are the ones worth remembering.</p>
          <p className="auth-aside-detail">Keep the context that made a phrase matter, then return to it when you have time to learn.</p>
        </div>
      </aside>
      <div className="auth-card" data-ui="auth-form-card">
        <Link className="auth-brand" href="/" aria-label="Lexync home"><BrandArtwork background="light" /></Link>
        <h1>{title}</h1>
        <p className="auth-intro">{mode === 'sign-in' ? 'Sign in to continue.' : 'Your vocabulary stays personal, synchronized, and ready when you are.'}</p>
        <form className="web-auth-form" onSubmit={submit} noValidate aria-describedby={notice ? 'auth-notice' : undefined}>
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} aria-invalid={noticeTone === 'error' && Boolean(notice)} required />
          {mode === 'sign-up' && <>
            <label htmlFor="username">Username</label>
            <input id="username" name="username" autoComplete="username" spellCheck={false} maxLength={30} value={username} onChange={(event) => setUsername(event.target.value)} aria-describedby="username-hint" required />
            <p className="username-hint" id="username-hint">Shown on Libraries you publish instead of your email. Use 3 to 30 letters, digits, underscores or hyphens.</p>
          </>}
          {mode !== 'forgot-password' && <>
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} required />
          </>}
          {mode === 'sign-up' && <>
            <label htmlFor="confirm-password">Confirm password</label>
            <input id="confirm-password" name="confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
          </>}
          {notice && <p id="auth-notice" className={noticeTone === 'error' ? 'form-notice error' : 'form-notice'} role={noticeTone === 'error' ? 'alert' : 'status'}>{notice}</p>}
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'Working…' : submitLabel}</button>
        </form>
        <nav className="auth-links" aria-label="Account actions">
          {mode === 'sign-in' && <><Link href="/auth/sign-up">Create account</Link><Link href="/auth/forgot-password">Forgot password?</Link></>}
          {mode !== 'sign-in' && <Link href="/auth/sign-in">Sign in</Link>}
        </nav>
      </div>
    </main>
  );
}
