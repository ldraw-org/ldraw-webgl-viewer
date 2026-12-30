# What the library needs from a viewer

The [ldraworg-library](https://github.com/ldraw-org/ldraworg-library) README documents how
buildinginstructions.js is vendored, but not what the viewer must do. These requirements are read
from the code that uses it, at commit `d7bdb2b`. Correct them here if any is wrong.

## Where it is used

| Page | Model type | Source |
| --- | --- | --- |
| Part detail | `part` | `/webgl/part/{id}` |
| OMR set | `omr` | `/webgl/omr/{id}` |
| OMR add model, model viewer, torso helper | `user` | parts sent with the Livewire event |

All of them go through `resources/views/components/3d-viewer/index.blade.php`.

## Contract

1. **Payload.** A JSON object of file name to data URL, always with `ldconfig.ldr`
   (`LDrawModelMaker::webGl`). Part payloads have one entry per file; model payloads are a single MPD.
   Textures are sent as `data:img/png`, without their `textures/` folder.
2. **Missing files** are looked up in `/library/official`, then `/library/unofficial`.
3. **Globals.** The page uses `LDR.Options.bgColor`, `LDR.Colors.{envMapPrefix,textureMaterialPrefix,load}`
   and `new LDrawOrg.Model(canvas, name, {idToUrl, idToTextureUrl})`. `src/compat.ts` provides exactly these.
4. **One canvas, many models.** A modal disposes of the viewer and starts another on the same canvas,
   possibly while the first is still loading. The canvas can have no size while the modal is closed.

| Button | Event | Parts | Models |
| --- | --- | --- | --- |
| Reset View | `ldbi-default-mode` | yes | yes |
| Harlequin | `ldbi-harlequin-mode` | yes | |
| BFC | `ldbi-bfc-mode` | yes | |
| Stud logos | `ldbi-stud-logos` | yes | yes |
| Show origin | `ldbi-show-origin` | yes | |
| Texture fallback | `ldbi-texmap-fallback` | yes | |
| Photo | `ldbi-physical-mode` | yes | yes |

## LDraw features

Line types 1 to 5 including conditional lines, MPD, BFC, `!TEXMAP` (planar, cylindrical, spherical,
`NEXT`, `FALLBACK`), `!DATA` and its older draft form, LDConfig colours and direct colours.

## Deliberate differences from the current viewer

- The default view is shaded; the current one is flat colour. Curves are smooth: a line (type 2) marks a
  hard edge and a conditional line (type 5) a smooth one. Unmarked edges are smoothed up to 60 degrees, as in Kinebrick.
- Reset View also resets the camera, photo mode and origin. Currently it leaves those as they are.
- A new model starts in the default mode. Currently harlequin or BFC carries over to the next one.
- Textures appear as soon as they load. Currently they wait for the next repaint.
- Cylindrical textures are upright towards point 2, as the spec says and as LDView draws them. The
  current viewer has them upside down.
- Outside a texture's extent the part's colour shows, in photo mode too. The current viewer's photo
  mode stretches the image instead. The spec gives the extent but not what lies beyond it; LDView
  also shows the part's colour.
- Curved projections are worked out per pixel, so they have no seam and no distortion at a pole.
- Photo mode keeps colours close to LDConfig's: soft light and little gloss, except on chrome and metal.
- Harlequin gives touching parts different colours, and new ones on every press. The same `shuffle` number gives the same colours,
  so screenshots can be compared.
- The origin axes are drawn as in the LDraw specification: +X, −Y (green, up) and +Z, with arrowheads and names that can be left out. Currently green points up but blue to −Z, and there are no names.
- The mouse wheel zooms towards the pointer. Currently towards the middle.
- A cube in the corner turns the camera, for pages that ask for it.

## Not done yet

- Line width: edges are one pixel wide.
- Glitter and speckle draw as their base colour. `GLOSSMAP` is ignored.
- Studio's private `PE_TEX_INFO` textures are not read. The current viewer has code for them.
- library.ldraw.org allows 60 file requests a minute (HTTP 429 after that). The viewer does not retry, so a refused file counts
  as missing.
- Parsing and flattening run on the main thread.
- Building instructions (steps, parts lists) are out of scope: the library does not use them.
