'use client';

import { type FormEvent, useState } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { saveUsername, usernameProblem } from '../lib/username';

export function UsernameForm({ initial, submitLabel, savingLabel, onSaved, autoFocus = false }: { initial: string; submitLabel: string; savingLabel: string; onSaved: (username: string) => void; autoFocus?: boolean }) {
  const online = useOnlineStatus();
  const [value, setValue] = useState(initial);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = usernameProblem(value);
    if (problem) {
      setNotice(problem);
      return;
    }
    setNotice('');
    setSaving(true);
    const result = await saveUsername(value);
    setSaving(false);
    if ('error' in result) {
      setNotice(result.error);
      return;
    }
    setValue(result.username);
    onSaved(result.username);
  }

  const describedBy = ['username-hint', notice ? 'username-notice' : '', online ? '' : 'username-offline'].filter(Boolean).join(' ');

  return <form className="web-auth-form username-form" data-ui="username-form" onSubmit={submit} noValidate>
    <label htmlFor="username">Username</label>
    <input id="username" name="username" value={value} autoFocus={autoFocus} autoComplete="username" spellCheck={false} maxLength={30} aria-invalid={Boolean(notice)} aria-describedby={describedBy} onChange={(event) => setValue(event.target.value)} />
    <p className="username-hint" id="username-hint">Other Learners see it on every Library you publish, never your email. Use 3 to 30 letters, digits, underscores or hyphens.</p>
    {notice && <p className="form-notice error" role="alert" id="username-notice">{notice}</p>}
    {!online && <p className="form-notice" role="status" id="username-offline">You are offline. Saving a username requires a connection.</p>}
    <button className="primary-button" type="submit" disabled={saving || !online}>{saving ? savingLabel : submitLabel}</button>
  </form>;
}

export function UsernameOnboarding({ suggested, onSaved }: { suggested: string; onSaved: (username: string) => void }) {
  return <main className="pair-onboarding" aria-labelledby="username-onboarding-heading">
    <h1 id="username-onboarding-heading">Choose your username</h1>
    <p className="app-empty">Libraries you publish show who made them. Keep the suggested name or pick your own; you can change it later in Settings.</p>
    <UsernameForm initial={suggested} submitLabel="Save username" savingLabel="Saving…" onSaved={onSaved} autoFocus />
  </main>;
}
