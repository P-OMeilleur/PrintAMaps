# PrintAMaps

Pick an area on a map and turn it into a multi-color 3D print file.

PrintAMaps runs entirely in your browser. It builds a 3D model of the area you select, with terrain from free elevation data and roads, water, parks and buildings from OpenStreetMap. Each of those is a separate part, so you can give each one its own filament on a multi-color printer.

![3D preview of a generated map](docs/images/preview-example.png)

## Features

- **Pick an area:** search for a place, draw a rectangle on the map or use the current view.
- **Move, resize and rotate it:** drag the zone to move it, drag a white corner to resize it, and drag the round handle (or type an angle) to rotate it.
- **Five color parts:** base and terrain, parks and woods, water, roads, and buildings. Any layer can be turned off.
- **Printer-sized tiles:** choose your printer bed and a total size. If the map is bigger than the bed, it is split into a grid of tiles (A1 is top left). Heights match exactly along shared edges, so tiles line up.
- **Wall planning (DXF):** load a DXF of your wall (lines, polylines, arcs, circles, blocks). It is drawn on the tile grid at print scale, so 1 mm of wall equals 1 mm of print. Tiles the wall touches are highlighted and counted, and outlines inside another outline (like a window) count as holes. **Fit zone to wall** sizes the print to the wall, and **Only build tiles the wall covers** skips the rest, and **Cut the edge tiles to the wall's shape** trims the edge tiles along the outline (doors and windows become holes). Try it with `docs/samples/sample-wall.dxf`.
- **Projects:** **Save project** downloads a `.printamaps.json` file with the zone, tile grid settings and the wall DXF (including where you moved it). **Open project** loads it back. Your current work is also kept in the browser and comes back when you reopen the app; **New** starts over.
- **Saved map data:** elevation and OpenStreetMap downloads are kept in the browser, so generating the same area again (or a slightly moved zone) doesn't download them again. OpenStreetMap data is kept for 30 days. **Clear saved map data** under the Generate button empties it.
- **Filaments already assigned:** pick a filament number for each layer in section 2 and the slicer you use under **3MF made for** (Bambu Studio / OrcaSlicer or PrusaSlicer). The 3MF opens as one object with each part already set to its filament.
- **Smooth outlines:** roads, water and parks are traced smoothly instead of following grid squares.
- **Export:** one 3MF per tile (a single object with one part per color, centered on your bed), or a ZIP with one STL per color.
- **No API keys:** every data source is free and open.

## Run it locally (Linux)

You need python3 (or Node.js). Nothing else needs installing.

```bash
git clone <this repo>
cd printamaps
./scripts/start-printamaps.sh
```

Then open http://localhost:8765. The script serves `dist/index.html`, a single self-contained file that already includes every library. Press Ctrl+C to stop it. Set `PORT=9000` before the command to use another port.

You can also copy `dist/index.html` and `scripts/start-printamaps.sh` into the same folder, for example `~/PrintAMaps`, and run the script from there.

On Windows, put `dist/index.html`, `scripts/serve.ps1` and `scripts/Start-PrintAMaps.bat` in one folder and double-click the `.bat` file.

## How to print

1. Generate the model, then click **Download 3MF**. With several tiles you get a ZIP with one 3MF per tile.
2. Open a 3MF in Bambu Studio, OrcaSlicer or PrusaSlicer. It loads as one object with five parts.
3. Assign a filament to each part and slice.

## Develop

```bash
npm install          # leaflet, earcut, fflate, three
npm run build        # writes dist/index.html from src/
```

- `src/dxf.js`: a small DXF reader for 2D outlines.
- `src/app.js`: all app logic (map selection, data download, mesh building, 3MF and STL export, 3D preview).
- `src/index.html`: page layout and styles. `build.js` inlines the libraries and `app.js` into one HTML file.
- `test/`: Playwright checks. `run.js` generates a model with mock OpenStreetMap data and checks that every part is watertight and that tile seams match. `drag.js` covers move and resize, `rot.js` covers rotation, `wall.js` covers the DXF wall overlay, `project.js` covers saving, opening and restoring projects, `progress.js` covers the progress bar, `cache.js` covers saved map data, `filament.js` covers the per-part filament settings in the 3MF, and `cut.js` covers cutting tiles to the wall's shape. Install Playwright to run them (`npm i -D playwright`, then `npm test`).
- `patches/`: the scripts used to update the installed copy in place between versions. Each one checks the file's hash before and after it applies.

### How the model is built

- **Elevation:** Terrarium PNG tiles (AWS Open Data) are decoded and sampled on a grid, about 0.5 mm per cell by default.
- **Map features:** OpenStreetMap features come from the Overpass API.
- **Buildings:** footprints are triangulated with earcut and extruded from the lowest terrain point under them.
- **Roads, water and parks:** each is drawn with anti-aliasing onto a coverage grid, then traced with marching squares into a thin layer that follows the terrain.
- **Tiles:** a model is split along grid lines, so neighboring tiles share identical edge heights.

## Data and credits

- Map data © OpenStreetMap contributors, under the ODbL. Retrieved through the Overpass API. Place search uses Nominatim.
- Elevation: Terrarium tiles from Mapzen, hosted on AWS Open Data.
- Background maps: OpenStreetMap (default), CARTO and OpenTopoMap.
- Libraries: Leaflet, three.js, earcut and fflate.

Please respect the free services' usage policies. Avoid generating very large areas over and over in a short time.
