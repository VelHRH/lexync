'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@lexync/design-system/toast';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { refreshLibrary } from '../lib/libraryStore';
import { supabase } from '../lib/supabase';

export function LessonPreferenceSettings({ languageIds }: { languageIds: string[] }) {
  const online = useOnlineStatus();
  const toast = useToast();
  const [includeLearned, setIncludeLearned] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    void supabase.rpc('include_learned_senses').then(({ data, error: loadError }) => {
      if (!current) return;
      if (loadError) setError(loadError.message);
      else setIncludeLearned(data !== false);
    });
    return () => {
      current = false;
    };
  }, []);

  async function toggle() {
    if (includeLearned === null) return;
    const next = !includeLearned;
    setError('');
    setSaving(true);
    setIncludeLearned(next);
    const { error: saveError } = await supabase.rpc('set_include_learned_senses', { p_include: next });
    setSaving(false);
    if (saveError) {
      setIncludeLearned(!next);
      setError(saveError.message);
      return;
    }
    toast.success(next ? 'Lessons include Learned words again.' : 'Lessons now skip Learned words.');
    for (const languageId of languageIds) void refreshLibrary(languageId);
  }

  return <section className="panel" aria-labelledby="lesson-preferences-heading" data-ui="lesson-preference-settings">
    <div className="panel-header"><h2 id="lesson-preferences-heading">Lessons</h2></div>
    <div className="panel-body">
      <div className="setting-switch-row">
        <div className="setting-switch-text">
          <span className="setting-switch-label" id="include-learned-label">Include Learned words in Lessons</span>
          <p className="panel-lede" id="include-learned-description">When this is off, Vocabulary Lessons ask only words that are new or in practice, in every Learning Language. A Lesson then needs at least eight of them to start.</p>
        </div>
        {includeLearned === null && !error
          ? <div className="skeleton setting-switch-skeleton" aria-hidden="true" />
          : includeLearned !== null && <button
            className="setting-switch"
            data-ui="include-learned-switch"
            type="button"
            role="switch"
            aria-checked={includeLearned}
            aria-labelledby="include-learned-label"
            aria-describedby={online ? 'include-learned-description' : 'include-learned-description lesson-preferences-offline-notice'}
            disabled={!online || saving}
            onClick={() => void toggle()}
          >
            <span className="setting-switch-thumb" aria-hidden="true" />
          </button>}
      </div>
      {error && <p className="form-notice error" role="alert">{error}</p>}
      {!online && <p className="form-notice" role="status" id="lesson-preferences-offline-notice">You are offline. Changing this setting requires a connection.</p>}
    </div>
  </section>;
}
