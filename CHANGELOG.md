# Changelog

Versions v1 to v5 were built on 2026-11-27, and v6 to v9 on 2026-11-28.

- **v9: saved map data.** Elevation tiles and OpenStreetMap downloads are kept in the browser (IndexedDB). Generating the same zone again, a slightly moved or resized zone, or fewer layers reuses them instead of downloading. OpenStreetMap data is kept 30 days; a link under the Generate section clears it all.
- **v8: progress bar.** Generating shows a progress bar with the current step (elevation map tiles, OpenStreetMap download, each tile and each layer). Exporting many tiles shows it too. The start script now tells the browser to check for a newer app on every load, so updates show without a hard refresh.
- **v7: save and open projects.** Save project downloads a file with the map view, the zone (position, size and rotation), every setting, and the wall DXF with its units and position. Open project restores it. The current work is also kept in the browser and restored when the app reopens; New starts over.
- **v6: wall DXF overlay.** Load a DXF of a wall to see which tiles you need, drawn at print scale on the grid. Covered tiles are highlighted and counted, windows count as holes, the units can be overridden, the wall can be dragged, the zone can be fit to the wall, and only covered tiles can be built.
- **v5: smooth outlines.** Roads, water and parks are traced with marching squares on an anti-aliased coverage field instead of being built from grid cells.
- **v4: rotation.** The zone can be rotated with a round handle or an angle box. The tile grid and the model follow the rotated zone.
- **v3: move and resize.** Drag the zone to move it, and drag a corner handle to resize it.
- **v2: printer-bed tiles.** Bed presets, total size, a tile grid on the map, and a ZIP with one 3MF per tile. Edge heights match between tiles.
- **v1.1:** OpenStreetMap is the default background map.
- **v1: first version.** Area selection; terrain, buildings, roads, water and parks; multi-part 3MF and per-color STL export; 3D preview.
