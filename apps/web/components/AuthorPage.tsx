'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ACHIEVEMENT_FAMILY_NAMES, earnedDate, type EarnedAchievementFamily } from '../lib/achievements';
import type { AddedLibrary } from '../lib/catalogue';
import { fetchAuthorPage, type AuthorCompanion as AuthorCompanionData, type AuthorPage as AuthorPageData } from '../lib/reputation';
import { CatalogueLibraryPreview } from './CatalogueLibraryPreview';
import { DressedCompanion } from './Companion';
import { CatalogueRow } from './LibraryCatalogue';

function AuthorCompanion({ username, companion }: { username: string; companion: AuthorCompanionData }) {
  const owner = `@${username}'s Companion`;
  return <figure className="author-companion" data-ui="author-companion">
    <span className="author-companion-portrait" role="img" aria-label={companion.name ? `${companion.name}, ${owner}` : owner}>
      <DressedCompanion equipped={companion.equipped} />
    </span>
    {companion.name && <figcaption className="author-companion-name" aria-hidden="true">{companion.name}</figcaption>}
  </figure>;
}

function AuthorAchievements({ username, achievements }: { username: string; achievements: EarnedAchievementFamily[] }) {
  return <section className="author-achievements" data-ui="author-achievements" aria-labelledby="author-achievements-heading">
    <h2 id="author-achievements-heading">Achievements</h2>
    {achievements.length === 0
      ? <p className="author-achievements-empty">@{username} has not earned a Library Achievement yet.</p>
      : <ul className="author-achievement-list" aria-label="Library Achievements">
        {achievements.map((family) => {
          const name = ACHIEVEMENT_FAMILY_NAMES[family.family];
          const headingId = `author-achievement-${family.family}`;
          return <li className="author-achievement" data-family={family.family} aria-labelledby={headingId} key={family.family}>
            <h3 id={headingId}>{name}</h3>
            <ul className="profile-achievement-tiers" aria-label={`${name} tiers`}>
              {family.tiers.map((tier) => <li className="profile-achievement-tier" data-state="earned" key={tier.tier}>
                <span className="profile-achievement-tier-value">{tier.tier}</span>
                <time dateTime={tier.earnedAt}>{earnedDate(tier.earnedAt)}</time>
              </li>)}
            </ul>
          </li>;
        })}
      </ul>}
  </section>;
}

type AuthorState = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; author: AuthorPageData };

export function AuthorPage({ username, onLibraryAdded }: { username: string; onLibraryAdded: (added: AddedLibrary) => void }) {
  const [state, setState] = useState<AuthorState>({ status: 'loading' });
  const [previewId, setPreviewId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchAuthorPage(username).then((result) => {
      if (!active) return;
      if ('missing' in result) setState({ status: 'missing' });
      else if ('error' in result) setState({ status: 'error', message: result.error });
      else setState({ status: 'ready', author: result });
    });
    return () => { active = false; };
  }, [username]);

  if (state.status === 'loading') return <section className="author-page" data-ui="author-page" aria-busy="true">
    <h1 className="visually-hidden" id="app-heading">@{username}</h1>
    <p className="visually-hidden" role="status">Loading the author page…</p>
    <div className="author-skeleton" aria-hidden="true">
      <div className="skeleton author-skeleton-title" />
      <div className="skeleton author-skeleton-facts" />
      <div className="skeleton library-skeleton-row" />
      <div className="skeleton library-skeleton-row" />
    </div>
  </section>;

  if (state.status !== 'ready') return <section className="author-page" data-ui="author-page">
    <h1 className="author-name" id="app-heading">@{username}</h1>
    <div className="app-empty author-empty" role={state.status === 'error' ? 'alert' : 'status'}>
      <h2>{state.status === 'missing' ? 'No author here.' : 'This author page could not be loaded.'}</h2>
      <p>{state.status === 'missing' ? 'No Learner has this username. They may have changed it.' : state.message}</p>
      <Link className="text-link" href="/catalogue">Back to the Catalogue</Link>
    </div>
  </section>;

  const { author } = state;
  const previewed = author.libraries.find((library) => library.id === previewId) ?? null;

  function update(libraryId: string, change: (library: AuthorPageData['libraries'][number]) => AuthorPageData['libraries'][number]) {
    setState((current) => current.status === 'ready'
      ? { status: 'ready', author: { ...current.author, libraries: current.author.libraries.map((library) => library.id === libraryId ? change(library) : library) } }
      : current);
  }

  return <section className="author-page" data-ui="author-page">
    <header className="author-header">
      <AuthorCompanion username={author.username} companion={author.companion} />
      <div className="author-identity">
        <h1 className="author-name" id="app-heading">@{author.username}</h1>
        <dl className="author-standing">
          <div>
            <dt>Rank</dt>
            <dd className="author-rank" data-ui="author-rank">{author.rank}</dd>
          </div>
          <div>
            <dt>Reputation</dt>
            <dd className="author-reputation" data-ui="author-reputation">{author.reputation}</dd>
          </div>
          <div>
            <dt>Published Libraries</dt>
            <dd>{author.libraries.length}</dd>
          </div>
        </dl>
      </div>
    </header>
    <AuthorAchievements username={author.username} achievements={author.achievements} />
    <section className="author-libraries" aria-labelledby="author-libraries-heading">
      <h2 id="author-libraries-heading">Published Libraries</h2>
      {author.libraries.length === 0
        ? <div className="app-empty author-empty" role="status">
          <p>@{author.username} has no Published Libraries right now.</p>
          <Link className="text-link" href="/catalogue">Browse the Catalogue</Link>
        </div>
        : <ul className="catalogue-list" aria-label="Published Libraries">
          {author.libraries.map((library) => <CatalogueRow key={library.id} library={library} showAuthor={false} onPreview={() => setPreviewId(library.id)} />)}
        </ul>}
    </section>
    {previewed && <CatalogueLibraryPreview
      key={previewed.id}
      library={previewed}
      onAdded={(added) => { update(previewed.id, (library) => ({ ...library, added: true, addCount: library.addCount + 1 })); onLibraryAdded(added); }}
      onReported={() => update(previewed.id, (library) => ({ ...library, reported: true }))}
      onClose={() => setPreviewId(null)}
    />}
  </section>;
}
