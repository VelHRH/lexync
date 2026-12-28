# ADR 0013: Theme words stay out of language-wide Lessons, and the next Theme Lesson is prepared ahead

## Status

Accepted on 2026-12-28. Amends ADR 0009 and ADR 0012.

## Context

A Vocabulary Lesson scoped to the whole Learning Language drew from every Library, Theme Libraries included, so words from a Theme appeared in general practice.

Continuing a Theme generated words, started the Lesson, and then synthesised every new Audio Clip before the Learner saw anything. The wait was too long.

## Decision

Words in a Theme's Library never enter a Lesson scoped to the whole Learning Language, neither as prompts nor as choices, and do not count toward the words it needs. There is no automatic release once words are Learned; moving a Vocabulary Entry to an ordinary Library is the way out. Vocabulary Progress, Achievements, the Daily Streak and the shared Lesson count behind Repetition Pauses stay common to all Libraries, and a Theme still avoids Expressions Learned elsewhere.

When a Theme Lesson starts, Lexync prepares the next one's new Senses, Examples and Audio Clips in the background, one Prepared Top-up per Theme. We prepare material rather than a Lesson because a Learner has at most one active Lesson per Learning Language and a Lesson takes its place in the pause count when it starts. Preparing at the start rather than the end is safe: every Sense asked in the current Lesson is still paused in the next one, whatever the answers were.

A Lesson that has no Prepared Top-up opens once its words are ready and receives its Audio Clips afterwards.

## Consequences

- An abandoned Theme costs at most one unused generation.
- A Learner whose words are mostly in Themes may not have enough for a general Lesson, and is pointed to the latest Theme instead.
- The first Theme Lesson, and the first after accepting a similar artist, cannot be prepared and still wait for word generation.
- Preparation must outlive the request that starts it, and it can still fail, so generating on demand remains as the fallback.
