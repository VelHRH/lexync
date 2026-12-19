# ADR 0010: Music artist Themes follow release order

## Status

Accepted on 2026-12-19.

## Context

Themes (#314) planned to take an artist's songs in order of popularity: the Spotify Web API's artist top tracks first, then the artist's albums by release date. In February 2026 Spotify removed `GET /artists/{id}/top-tracks` and the `popularity` field on tracks, artists and albums for new apps, and the December 2026 changes did not restore them for the Personal tier. `GET /artists/{id}/related-artists` is not offered to new apps either. `GET /artists/{id}/albums`, `GET /albums/{id}/tracks` and search remain available. Broader access needs the Business tier, which requires a registered business and Spotify's approval.

## Decision

A music artist Theme Source holds the artist and an ordered list of their songs, resolved once when the Theme is created or continued with a new artist. The order is the artist's albums and singles from the oldest release to the newest, each in disc and track order, with a song that appears on more than one release kept at its first appearance. The list is capped at 200 songs.

The Source Position records the song and line generation has reached. Each Premium Lesson covers the next line, and a song has three lines before the next song begins. Lyrics are never read or quoted, so a line is a step through the song rather than a lyric line; Examples name the song and are original sentences.

When the songs run out, the generation provider suggests a similar artist and Lexync resolves it through Spotify search. The Learner confirms it to continue the same Theme and Library with that artist's songs, or declines and later Premium Lessons are review only.

Spotify sits behind a music catalog interface with a deterministic implementation. Without Spotify credentials, a request about an artist is planned as a general topic.

## Consequences

- A Learner meets an artist's early work first rather than their best-known songs.
- The order needs no popularity data, so it works on the Personal tier and does not depend on Business tier approval.
- If popularity data becomes available again, only the catalog's ordering changes; the Theme Source and Source Position keep their shape.
- Similar artists come from the model rather than Spotify's listening data, so a suggestion can miss; an artist Spotify cannot find, or one already explored, is not proposed.
