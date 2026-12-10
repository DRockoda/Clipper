# Preview photos

Pictures shown in the preset and layout previews. File names say where each one goes:

- `preset-<look>.jpg`: the video in a preset's thumbnail (`preset-post-x.jpg`, `preset-podcast-studio.jpg`, …).
- `layout-<tile>-<n>.jpg`: window `n` (from 1) of a layout tile (`layout-grid4-3.jpg`). A tile shows photos only when
  every one of its windows has a file.

- `clip.mp4` and `clip-b.mp4` (or `.webm`): the footage on the Filters, Effects and Transitions tiles (transitions go from
  the first to the second), H.264, about 480x270 and 30 s, no sound. Without them, those tiles show two of the preset photos.

Rules: only photos that may be redistributed with the app (public domain / CC0, or your own with the people's
permission). No pictures of celebrities or streamers, and no logos or brands. Use each picture once, keep it about
960 px wide, and list it in `CREDITS.md` with where it came from.

## Your own pictures

Put files with the same names in `mine/` to see them instead. That folder is not committed, so release builds keep the
shipped photos. Use it for anything you may not redistribute (game screenshots, pictures of well-known people).
