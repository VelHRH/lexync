'use client';

import { languageName } from '@lexync/domain';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { fetchCataloguePage, type AddedLibrary, type CatalogueLibrary, type CatalogueSort } from '../lib/catalogue';
import { CatalogueLibraryPreview } from './CatalogueLibraryPreview';

const SORT_OPTIONS: { value: CatalogueSort; label: string }[] = [
  { value: 'popular', label: 'Popular' },
  { value: 'newest', label: 'Newest' },
];

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

export function catalogueMeta(library: CatalogueLibrary) {
  return [
    `Answers in ${languageName(library.answerLanguageTag)}`,
    plural(library.entryCount, 'entry', 'entries'),
    plural(library.collectionCount, 'collection', 'collections'),
    ...(library.audioClipCount > 0 ? [plural(library.audioClipCount, 'Audio Clip', 'Audio Clips')] : []),
    `${library.addCount} added`,
  ];
}

export function CatalogueAuthor({ library }: { library: CatalogueLibrary }) {
  return <p className="catalogue-author" data-ui="catalogue-author">by <Link className="catalogue-author-link" href={`/authors/${encodeURIComponent(library.authorUsername)}`}>@{library.authorUsername}</Link></p>;
}

export function CatalogueRow({ library, showAuthor = true, onPreview }: { library: CatalogueLibrary; showAuthor?: boolean; onPreview: () => void }) {
  const meta = showAuthor ? catalogueMeta(library) : [languageName(library.learningLanguageTag), ...catalogueMeta(library)];
  return <li className="catalogue-row">
    <div className="catalogue-row-main">
      <h2 className="catalogue-row-name">{library.name}</h2>
      {showAuthor && <CatalogueAuthor library={library} />}
      {library.description && <p className="catalogue-row-description">{library.description}</p>}
      <p className="library-meta">
        {meta.map((part) => <span key={part}>{part}</span>)}
      </p>
    </div>
    <div className="catalogue-row-actions">
      {library.own && <span className="catalogue-row-state">Yours</span>}
      {library.added && <span className="catalogue-row-state" data-state="added">Added</span>}
      <button className="secondary-button" type="button" aria-label={`Preview ${library.name}`} onClick={onPreview}>Preview</button>
    </div>
  </li>;
}

export function LibraryCatalogue({ activeLanguageTag, onLibraryAdded }: { activeLanguageTag: string; onLibraryAdded: (added: AddedLibrary) => void }) {
  const online = useOnlineStatus();
  const [query, setQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [sort, setSort] = useState<CatalogueSort>('popular');
  const [libraries, setLibraries] = useState<CatalogueLibrary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const requestId = useRef(0);
  const learningLanguage = languageName(activeLanguageTag);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchedQuery(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const applyPage = useCallback((request: number, cursor: string | null, result: Awaited<ReturnType<typeof fetchCataloguePage>>) => {
    if (request !== requestId.current) return;
    setLoadingMore(false);
    if ('error' in result) {
      setError(`The Catalogue could not be loaded. ${result.error}`);
      if (!cursor) setLibraries([]);
      return;
    }
    setError('');
    setLibraries((current) => cursor && current ? [...current, ...result.libraries] : result.libraries);
    setNextCursor(result.nextCursor);
  }, []);

  useEffect(() => {
    const request = ++requestId.current;
    void fetchCataloguePage(activeLanguageTag, searchedQuery, sort, null).then((result) => applyPage(request, null, result));
  }, [activeLanguageTag, applyPage, searchedQuery, sort]);

  async function loadMore(cursor: string) {
    const request = ++requestId.current;
    setLoadingMore(true);
    applyPage(request, cursor, await fetchCataloguePage(activeLanguageTag, searchedQuery, sort, cursor));
  }

  const previewed = libraries?.find((library) => library.id === previewId) ?? null;

  function markAdded(libraryId: string) {
    setLibraries((current) => current?.map((library) => library.id === libraryId ? { ...library, added: true, addCount: library.addCount + 1 } : library) ?? current);
  }

  function markReported(libraryId: string) {
    setLibraries((current) => current?.map((library) => library.id === libraryId ? { ...library, reported: true } : library) ?? current);
  }

  function emptyCopy() {
    if (searchedQuery.trim()) return { heading: 'No Library matches.', message: `No Published Library in ${learningLanguage} is named like “${searchedQuery.trim()}”.` };
    return { heading: 'Nothing published here yet.', message: `No Learner has published a ${learningLanguage} Library yet. Publish one of yours from My library to be the first.` };
  }

  return <section className="library-catalogue" data-ui="library-catalogue" aria-label="Catalogue">
    <p className="page-lede">{learningLanguage} Libraries other Learners published. Preview one, then add your own copy to study it with its own progress.</p>
    <div className="vocabulary-discovery-controls catalogue-controls">
      <label className="visually-hidden" htmlFor="catalogue-search">Search Library names</label>
      <input id="catalogue-search" className="vocabulary-search" type="search" value={query} placeholder="Search Library names" onChange={(event) => setQuery(event.target.value)} />
      <div className="progress-filter" role="radiogroup" aria-label="Sort">
        {SORT_OPTIONS.map((option) => <label key={option.value} className="progress-filter-chip">
          <input type="radio" name="catalogue-sort" value={option.value} checked={sort === option.value} onChange={() => setSort(option.value)} />
          <span>{option.label}</span>
        </label>)}
      </div>
    </div>
    {error && <p className="form-notice error" role="alert">{error}</p>}
    {libraries === null && <div className="library-skeleton" aria-hidden="true"><div className="skeleton library-skeleton-row" /><div className="skeleton library-skeleton-row" /><div className="skeleton library-skeleton-row" /></div>}
    {libraries?.length === 0 && !error && <div className="app-empty catalogue-empty" role="status">
      <h2>{emptyCopy().heading}</h2>
      <p>{emptyCopy().message}</p>
    </div>}
    {libraries && libraries.length > 0 && <ul className="catalogue-list" aria-label="Published Libraries">
      {libraries.map((library) => <CatalogueRow key={library.id} library={library} onPreview={() => setPreviewId(library.id)} />)}
    </ul>}
    {nextCursor && <div className="catalogue-more">
      <button className="secondary-button" type="button" disabled={loadingMore || !online} onClick={() => void loadMore(nextCursor)}>{loadingMore ? 'Loading…' : 'Show more Libraries'}</button>
    </div>}
    {previewed && <CatalogueLibraryPreview
      key={previewed.id}
      library={previewed}
      onAdded={(added) => { markAdded(previewed.id); onLibraryAdded(added); }}
      onReported={() => markReported(previewed.id)}
      onClose={() => setPreviewId(null)}
    />}
  </section>;
}
