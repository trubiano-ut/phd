"""Antioquia 3D terrain in PyVista, following the technicalgis.com tutorial style:
DEM -> pv.StructuredGrid with vertical exaggeration, satellite image draped as
texture with a baked hillshade, directional lighting, off-screen render.

Run:  python antioquia_terrain_pyvista.py
Requires: pip install pyvista numpy pillow   (VTK wheel ships with pyvista)
On a headless Linux server without a display: install xvfb and run under
`xvfb-run -a python antioquia_terrain_pyvista.py`, or use the EGL build of VTK.

Inputs produced by scripts/build_data.py: data/heightmap.png (16-bit packed in
R/G), data/texture.jpg, data/meta.json, data/sites.json.
Outputs: terrain_antioquia.png (still) and terrain_antioquia.mp4 (orbit).
"""
import json
import os

import numpy as np
import pyvista as pv
from PIL import Image

pv.OFF_SCREEN = True

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(HERE, "data")

EXAGGERATION = 1.5  # state this in any caption, per the tutorial's advice

meta = json.load(open(os.path.join(DATA, "meta.json")))
sites = json.load(open(os.path.join(DATA, "sites.json")))
w, h = meta["grid"]["w"], meta["grid"]["h"]

# --- DEM: unpack 16-bit heightmap (R = high byte, G = low byte) ------------
packed = np.asarray(Image.open(os.path.join(DATA, "heightmap.png")))
q = (packed[:, :, 0].astype(np.uint16) << 8) | packed[:, :, 1].astype(np.uint16)
dem = q / 65535.0 * (meta["hmax"] - meta["hmin"]) + meta["hmin"]

# --- grid in metres, draped with the hillshade-baked satellite image --------
x = np.linspace(0, meta["width_m"], w)
y = np.linspace(0, meta["height_m"], h)
xx, yy = np.meshgrid(x, y)
grid = pv.StructuredGrid(xx, yy, dem * EXAGGERATION)
grid.texture_map_to_plane(origin=(0, 0, 0),
                          point_u=(meta["width_m"], 0, 0),
                          point_v=(0, meta["height_m"], 0),
                          inplace=True)
rgb = np.asarray(Image.open(os.path.join(DATA, "texture.jpg")).resize((w, h)))

pl = pv.Plotter(off_screen=True, window_size=(1600, 2000))
pl.add_mesh(grid, texture=pv.Texture(rgb), smooth_shading=True)

# --- sample sites as labelled points ---------------------------------------
pts = pv.PolyData(np.array([[s["gx"] / (w - 1) * meta["width_m"],
                             s["gy"] / (h - 1) * meta["height_m"],
                             s["elev_dem"] * EXAGGERATION + 150] for s in sites]))
pl.add_mesh(pts, color="red", point_size=10, render_points_as_spheres=True)
pl.add_point_labels(pts, [s["id"] for s in sites], font_size=14,
                    text_color="yellow", point_size=10, shape=None)

# --- lighting: NW sun + hillshade already baked into the texture -----------
pl.add_light(pv.Light(position=(-0.5, 1.0, -0.4), light_type="camera light"))
pl.enable_eye_dome_lighting()
pl.camera_position = [(meta["width_m"] * 0.55, meta["height_m"] * 0.9,
                       meta["height_m"] * 0.75),
                      (meta["width_m"] / 2, meta["height_m"] / 2, 0),
                      (0, 0, 1)]

out = os.path.join(HERE, "terrain_antioquia.png")
pl.screenshot(out)
print("wrote", out)

# optional orbit movie:  pl.open_movie("terrain_antioquia.mp4") ... pl.write_frame()
