# ADR 0011: Theme Access builds Dynamic Lessons from the web

## Status

Accepted on 2026-12-21.

## Context

A Dynamic Lesson (#116) is built only from Learning Material passages. A request counted as covered when at least two passages scored a cosine similarity of 0.65 or more. With `gemini-embedding-001`, a request that shares only the Learning Language with the material scores close to that line: "I want to learn Lithuanian by Silvester Belt music" scored 0.57 to 0.62 against Lithuanian number passages, while requests about numbers scored 0.70 to 0.77. Material slightly richer in the language's name pushed such a request over the threshold, and Lexync built a numbers Lesson for a music request.

Theme Access is the paid plan. Learners who have it expect a Lesson about whatever they ask for, not only what they have uploaded.

## Decision

Similarity still picks candidate passages, but it no longer decides coverage alone. The generation provider receives the passages and returns no questions when they do not hold what the Practice Request asks for. An empty result means the request is not covered.

When the request is not covered and the Learner has no Theme Access, no Lesson is created, and Lexync says that Theme Access builds such Lessons from the web. When the Learner has Theme Access, the generation provider builds the Dynamic Lesson from the web with Google Search grounding, and its questions carry no passages. Learning Materials stay an addition: they are used only when they cover the request, and a Learner with Theme Access needs no ready Learning Material to ask for a Lesson.

`create_dynamic_lesson` accepts a question with no passages only from a Learner with Theme Access. If search grounding is over quota, the provider builds the questions from the model's own knowledge.

## Consequences

- A Lesson built from the web has no passage provenance, so a question cannot be traced to a source passage.
- A request that the threshold lets through costs one generation call even when it turns out not to be covered.
- Lessons built from the web are not counted against the Theme Generation Limit.
