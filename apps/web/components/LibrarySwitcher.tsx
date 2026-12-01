'use client';

import type { KeyboardEvent } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { LibrarySummary } from '../lib/libraryStore';

export function libraryCountsDetail(library: LibrarySummary) {
  return `${library.published ? 'Published · ' : ''}${library.entryCount} ${library.entryCount === 1 ? 'entry' : 'entries'} · ${library.collectionCount} ${library.collectionCount === 1 ? 'collection' : 'collections'}`;
}

export function LibrarySwitcher({ libraries, value, onChange }: { libraries: LibrarySummary[]; value: string; onChange: (libraryId: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<(HTMLLIElement | null)[]>([]);
  const listboxId = useId();
  const labelId = useId();
  const nameId = useId();
  const selectedIndex = Math.max(libraries.findIndex((library) => library.id === value), 0);
  const selected = libraries[selectedIndex];

  useEffect(() => {
    if (!expanded) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) setExpanded(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    return () => document.removeEventListener('mousedown', closeOnOutside);
  }, [expanded]);

  useEffect(() => {
    if (expanded) options.current[activeIndex]?.focus();
  }, [activeIndex, expanded]);

  function openMenu(index = selectedIndex) {
    setActiveIndex(index);
    setExpanded(true);
  }

  function closeMenu(restoreFocus = true) {
    setExpanded(false);
    if (restoreFocus) queueMicrotask(() => trigger.current?.focus());
  }

  function choose(libraryId: string) {
    closeMenu();
    if (libraryId !== value) onChange(libraryId);
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    openMenu();
  }

  function onOptionKeyDown(event: KeyboardEvent<HTMLLIElement>, index: number) {
    const last = libraries.length - 1;
    if (event.key === 'ArrowDown') setActiveIndex(index === last ? 0 : index + 1);
    else if (event.key === 'ArrowUp') setActiveIndex(index === 0 ? last : index - 1);
    else if (event.key === 'Home') setActiveIndex(0);
    else if (event.key === 'End') setActiveIndex(last);
    else if (event.key === 'Escape') closeMenu();
    else if (event.key === 'Tab') { closeMenu(false); return; }
    else if (event.key === 'Enter' || event.key === ' ') choose(libraries[index].id);
    else return;
    event.preventDefault();
  }

  if (!selected) return null;

  return <div className="library-switcher" data-ui="library-switcher" ref={container}>
    <button
      aria-controls={expanded ? listboxId : undefined}
      aria-expanded={expanded}
      aria-haspopup="listbox"
      aria-labelledby={`${labelId} ${nameId}`}
      className="library-switcher-trigger"
      onClick={() => (expanded ? closeMenu(false) : openMenu())}
      onKeyDown={onTriggerKeyDown}
      ref={trigger}
      type="button"
    >
      <span className="library-switcher-label" id={labelId}>Library</span>
      <span className="library-switcher-name" id={nameId}>{selected.name}</span>
      <span className="library-switcher-detail">{libraryCountsDetail(selected)}</span>
      <span aria-hidden="true" className="language-switcher-chevron" data-ui="select-indicator" />
    </button>
    {expanded && <ul aria-label="Libraries" className="library-switcher-menu" id={listboxId} role="listbox">
      {libraries.map((library, index) => <li
        aria-selected={library.id === selected.id}
        className={`library-switcher-option${library.id === selected.id ? ' selected' : ''}`}
        key={library.id}
        onClick={() => choose(library.id)}
        onKeyDown={(event) => onOptionKeyDown(event, index)}
        ref={(element) => { options.current[index] = element; }}
        role="option"
        tabIndex={-1}
      >
        <span className="library-switcher-option-name">{library.name}</span>
        <span className="library-switcher-option-detail">{libraryCountsDetail(library)}</span>
      </li>)}
    </ul>}
  </div>;
}
