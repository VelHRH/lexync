# ADR 0007: Libraries partition vocabulary within a Learning Language

## Status

Accepted on 2026-12-01. Partially supersedes ADR 0001: the Learning Language remains the Lesson and session boundary, but Expression identity moves from the Learning Language to the Library.

## Context

ADR 0001 made the Learning Language the single container for a Learner's vocabulary: one Vocabulary Entry per Expression per Learning Language, organised only by flat Collections. Learners cannot keep themed bodies of vocabulary apart, and nothing a Learner builds can be shared, because a whole Learning Language is too personal and too large a unit to publish.

The Libraries and sharing specification (#259) needs a unit that is smaller than a Learning Language, larger than a Collection, owned by one Learner, and complete enough to copy to another account.

The legacy Study Pair looks similar, since it also combines a Learning Language with an Answer Language. It is a compatibility model that #83 is retiring, its identity is tied to language tags rather than to a Learner's chosen theme, and a Learner may hold several Libraries for the same Language Pair.

## Decision

A Library is a new, Learner-owned entity inside one Learning Language. It has a name, an optional description, and one declared Answer Language. Every Vocabulary Entry belongs to exactly one Library, and every Collection belongs to exactly one Library and groups only that Library's entries.

An Expression is unique within a Library rather than within a Learning Language. The same Expression may exist in two Libraries as independent Vocabulary Entries with their own Senses and progress. A Sense may still hold Translations in Answer Languages other than the one its Library declares.

At most one Library per Learner and Language Pair is the Default Library, the capture destination when no Library is chosen. A capture whose Language Pair has no Default Library falls back to the Learning Language's main Library, preferring the Default Library of the Preferred Answer Language. A Learning Language without any Library gets a Default Library lazily on its first capture.

Existing vocabulary migrates into one Default Library per Learner and Learning Language, declaring the Preferred Answer Language. All existing Vocabulary Entries and Collections are assigned to it, and no other Learner data changes.

The Learning Language stays the boundary for Lessons, Vocabulary Progress, the Active Learning Language, and Learning Mode. The Study Pair is not reused as the Library; Language Pair remains derived from Translations.

## Consequences

- Learners can organise large vocabularies into themed Libraries, and a Library is the unit that later slices publish, copy, and practise.
- Learning Mode and Vocabulary Progress treat an Expression saved in any Library as saved, so the same Expression can count twice in Learning Language totals when it lives in two Libraries.
- Clients that read vocabulary per Learning Language keep working, because entries still carry their Learning Language. The web Library becomes Library-scoped.
- The legacy Study Pair rows are now resolved within a Library, so Study Pair compatibility code must name or derive a Library until #83 removes it.
