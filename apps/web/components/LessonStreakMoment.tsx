import type { CSSProperties } from 'react';
import { streakDays } from '../lib/dailyStreak';
import { StreakFlame } from './DailyStreak';

const sparks = [
  { x: '-.55rem', rise: '-1.9rem', delay: '240ms' },
  { x: '.45rem', rise: '-2.3rem', delay: '320ms' },
  { x: '-.15rem', rise: '-2.6rem', delay: '400ms' },
  { x: '.7rem', rise: '-1.7rem', delay: '480ms' },
];

export function LessonStreakMoment({ days }: { days: number }) {
  return <p className="lesson-streak" data-ui="daily-streak-extended">
    <span aria-hidden="true" className="lesson-streak-ignition">
      <StreakFlame className="streak-flame lesson-streak-flame" />
      <span className="lesson-streak-sparks">
        {sparks.map((spark, index) => <span key={index} className="lesson-streak-spark" style={{ '--spark-x': spark.x, '--spark-rise': spark.rise, '--spark-delay': spark.delay } as CSSProperties} />)}
      </span>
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
