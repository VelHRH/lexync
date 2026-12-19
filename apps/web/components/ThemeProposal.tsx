'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { answerThemeProposal, type ThemeArtistProposal } from '../lib/themes/continue';

export function ThemeProposal({ proposal, onProposal }: { proposal: ThemeArtistProposal; onProposal: (proposal: ThemeArtistProposal) => void }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const headingId = useId();
  const [answering, setAnswering] = useState<'accept' | 'decline' | null>(null);
  const [error, setError] = useState('');

  async function answer(accept: boolean) {
    if (answering) return;
    setAnswering(accept ? 'accept' : 'decline');
    setError('');
    const result = await answerThemeProposal(proposal.themeId, accept);
    if ('path' in result) {
      router.push(result.path);
      return;
    }
    setAnswering(null);
    if ('proposal' in result) onProposal(result.proposal);
    else setError(result.error);
  }

  return <section className="theme-continue theme-proposal" data-ui="theme-proposal" aria-labelledby={headingId}>
    <div className="theme-continue-text">
      <h2 id={headingId}>{proposal.previousArtistName ? `Every song by ${proposal.previousArtistName} is done` : 'Every song in this Theme is done'}</h2>
      <p>Continue with {proposal.artistName}? New words keep coming into the same Library.</p>
    </div>
    <div className="theme-proposal-actions">
      <button className="primary-button" type="button" data-ui="theme-proposal-accept" disabled={!online || answering !== null} onClick={() => void answer(true)}>
        {answering === 'accept' ? 'Opening Lesson…' : `Continue with ${proposal.artistName}`}
      </button>
      <button className="secondary-button" type="button" data-ui="theme-proposal-decline" disabled={!online || answering !== null} onClick={() => void answer(false)}>
        {answering === 'decline' ? 'Opening Lesson…' : 'Stop new words'}
      </button>
    </div>
    {error && <p className="form-notice error theme-continue-error" role="alert">{error}</p>}
  </section>;
}
