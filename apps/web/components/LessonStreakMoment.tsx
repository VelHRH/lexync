import type { CSSProperties } from 'react';
import { streakDays } from '../lib/dailyStreak';
import { StreakFlame } from './DailyStreak';

export const lessonStreakMomentMs = 1400;

const sparks = [
  { cx: 5, cy: 20, rise: '-1.9rem', step: 0 },
  { cx: 15, cy: 18, rise: '-2.3rem', step: 1 },
  { cx: 9, cy: 15, rise: '-2.6rem', step: 2 },
  { cx: 18, cy: 21, rise: '-1.7rem', step: 3 },
];

export function LessonStreakMoment({ days }: { days: number }) {
  return <p className="lesson-streak" data-ui="daily-streak-extended">
    <span aria-hidden="true" className="lesson-streak-ignition">
      <StreakFlame className="streak-flame lesson-streak-flame" />
      <svg className="lesson-streak-sparks" focusable="false" height="24" viewBox="0 0 24 24" width="24">
        {sparks.map((spark) => <circle key={spark.step} className="lesson-streak-spark" cx={spark.cx} cy={spark.cy} r="1.4" style={{ '--spark-rise': spark.rise, '--spark-step': spark.step } as CSSProperties} />)}
      </svg>
    </span>
    <span className="lesson-streak-text">
      <strong>Daily Streak extended</strong>
      {days > 1 ? <span>
        <span className="visually-hidden">{streakDays(days)}</span>
        <span aria-hidden="true" data-ui="daily-streak-roll"><span className="lesson-streak-roll"><span data-roll="from">{days - 1}</span><span data-roll="to">{days}</span></span> days</span>
      </span> : <span>{streakDays(days)}</span>}
    </span>
  </p>;
}
