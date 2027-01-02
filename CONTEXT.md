# Lexync Domain Glossary

## Learner

A person who owns private learning material, language settings, and learning progress.

## Learning Language

A language variety the Learner is studying, identified by a BCP 47 language tag. It is the primary boundary for the Learner's vocabulary, Collections, and learning sessions.

## Learning Material

A private UTF-8 text source uploaded by one Learner for exactly one Learning Language. Its source metadata and prepared content remain scoped to that Learner and language.

## Relevant Material

A prepared passage from a Learning Material that is retained in source order for future Lesson generation.

## Active Learning Language

The one Learning Language currently selected by the Learner across Lexync. The selection is synchronized across web, extension, Android, and iOS and scopes the Learner's current library and learning actions. An intentional adapter capture in another Learning Language makes that language active across every client.

## Answer Language

A language variety the Learner uses to express the meaning of material in a Learning Language, identified by a BCP 47 language tag. A Learner may use multiple Answer Languages within one Learning Language.

## Language Pair

The derived relationship between one Learning Language and one Answer Language. It exists while at least one Sense in the Learning Language has a translation in the Answer Language. It is not a Learner-managed container for vocabulary or progress: a Library declares an Answer Language, but the Language Pair itself is never stored as a container.

## Preferred Answer Language

The Answer Language used by the greatest number of translated Senses within one Learning Language. The most recently used Answer Language wins a tie. Lexync derives it automatically rather than asking the Learner to choose a primary Language Pair.

## Onboarding

The one-time setup through which a Learner creates their first Learning Language. It is complete while the Learner has at least one Learning Language.

## Expression

A word or phrase in a Learning Language. Capitalization, Unicode representation, and insignificant whitespace do not create separate Expressions. Linguistically distinct surface forms remain separate Expressions; Lexync does not normalize them to a lemma.

## Library

A named, Learner-owned partition of vocabulary within one Learning Language. A Learner's own Libraries are presented together as My library. It declares one Answer Language and may carry a description. Every Vocabulary Entry and every Collection belongs to exactly one Library. A Learner may keep several Libraries for the same Language Pair. A Library is private, visible only to its owner, until its owner publishes it. A Learner can delete a Library together with its Vocabulary Entries and Collections, but never their last Library in a Learning Language.

## Theme

A paid way to learn a Learning Language through something the Learner loves, such as a sports team or a general topic like travel. A Theme belongs to one Learner and one Learning Language and owns exactly one Library, created with it, named after it, and declaring the Preferred Answer Language. Lexync fills that Library with generated Vocabulary Entries, Senses, Translations and Examples that are ordinary Learner-owned rows the Learner can edit. Deleting the Theme's Library deletes the Theme. The words in that Library stay out of every Vocabulary Lesson scoped to the whole Learning Language, for as long as they are in it; moving a Vocabulary Entry to an ordinary Library ends that. Words leave a Theme's Library by a move but never enter it by one: it is never the target of a move. A Theme never generates an Expression again after its Vocabulary Entry was moved out, even if that entry is later moved again or deleted; an Expression deleted from the Theme's Library itself may come back. A Premium Lesson is a Vocabulary Lesson scoped to the Theme's Library, preceded by a step that generates new Senses. The first brings 8 to 12 new Senses; every later one brings three to four, avoiding Expressions already in the Theme's Library and Expressions the Learner has Learned in the Learning Language, and generates more when too few unpaused Senses remain. Those new Senses come first from words in Examples of the Theme already shown to the Learner; the Source Position advances only when too few such words fit, and only for the rest. A Sense that may be asked but whose Examples are all paused gets a newly generated Example in the same step. The new Senses come from the Theme's Prepared Top-up when it has one. When generation fails, the Premium Lesson starts as review only with ordinary pauses and the Source Position stays put.

## Prepared Top-up

The new Senses, Examples and Audio Clips made ahead for a Theme's next Theme Lesson. A Theme has at most one, prepared in the background when a Theme Lesson starts and only for a Learner with Theme Access. It is not a Lesson, appears in no Library and no count, and leaves the Source Position put until the Theme Lesson that uses it starts. Its Expressions that the Theme must avoid by then are dropped, and any shortfall is generated at that moment; a change of the Library's Answer Language discards it. A Learner who loses Theme Access keeps it unused until access returns. When a music artist's songs have run out, only the similar artist proposal is prepared.

## Theme Source

What a Theme advances through: a kind from a closed list together with its resolved identity. Lexync resolves the Learner's free-text Theme description to a Theme Source kind and shows it in a plan the Learner confirms, edits, or cancels before anything is created. The general topic kind is the fallback and explores one subtopic after another. The music artist kind resolves to one artist and their songs, taken album by album from the oldest release to the newest, each album in track order, with a song that appears on more than one release taken once. Its Examples name the song and never quote its lyrics. After the last song, the Theme proposes a similar artist; confirming continues the same Theme and Library with that artist's songs, and declining stops new words so later Premium Lessons are review only.

## Source Position

How far generation has reached in a Theme Source, such as the current subtopic of a general topic, or the song and line of a music artist. A music artist Theme moves through three lines of a song before the next song. A top-up that finds enough new words in Examples already shown leaves it where it is. It is recorded together with the content generated from it, so a failed generation never moves it.

## Theme Access

The per-account flag that allows a Learner to create Themes and generate content for them, and to get Dynamic Lessons built from the web when their Learning Materials do not cover a Practice Request. It is the future paid tier and also lifts the Example Recording Limit. The owner sets it directly; there is no payment flow yet. A Learner without Theme Access sees that Themes are a paid feature. A Learner who loses it keeps every Theme and its Library: continuing a Theme starts a review-only Lesson over its Library with ordinary pauses, says that new words need Theme Access, and leaves the Source Position put, so restoring access resumes generation from where it stopped.

## Theme Generation Limit

The configurable number of Theme generations a Learner may use per day: each plan, first Premium Lesson and top-up that asks the generation provider counts once, whether or not it succeeds. A Prepared Top-up counts when it is generated, not when it is used, so a Theme Lesson can use one after the limit is reached. Days follow the Learner Timezone. Over the limit, a new Theme is refused and a Premium Lesson starts review-only, each saying when new words return.

## Published Library

A Library its owner has made available to other Learners. Publishing needs at least 10 Vocabulary Entries that would be shared, and the owner can unpublish at any time; a Library already published stays published when fewer remain. It always shows its author's Username. It shares Expressions, Senses with Translations in the Library's Answer Language, Examples with Example Translations in that language, Collections, and Audio Clips, but never Protected material. Learning progress, Learning Materials, Translations in other Answer Languages, a Theme with its Theme Source and Source Position, and the owner's email never leave the account.

## Library Copy

A Library a Learner added from another Learner's Published Library. It holds its own Vocabulary Entries and progress, keeps only what the Published Library shares (no progress or Lesson history), remembers its source and author, and survives the source being unpublished or deleted. Its Vocabulary Entries play the author's Audio Clips rather than copies of them: a clip the author replaces or removes is replaced or removed in the Library Copy too, and the clips are unavailable while the source is unpublished or hidden and gone once it is deleted. Its Examples follow the author's Example clips the same way. Recording or removing a clip on a Library Copy's Vocabulary Entry or Example, or editing that Example's sentence, stops it following the author's. A Learner adds a given Published Library at most once, never their own, and a Library Copy can never be published itself or become a Theme.

## Copied Entry

A Vocabulary Entry a Learner made by copying one of their own into another of their Libraries of the same Learning Language. It starts with the same Senses, Translations in every Answer Language and Audio Clip, and is linked to the same Examples, but joins no Collection unless the Learner files it into one while copying, and has no progress. From then on the two are independent: editing, practising or deleting one, or changing its Audio Clip, leaves the other as it is, except that Examples are shared, so editing one changes it for both. A copy of a Vocabulary Entry that follows an author's Audio Clip follows it the same way, and Protected material stays protected in the copy. A Theme's Library can be copied from but is never the target of a copy, and a copy into a Library that already has the Expression is refused. Copying a word out of a Theme leaves it in the Theme and makes the Copied Entry available to Vocabulary Lessons scoped to the whole Learning Language. A Copied Entry stays one after it is edited or moved. It never counts toward Own words or toward the 10 Vocabulary Entries that earn a Library its Reputation, and counts as a Vocabulary Entry everywhere else. It is distinct from a Library Copy, which is a whole Library added from another Learner.

## Protected material

What is never shared with other Learners, whichever Library holds it: an Example that quotes a lyric line of a music artist Theme, with its Example Translations and Audio Clip, and a Vocabulary Entry that has been in a Library Copy, with everything in it. A word from a music artist Theme is shared without its lyric line. Protection is permanent: it survives moves and edits, covers the same sentence typed again while the Example exists, and passes to the result when Examples or Vocabulary Entries merge. A new, different Example on a Theme's word is not protected. The owner sees and practises Protected material as any other, and the publish dialog says how much of it stays out.

## Catalogue

The listing of Published Libraries other Learners can browse in the Active Learning Language, across every Answer Language, sorted by popularity or by newest, and searched by Library name. Hidden Libraries never appear in it. A Library's popularity is its add count: the number of distinct Learners who added it.

## Username

The unique name, compared without regard to letter case, that every Learner has and under which their Published Libraries appear to other Learners. A Learner chooses it when signing up and can change it at any time; an account created without one gets a generated Username. It replaces the email, which is never shown to other Learners.

## Reputation

The standing a Learner earns for building and sharing Libraries, kept as a ledger of awards that are never taken back. A Library the Learner created, private or published, earns 5 once when it first holds 10 Vocabulary Entries that are not Copied Entries; a Library Copy earns nothing. Each distinct Learner who adds any of the Learner's Published Libraries earns them 10, once per adding Learner. Unpublishing or deleting a Library, removing entries, or an adder deleting their Library Copy keeps every award.

## Rank

The name derived from a Learner's Reputation: Newcomer from 0, Collector from 50, Curator from 200, Lexicographer from 500 and Luminary from 1500. It appears on the Learner's profile and author page.

## Achievement

A milestone a Learner earns by reaching one tier of an Achievement family, kept as a ledger of awards with the time each was earned. An Achievement is earned once and never taken back: deleting or moving Vocabulary Entries, unpublishing or deleting a Library, or a broken Daily Streak keeps every Achievement. Achievements reached before they existed are granted retroactively. There are no hidden Achievements.

## Achievement family

A measure of long-term effort with ascending tiers: Own words (10, 100, 500, 1000), Completed Lessons (1, 10, 100, 500), Longest Daily Streak (3, 7, 14, 30, 60, 100, 200, 365), Published Libraries (1, 5, 10) and Library adds by other Learners (1, 10, 100). The Learner's profile shows every family with its earned tiers and the progress toward the next tier.

## Own words

The Achievement family counting the Vocabulary Entries a Learner currently holds in Libraries that are not Library Copies. Entries in a Library Copy and Copied Entries never count, and a later drop in the count never removes an earned tier.

## Completed Lessons Achievement

The Achievement family counting the Lessons a Learner has completed, of either source, in any Learning Language. Discarded or unfinished Lessons never count.

## Longest Daily Streak Achievement

The Achievement family measuring the Learner's Longest Daily Streak. A broken Daily Streak never lowers it or removes an earned tier, and a tier reached before launch is dated by the first Lesson completed on the Active Day that reached it.

## Published Libraries Achievement

The Achievement family counting the Libraries a Learner currently has published, including hidden ones. Unpublishing, hiding or deleting a Library lowers the count but never removes an earned tier.

## Library adds Achievement

The Achievement family counting the distinct other Learners who added any of a Learner's Published Libraries. A Learner who adds several of the author's Libraries counts once, and an add keeps counting after its Library is unpublished or deleted.

## Companion

The fox every Learner has from sign-up, dressed with Accessories. One Companion belongs to each Learner and spans every Learning Language, like the Daily Streak. Learners who existed before Companions receive one with every Accessory their past Achievements earned.

## Accessory

An item a Companion can wear in one Accessory slot. Every Accessory comes from exactly one Achievement tier, except the starter knitted scarf that every Companion owns and wears from sign-up. An Accessory is owned when its source Achievement tier is earned, so ownership is never stored, bought or taken back.

## Accessory slot

A place on the Companion that holds at most one Accessory: head, eyes, face or neck. Each Achievement family feeds one slot: Own words the eyes, Completed Lessons the face, Longest Daily Streak the neck, and Published Libraries and Library adds the head.

## Accessory reveal

The one-time moment that shows the Learner an Accessory they own. The starter is never revealed. An Accessory earned before reveals were tracked for the Companion is retroactive and is revealed with every other retroactive Accessory on a single catch-up screen the next time the Learner opens the app. Any other Accessory is revealed as "New Accessory!" after the next Lesson completion, following the celebration and the Daily Streak moment, where the Companion tries it on and the Learner can put it on. Once revealed, an Accessory is never revealed again.

## Wardrobe

The part of the Learner's profile where they put owned Accessories on or take them off. It shows owned Accessories with the Achievement that gave them, and locked Accessories with the Achievement tier that unlocks them.

## Author page

The public page of a Learner, reached by Username, that shows only the Username, Reputation, Rank, earned Library Achievements (Published Libraries and Library adds, with the date each tier was earned), the Companion as it is dressed, and Published Libraries that are not hidden. It never shows the email, Daily Streak, progress, progress toward an Achievement tier, Own words, Completed Lessons or Longest Daily Streak Achievements, the Accessories the Companion owns but does not wear, or private Libraries. A worn Accessory may hint at the Achievement tier behind it; the Learner chooses what the Companion wears, so that is their choice to display.

## Default Library

The one Library per Learner and Language Pair that receives captures when no Library is chosen, and that capture preselects. The first Library created for a Language Pair becomes its Default Library, and the Learner can make another Library of the pair its Default Library in Settings. A capture whose Language Pair has no Default Library goes to the Learning Language's main Library, and a Learning Language without any Library gets a Default Library on its first capture. Deleting a Default Library hands the role to the oldest remaining Library of its Language Pair.

## Vocabulary Entry

A Learner's private record of an Expression within one Library of a Learning Language. An Expression is unique within a Library rather than within the Learning Language: the same Expression may exist in two Libraries as independent Vocabulary Entries with their own progress. It owns the Learner's Senses, Collection memberships, and learning progress. It can be moved to another Library of the same Learning Language, keeping its Senses, Examples, Audio Clip and progress but leaving its Collections; a move into a Library that already has the Expression is refused. A move into a Theme's Library is refused too, while a move out of one is allowed and makes the Theme avoid that Expression from then on. It can also be copied to another Library, which creates a Copied Entry and leaves the original unchanged. A move or a copy, of one Vocabulary Entry or of a selection, may file into one Collection of the target Library, existing or created with it; a selection's skipped Vocabulary Entries are not filed, and no Collection is created when nothing is moved or copied. Examples are linked to a Sense rather than directly to the Vocabulary Entry.

## Sense

A Learner-defined meaning of a Vocabulary Entry. Each Sense has one or more translations in one or more Answer Languages, its own Cards, and the Examples linked to it.

## Translation

A Learner's expression of one Sense's meaning in exactly one Answer Language.

## Example

A sentence showing an Expression in context. One Example can be linked to Senses of several Vocabulary Entries of the same Learner and Learning Language, so editing its text or Example Translations changes it for every linked Sense. Entering a sentence that matches an existing Example (after trimming and collapsing whitespace, case-sensitive) links that Example instead of creating a copy, keeping its Example Translations; editing an Example to match another merges the two. Removing an Example from a Sense only unlinks it there; an Example linked to no Sense no longer exists. An Example may have one Audio Clip of its own, which every linked Sense plays. Saving a change to an Example's sentence text removes its Audio Clip, and the web editor warns before such a save; editing its Example Translations keeps it. When an edit merges two Examples, the surviving Example keeps its own Audio Clip and the other's is removed with it. An Example is private unless it belongs to a Published Library.

## Example Translation

A Learner's rendering of one Example's sentence in exactly one Answer Language. An Example has at most one Example Translation per Answer Language, and may have none. An Example Translation expresses a whole sentence and is therefore distinct from a Translation, which expresses one Sense's meaning.

## Audio Clip

Optional audio a Learner records for one Vocabulary Entry, saying how its Expression is pronounced, or for one Example, saying its whole sentence. It is private unless it belongs to a Published Library. A Vocabulary Entry or an Example has at most one Audio Clip, and may have none; Example clips are recorded in the web app only. Vocabulary Entries generated for a Theme receive a synthesised Audio Clip when they have none, and so does every Example a Theme generates, a song's lyric line included, spoken rather than sung; a clip that cannot be synthesised is simply missing. An Example is synthesised only once, when the Theme generates it, so an Example generated earlier or one whose clip the Learner removed never receives one. The Learner may replace or remove it at any time; apart from a Library Copy following its author's clips, a Copied Entry starting with the original's clip and a Theme's synthesised clips, nothing else creates, replaces, or removes it. A missing Audio Clip does not prevent saving or learning the material.

## Example Recording Limit

The configurable number of Examples a Learner without Theme Access may record per Recording Period, 30 by default. Recording Periods are consecutive 30-day spans, measured as exact moments rather than calendar days, from the later of sign-up and the latest loss of Theme Access, which the account records. Each Example counts once per period however many times it is recorded, removed and recorded again, or re-recorded after a text edit; replacing a synthesised clip counts like any other recording. Recordings made with Theme Access, synthesised clips, and clips a Library Copy follows never count. The editor shows how many recordings are left. Over the limit, a new Example recording is refused with a message saying when recording comes back; existing clips keep playing, removing is always allowed, and re-recording an Example already counted this period still works. Word recordings are never limited.

## Card

A practice direction for one Sense and one Answer Language. Recognition presents the Learning Language and asks for that Answer Language; recall presents a translation in that Answer Language and asks for the Learning Language. Cards do not have schedules or due dates.

## Collection

A flat, Learner-owned grouping of Vocabulary Entries within one Library. It groups only that Library's Vocabulary Entries. A Vocabulary Entry may belong to multiple Collections. Collections do not contain other Collections. A Collection holding enough Vocabulary Entries can be practised as a Vocabulary Lesson scoped to it alone.

## Lesson

A Learner-owned, persisted learning activity for exactly one Learning Language. Its source is `vocabulary` or `dynamic`; its questions and progress form a durable snapshot that can be resumed and completed. A Learner has at most one active Lesson per Learning Language across both sources.

## Vocabulary Lesson

A Lesson whose source is `vocabulary`, using the Learner's vocabulary material and its Senses for practice. Its scope is the whole Learning Language, a single Library or a single Collection. The whole Learning Language scope leaves out every Theme's Library, for prompts, choices, Examples and the count of words needed to start; under a Library or Collection scope every prompt, choice and Example comes from a Vocabulary Entry in that Library or Collection, which needs at least eight Vocabulary Entries to be practised. The scope is recorded when the Lesson starts and does not change afterwards, even if the Library or Collection is later edited, has entries moved out, or is deleted.

## Dynamic Lesson

A Lesson whose source is `dynamic`, using generated or contextual material for practice. Its questions may have no Vocabulary Entry or Sense.

## Practice Request

The Learner's own description of what they want to practise, written in free text. It scopes the generation of a Dynamic Lesson across every ready Learning Material in the Learning Language; it never names a particular Learning Material. Material covers a Practice Request only when it holds what the request asks for; sharing the Learning Language or a loosely related subject is not enough. For a Learner without Theme Access, a Practice Request that no material covers produces no Lesson, and Lexync says that Theme Access builds such Lessons from the web. For a Learner with Theme Access, Lexync builds that Dynamic Lesson from the web instead, so Learning Materials are an addition used only when they cover the request, and no ready Learning Material is needed.

## Lesson Question

A persisted question in a Lesson whose content, choices, answer, direction, and relevant language metadata are part of the Lesson snapshot. Translation questions retain their Sense and translation metadata; cloze questions retain their Vocabulary Entry and cloze metadata; Listening questions retain the same Sense and translation metadata as a recognition translation question. A question also snapshots what is revealed once it is answered: the meaning of the asked Sense, and one of that Sense's Examples with its Example Translation. Revealed material is withheld from the Learner until the question is answered, and does not change when the Library is edited afterwards. The Audio Clip of the asked Vocabulary Entry is offered alongside that revealed material but is not part of the snapshot: it is read from the Vocabulary Entry as it stands, so replacing or removing a recording reaches an already answered question. A Listening question is the exception: it offers its Audio Clip before it is answered, because the clip is the question. Dynamic questions may have null Vocabulary Entry and Sense references, and snapshot no revealed material and offer no Audio Clip.

## Listening question

A Lesson Question that presents a recognition Card by its Audio Clip alone: the Learner hears the Expression and chooses its translation in the Card's Answer Language. The Expression text is withheld until the question is answered and then revealed with the rest of the revealed material. Only a Vocabulary Entry with an Audio Clip can produce one, on equal terms with the other question types; Vocabulary Lessons, including those scoped to a Collection, may contain them, and Dynamic Lessons never do. Its answer changes progress exactly as a recognition answer on the same Card. The Audio Clip is read as it stands when the question is shown; if it is missing or cannot be played, the question is shown as recognition, with the Expression visible and the same choices and answer.

## Lesson Attempt

A Learner's durable recorded answer to one Lesson Question, including the submitted answer, correctness, and submission time.

## Learning Mode

An extension mode enabled by the Learner for a website. It exposes saved Expressions and offers capture actions for unsaved words and selected phrases.

## Historical Review Participation

Review participation describes legacy Card-based practice records that may remain in historical data. It is not the canonical model for current practice; current practice uses Lesson, Lesson Question, and Lesson Attempt.

## Practice Streak

The number of consecutive correct Lesson Attempts a Sense has accumulated since its most recent incorrect Lesson Attempt. An incorrect Lesson Attempt returns the Practice Streak to zero. A Sense that has never been attempted has a Practice Streak of zero.

## Learned Sense

A Sense whose Practice Streak has reached five. A Sense stops being a Learned Sense when a later incorrect Lesson Attempt returns its Practice Streak to zero.

## Learned Vocabulary Entry

A Vocabulary Entry all of whose Senses are Learned Senses. A Vocabulary Entry with no Sense is never a Learned Vocabulary Entry.

## Repetition Pause

The number of Lessons a Sense waits after it was asked before a Vocabulary Lesson asks it again. A Sense asked in Lesson k is unpaused from Lesson k+N, where N is two while its Practice Streak is one to four and five while it is new or a Learned Sense, judged when the next Lesson starts. Lessons are counted in start order across every Lesson the Learner started in the Learning Language, of either source and any scope, including discarded and unfinished ones. In a Vocabulary Lesson scoped to the whole Learning Language, a Library or a Collection the pause only sets priority: unpaused Senses are asked first, then paused Senses by how long ago they were asked, and a Lesson never refuses to start because of pauses. A Premium Lesson is strict instead: it never asks a paused Sense or shows a paused Example, asks never-shown Senses first, and its Theme generates new Senses to cover any shortfall. An Example shown in a Lesson, as revealed material or as a Cloze sentence, is paused for three Lessons, counted the same way and for every Sense it belongs to; each asked Sense shows an unpaused Example when it has one, otherwise the Example shown longest ago.

## Vocabulary Progress

The share of a Learner's Vocabulary Entries that are Learned Vocabulary Entries, within one Learning Language. Vocabulary Progress may also be read for a single Collection, counting only the Vocabulary Entries in it.

## Practice Progress

The part of Vocabulary Progress that fills as Practice Streaks grow, before any Vocabulary Entry is a Learned Vocabulary Entry. Each Sense contributes its Practice Streak, capped at five, divided by five. A Vocabulary Entry's Practice Progress is the mean over its Senses, and a Vocabulary Entry with no Sense has a Practice Progress of zero. The Practice Progress of a Learning Language or a Collection is the mean over its Vocabulary Entries.

## Vocabulary Progress State

The one state each Vocabulary Entry occupies. It is `learned` while it is a Learned Vocabulary Entry, `in practice` while at least one of its Senses has a Lesson Attempt but it is not a Learned Vocabulary Entry, and `new` while none of its Senses has ever been attempted.

## Learner Timezone

The IANA timezone a Learner's client most recently reported. It decides the local calendar date of Lesson completions from the moment it is reported; it never changes the date of a completion already recorded.

## Active Day

A local calendar date on which a Learner completed at least one Lesson, of either source, in any Learning Language. The date is fixed by the Learner Timezone in effect when the Lesson was completed and is never recomputed. A discarded or unfinished Lesson creates no Active Day. Active Days are durable and are never pruned.

## Daily Streak

The number of consecutive Active Days ending on the Learner's current local date, or on the day before it when the current date is not yet an Active Day. It spans every Learning Language of the Learner. A local day passing without becoming an Active Day returns the Daily Streak to zero. It is distinct from a Practice Streak, which belongs to one Sense and counts correct Lesson Attempts.

## Longest Daily Streak

The greatest Daily Streak the Learner has ever reached.
