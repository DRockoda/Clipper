# ADR 0010: trending songs (Audius) in the Music tab

- Status: accepted
- Date: 2026-12-07
- Stage: 3 (extends ADR 0009)

## Context

The first Music tab (ADR 0009) searches Openverse, where every track has a licence the app can filter on. It does not
list current popular songs. The request was a free source of the latest songs with a preview player. Choices
considered: Jamendo (new and popular, Creative Commons, needs a free client id), Deezer (today's chart hits, 30 second
previews, no key, but the songs are copyrighted and previews can't be used in a video) and Audius (trending and new,
streaming, no key). Audius was chosen.

## What the live service does (checked)

- `GET https://api.audius.co/v1/tracks/trending?time=week|month&genre=…&limit&offset&app_name=TheClipper` needs no key,
  only an app name. `tracks/search?query=…&sort_method=recent` gives the newest; an empty query works. Genres are
  filterable by their Audius spelling (Electronic, Hip-Hop/Rap, Lo-Fi, R&B/Soul…).
- `GET /v1/tracks/<id>/stream` answers 302 to a creator node that serves the MP3.
- **Licences:** of 50 trending tracks 45 had no licence at all and 5 said "All rights reserved"; in a search for "chill",
  34 of 50 were all rights reserved, 15 had none and 1 was CC BY. Almost nothing on the chart may be reused.
- The "newest" list contains releases scheduled for next year.

## Decisions

### Trending songs are for listening; only Creative Commons ones can be added

The tab has two sources, "Free to use" (Openverse) and "Trending songs" (Audius). A trending track gets a licence code
from what the artist chose: CC BY and its variants map to the same codes as before, CC0 and public domain to `cc0`,
"all rights reserved" to `arr`, nothing to `unknown`. `arr` and `unknown` are *not reusable* (`licenceInfo().reusable`):
the track shows a "Preview only" badge, its Add buttons are off, and the licence filter "Safe to monetize only" keeps
the usable ones. Main decides, not the renderer: only a reusable track's file is allowed into the media registry
(`registry.allow`), so an import of a preview file fails even if the renderer is tampered with (the e2e checks this).

### Previews don't stay on the disk

A listen-only song is downloaded (once) to `<music>/preview/` and played through the same `clipper-media://` address as
any file. That folder is emptied every time the app starts. A reusable track goes to `<music>/files/` like Openverse
tracks. File names replace the colon of the id (`audius:AbC123` → `audius-AbC123`).

### One client base, two sources

`AudiusClient` extends `OpenverseClient` and overrides the few things that differ: the search address, reading the
answer, the id check, the outline (Audius has none; the preview shows a progress bar), the file name and folder. Pacing,
the 429 message, the offline message, the redirect-checked https-only download, the size and audio-type limits and the
saved results are shared. Chart results are kept 15 minutes rather than a day, since a chart moves. Ids are namespaced
(`audius:…`) so a track id says which client owns it. Tracks that are deleted, unlisted, gated, not streamable, of zero
length or scheduled more than a day ahead are left out.

### Credits

A reusable Audius track is credited like any other: `Music: "Title" by Artist (CC BY) https://audius.co/…`. Audius
states no licence version, so none is printed.

## Checks

- 17 unit tests of the Audius client (licence reading, request shape, mapping, leaving out what can't be played, link
  safety, chart caching, 429, download folders, one download, id validation) and a core test for the new licences.
- `npm run e2e -- --music-only` also drives the trending tab against the stand-in server (13 checks): the chart opens
  without typing, the first request is this week's chart, Add is off for a listen-only song and on for CC BY, a
  listen-only song plays from the preview folder and can't be imported, genre/month/newest/search requests, the
  "Safe to monetize only" filter, a CC BY song added with its credit, one download per song, and the 429 message.
- The client was also run once against the real service: the chart, a genre, newest, a search, page 2 and a real
  download all worked.

## Left out

- Jamendo (the other free source of new songs that are reusable) and Deezer.
- A link to the artist's page to ask for permission; a "favourites" list; the outline of a trending song.
- Audius's own terms ask apps to show attribution to the platform; the list says where each song comes from in the
  credit link only. To be revisited before a public release.
