# ADR 0014: The origin of protected material is remembered, and publication filters it

## Status

Accepted on 2026-12-30. Amends ADR 0007 and ADR 0012.

## Context

ADR 0012 keeps quoted lyrics inside the account by never publishing a Theme's Library, and a Library Copy can never be published. Both rules look at the Library. Moving a Vocabulary Entry to an ordinary Library escaped them: a word from a music artist Theme could be published with its lyric line, and another Learner's words could be published as one's own.

## Decision

Origin is recorded on the material itself, not derived from the Library that holds it. An Example remembers that it quotes a lyric line, and a Vocabulary Entry remembers that it was in a Library Copy. Nothing clears either mark: it survives moves and edits, and when two Examples or two Vocabulary Entries become one, the result is protected if either was.

Moving and editing stay unrestricted. Every place where other Learners read a Library filters instead: the Catalogue, its previews and counts, new Library Copies and Audio Clip access. The 10-entry minimum counts only what would be shared, and the publish dialog says what stays out and why. Libraries already published follow the rule without being unpublished.

Any Vocabulary Entry that has been in a Library Copy is marked, including one the Learner added there by hand. Telling the two apart would need a second record of authorship, and withholding too much is safer than sharing another Learner's work.

An Example written for a word whose lyric line is paused is generated rather than quoted, so it is not protected.

Existing material is marked from links that show its origin: Examples linked to a Sense in a music artist Theme, Vocabulary Entries in a Library Copy, and Vocabulary Entries that follow an author's Audio Clip. Text is never compared to guess an origin.

## Consequences

- A new way for other Learners to read a Library must apply the same filter.
- A word moved out before this decision without a remaining link counts as the Learner's own.
- Existing music artist Themes have every linked Example protected, including generated ones, because the two were not recorded apart.
- A lyric line deleted everywhere and typed again later is a new Example and is not protected.
- A Library Copy made earlier keeps the text it already holds, but no longer plays the clips of material that became protected.
