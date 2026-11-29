# Changelog

Versions v1 to v5 were built on 2026-11-27, v6 to v10 on 2026-11-28, and v11 on 2026-11-29.

- **v11: tiles cut to the wall's shape.** With a wall loaded, "Cut the edge tiles to the wall's shape" (on by default) trims the base and every layer along the wall's closed outlines, so doors and windows become holes and edge tiles follow the outline. Buildings that would stick out past the edge are left off. The 3D preview now also shows wall-sized models, which were clipped before.
- **v10: filaments set in the 3MF.** Each layer has a filament number in section 2 (default terrain 1, parks 2, water 3, roads 4, buildings 5). The 3MF stores it per part: Metadata/model_settings.config for Bambu Studio / OrcaSlicer, or a single mesh with Metadata/Slic3r_PE_model.config volumes for PrusaSlicer (chosen with "3MF made for"). Checked by slicing the PrusaSlicer file with PrusaSlicer 2.7.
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
