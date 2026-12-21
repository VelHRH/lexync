'use client';

import type { CSSProperties } from 'react';
import { useCompanion } from '../lib/companion';
import { DressedCompanion } from './Companion';

export const lessonCelebrationMs = 1000;

const confetti = Array.from({ length: 18 }, (_, index) => {
  const angle = -90 + (index - 8.5) * 17 + (index % 3 - 1) * 5;
  const distance = 5.5 + (index * 7 % 5) * .9;
  const radians = angle * Math.PI / 180;
  return {
    x: `${(Math.cos(radians) * distance).toFixed(2)}rem`,
    y: `${(Math.sin(radians) * distance).toFixed(2)}rem`,
    spin: `${(index % 2 ? 1 : -1) * (240 + index * 23)}deg`,
    delay: `${(index * 7 % 18) * 90}ms`,
    tone: ['violet', 'ember', 'ink', 'violet-soft'][index % 4],
    shape: index % 3 === 0 ? 'strip' : 'chip',
  };
});

export function LessonCelebration() {
  const companion = useCompanion();
  return <div className="lesson-celebration" data-ui="lesson-celebration" aria-hidden="true">
    <span className="lesson-celebration-confetti">
      {confetti.map((piece, index) => <span key={index} className={`lesson-confetti lesson-confetti-${piece.tone} lesson-confetti-${piece.shape}`} style={{ '--confetti-x': piece.x, '--confetti-y': piece.y, '--confetti-spin': piece.spin, '--confetti-delay': piece.delay } as CSSProperties} />)}
    </span>
    <span className="lesson-celebration-fox">
      <DressedCompanion equipped={companion?.equipped ?? {}} />
    </span>
    <span className="lesson-celebration-shadow" />
  </div>;
}
