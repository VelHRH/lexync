'use client';

import { languageName } from '@lexync/domain';
import { type KeyboardEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { fetchCatalogueLanguagePairs, fetchCataloguePage, type AddedLibrary, type CatalogueLanguagePair, type CatalogueLibrary, type CatalogueSort, type LanguagePair } from '../lib/catalogue';
import { CatalogueLibraryPreview } from './CatalogueLibraryPreview';

const SORT_OPTIONS: { value: CatalogueSort; label: string }[] = [
  { value: 'popular', label: 'Popular' },
  { value: 'newest', label: 'Newest' },
];

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

export function languagePairLabel(pair: LanguagePair) {
  return `${languageName(pair.learningLanguageTag)} → ${pair.answerLanguageTag ? languageName(pair.answerLanguageTag) : 'any Answer Language'}`;
}

function pairKey(pair: LanguagePair) {
  return `${pair.learningLanguageTag}|${pair.answerLanguageTag ?? ''}`;
}

function pairOptions(activeTag: string, pairs: CatalogueLanguagePair[]) {
  const learningTags = [...new Set([activeTag, ...pairs.map((pair) => pair.learningLanguageTag)])];
  return learningTags.flatMap((learningTag) => {
    const answers = pairs.filter((pair) => pair.learningLanguageTag === learningTag);
    const total = answers.reduce((sum, pair) => sum + pair.libraryCount, 0);
    return [
      { pair: { learningLanguageTag: learningTag, answerLanguageTag: null }, count: total },
      ...answers.map((pair) => ({ pair: { learningLanguageTag: learningTag, answerLanguageTag: pair.answerLanguageTag }, count: pair.libraryCount })),
    ];
  });
}

function LanguagePairPicker({ value, options, onChange }: { value: LanguagePair; options: { pair: LanguagePair; count: number }[]; onChange: (pair: LanguagePair) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLLIElement | null)[]>([]);
  const listboxId = useId();
  const selectedIndex = Math.max(options.findIndex((option) => pairKey(option.pair) === pairKey(value)), 0);
  const label = languagePairLabel(value);

  useEffect(() => {
    if (!expanded) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) setExpanded(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    return () => document.removeEventListener('mousedown', closeOnOutside);
  }, [expanded]);

  useEffect(() => {
    if (expanded) items.current[activeIndex]?.focus();
  }, [activeIndex, expanded]);

  function close(restoreFocus = true) {
    setExpanded(false);
    if (restoreFocus) queueMicrotask(() => trigger.current?.focus());
  }

  function choose(pair: LanguagePair) {
    close();
    if (pairKey(pair) !== pairKey(value)) onChange(pair);
  }

  function onOptionKeyDown(event: KeyboardEvent<HTMLLIElement>, index: number) {
    const last = options.length - 1;
    if (event.key === 'ArrowDown') setActiveIndex(index === last ? 0 : index + 1);
    else if (event.key === 'ArrowUp') setActiveIndex(index === 0 ? last : index - 1);
    else if (event.key === 'Home') setActiveIndex(0);
    else if (event.key === 'End') setActiveIndex(last);
    else if (event.key === 'Escape') close();
    else if (event.key === 'Tab') { close(false); return; }
    else if (event.key === 'Enter' || event.key === ' ') choose(options[index].pair);
    else return;
    event.preventDefault();
  }

  return <div className="catalogue-pair-picker" ref={container}>
    <button
      aria-controls={expanded ? listboxId : undefined}
      aria-expanded={expanded}
      aria-haspopup="listbox"
      aria-label={`Language Pair: ${label}`}
      className="collection-picker"
      data-scoped={value.answerLanguageTag ? 'true' : undefined}
      onClick={() => { if (expanded) close(false); else { setActiveIndex(selectedIndex); setExpanded(true); } }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        setActiveIndex(selectedIndex);
        setExpanded(true);
      }}
      ref={trigger}
      type="button"
    >
      <span className="collection-picker-label" aria-hidden="true">Pair</span>
      <span className="collection-picker-value" aria-hidden="true">{label}</span>
      <span className="collection-picker-chevron" aria-hidden="true" />
    </button>
    {expanded && <ul aria-label="Language Pairs" className="library-switcher-menu" id={listboxId} role="listbox">
      {options.map((option, index) => <li
        aria-selected={index === selectedIndex}
        className={`library-switcher-option${index === selectedIndex ? ' selected' : ''}`}
        key={pairKey(option.pair)}
        onClick={() => choose(option.pair)}
        onKeyDown={(event) => onOptionKeyDown(event, index)}
        ref={(element) => { items.current[index] = element; }}
        role="option"
        tabIndex={-1}
      >
        <span className="library-switcher-option-name">{languagePairLabel(option.pair)}</span>
        <span className="library-switcher-option-detail">{plural(option.count, 'Published Library', 'Published Libraries')}</span>
      </li>)}
    </ul>}
  </div>;
}

export function catalogueMeta(library: CatalogueLibrary) {
  return [
    `@${library.authorHandle}`,
    plural(library.entryCount, 'entry', 'entries'),
    plural(library.collectionCount, 'collection', 'collections'),
    `${library.addCount} added`,
  ];
}

export function LibraryCatalogue({ activeLanguageTag, onLibraryAdded }: { activeLanguageTag: string; onLibraryAdded: (added: AddedLibrary) => void }) {
  const online = useOnlineStatus();
  const [pair, setPair] = useState<LanguagePair>({ learningLanguageTag: activeLanguageTag, answerLanguageTag: null });
  const [pairs, setPairs] = useState<CatalogueLanguagePair[]>([]);
  const [query, setQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [sort, setSort] = useState<CatalogueSort>('popular');
  const [libraries, setLibraries] = useState<CatalogueLibrary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    let active = true;
    void fetchCatalogueLanguagePairs().then((result) => {
      if (active && Array.isArray(result)) setPairs(result);
    });
    return () => { active = false; };
  }, []);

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
    void fetchCataloguePage(pair, searchedQuery, sort, null).then((result) => applyPage(request, null, result));
  }, [applyPage, pair, searchedQuery, sort]);

  async function loadMore(cursor: string) {
    const request = ++requestId.current;
    setLoadingMore(true);
    applyPage(request, cursor, await fetchCataloguePage(pair, searchedQuery, sort, cursor));
  }

  const options = useMemo(() => pairOptions(activeLanguageTag, pairs), [activeLanguageTag, pairs]);
  const previewed = libraries?.find((library) => library.id === previewId) ?? null;

  function markAdded(libraryId: string) {
    setLibraries((current) => current?.map((library) => library.id === libraryId ? { ...library, added: true, addCount: library.addCount + 1 } : library) ?? current);
  }

  function emptyCopy() {
    if (searchedQuery.trim()) return { heading: 'No Library matches.', message: `No Published Library for ${languagePairLabel(pair)} is named like “${searchedQuery.trim()}”.` };
    return { heading: 'Nothing published here yet.', message: `No Learner has published a Library for ${languagePairLabel(pair)}. Publish one of yours from the Library to be the first.` };
  }

  return <section className="library-catalogue" data-ui="library-catalogue" aria-label="Catalogue">
    <p className="page-lede">Libraries other Learners published. Preview one, then add your own copy to study it with its own progress.</p>
    <div className="vocabulary-discovery-controls catalogue-controls">
      <label className="visually-hidden" htmlFor="catalogue-search">Search Library names</label>
      <input id="catalogue-search" className="vocabulary-search" type="search" value={query} placeholder="Search Library names" onChange={(event) => setQuery(event.target.value)} />
      <LanguagePairPicker value={pair} options={options} onChange={setPair} />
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
      {libraries.map((library) => <li className="catalogue-row" key={library.id}>
        <div className="catalogue-row-main">
          <h2 className="catalogue-row-name">{library.name}</h2>
          {library.description && <p className="catalogue-row-description">{library.description}</p>}
          <p className="library-meta">
            {catalogueMeta(library).map((part) => <span key={part}>{part}</span>)}
            {!pair.answerLanguageTag && <span>{languagePairLabel(library)}</span>}
          </p>
        </div>
        <div className="catalogue-row-actions">
          {library.own && <span className="catalogue-row-state">Yours</span>}
          {library.added && <span className="catalogue-row-state" data-state="added">Added</span>}
          <button className="secondary-button" type="button" aria-label={`Preview ${library.name}`} onClick={() => setPreviewId(library.id)}>Preview</button>
        </div>
      </li>)}
    </ul>}
    {nextCursor && <div className="catalogue-more">
      <button className="secondary-button" type="button" disabled={loadingMore || !online} onClick={() => void loadMore(nextCursor)}>{loadingMore ? 'Loading…' : 'Show more Libraries'}</button>
    </div>}
    {previewed && <CatalogueLibraryPreview
      key={previewed.id}
      library={previewed}
      onAdded={(added) => { markAdded(previewed.id); onLibraryAdded(added); }}
      onClose={() => setPreviewId(null)}
    />}
  </section>;
}
