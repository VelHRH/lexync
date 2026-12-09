'use client';

import { languageName } from '@lexync/domain';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ACHIEVEMENT_FAMILY_NAMES, fetchLearnerAchievements, type AchievementFamily } from '../lib/achievements';
import { fetchLearnerReputation, RANK_THRESHOLDS, type LearnerReputation } from '../lib/reputation';
import { readDailyStreak, reportLearnerTimezone, streakDays, type DailyStreak } from '../lib/dailyStreak';
import { supabase } from '../lib/supabase';
import { parseVocabularyProgress, type VocabularyProgress } from '../lib/vocabularyProgress';
import { StreakFlame } from './DailyStreak';
import type { LearningLanguage } from './LearningLanguageOnboarding';
import { VocabularyProgressStatesInfo } from './VocabularyProgressStatesInfo';
import { ProgressBreakdown } from './VocabularyProgressSurface';

type LanguageStatistics = { language: LearningLanguage; answerLanguageTags: string[]; progress: VocabularyProgress | null };
type ProfileData = { streak: DailyStreak | null; reputation: LearnerReputation | null; achievements: AchievementFamily[] | null; languages: LanguageStatistics[] };

function plural(count: number, singular: string, pluralForm: string) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

async function loadProfile(languages: LearningLanguage[]): Promise<ProfileData> {
  await reportLearnerTimezone();
  const [streak, reputation, achievements, pairs, ...progress] = await Promise.all([
    readDailyStreak(),
    fetchLearnerReputation(),
    fetchLearnerAchievements(),
    supabase.from('language_pairs').select('learning_language_id,answer_language_tag'),
    ...languages.map((language) => supabase.rpc('vocabulary_progress', { p_learning_language_id: language.id })),
  ]);
  if (pairs.error) throw new Error(pairs.error.message);
  const failed = progress.find((result) => result.error);
  if (failed?.error) throw new Error(failed.error.message);
  const answerLanguages = new Map<string, Set<string>>();
  for (const pair of (pairs.data ?? []) as Array<{ learning_language_id: string; answer_language_tag: string | null }>) {
    if (!pair.answer_language_tag) continue;
    const tags = answerLanguages.get(pair.learning_language_id) ?? new Set<string>();
    tags.add(pair.answer_language_tag);
    answerLanguages.set(pair.learning_language_id, tags);
  }
  return {
    streak,
    reputation,
    achievements,
    languages: languages.map((language, index) => ({
      language,
      answerLanguageTags: [...(answerLanguages.get(language.id) ?? [])].sort((left, right) => languageName(left).localeCompare(languageName(right))),
      progress: parseVocabularyProgress(progress[index].data),
    })),
  };
}

function StreakSummary({ streak }: { streak: DailyStreak | null }) {
  if (!streak) return <section className="profile-streak" data-ui="profile-streak" aria-labelledby="profile-streak-heading">
    <h2 id="profile-streak-heading">Daily Streak</h2>
    <p className="profile-streak-note">Your Daily Streak could not be loaded. Reload the page to try again.</p>
  </section>;

  const state = streak.extendedToday ? 'extended-today' : 'not-yet-today';
  const note = streak.extendedToday
    ? 'You finished a Lesson today. Come back tomorrow to keep it going.'
    : streak.current > 0 ? 'Finish a Lesson today to extend it.' : 'Finish a Lesson to start your Daily Streak. Every day with one counts.';

  return <section className="profile-streak" data-ui="profile-streak" data-state={state} aria-labelledby="profile-streak-heading">
    <div className="profile-streak-current" data-ui="profile-current-streak">
      <h2 id="profile-streak-heading">Daily Streak</h2>
      <p className="profile-streak-value">
        <StreakFlame className="streak-flame profile-streak-flame" />
        <span>{streakDays(streak.current)}</span>
      </p>
      <p className="profile-streak-state">{streak.extendedToday ? 'Extended today' : 'Not yet today'}</p>
    </div>
    <div className="profile-streak-longest" data-ui="profile-longest-streak">
      <h3>Longest Daily Streak</h3>
      <p className="profile-streak-value">{streakDays(streak.longest)}</p>
    </div>
    <p className="profile-streak-note">{note}</p>
  </section>;
}

function ReputationSummary({ reputation, username }: { reputation: LearnerReputation | null; username: string | null }) {
  if (!reputation) return <section className="profile-reputation" data-ui="profile-reputation" aria-labelledby="profile-reputation-heading">
    <h2 id="profile-reputation-heading">Reputation</h2>
    <p className="profile-reputation-note">Your Reputation could not be loaded. Reload the page to try again.</p>
  </section>;

  const floor = RANK_THRESHOLDS[reputation.rank] ?? 0;
  const remaining = reputation.nextRankAt === null ? 0 : reputation.nextRankAt - reputation.reputation;

  return <section className="profile-reputation" data-ui="profile-reputation" aria-labelledby="profile-reputation-heading">
    <div className="profile-reputation-standing">
      <h2 id="profile-reputation-heading">Reputation</h2>
      <p className="profile-reputation-value" data-ui="profile-reputation-points">{reputation.reputation}</p>
    </div>
    <div className="profile-reputation-rank">
      <h3>Rank</h3>
      <p className="profile-reputation-value" data-ui="profile-rank">{reputation.rank}</p>
    </div>
    <div className="profile-reputation-progress">
      {reputation.nextRank && reputation.nextRankAt !== null
        ? <>
          <p>{remaining} more to reach {reputation.nextRank}</p>
          <div className="profile-reputation-meter" role="progressbar" aria-label={`Progress to ${reputation.nextRank}`} aria-valuemin={floor} aria-valuemax={reputation.nextRankAt} aria-valuenow={reputation.reputation}>
            <span style={{ width: `${Math.round(((reputation.reputation - floor) / (reputation.nextRankAt - floor)) * 100)}%` }} />
          </div>
        </>
        : <p>You hold the highest Rank.</p>}
    </div>
    <p className="profile-reputation-note">
      Earn 5 when a Library you built reaches 10 Vocabulary Entries, and 10 for each Learner who adds one of your Published Libraries. Reputation you earn is never taken away.
      {username && <> <Link className="text-link" href={`/authors/${encodeURIComponent(username)}`}>Open your author page</Link></>}
    </p>
  </section>;
}

const earnedDateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function earnedDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Earned' : `Earned ${earnedDateFormat.format(date)}`;
}

function AchievementFamilyRow({ family }: { family: AchievementFamily }) {
  const name = ACHIEVEMENT_FAMILY_NAMES[family.family];
  const headingId = `profile-achievement-${family.family}`;
  const { nextTier, progress } = family;
  const floor = nextTier === null ? 0 : Math.max(0, ...family.tiers.map((tier) => tier.tier).filter((tier) => tier < nextTier));
  const share = nextTier === null ? 1 : Math.min(1, Math.max(0, (progress - floor) / (nextTier - floor)));

  return <li className="profile-achievement" data-ui="profile-achievement" data-family={family.family} aria-labelledby={headingId}>
    <div className="profile-achievement-standing">
      <h3 id={headingId}>{name}</h3>
      <p className="profile-achievement-progress" data-ui="achievement-progress">{nextTier === null ? progress : `${progress} / ${nextTier}`}</p>
      {nextTier === null
        ? <p className="profile-achievement-complete">Every tier earned</p>
        : <div className="profile-achievement-meter" role="progressbar" aria-label={`${name} progress to ${nextTier}`} aria-valuemin={floor} aria-valuemax={nextTier} aria-valuenow={Math.min(progress, nextTier)}>
          <span style={{ width: `${Math.round(share * 100)}%` }} />
        </div>}
    </div>
    <ul className="profile-achievement-tiers" aria-label={`${name} tiers`}>
      {family.tiers.map((tier) => <li className="profile-achievement-tier" data-state={tier.earnedAt ? 'earned' : 'locked'} key={tier.tier}>
        <span className="profile-achievement-tier-value">{tier.tier}</span>
        {tier.earnedAt
          ? <time dateTime={tier.earnedAt}>{earnedDate(tier.earnedAt)}</time>
          : <span className="visually-hidden">Not yet earned</span>}
      </li>)}
    </ul>
  </li>;
}

function AchievementsSummary({ achievements }: { achievements: AchievementFamily[] | null }) {
  return <section className="profile-achievements" data-ui="profile-achievements" aria-labelledby="profile-achievements-heading">
    <h2 id="profile-achievements-heading">Achievements</h2>
    {achievements
      ? <>
        <ul className="profile-achievement-list" aria-label="Achievement families">
          {achievements.map((family) => <AchievementFamilyRow family={family} key={family.family} />)}
        </ul>
        <p className="profile-achievements-note">Each tier is earned once and never taken away. Own words counts the Vocabulary Entries in Libraries you built yourself, not Library Copies. Published Libraries includes hidden ones, and Library adds counts each other Learner once.</p>
      </>
      : <p className="profile-achievements-note">Your Achievements could not be loaded. Reload the page to try again.</p>}
  </section>;
}

function LanguageSummary({ statistics, active }: { statistics: LanguageStatistics; active: boolean }) {
  const { language, answerLanguageTags, progress } = statistics;
  const entryCount = progress?.totalCount ?? 0;
  const collectionCount = progress?.collections.length ?? 0;
  const headingId = `profile-language-${language.id}`;

  return <li className="profile-language" data-ui="profile-language" aria-labelledby={headingId}>
    <div className="profile-language-head">
      <h3 id={headingId}>{languageName(language.languageTag)}</h3>
      <span className="language-tag profile-language-tag">{language.languageTag}</span>
      {active && <span className="profile-language-active">Active</span>}
    </div>
    <p className="profile-language-facts">
      <span>Answers in <span data-ui="profile-answer-languages">{answerLanguageTags.length > 0 ? answerLanguageTags.map((tag) => languageName(tag)).join(', ') : 'None yet'}</span></span>
      <span>{plural(entryCount, 'Vocabulary Entry', 'Vocabulary Entries')}</span>
      <span>{plural(collectionCount, 'Collection', 'Collections')}</span>
    </p>
    {progress && entryCount > 0
      ? <ProgressBreakdown progress={progress} />
      : <div className="profile-language-empty">
        <p>No vocabulary yet. {active ? 'Capture a word while you read, or add one in your Library, and its progress shows up here.' : `Switch to ${languageName(language.languageTag)} to capture words in it.`}</p>
        {active && <Link className="text-link" href="/library">Open your Library</Link>}
      </div>}
  </li>;
}

export function LearnerProfile({ languages, activeLanguageId, username }: { languages: LearningLanguage[]; activeLanguageId: string; username: string | null }) {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    loadProfile(languages).then((next) => {
      if (cancelled) return;
      setProfile(next);
      setError('');
    }, (loadError: unknown) => {
      if (cancelled) return;
      setError(loadError instanceof Error ? loadError.message : 'Unknown error.');
    });
    return () => {
      cancelled = true;
    };
  }, [languages]);

  if (error) return <p className="form-notice error" role="alert">Your profile could not be loaded: {error}</p>;

  if (!profile) return <>
    <p className="visually-hidden" role="status">Loading your profile…</p>
    <div className="profile-skeleton" aria-hidden="true">
      <div className="skeleton profile-skeleton-streak" />
      <div className="skeleton profile-skeleton-row" />
      <div className="skeleton profile-skeleton-row" />
    </div>
  </>;

  return <div className="learner-profile">
    <StreakSummary streak={profile.streak} />
    <ReputationSummary reputation={profile.reputation} username={username} />
    <AchievementsSummary achievements={profile.achievements} />
    <section className="profile-languages" data-ui="profile-languages" aria-labelledby="profile-languages-heading">
      <div className="profile-languages-head">
        <h2 id="profile-languages-heading">Learning Languages</h2>
        <VocabularyProgressStatesInfo />
      </div>
      <ul className="profile-language-list">
        {profile.languages.map((statistics) => <LanguageSummary active={statistics.language.id === activeLanguageId} key={statistics.language.id} statistics={statistics} />)}
      </ul>
    </section>
  </div>;
}
