# ADR 0011: frames of any shape, text templates on the timeline, custom text

- Status: accepted
- Date: 2026-12-07
- Stage: 2 (extends ADR 0006 and ADR 0007)

## Context

Three requests came together: picture-in-picture and the other layout modes should not be strict squares in corners (any
rectangle, corners that can be rounded by dragging a handle, up to a circle, the rest of the canvas filled with colour or
blur); the text templates should not ask for a video but go on the timeline and be draggable; and there should be custom
text on top of the ready-made text, with sizes, styles and popular fonts.

Much of it already existed: layout modes, per-window corner radius as a number, blur / colour / gradient backgrounds,
a rich Text Inspector, 10 bundled fonts. What was missing was direct manipulation and a few limits.

## Decisions

### A picture-in-picture window is a free rectangle

`LayoutParams` gains `pipAspect` (height over width in pixels, 1 = square, 0.2 to 5) and `pipX` / `pipY` (where the
window's top left is, fractions of the canvas, or null for "in its preset corner"). The window stays a preset
(its size, shape and place are parameters, not keyframed rectangles) so it keeps following the margin and corner buttons.
Dropping it within twelve screen pixels of the corner it would otherwise have clears `pipX` / `pipY`, so a window put
back "in the corner" is exactly where the preset puts it. The position is clamped to the canvas. Schema version 6 to 7 is
an identity migration: every new field has a default.

### Handles

The selected window has eight resize handles (corners and edges) instead of four: an edge changes one side only, a
corner both, and `Shift` on a corner keeps the window's proportions (in pixels). A round handle sits inside the top left
corner, offset by its radius plus a fixed 16 pixels so it can always be grabbed; the radius follows the pointer along the
diagonal and snaps to "half the shorter side", which is a circle for a square window and a pill for a rectangle (and to 0
near the corner). The radius is clamped everywhere it is used: in the layout helpers (`maxWindowRadius`) and, as a
safety net, in the compositor, so a stored radius larger than the window can never draw wrongly.

`setWindowShape` (rectangle / rounded / circle) is one core function used by the Inspector buttons. A circle keeps the
window's centre and shorter side. Shaping a window of a preset layout other than picture-in-picture makes the layout
custom, because presets re-arrange and reset the look of their windows.

### Text templates straight onto the timeline

`templateOverlay` instantiates a template with its starting values, keeps only its text and card items (media slots have
no value, so the pictures and sound are dropped), gives them fresh ids and no slot handle (so they cannot be mistaken for
the slots of a template-made short) and shifts them to start at 0. `addTemplateText` places each at the playhead with
`insertText`, on tracks above the picture, trimmed to the end of the clip it goes over (a ten second card would otherwise
lengthen a six second short). Text-category templates have **Add to timeline** as their main action and **With video…**
for the old form; other templates get **Text only**.

Found on the way: an optional, empty field of a card (the quote card's heading) used to leave the whole card out when a
template was filled, because slots drop the items their targets name. Targets inside a card (`card.…`) no longer do.

### Custom text and fonts

A **Custom text** button in the Text tab adds a plain text item at the playhead. `TextStyle` gains `italic` and
`underline`. Italic uses the font's own italic face if one is registered, otherwise the browser slants the upright
one, so every font can be italic. Underlines are drawn by the text rasterizer, word by word in the colour of the word
and letter by letter while text animates, with the spaces bridged, so they follow strokes, shadows and highlights.
The raster leaves room for the slant.

Ten more open fonts are bundled (Roboto, Open Sans, Raleway, Rubik, Nunito, Russo One, Playfair Display, Pacifico, Dancing
Script, Caveat), downloaded from google/fonts with their SIL OFL texts (see `resources/fonts/README.md`), and the font list
is grouped. Lato and Permanent Marker were left out: Lato ships as many 600 KB static files and Permanent Marker is in the
Apache folder with a different licence file.

## Checks

`npm run e2e -- --frames-only` does it through the UI: drags the window, an edge, the radius handle (all the way) and the
Shape buttons, switches the background, shapes a window of a preset, adds two text templates without a dialog or video,
drags the text on the preview, adds custom text in Pacifico italic and underlined, and exports.
