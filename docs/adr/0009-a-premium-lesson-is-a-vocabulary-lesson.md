# ADR 0009: A Premium Lesson is a Vocabulary Lesson with a top-up step

## Status

Accepted on 2026-12-15. ADR 0012 renames the Premium Lesson to Theme Lesson.

## Context

Themes (#314) let a Learner with Theme Access describe something they love in free text, and Lexync builds vocabulary around it by advancing through a Theme Source. Every Premium Lesson brings new generated Senses and Examples together with review.

ADR 0003 gives every Lesson one canonical flow: one runner, one active Lesson per Learning Language, shared history, streaks and Achievements. ADR 0007 makes the Library the unit that owns vocabulary, is practised, and is published. A Theme could have become a third Lesson source with its own question storage, or a separate kind of vocabulary container. Either would duplicate the Lesson runner, Vocabulary Progress, and the Library features Learners already use.

## Decision

A Theme is a Learner-owned record in one Learning Language that owns exactly one Library. It holds the Learner's description, its name, its Theme Source kind, and its Source Position. The Library is created with the Theme, named after it, declares the Preferred Answer Language, and is never the Default Library. Deleting the Library deletes the Theme.

Generated content is written as ordinary Vocabulary Entries, Senses, Translations and Examples in the Theme's Library, through the same capture path as any other entry, so Expression identity, Example sharing, editing and progress work unchanged.

A Premium Lesson is a Vocabulary Lesson scoped to the Theme's Library, preceded by a top-up step. No new Lesson source is introduced. The top-up generates content through the existing generation provider interface as new operations, then writes the content, advances the Source Position, and starts the Lesson in one database transaction. A failed generation therefore leaves the Theme, its Library, and its Source Position unchanged. A Theme cannot start while another Lesson is active in its Learning Language.

Theme Access is a per-account row that only the owner can write. Creating a Theme requires it, and the database enforces it as well as the API.

## Consequences

- Premium Lessons appear in Lesson history, Daily Streaks, Achievements and Vocabulary Progress without changes, labelled with the Theme's Library.
- A Theme Library can be renamed, browsed and edited like any Library. Publishing and copying it share only the Library; the Theme, its Theme Source and its Source Position never leave the account.
- Later slices add the per-Lesson top-up, strict Repetition Pauses, daily limits and other Theme Source kinds as steps before the same Lesson start, not as a new runner.
- Generation runs in the web API before the database transaction, so a successful generation followed by a refused start (for example, a Lesson started on another device in between) spends tokens without creating anything.
