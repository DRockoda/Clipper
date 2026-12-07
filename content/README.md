# Content packs

Text presets, effect presets, looks (LUTs), safe-zone overlays and templates that installed copies of The
Clipper update without a new app release (SPEC §9.4, [ADR 0005](../docs/adr/0005-v0.3-ship.md)).

```
content/src/<pack>/pack.json      the pack you edit
content/src/<pack>/looks/*.cube   its looks, as .cube files
content/packs/<pack>.json         built: one file per pack, looks inlined (don't edit)
content/content-manifest.json     built: each pack's version, size and SHA-256 (don't edit)
```

`content/packs` ships inside the installer as the built-in packs. Installed apps read
`content-manifest.json` from the `main` branch on GitHub once a day and download any pack whose
version is newer than the one they have.

## Updating a pack

1. Edit `content/src/<pack>/pack.json` (or add a `.cube` file and list it under `looks`).
2. Raise the pack's `version` by one. Apps only download a higher version.
3. If the pack uses something only newer apps have (a new effect type, say), set `minAppVersion`
   to that app version. Older apps keep the version they have.
4. Run `npm run content` to rebuild the pack and the manifest.
5. Run `npm test`. The pack tests check that every effect type and parameter exists, that safe
   zones stay inside the frame, and that the built files match the sources.
6. Commit and push to `main`. Installed apps pick it up within a day, or straight away from
   Settings → Updates → Check now.

A new pack is a new folder under `content/src` whose name matches its `id`.

### Templates

A pack's `templates` list holds templates (see [ADR 0007](../docs/adr/0007-v0.6-templates-profiles.md)). The built-in
`templates` pack is **generated**: edit `content/src/templates/pack.mjs` (a folder with a `pack.mjs` instead of a
`pack.json`) and run `npm run content`. `npm test` fills every template with stand-in media and checks the result,
so a broken slot or an overlapping item is caught before it ships.

## Rules the app enforces

- A pack must come from the same site as the manifest, match the manifest's size and SHA-256,
  and pass the schema check. Otherwise it's refused and the app keeps what it has.
- Items replace built-in or earlier items with the same `id`, so a fix keeps its `id`.
- An effect preset that uses an effect the app doesn't have is skipped, not an error.
- Looks are 3D `.cube` files (`LUT_3D_SIZE` 2 to 65). The app resamples them to 32³.
- A pack file can be up to 32 MB.

## Licence

The Essentials pack (presets, safe zones and the looks in `looks/`) is CC0: made for this
project, free for any use.
