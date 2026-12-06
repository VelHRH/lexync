'use client';

import { languageName } from '@lexync/domain';
import { useEffect, useState } from 'react';
import { useToast } from '@lexync/design-system/toast';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { fetchLibraries, refreshLibrary, type LibrarySummary } from '../lib/libraryStore';
import { supabase } from '../lib/supabase';
import { SearchablePicker } from './SearchablePicker';
import { libraryCountsDetail } from './LibrarySwitcher';

export function DefaultLibrarySettings({ language }: { language: { id: string; languageTag: string } }) {
  const online = useOnlineStatus();
  const toast = useToast();
  const [libraries, setLibraries] = useState<LibrarySummary[] | null>(null);
  const [error, setError] = useState('');
  const [savingTag, setSavingTag] = useState('');

  useEffect(() => {
    let current = true;
    void fetchLibraries(language.id).then((result) => {
      if (!current) return;
      if ('error' in result) setError(result.error);
      else setLibraries(result.libraries);
    });
    return () => {
      current = false;
    };
  }, [language.id]);

  const answerTags = [...new Set((libraries ?? []).map((library) => library.answerLanguageTag))]
    .sort((left, right) => languageName(left).localeCompare(languageName(right)));

  async function choose(answerTag: string, libraryId: string) {
    if (!libraries) return;
    const previous = libraries;
    const chosen = libraries.find((library) => library.id === libraryId);
    if (!chosen || chosen.isDefault) return;
    setError('');
    setSavingTag(answerTag);
    setLibraries(libraries.map((library) => library.answerLanguageTag === answerTag ? { ...library, isDefault: library.id === libraryId } : library));
    const { error: saveError } = await supabase.rpc('set_default_library', { p_library_id: libraryId });
    setSavingTag('');
    if (saveError) {
      setLibraries(previous);
      setError(saveError.message);
      return;
    }
    toast.success(`${chosen.name} is now the Default Library for answers in ${languageName(answerTag)}.`);
    void refreshLibrary(language.id);
  }

  return <section className="panel default-library-settings" aria-labelledby="default-libraries-heading" data-ui="default-library-settings">
    <div className="panel-header"><h2 id="default-libraries-heading">Default Libraries</h2></div>
    <div className="panel-body">
      <p className="panel-lede">New {languageName(language.languageTag)} vocabulary goes to the Default Library for its Answer Language. You can still choose another Library when you add a word.</p>
      {!libraries && !error && <div className="skeleton library-skeleton-row" aria-hidden="true" />}
      {libraries && answerTags.map((answerTag) => {
        const options = libraries.filter((library) => library.answerLanguageTag === answerTag);
        const label = `Default Library for answers in ${languageName(answerTag)}`;
        return <SearchablePicker
          key={answerTag}
          id={`default-library-${answerTag}`}
          label={label}
          value={options.find((library) => library.isDefault)?.id ?? ''}
          options={options.map((library) => ({ id: library.id, label: library.name, detail: libraryCountsDetail(library) }))}
          onChange={(libraryId) => void choose(answerTag, libraryId)}
          emptyMessage="No Libraries match"
          disabled={!online || savingTag === answerTag}
          describedBy={online ? undefined : 'default-library-offline-notice'}
        />;
      })}
      {libraries && !answerTags.length && <p className="panel-lede">Add your first {languageName(language.languageTag)} word and it starts your first Library.</p>}
      {error && <p className="form-notice error" role="alert">{error}</p>}
      {!online && <p className="form-notice" role="status" id="default-library-offline-notice">You are offline. Changing a Default Library requires a connection.</p>}
    </div>
  </section>;
}
