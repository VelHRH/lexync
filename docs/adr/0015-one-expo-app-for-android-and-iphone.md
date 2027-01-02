# ADR 0015: One Expo app serves Android and iPhone, Android first

## Status

Accepted on 2027-01-02. Extends the Daily Streak client scope in ADR 0006 to the new app.

## Context

Mobile work was paused while the web application became the main learning client. The Kotlin app that remained covers only sign-in and a read-only library, still reads the legacy Study Pair snapshot, and has no Lessons. An unmerged SwiftUI draft for iPhone covers the same narrow scope on the same legacy model. Continuing natively would mean building every feature again in Kotlin and once more in Swift, for one maintainer working on Linux without a Mac.

The web application is React and TypeScript over `supabase-js`, and its API routes accept bearer tokens, so a React Native client can share its data logic and call the same backend.

## Decision

Lexync has one mobile app, built with React Native and Expo in `apps/mobile`, with the application ID `app.lexync`. The Kotlin app and its continuous integration job are removed.

Android is released first. iPhone follows once there is an Apple Developer account. Until then, Android-only libraries and design choices are avoided unless there is no alternative, and occasional iPhone simulator builds check that the app still compiles.

The phone is for practice. The first release covers sign-in and sign-up, Learning Languages, creating and continuing Themes, Theme and Vocabulary Lessons with audio playback, browsing and editing the Library, adding words by hand, the Daily Streak, basic settings, and account deletion. Capture from other apps through the share sheet or text selection is not planned; that stays with the extension and the website.

Lessons, Themes and every edit need a connection. The synchronized Library stays readable offline.

The app shares Lexync's design tokens, artwork and wording but uses phone navigation: Learn, Library and Profile tabs, with Lessons full screen. Each app owns its screens. Data logic moves from the web application into a shared package one area at a time, as the mobile app needs it.

Over-the-air updates carry JavaScript and asset changes and reach a test channel before Learners. Native changes go through the store. Theme Access is not sold in the app, and the app does not point to a payment page.

## Consequences

- Nothing from the Kotlin app or the SwiftUI draft is reused. The Kotlin app stays in git history and the draft in its closed pull request.
- Lessons cannot be taken without a connection. Adding that later needs a local database, an upload queue and conflict handling.
- The website's existing tests protect each move of data logic into the shared package.
- Audio Clips recorded in Chrome are WebM. Whether they play on iPhone is unverified and must be checked before the iPhone release; they may need conversion.
- Account deletion must exist before the store release. Google Play requires both an in-app path and a web link.
- Learning Material upload, audio recording, the Catalogue, author pages, Lesson history, the full Progress page, fox accessories, tablet layouts and notifications are left out of the first release.
