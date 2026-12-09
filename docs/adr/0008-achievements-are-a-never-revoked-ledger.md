# ADR 0008: Achievements are a never-revoked ledger of awards

## Status

Accepted on 2026-12-09. Builds on ADR 0006.

## Context

Long-term effort goes unrecognised. Milestones such as a Learner's 100th own word, 100th completed Lesson or a 100-day streak pass silently, and the Companion specification needs a source for cosmetic rewards.

ADR 0006 kept Active Days as the durable fact behind the Daily Streak and deferred rewards, noting that a future reward system would derive the milestones a Learner reached from Active Days, retroactively if it chose. Reputation already set a precedent for recognition: a ledger of awards that are never taken back.

The facts Achievements measure are mutable. Vocabulary Entries are deleted and moved, Libraries are unpublished and deleted, and a Daily Streak breaks. Deriving Achievements live from those facts would make an Achievement disappear when they change.

## Decision

Achievements are a ledger with one row per Learner, Achievement family and tier, holding the time it was earned. Rows are never deleted or updated.

Database triggers on the underlying facts award a tier when its threshold is reached, and do nothing for a tier already held. Each family ships with an idempotent backfill, run through the standard migration workflow, that grants the tiers existing Learners already reached, dated when the threshold was crossed where the history allows it. The Longest Daily Streak family takes up ADR 0006 by deriving its milestones from Active Days.

Progress toward the next tier is computed live from the current facts, so it can fall after a tier is earned without touching the ledger.

Achievements, not the Daily Streak itself, drive cosmetic rewards such as Companion Accessories. Premium rewards remain separate and undecided.

Learners read their Achievements only through a security definer function scoped to themselves; the ledger itself is not readable.

## Consequences

- An earned Achievement survives every later change to the facts behind it, matching how Reputation behaves.
- Each new family needs its own trigger and backfill, and the read reports zero progress for a family until its slice lands.
- Backfilled dates are approximate where the history only records current state, for example Vocabulary Entries deleted before launch never count toward a backfilled tier.
- Because awards are rows rather than a derived view, a threshold change in future would not revoke tiers already granted.
