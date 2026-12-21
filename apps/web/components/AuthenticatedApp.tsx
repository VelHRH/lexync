'use client';

import { canonicalLanguageTag, languageName } from '@lexync/domain';
import type { Session as SupabaseSession } from '@supabase/supabase-js';
import { Suspense, type ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useToast } from '@lexync/design-system/toast';
import { clearLibraryStore, refreshLibrary } from '../lib/libraryStore';
import { supabase } from '../lib/supabase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { LearningLanguageOnboarding, type LearningLanguage } from './LearningLanguageOnboarding';
import { BrandArtwork, BrandMark } from './BrandArtwork';
import { NavigationIcon } from './NavigationIcon';
import { VocabularyLibrary } from './VocabularyLibrary';
import { LibraryCatalogue } from './LibraryCatalogue';
import { AuthorPage } from './AuthorPage';
import { ExtensionRecommendation } from './ExtensionRecommendation';
import { LessonHistory } from './LessonHistory';
import { LearningMaterials } from './LearningMaterials';
import { DynamicLessonRequest } from './DynamicLessonRequest';
import { ThemeContinueCard, ThemeContinueTile, ThemeStartLink } from './ThemeContinueCard';
import { ThemeCreator } from './ThemeCreator';
import { VocabularyProgressPlaque } from './VocabularyProgressPlaque';
import { VocabularyProgressSurface } from './VocabularyProgressSurface';
import { LessonInProgressActions } from './LessonInProgressActions';
import { LanguageSwitcher } from './LanguageSwitcher';
import { ThemeSwitcher } from './ThemeSwitcher';
import { DefaultLibrarySettings } from './DefaultLibrarySettings';
import { CompanionLoader, SidebarCompanion } from './Companion';
import { AccessoryCatchUp } from './AccessoryReveal';
import { DailyStreakBadge } from './DailyStreak';
import { DriftingGround } from './DriftingGround';
import { FoxLoader } from '@lexync/design-system/fox-loader';
import { LearnerProfile } from './LearnerProfile';
import { LessonPreferenceSettings } from './LessonPreferenceSettings';
import { UsernameForm, UsernameOnboarding } from './UsernameForm';
import { fetchUsername, type LearnerUsername } from '../lib/username';
import { isOptimisticId, optimisticId } from '../lib/libraryChanges';

const destinations = [
  ['Lessons', '/lessons'],
  ['Learning Materials', '/materials'],
  ['My library', '/library'],
  ['Catalogue', '/catalogue'],
] as const;

const navigationShortLabels: Record<string, string> = { 'Learning Materials': 'Materials' };

const navigationCollapsedCookie = 'lexync_nav_collapsed';
const navigationCollapsedListeners = new Set<() => void>();

function subscribeNavigationCollapsed(listener: () => void) {
  navigationCollapsedListeners.add(listener);
  return () => {
    navigationCollapsedListeners.delete(listener);
  };
}

function navigationCollapsedSnapshot() {
  return document.cookie.split('; ').includes(`${navigationCollapsedCookie}=true`);
}

function storeNavigationCollapsed(collapsed: boolean) {
  document.cookie = `${navigationCollapsedCookie}=${collapsed ? 'true' : 'false'}; path=/; max-age=31536000; samesite=lax`;
  for (const listener of navigationCollapsedListeners) listener();
}

type LearningLanguageRow = { id: string; language_tag: string };
type ActiveLesson = { id: string; source: string };

function toLearningLanguage(row: LearningLanguageRow): LearningLanguage {
  return { id: row.id, languageTag: row.language_tag };
}

function railSection(activeSection: string, pathname: string) {
  if (pathname === '/lessons' || pathname.startsWith('/lessons/')) return 'Lessons';
  if (pathname.startsWith('/authors/')) return 'Catalogue';
  return activeSection;
}

function lessonSourceLabel(source: string) {
  if (source === 'dynamic') return 'Dynamic Lesson';
  if (source === 'vocabulary') return 'Vocabulary Lesson';
  return 'Lesson';
}

function sectionLabel(section: string) {
  const normalized = section.toLowerCase();
  if (normalized === 'lessons') return 'Lessons';
  if (normalized === 'dynamic') return 'Dynamic Lesson';
  if (normalized === 'theme') return 'Theme';
  if (normalized === 'history') return 'Lesson history';
  if (normalized === 'materials') return 'Learning Materials';
  if (normalized === 'profile') return 'Profile';
  if (normalized === 'progress') return 'Vocabulary Progress';
  if (normalized === 'settings') return 'Settings';
  if (normalized === 'library') return 'My library';
  if (normalized === 'author') return 'Author';
  return destinations.find(([label]) => label.toLowerCase() === normalized)?.[0] ?? section;
}

function AppNavigation({ activeSection }: { activeSection: string }) {
  const current = railSection(activeSection, usePathname());

  return <nav className="app-navigation app-navigation-rail" data-ui="task-navigation" aria-label="Main navigation">
    {destinations.map(([label, href]) => <Link aria-current={current === label ? 'page' : undefined} className={current === label ? 'active' : ''} href={href} key={href} title={label}>
      <NavigationIcon name={label} />
      <span className="app-navigation-label">{navigationShortLabels[label] ?? label}</span>
    </Link>)}
  </nav>;
}

function AppSidebar({ activeSection, collapsed, onToggle, children }: { activeSection: string; collapsed: boolean; onToggle?: () => void; children?: ReactNode }) {
  return <div className="app-sidebar" data-ui="product-sidebar" data-collapsed={collapsed ? 'true' : undefined}>
    <div className="app-sidebar-top">
      <Link className="auth-brand" data-ui="header-brand" href="/" aria-label="Lexync home">
        {collapsed
          ? <BrandMark className="app-sidebar-mark" size={36} />
          : <BrandArtwork background="light" />}
      </Link>
      {onToggle && <button aria-expanded={!collapsed} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} className="app-sidebar-toggle" type="button" onClick={onToggle}>
        <NavigationIcon name="panel" />
      </button>}
    </div>
    <AppNavigation activeSection={activeSection} />
    {children && <div className="app-sidebar-bottom">{children}</div>}
  </div>;
}

function AppLoadingShell({ section, message, alert = false, collapsed = false, signedIn = false }: { section: string; message: string; alert?: boolean; collapsed?: boolean; signedIn?: boolean }) {
  const activeSection = sectionLabel(section);

  return <main className="app-shell" data-design="app-shell" data-ui="product-shell" aria-busy={!alert}>
    <AppSidebar activeSection={activeSection} collapsed={collapsed} />
    <div className="app-main">
      <section className="app-content app-content-canvas" aria-labelledby="app-heading">
        <h1 className="visually-hidden" id="app-heading">{activeSection}</h1>
        {alert ? <p className="form-notice error" role="alert">{message}</p> : <>
          <p className="visually-hidden" role="status">{message}</p>
          <div className="app-loading-fox">{signedIn ? <CompanionLoader /> : <FoxLoader />}</div>
        </>}
      </section>
    </div>
  </main>;
}

function OnboardingLoadingShell({ message, alert = false }: { message: string; alert?: boolean }) {
  return <main className="pair-onboarding onboarding-loading" aria-label="Learning Language onboarding" aria-busy={!alert}>
    <div className="onboarding-loading-skeleton" aria-hidden="true">
      <div className="skeleton onboarding-loading-label" />
      <div className="skeleton onboarding-loading-heading" />
      <div className="skeleton onboarding-loading-copy" />
      <div className="skeleton onboarding-loading-label" />
      <div className="skeleton onboarding-loading-field" />
      <div className="skeleton onboarding-loading-button" />
    </div>
    <p className={`onboarding-loading-message${alert ? ' form-notice error' : ''}`} role={alert ? 'alert' : 'status'}>{message}</p>
  </main>;
}

export type OnboardingPath = '/onboarding/learning-language' | '/onboarding/study-pair';

const canonicalOnboardingPath: OnboardingPath = '/onboarding/learning-language';

export function AuthenticatedApp({ section = 'dynamic', publicContent, onboardingPath, extensionId, authorUsername = '', navigationCollapsed: navigationCollapsedDefault = false }: { section?: string; publicContent?: ReactNode; onboardingPath?: OnboardingPath; extensionId?: string; authorUsername?: string; navigationCollapsed?: boolean }) {
  const activeSection = sectionLabel(section);
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<SupabaseSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [languages, setLanguages] = useState<LearningLanguage[]>([]);
  const [activeLanguageId, setActiveLanguageId] = useState('');
  const [languagesLoading, setLanguagesLoading] = useState(true);
  const [languageError, setLanguageError] = useState('');
  const toast = useToast();
  const [eligibleSenseCount, setEligibleSenseCount] = useState(0);
  const [lessonReadiness, setLessonReadiness] = useState({ requiredSenseCount: 2, includesLearnedSenses: true });
  const [activeLesson, setActiveLesson] = useState<ActiveLesson | null>(null);
  const [lessonLoading, setLessonLoading] = useState(true);
  const [lessonError, setLessonError] = useState('');
  const [languageDraft, setLanguageDraft] = useState('');
  const [readyMaterialCount, setReadyMaterialCount] = useState<number | null>(null);
  const [username, setUsername] = useState<LearnerUsername | null | undefined>(undefined);

  const lessonRequestId = useRef(0);
  const materialRequestId = useRef(0);
  const navigationCollapsed = useSyncExternalStore(subscribeNavigationCollapsed, navigationCollapsedSnapshot, () => navigationCollapsedDefault);
  const toggleNavigation = useCallback(() => storeNavigationCollapsed(!navigationCollapsedSnapshot()), []);

  const online = useOnlineStatus();
  const learnerId = session?.user.id;
  const loadLanguages = useCallback(async (): Promise<string | null> => {
    setLanguagesLoading(true);
    const [{ data, error }, { data: state, error: stateError }] = await Promise.all([
      supabase.from('learning_languages').select('id,language_tag').order('created_at'),
      supabase.from('learner_language_state').select('active_learning_language_id').maybeSingle(),
    ]);
    if (error || stateError) {
      setLanguageError(error?.message ?? stateError?.message ?? 'Learning Languages could not be loaded.');
      setLanguagesLoading(false);
      return null;
    }
    const nextLanguages = (data ?? []).map((row) => toLearningLanguage(row));
    setLanguages(nextLanguages);
    const nextActiveId = state?.active_learning_language_id && nextLanguages.some((language) => language.id === state.active_learning_language_id)
      ? state.active_learning_language_id
      : nextLanguages[0]?.id ?? '';
    setActiveLanguageId(nextActiveId);
    setLanguageError('');
    setLanguagesLoading(false);
    return nextActiveId;
  }, []);

  const effectiveLessonLanguageId = activeLanguageId;

  const refreshReadyMaterialCount = useCallback(async (learningLanguageId: string) => {
    const requestId = ++materialRequestId.current;
    if (!learningLanguageId) {
      if (requestId === materialRequestId.current) setReadyMaterialCount(0);
      return;
    }
    const { count, error } = await supabase
      .from('learning_materials')
      .select('id', { count: 'exact', head: true })
      .eq('learning_language_id', learningLanguageId)
      .eq('status', 'ready');
    if (requestId !== materialRequestId.current) return;
    setReadyMaterialCount(error ? 0 : count ?? 0);
  }, []);

  const refreshLessonState = useCallback(async (learningLanguageId: string) => {
    const requestId = ++lessonRequestId.current;
    if (!learningLanguageId) {
      if (requestId !== lessonRequestId.current) return;
      setEligibleSenseCount(0);
      setActiveLesson(null);
      setLessonLoading(false);
      return;
    }
    setLessonLoading(true);
    const [{ data: eligibleData, error: eligibleError }, { data: lessonData, error: lessonError }] = await Promise.all([
      supabase.rpc('vocabulary_lesson_readiness', { p_learning_language_id: learningLanguageId }),
      supabase.rpc('lesson_overview', { p_learning_language_id: learningLanguageId }),
    ]);
    if (requestId !== lessonRequestId.current) return;
    if (eligibleError || lessonError) {
      setLessonError(eligibleError?.message ?? lessonError?.message ?? 'Lesson could not be loaded.');
      setEligibleSenseCount(0);
      setActiveLesson(null);
      setLessonLoading(false);
      return;
    }
    setLessonError('');
    const readiness = eligibleData && typeof eligibleData === 'object' && !Array.isArray(eligibleData) ? eligibleData as { eligible_sense_count?: unknown; required_sense_count?: unknown; includes_learned_senses?: unknown } : {};
    const parsedEligibleSenseCount = Number(readiness.eligible_sense_count);
    const parsedRequiredSenseCount = Number(readiness.required_sense_count);
    setEligibleSenseCount(Number.isFinite(parsedEligibleSenseCount) ? parsedEligibleSenseCount : 0);
    setLessonReadiness({
      requiredSenseCount: Number.isFinite(parsedRequiredSenseCount) && parsedRequiredSenseCount >= 2 ? parsedRequiredSenseCount : 2,
      includesLearnedSenses: readiness.includes_learned_senses !== false,
    });
    const lessonPayload = lessonData && typeof lessonData === 'object' && !Array.isArray(lessonData) ? lessonData as { id?: unknown; source?: unknown; status?: unknown } : null;
    setActiveLesson(lessonPayload?.status === 'active' && typeof lessonPayload.id === 'string'
      ? { id: lessonPayload.id, source: typeof lessonPayload.source === 'string' ? lessonPayload.source : '' }
      : null);
    setLessonLoading(false);
  }, []);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!learnerId) return;
    queueMicrotask(() => void loadLanguages());
  }, [learnerId, loadLanguages]);

  useEffect(() => {
    if (!learnerId) return;
    let active = true;
    void fetchUsername().then((result) => {
      if (active) setUsername(result);
    });
    return () => { active = false; };
  }, [learnerId]);

  useEffect(() => {
    if (!session || !effectiveLessonLanguageId) return;
    queueMicrotask(() => void refreshLessonState(effectiveLessonLanguageId));
    queueMicrotask(() => void refreshReadyMaterialCount(effectiveLessonLanguageId));
  }, [effectiveLessonLanguageId, refreshLessonState, refreshReadyMaterialCount, session]);

  useEffect(() => {
    if (!session) return;
    const channel = supabase
      .channel(`learner-language-state:${session.user.id}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        filter: `learner_id=eq.${session.user.id}`,
        schema: 'public',
        table: 'learner_language_state',
      }, (payload) => {
        const activeLearningLanguageId = (payload.new as { active_learning_language_id?: unknown }).active_learning_language_id;
        if (typeof activeLearningLanguageId === 'string') setActiveLanguageId(activeLearningLanguageId);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [session]);

  useEffect(() => {
    if (loading || !session || languagesLoading || languageError) return;
    if (languages.length > 0 && onboardingPath) {
      router.replace('/');
      return;
    }
    if (languages.length === 0 && (onboardingPath !== canonicalOnboardingPath || !onboardingPath)) router.replace(canonicalOnboardingPath);
  }, [languageError, languages.length, languagesLoading, loading, onboardingPath, router, session]);

  useEffect(() => {
    if (!loading && !session && !publicContent && !signingOut) router.replace(`/auth/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
  }, [loading, publicContent, router, session, signingOut]);

  if (loading) return <>{publicContent ?? (onboardingPath ? <OnboardingLoadingShell message="Opening your private learning space…" /> : <AppLoadingShell collapsed={navigationCollapsed} section={section} message="Opening your private library…" />)}</>;
  if (!session) return <>{publicContent ?? (onboardingPath ? <OnboardingLoadingShell message="Opening sign in…" /> : <AppLoadingShell collapsed={navigationCollapsed} section={section} message="Opening sign in…" />)}</>;
  if (username && !username.confirmed) return <UsernameOnboarding suggested={username.username} onSaved={(saved) => setUsername({ username: saved, confirmed: true })} />;
  if (languagesLoading) return onboardingPath ? <OnboardingLoadingShell message="Loading your Learning Languages…" /> : <AppLoadingShell collapsed={navigationCollapsed} section={section} message="Loading your Learning Languages..." signedIn />;
  if (languageError && languages.length === 0) return onboardingPath
    ? <OnboardingLoadingShell message={`Unable to load your Learning Languages: ${languageError}`} alert />
    : <AppLoadingShell collapsed={navigationCollapsed} section={section} message={`Unable to load your Learning Languages: ${languageError}`} alert />;
  if (onboardingPath === canonicalOnboardingPath && languages.length === 0) return <LearningLanguageOnboarding onCreated={() => router.replace('/')} />;
  if (onboardingPath && ((languages.length > 0) || onboardingPath !== canonicalOnboardingPath)) return <OnboardingLoadingShell message="Opening your private library…" />;
  if (languages.length === 0) return <AppLoadingShell collapsed={navigationCollapsed} section={section} message="Opening onboarding…" signedIn />;

  const activeLanguage = languages.find((language) => language.id === activeLanguageId) ?? languages[0];
  const displayedLanguage = activeLanguage;
  const languageLabel = `${languageName(displayedLanguage.languageTag)} · ${displayedLanguage.languageTag}`;
  const lessonAvailable = eligibleSenseCount >= lessonReadiness.requiredSenseCount;
  const lessonInProgress = activeLesson !== null;
  const vocabularyTileBlocked = lessonInProgress || (!lessonLoading && !lessonAvailable);
  const dynamicTileBlocked = lessonInProgress || readyMaterialCount === 0;
  const vocabularyTileState = lessonLoading
    ? 'Checking availability…'
    : lessonInProgress ? 'Finish the Lesson in progress first'
    : lessonAvailable ? `${eligibleSenseCount} Senses ready`
    : lessonReadiness.includesLearnedSenses ? 'Needs at least two eligible Senses'
    : `Not enough words for a Lesson of at least ${lessonReadiness.requiredSenseCount} questions`;
  const dynamicTileState = readyMaterialCount === null
    ? 'Checking your Learning Materials…'
    : lessonInProgress ? 'Finish the Lesson in progress first'
    : readyMaterialCount === 0 ? 'Add a Learning Material first'
    : `${readyMaterialCount} Learning Materials ready`;

  async function signOut() {
    setSigningOut(true);
    clearLibraryStore();
    await supabase.auth.signOut();
    window.location.assign('/');
  }

  async function setActiveLanguage(languageId: string) {
    const previousId = activeLanguage.id;
    setLanguageError('');
    setActiveLanguageId(languageId);
    const target = languages.find((language) => language.id === languageId);
    const switching = toast.pending(target ? `Switching to ${languageName(target.languageTag)}…` : 'Switching Learning Language…');
    const { error } = await supabase.rpc('set_active_learning_language', { p_learning_language_id: languageId });
    if (error) {
      setActiveLanguageId((current) => current === languageId ? previousId : current);
      switching.error(`The Learning Language could not be switched. ${error.message}`);
    } else switching.dismiss();
  }

  async function addLanguage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLanguageError('');
    const languageTag = canonicalLanguageTag(languageDraft);
    if (!languageTag) {
      setLanguageError('Enter a valid BCP 47 language tag.');
      return;
    }
    if (languages.some((language) => language.languageTag.toLowerCase() === languageTag.toLowerCase())) {
      setLanguageError('This Learning Language already exists.');
      return;
    }
    const pendingId = optimisticId();
    setLanguages((current) => [...current, { id: pendingId, languageTag }]);
    setLanguageDraft('');
    const adding = toast.pending(`Adding ${languageName(languageTag)}…`);
    const { data, error } = await supabase.rpc('create_learning_language', { p_language_tag: languageTag });
    if (error) {
      setLanguages((current) => current.filter((language) => language.id !== pendingId));
      setLanguageDraft((current) => current || languageTag);
      adding.error(`The Learning Language could not be added. ${error.message.includes('already exists') ? 'This Learning Language already exists.' : error.message}`);
      return;
    }
    adding.dismiss();
    const created = toLearningLanguage(data);
    setLanguages((current) => current.map((language) => language.id === pendingId ? created : language));
  }

  async function removeLanguage(language: LearningLanguage) {
    setLanguageError('');
    const previousLanguages = languages;
    const previousActiveId = activeLanguage.id;
    const fallbackId = languages.find((candidate) => candidate.id !== language.id && !isOptimisticId(candidate.id))?.id ?? '';
    setLanguages((current) => current.filter((candidate) => candidate.id !== language.id));
    if (previousActiveId === language.id) setActiveLanguageId(fallbackId);
    const removing = toast.pending(`Removing ${languageName(language.languageTag)}…`);
    const { data, error } = await supabase.rpc('remove_learning_language', { p_learning_language_id: language.id });
    if (error) {
      setLanguages((current) => [
        ...previousLanguages.filter((candidate) => candidate.id === language.id || current.some((item) => item.id === candidate.id)),
        ...current.filter((candidate) => !previousLanguages.some((item) => item.id === candidate.id)),
      ]);
      if (previousActiveId === language.id) setActiveLanguageId((current) => current === fallbackId ? previousActiveId : current);
      removing.error(`The Learning Language could not be removed. ${error.message}`);
      return;
    }
    removing.dismiss();
    setActiveLanguageId(data.activeLearningLanguageId);
  }

  function libraryAdded(added: { learningLanguageId: string }) {
    if (languages.some((language) => language.id === added.learningLanguageId)) void refreshLibrary(added.learningLanguageId);
    else void loadLanguages();
  }

  async function discardLesson(lessonId: string, learningLanguageId: string) {
    const previous = activeLesson;
    lessonRequestId.current += 1;
    setActiveLesson(null);
    const discarding = toast.pending('Discarding the Lesson…');
    const { error } = await supabase.rpc('discard_lesson', { p_lesson_id: lessonId });
    if (error) {
      lessonRequestId.current += 1;
      setActiveLesson((current) => current ?? previous);
      discarding.error(`The Lesson could not be discarded. ${error.message}`);
      return;
    }
    discarding.dismiss();
    void refreshLessonState(learningLanguageId);
  }

  return (
    <main className="app-shell" data-design="app-shell" data-ui="product-shell">
      {activeSection === 'Profile' && <DriftingGround />}
      <AccessoryCatchUp key={`accessory-catch-up-${session.user.id}`} />
      <AppSidebar activeSection={activeSection} collapsed={navigationCollapsed} onToggle={toggleNavigation}>
        <div className="sidebar-companion-streak" key={session.user.id}>
          <SidebarCompanion />
          <DailyStreakBadge />
        </div>
        <LanguageSwitcher languages={languages.filter((language) => !isOptimisticId(language.id))} value={displayedLanguage.id} onChange={(languageId) => void setActiveLanguage(languageId)} />
        <div className="profile-region" data-ui="profile-account" aria-label="Profile and account controls">
          <Link aria-current={activeSection === 'Profile' ? 'page' : undefined} aria-label="Profile" className="profile-button" href="/profile">
            <span aria-hidden="true" className="profile-initial">{(username?.username ?? session.user.email ?? '?').trim().charAt(0).toUpperCase()}</span>
            <span className="profile-button-label">Profile</span>
          </Link>
        </div>
      </AppSidebar>
      <div className="app-main">
        <section className={`app-content app-content-canvas${activeSection === 'Dynamic Lesson' || activeSection === 'Theme' ? ' app-content-focused' : ''}`} aria-labelledby="app-heading">
          {activeSection === 'Author' ? null : activeSection === 'Dynamic Lesson' || activeSection === 'Theme' || activeSection === 'My library' ? <h1 className="visually-hidden" id="app-heading">{activeSection}</h1> : <div className="page-heading">
            <div className="page-heading-text">
              <h1 id="app-heading">{activeSection}</h1>
              <p className="eyebrow">{activeSection === 'Profile' ? 'Your learning across every Learning Language' : languageLabel}</p>
            </div>
            {activeSection === 'Profile' && <Link className="secondary-button" href="/settings">Settings</Link>}
          </div>}
          {activeSection === 'Dynamic Lesson' && <>
            <ThemeContinueCard key={`theme-continue-${activeLanguage.id}`} learningLanguageId={activeLanguage.id} activeLessonId={lessonLoading ? null : activeLesson?.id ?? null} />
            <DynamicLessonRequest key={`dynamic-lesson-${activeLanguage.id}`} accessToken={session.access_token} learningLanguageId={activeLanguage.id} readyMaterialCount={readyMaterialCount} activeLessonId={activeLesson?.id ?? null} vocabularyLessonAvailable={!lessonLoading && lessonAvailable} onLessonCreated={() => void refreshLessonState(activeLanguage.id)} onDiscardLesson={(lessonId) => void discardLesson(lessonId, activeLanguage.id)} />
            <ThemeStartLink />
            <ExtensionRecommendation extensionId={extensionId} />
          </>}
          {activeSection === 'Theme' && <ThemeCreator key={`theme-${activeLanguage.id}`} accessToken={session.access_token} learningLanguageId={activeLanguage.id} activeLessonId={activeLesson?.id ?? null} onLessonCreated={() => void refreshLessonState(activeLanguage.id)} onDiscardLesson={(lessonId) => void discardLesson(lessonId, activeLanguage.id)} />}
          {activeSection === 'Lessons' && activeLesson && <section className="lesson-progress-banner" data-ui="lesson-in-progress" aria-labelledby="lesson-in-progress-heading">
            <div className="lesson-progress-banner-text">
              <h2 id="lesson-in-progress-heading">Lesson in progress</h2>
              <p>{lessonSourceLabel(activeLesson.source)} · finish it before starting another one.</p>
            </div>
            <LessonInProgressActions lessonId={activeLesson.id} onDiscard={() => void discardLesson(activeLesson.id, activeLanguage.id)} />
          </section>}
          {activeSection === 'Lessons' && <VocabularyProgressPlaque key={`vocabulary-progress-${activeLanguage.id}`} learningLanguageId={activeLanguage.id} />}
          {activeSection === 'Lessons' && <div className="lesson-tiles" data-ui="visual-primitive">
            <Link className="lesson-tile" data-ui="lesson-tile-dynamic" href="/lessons/dynamic" aria-disabled={dynamicTileBlocked || undefined} tabIndex={dynamicTileBlocked ? -1 : undefined}>
              <h2>Dynamic Lesson</h2>
              <p>Describe what you want to practise and Lexync builds a Lesson from your own reading.</p>
              <p className="lesson-tile-state">{dynamicTileState}</p>
            </Link>
            <Link className="lesson-tile" data-ui="lesson-tile-vocabulary" href="/lessons/vocabulary" aria-disabled={vocabularyTileBlocked || undefined} tabIndex={vocabularyTileBlocked ? -1 : undefined}>
              <h2>Vocabulary Lesson</h2>
              <p>Practise the Senses you have already captured in this Learning Language.</p>
              <p className="lesson-tile-state">{vocabularyTileState}</p>
            </Link>
            <ThemeContinueTile key={`theme-tile-${activeLanguage.id}`} learningLanguageId={activeLanguage.id} activeLessonId={lessonLoading ? null : activeLesson?.id ?? null} languageName={languageName(displayedLanguage.languageTag)} />
            <Link className="lesson-tile" data-ui="lesson-tile-history" href="/lessons/history">
              <h2>History</h2>
              <p>Everything you have practised in this Learning Language, and how it went.</p>
              <p className="lesson-tile-state">Open history</p>
            </Link>
          </div>}
          {activeSection === 'Learning Materials' && <div className="learning-materials-page">
            <p className="page-lede">Learning Materials are the private reading texts your Dynamic Lessons are built from. Add one here, then ask for practice on <Link className="text-link" href="/lessons/dynamic">Dynamic Lesson</Link>.</p>
            <LearningMaterials key={`learning-materials-${activeLanguage.id}`} accessToken={session.access_token} learningLanguageId={activeLanguage.id} onMaterialsChanged={setReadyMaterialCount} />
          </div>}
          {activeSection === 'Profile' && <LearnerProfile key={session.user.id} activeLanguageId={activeLanguage.id} languages={languages} username={username?.username ?? null} />}
          {lessonError && activeSection === 'Lessons' && <p className="form-notice error" role="alert">Unable to load Lesson: {lessonError}</p>}
          {activeSection === 'My library' && <Suspense fallback={<div className="library-skeleton" aria-hidden="true"><div className="skeleton library-skeleton-row" /><div className="skeleton library-skeleton-row" /><div className="skeleton library-skeleton-row" /></div>}><VocabularyLibrary key={activeLanguage.id} languageLabel={languageName(activeLanguage.languageTag)} activeLessonId={activeLesson?.id ?? null} onEntriesChanged={() => refreshLessonState(activeLanguage.id)} language={activeLanguage} /></Suspense>}
          {activeSection === 'Catalogue' && <LibraryCatalogue key={activeLanguage.id} activeLanguageTag={activeLanguage.languageTag} onLibraryAdded={libraryAdded} />}
          {activeSection === 'Author' && <AuthorPage key={authorUsername} username={authorUsername} onLibraryAdded={libraryAdded} />}
          {activeSection === 'Vocabulary Progress' && <VocabularyProgressSurface key={`vocabulary-progress-surface-${activeLanguage.id}`} learningLanguageId={activeLanguage.id} />}
          {activeSection === 'Lesson history' && <LessonHistory key={activeLanguage.id} learningLanguageId={activeLanguage.id} learningLanguageTag={activeLanguage.languageTag} />}
          {activeSection === 'Settings' && <section className="panel pair-management" aria-labelledby="learning-languages-heading">
            <div className="panel-header"><h2 id="learning-languages-heading">Learning Languages</h2></div>
            <div className="panel-body">
              <form className="web-auth-form" onSubmit={addLanguage}>
                <label htmlFor="settings-learning-language">Learning Language</label>
                <input id="settings-learning-language" value={languageDraft} onChange={(event) => setLanguageDraft(event.target.value)} placeholder="fr-CA" autoComplete="off" />
                <button className="primary-button" type="submit" disabled={!online}>Add Learning Language</button>
              </form>
              {languageError && <p className="form-notice error" role="alert">{languageError}</p>}
              <ul>
                {languages.map((language) => <li className="language-row" key={language.id}>
                  <span>{languageName(language.languageTag)} · <span>{language.languageTag}</span>{language.id === activeLanguage.id && <strong> Active</strong>}</span>
                  <button className="text-button danger" type="button" disabled={!online || languages.length === 1 || isOptimisticId(language.id)} onClick={() => void removeLanguage(language)}>{`Remove ${language.languageTag}`}</button>
                </li>)}
              </ul>
            </div>
          </section>}
          {activeSection === 'Settings' && <DefaultLibrarySettings key={activeLanguage.id} language={activeLanguage} />}
          {activeSection === 'Settings' && <LessonPreferenceSettings languageIds={languages.map((language) => language.id)} />}
          {activeSection === 'Settings' && <section className="panel" aria-labelledby="appearance-heading">
            <div className="panel-header"><h2 id="appearance-heading">Appearance</h2></div>
            <div className="panel-body">
              <p className="panel-lede">Lexync follows your device by default. Choose a theme to keep it the same everywhere you sign in on this browser.</p>
              <ThemeSwitcher />
            </div>
          </section>}
          {activeSection === 'Settings' && <section className="panel" aria-labelledby="account-heading">
            <div className="panel-header"><h2 id="account-heading">Account</h2></div>
            <div className="panel-body">
              <dl className="detail-list">
                <div><dt>Signed in as</dt><dd className="profile-email">{session.user.email}</dd></div>
              </dl>
              {username && <UsernameForm key={username.username} initial={username.username} submitLabel="Save username" savingLabel="Saving…" onSaved={(saved) => {
                setUsername({ username: saved, confirmed: true });
                toast.success(`Your username is now @${saved}.`);
              }} />}
              <div className="panel-actions">
                <button className="secondary-button danger" type="button" onClick={signOut}>Sign out</button>
              </div>
            </div>
          </section>}
          {!['Dynamic Lesson', 'Theme', 'Lesson history', 'Lessons', 'Learning Materials', 'My library', 'Catalogue', 'Author', 'Profile', 'Settings', 'Vocabulary Progress'].includes(activeSection) && <p className="app-empty">Your {activeSection.toLowerCase()} will appear here as you build your language library.</p>}
        </section>
      </div>
    </main>
  );
}
