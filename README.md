# Antioquia 3D Terrain — Sample Sites

Interactive 3D terrain model of the Antioquia (Colombia) specimen sampling
area, covering the 20 Antioquia sample sites (Santa Elena / Piedras Blancas,
Vereda Maza, Vía Las Palmas, and the northern Antioquia cluster).

## View the model

Just open `index.html` in a browser — double-click works, no server or
internet needed. The page is fully standalone: `standalone/data.js` inlines
the terrain data and `standalone/app.bundle.js` is a bundled classic script
(ES modules and fetch are blocked on `file://`, which is why the page is
pre-bundled). Drag to orbit, wheel to zoom, click a red pin for site details.
Sliders/buttons control vertical exaggeration, labels, and camera presets.

If you prefer serving over HTTP, `python3 -m http.server` also works — the
app then loads `data/` and the unbundled `app.js` + `vendor/` instead.

To rebuild the standalone bundle after editing `app.js`:

```
npm i esbuild
npx esbuild app.js --bundle --format=iife --alias:three=./vendor/three.module.js --outfile=standalone/app.bundle.js
python3 scripts/make_standalone_data.py   # regenerates standalone/data.js
```

## Data (real, not synthetic)

- **DEM**: Mapbox terrain-rgb tiles (SRTM/NASADEM) at zoom 13 (~19 m),
  decoded from terrarium encoding, mosaicked over the study bbox and packed
  losslessly as a 16-bit heightmap in `data/heightmap.png` (R = high byte,
  G = low byte).
- **Imagery**: Esri World Imagery at zoom 14, draped on the DEM grid with a
  baked hillshade (NW sun, 45° altitude) in `data/texture.jpg` — the same
  recipe as the technicalgis.com PyVista tutorial.
- **Sites**: `data/sites.json` — 20 unique specimen IDs with lat/lon,
  recorded elevation, DEM-sampled elevation, habitat and ecosystem.
- Study area: 38.2 km × 62.2 km, elevation 829–3273 m.

## Rebuild the data

```
python3 scripts/build_data.py   # downloads tiles, writes data/
```

## Static render / orbit movie (PyVista, like the reference tutorial)

```
pip install pyvista numpy pillow
python3 scripts/antioquia_terrain_pyvista.py     # writes terrain_antioquia.png
```

On a headless server use `xvfb-run -a python3 ...` or the EGL build of VTK.
Vertical exaggeration is 1.5× — mention it in any caption.

## Files

- `index.html`, `app.js` — interactive viewer
- `vendor/` — Three.js r160 + OrbitControls (offline)
- `data/` — heightmap.png, texture.jpg, meta.json, sites.json
- `scripts/` — build_data.py, antioquia_terrain_pyvista.py
- `tiles_dem/`, `tiles_img/` — raw downloaded tiles (cache; can be deleted)
