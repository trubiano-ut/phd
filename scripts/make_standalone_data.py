"""Inline data/ files into standalone/data.js so index.html works from file://.

ES modules and fetch() are blocked on file://, so the viewer loads this
classic script which exposes window.TERRAIN with the heightmap and texture
as data-URIs plus meta/sites as plain JSON.
"""
import base64
import io
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "standalone", "data.js")

im = Image.open(os.path.join(DATA, "heightmap.png"))
buf = io.BytesIO()
im.save(buf, format="PNG", optimize=True)
hm64 = base64.b64encode(buf.getvalue()).decode()
tex64 = base64.b64encode(open(os.path.join(DATA, "texture.jpg"), "rb").read()).decode()
meta = open(os.path.join(DATA, "meta.json")).read()
sites = open(os.path.join(DATA, "sites.json")).read()
osm = open(os.path.join(DATA, "osm.json")).read()
bld = open(os.path.join(DATA, "buildings.json")).read()
wc64 = base64.b64encode(open(os.path.join(DATA, "worldcover.png"), "rb").read()).decode()

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w") as f:
    f.write(
        'window.TERRAIN={meta:%s,sites:%s,osm:%s,buildings:%s,texture:"data:image/jpeg;base64,%s",'
        'heightmap:"data:image/png;base64,%s",worldcover:"data:image/png;base64,%s"};\n'
        % (meta, sites, osm, bld, tex64, hm64, wc64)
    )
print("wrote", OUT, os.path.getsize(OUT), "bytes")
