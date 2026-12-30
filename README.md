# LDraw WebGL viewer

Shows LDraw parts and models on a web page: an HTML tag with events and part hooks, or a class to build on.
Made for [library.ldraw.org](https://library.ldraw.org), where it can take the place of
[buildinginstructions.js](https://github.com/LasseD/buildinginstructions.js). See [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
for what that asks of it and what is still missing.

## Try it

```bash
npm install
npm run example # http://localhost:5195, a page that uses the tag, events and hooks
npm run setup   # fetches the current viewer and test models into ignored folders
npm run dev     # http://localhost:5199
```

The playground shows the current and new viewer side by side. Both are driven by the library's own Blade script,
which `setup` extracts from a pinned commit. Files missing from a model are requested from library.ldraw.org
once and then cached in `.reference/cache`; delete that folder to refresh them. The site allows 60 requests
a minute, so a model with many uncached parts can take a while the first time.

http://localhost:5199/bench.html measures both viewers one after the other: loading, switching modes, drawing and
memory. It runs the test models or a file of your own. Keep the tab visible and leave the computer alone meanwhile.

`npm test`, `npm run typecheck` and `npm run build` do what they say.

## Layout

| Path | Role |
| --- | --- |
| `src/ldraw/` | Parsing, file loading, BFC, texmaps, flattening, smooth normals. No three.js, tested in Node |
| `src/render/` | three.js materials and objects |
| `src/viewer.ts` | `LDrawViewer`: camera, lights, view state, lifecycle |
| `src/element.ts` | The `<ldraw-viewer>` tag |
| `src/sources.ts` | Ways to get at a model |
| `src/compat.ts` | The globals the library page expects |
| `scripts/library-cache.ts` | Dev server access to the live library |
| `scripts/setup.mjs` | Pinned commits and the list of test models |

Each part is flattened once and instanced wherever a model uses it. Flattened parts and their GPU buffers are kept
while a model is shown, so changing the view only rebuilds the list of instances.

Transparent surfaces are sorted per pixel (`src/render/transparency.ts`), so they never swap places while turning. That
takes a few extra passes over the transparent parts only; models without them are drawn in one go.
Stud logos are lines on sharp studs (`stud-logo.dat`). Photo mode draws no lines, so there they are raised, on studs with a rounded edge (`stud-logo4.dat`).
Nothing inside a transparent part is culled, as in LDView, so a print also shows from behind.
In photo mode they filter the light behind them, like clear plastic with crisp reflections and a little haze (`update({ haze: 0.12 })`); `update({ clearer: false })` covers it with their colour
instead, as normal mode does.

Photo mode is refined once nothing has moved for 0.1 s (`src/render/refine.ts`): the opaque parts are drawn 32 more
times, one per frame, each with the shadow-casting light elsewhere, and averaged. Then it stops drawing. Edges of parts are
rounded in these pictures, by averaging the direction of the surface on screen (`src/render/rounding.ts`), except
of stud logos, which are too small. `update({ refine: false })` turns the
refining off and rounds the edges in every picture instead, so that it looks the same moving and still; with the compat
script that is `model.toggleRefine()`.

## Use it on a page

Not on npm yet. `npm run build` and `npm pack` make a file that `npm install <file>` takes; from then on it is an ordinary package.

```html
<ldraw-viewer src="/webgl/part/123" main="3001.dat"></ldraw-viewer>
```
```js
import 'ldraw-viewer/element';
```

Without a bundler, `<script type="module" src="standalone.js">` does the same; that file (`dist/package/standalone.js`) has three.js in it.
`npm run example` shows a page that uses everything below, at http://localhost:5195. Its code is in `example/`.

| Attribute | |
| --- | --- |
| `src` | The JSON of `/webgl/part/{id}` or `/webgl/omr/{id}`, or an `.ldr`, `.mpd` or `.dat` file |
| `main` | Which file to show. Needed for the JSON of a part, which has several |
| `library` | LDraw library folders for files that `src` lacks, separated by spaces. The first one also has the colours |
| `ldconfig` | Address of `LDConfig.ldr`, if it is not in `src` or `library` |
| `mode` | `harlequin` or `bfc` |
| `photo` `stud-logos` `origin` `colored-lines` `texture-fallback` | On when present |
| `view-cube` | A cube in the top right corner: click a side to look from there, or drag it. The house on it resets the camera |
| `light-dial` | In photo mode, a strip at the bottom: drag it sideways, as far as you like, to turn the light |
| `no-origin-arrows` `no-origin-labels` | Leave out the arrowheads or the names of the axes that `origin` shows |
| `main-color` | LDraw colour code for what has the main colour, 16 |
| `background` | A CSS colour |

It is 400 pixels high until your CSS says otherwise. What is between the tags shows in browsers without WebGL.
Changing an attribute changes the picture; taking the tag off the page frees its memory.

### Events

All are `CustomEvent`s on the tag, with these in `detail`:

| Event | `detail` | When |
| --- | --- | --- |
| `loadstart` | `main` | |
| `load` | `parts`, `missing` | The model is ready. `missing` lists files that were not found |
| `error` | `error` | Nothing could be shown |
| `viewchange` | `state` | The mode or a toggle has changed |
| `camerachange` | `camera` | The user moved the camera, also with the cube |
| `partclick` | `part`, `point`, `pointer` | A click or tap, not a drag. `part` is null beside the model |
| `parthover` | `part`, `point`, `pointer` | The mouse got to another part, or left them |
| `render` | | A new picture was drawn |

### Parts

`viewer.parts` lists every part in the order of the model: `{ id, file, description, color, submodel, matrix }`. The methods take
a part, its id, or a list of either:

```js
viewer.hide(viewer.parts.filter((part) => part.submodel === 'roof.ldr'));
viewer.show();                    // All again
viewer.recolor(part, 4);          // An LDraw colour; null for its own
viewer.highlight(part, '#ffb000'); // Only these; nothing to stop
```

`viewer.update({ photo: true })`, `viewer.state`, `viewer.reset()` and `viewer.load(source)` are there too. The rest is on `viewer.viewer`,
an `LDrawViewer`:

| | |
| --- | --- |
| `pick(clientX, clientY)` | The part at a place in the window, and where on it |
| `boundsOf(parts)` | The box around them |
| `project([x, y, z])` | Where a point of the model is on the canvas, for labels |
| `getCamera()` `setCamera()` `fitCamera()` | |
| `overlay` | A three.js group for objects of your own, in LDraw coordinates. Call `render()` after a change. They are drawn after clear parts, so not seen through them |
| `scene` `camera` `renderer` `controls` | three.js itself, for what is not covered |

A part is a file the model refers to. The subparts and lines inside it cannot be picked or changed on their own yet.
Loading another model forgets what was hidden and recoloured.

### Without the tag

```js
import { fetchSource, LDrawViewer } from 'ldraw-viewer';

const viewer = new LDrawViewer(canvas); // Fills the element around the canvas
viewer.addEventListener('partclick', ({ detail }) => viewer.highlight(detail.part));
await viewer.load(await fetchSource('/webgl/part/123', { main: '3001.dat' }));
viewer.dispose();
```

`new LDrawViewer(canvas, { view: { viewCube: true, originLabels: false } })` starts with other settings than usual, and `reset()` goes back to
them. `update()` takes the same ones. The cube and the light dial are placed in the element around the canvas, which gets `position: relative` if it has no position.

`textSource()` takes text you already have, `payloadSource()` the JSON, and `libraryFiles()` finds files in library folders.

### In the library as it is now

Copy `dist/package/ldraw-viewer.compat.js` to `public/assets/`, and make it the only script in
`ldbi-scripts.blade.php`. Nothing else has to change.

## Views

A part with a `!PREVIEW` line starts turned as it says, in the colour it gives, and the house and `fitCamera()` go back to that. The camera starts in the
standard view of [the specification](https://www.ldraw.org/article/398.html), 30° up and 45° to the right. The viewer always centres a
part, so the position in the line has no effect; neither does a matrix that does more than turn.

`update({ mainColor: 4 })` shows the main colour, 16, in another one, and `null` goes back to the start. `viewer.mainColor` is the one in use.
`parseColors(source.ldconfig)` has them all, each with its `group` in `LDConfig.ldr`, for a list to choose from.

Harlequin mode gives every line of a part, or every part in a model and its submodels, a colour (loose surfaces in a submodel, as of a bent hose, share one), different from what it touches as far as 19 colours allow, and not similar to it if that can be helped
(`src/ldraw/harlequin.ts`). `update({ mode: 'harlequin', shuffle: 7 })` picks others for each number; with the compat script,
every `model.harlequin_mode()` does.

Edge lines are black, or grey on parts too dark to show black. `update({ coloredLines: true })` draws them in the edge
colours of `LDConfig.ldr` instead; with the compat script that is `model.toggleColoredLines()`. When a large model is
zoomed out until its lines would cover most of it, they get thinner than a pixel (drawn as a weaker pixel). The lines
of stud logos do so sooner, and go away while the logo is too small to read. The axes at the origin
get thicker when zooming in, from 1.5 to 6 pixels; `update({ originWidth: 3 })` fixes them at 3, `'auto'` goes back.
They point to +X, −Y and +Z, as in the LDraw specification, where −Y is up.
`update({ originArrows: false, originLabels: false })` leaves plain lines.

`update({ lightAngle: 90 })` turns the light of photo mode a quarter around the model, counterclockwise from above, with its shadows and what shiny and clear parts reflect. 0 is where it starts.

The mouse wheel zooms towards the pointer, and a pinch towards the middle between the fingers. Zoomed in, a drag turns the model around the spot it started on. With the whole model in view it turns around its middle.

## Licence

[MIT](LICENSE). Not so the model of the example page, `example/public/flower-shop.mpd`: set 42693 by Philippe Hurbain, with
parts from the LDraw.org Parts Library by the authors named in them, all under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Comments and history were taken out of the parts.
LEGO is a trademark of the LEGO Group, which does not sponsor or endorse this project.
