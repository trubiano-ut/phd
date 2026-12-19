"""Build DEM + imagery + site data for the Antioquia 3D terrain model."""
import json, math, os, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter
Image.MAX_IMAGE_PIXELS = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TILES_DEM = os.path.join(ROOT, "tiles_dem")
TILES_IMG = os.path.join(ROOT, "tiles_img")
DATA = os.path.join(ROOT, "data")
for d in (TILES_DEM, TILES_IMG, DATA):
    os.makedirs(d, exist_ok=True)

# ---------------------------------------------------------------- sites
RAW = """TRG138.P	6.26192	-75.50441	2433	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG141.P	6.26046	-75.50382	2448	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG152.P	6.23713	-75.49021	2519	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG156.P	6.26128	-75.50425	2433	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG158.P	6.26365	-75.50425	2436	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG160.P	6.26394	-75.50461	2436	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG318.P	6.17396	-75.49622	2488	Envigado	Via Las Palmas - Aeropuerto Jose Maria Cordova		ECM
TUF131701.P	6.26114	-75.50299	2448	Medellin	Santa Elena, Vereda Maza	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG145	6.26018	-75.50383	2432	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	
TRG151	6.23717	-75.49045	2519	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG157.P	6.2638	-75.50435	2436	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG140.P	6.26085	-75.50356	2448	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG162.P	6.26105	-75.50337	2448	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG166.P	6.26087	-75.50365	2448	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia	Mixed pine, Quercus humboldtii and cypress forest.	ECM
TRG324.P	6.61741	-75.66254	2801			
TRG326.P	6.61735	-75.6628	2801			
TUF131707.P	6.26114	-75.50299	2448	Medellin	Santa Elena, Vereda Maza	Mixed forest pine, Quercus humboldtii, cypress.	ECM
TRG316.P	6.17479	-75.49619	2488	Envigado	Via Las Palmas - Aeropuerto Jose Maria Cordova		
TRG188.H	6.26085	-75.50356	2448	Medellin	Santa Elena. Estacion Forestal Piedras Blancas - Universidad Nacional de Colombia		
TRG333.p	6.14856	-75.40771	2107	Rionegro		Pines	
TRG097.P	5.75504	-73.43672	2565	Arcabuco (Boyaca)			
TRG100.P	5.78727	-73.46866	2551	Arcabuco (Boyaca)		Oak forest	ECM
TRG106.P	5.78077	-73.46351	2483	Arcabuco (Boyaca)		Oak forest	ECM
TRG294.P	4.87277	-75.15073	2831	Tolima				"""

sites, seen = [], set()
for line in RAW.strip().splitlines():
    f = line.split("\t")
    sid = f[0]
    if sid in seen:
        continue
    seen.add(sid)
    elev = float(f[3].replace(",", ""))
    sites.append({
        "id": sid, "lat": float(f[1]), "lon": float(f[2]),
        "elev_recorded": elev, "city": f[4] if len(f) > 4 else "",
        "area": f[5] if len(f) > 5 else "",
        "habitat": f[6] if len(f) > 6 else "",
        "ecosystem": f[7] if len(f) > 7 else "",
    })
print(f"{len(sites)} unique Antioquia sites")

# ---------------------------------------------------------------- bbox
# covers all sample sites (Antioquia, Boyaca, Tolima) with padding
PAD = 0.06
lats = [s["lat"] for s in sites]; lons = [s["lon"] for s in sites]
S, N = min(lats) - PAD, max(lats) + PAD
W, E = min(lons) - PAD, max(lons) + PAD
PLACES = [
    {"name": "Medellin", "lat": 6.2443, "lon": -75.5648, "kind": "city"},
    {"name": "Santa Elena (forest)", "lat": 6.2617, "lon": -75.5040, "kind": "forest"},
    {"name": "Rionegro", "lat": 6.1486, "lon": -75.4077, "kind": "city"},
    {"name": "Arcabuco (Boyaca)", "lat": 5.7700, "lon": -73.4500, "kind": "forest"},
]
print(f"bbox S={S:.5f} N={N:.5f} W={W:.5f} E={E:.5f}")

Z_DEM, Z_IMG, GRID_W = 13, 13, 3072
# high-res insets: (S, N, W, E, zoom) — central Medellin + Santa Elena sampling area
INSETS = [
    ((6.215, 6.285, -75.615, -75.505), 16),     # Medellin core
    ((6.2555, 6.2725, -75.5105, -75.4895), 18), # Santa Elena / Piedras Blancas (Parque Arvi)
    ((5.740, 5.810, -73.490, -73.420), 16),     # Arcabuco, Boyaca (oak forest sites)
    ((4.845, 4.900, -75.180, -75.120), 16),     # Tolima site
]

def tile_range(z, s, n, w, e):
    n2 = 2 ** z
    def x(lon): return (lon + 180.0) / 360.0 * n2
    def y(lat):
        r = math.radians(lat)
        return (1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * n2
    return (int(math.floor(x(w))), int(math.floor(x(e))),
            int(math.floor(y(n))), int(math.floor(y(s))))

def fetch(url, path, tries=3):
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r, open(path, "wb") as f:
                f.write(r.read())
            return
        except Exception:
            pass

def fetch_set(z, folder, prefix, url_fmt, bbox=None):
    s_, n_, w_, e_ = bbox or (S, N, W, E)
    x0, x1, y0, y1 = tile_range(z, s_, n_, w_, e_)
    jobs = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    print(f"{prefix}: z{z} tiles {x1-x0+1}x{y1-y0+1} = {len(jobs)}")
    with ThreadPoolExecutor(max_workers=16) as ex:
        list(ex.map(lambda j: fetch(url_fmt.format(z=z, x=j[0], y=j[1]),
                                    os.path.join(folder, f"{j[0]}_{j[1]}.png")), jobs))

fetch_set(Z_DEM, TILES_DEM, "DEM",
          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png")
fetch_set(Z_IMG, TILES_IMG, "IMG",
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}")
for bi, (ibox, iz) in enumerate(INSETS):
    tdir = os.path.join(ROOT, f"tiles_inset{bi}")
    os.makedirs(tdir, exist_ok=True)
    fetch_set(iz, tdir, f"INSET{bi}",
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
              bbox=ibox)

def mosaic(z, folder, bbox=None, downscale=1):
    s_, n_, w_, e_ = bbox or (S, N, W, E)
    x0, x1, y0, y1 = tile_range(z, s_, n_, w_, e_)
    ts = 256 // downscale
    w = (x1 - x0 + 1) * ts; h = (y1 - y0 + 1) * ts
    out = Image.new("RGB", (w, h))
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            p = os.path.join(folder, f"{x}_{y}.png")
            if os.path.exists(p):
                t = Image.open(p).convert("RGB")
                if downscale > 1:
                    t = t.resize((ts, ts), Image.BILINEAR)
                out.paste(t, ((x - x0) * ts, (y - y0) * ts))
    return out, x0, y0, ts

def crop_to_bbox(img, z, x0, y0, bbox=None, ts=256):
    s_, n_, w_, e_ = bbox or (S, N, W, E)
    n2 = 2 ** z
    def px(lon): return (lon + 180.0) / 360.0 * n2 * ts - x0 * ts
    def py(lat):
        r = math.radians(lat)
        return (1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * n2 * ts - y0 * ts
    l, t = px(w_), py(n_); r, b = px(e_), py(s_)
    return img.crop((int(l), int(t), int(math.ceil(r)), int(math.ceil(b))))

# downscale base tiles during mosaicking to keep memory low on the large bbox
dem_tiles, dx0, dy0, ts_dem = mosaic(Z_DEM, TILES_DEM, downscale=4)
img_tiles, ix0, iy0, ts_img = mosaic(Z_IMG, TILES_IMG, downscale=4)
dem_crop = crop_to_bbox(dem_tiles, Z_DEM, dx0, dy0, ts=ts_dem)
img_crop = crop_to_bbox(img_tiles, Z_IMG, ix0, iy0, ts=ts_img)

# grid aspect from real-world metres at mean latitude
mean_lat = math.radians((S + N) / 2)
m_per_deg_lat = 111320.0
m_per_deg_lon = 111320.0 * math.cos(mean_lat)
width_m = (E - W) * m_per_deg_lon
height_m = (N - S) * m_per_deg_lat
GRID_H = int(round(GRID_W * height_m / width_m))
print(f"grid {GRID_W}x{GRID_H}  ({width_m/1000:.1f} km x {height_m/1000:.1f} km)")

# decode terrarium -> metres
dem_full = np.asarray(dem_crop)
f32 = np.float32
h = (dem_full[:, :, 0].astype(f32) * f32(256.0) + dem_full[:, :, 1].astype(f32)
     + dem_full[:, :, 2].astype(f32) * f32(1 / 256.0) - f32(32768.0))
dem = np.asarray(Image.fromarray(h.astype(np.float32)).resize((GRID_W, GRID_H), Image.BILINEAR),
                 dtype=np.float32)
img = img_crop.resize((GRID_W, GRID_H), Image.BILINEAR)
# paste each higher-resolution inset onto the grid
for bi, (ibox, iz) in enumerate(INSETS):
    tdir = os.path.join(ROOT, f"tiles_inset{bi}")
    iS, iN, iW, iE = ibox
    in_tiles, ix0b, iy0b, ts_in = mosaic(iz, tdir, bbox=ibox)
    in_crop = crop_to_bbox(in_tiles, iz, ix0b, iy0b, bbox=ibox, ts=ts_in)
    gx0 = int((iW - W) / (E - W) * GRID_W); gx1 = int((iE - W) / (E - W) * GRID_W)
    gy0 = int((N - iN) / (N - S) * GRID_H); gy1 = int((N - iS) / (N - S) * GRID_H)
    inset = in_crop.resize((gx1 - gx0, gy1 - gy0), Image.BILINEAR)
    img.paste(inset, (gx0, gy0))
    print(f"inset{bi} z{iz} pasted at grid rect {gx1-gx0}x{gy1-gy0}")

# hillshade (sun NW, alt 45 deg)
px_m = width_m / GRID_W; py_m = height_m / GRID_H
zy, zx = np.gradient(dem, py_m, px_m)
slope = np.arctan(np.sqrt(zx * zx + zy * zy))
az = math.radians(315.0); alt = math.radians(45.0)
aspect = np.arctan2(-zx, zy)
hs = (np.sin(alt) * np.cos(slope)
      + np.cos(alt) * np.sin(slope) * np.cos(az - aspect))
hs = np.clip(hs, 0, 1)

# enhance rural detail: saturation, brightness, local clarity (unsharp mask)
img = ImageEnhance.Color(img).enhance(1.22)
img = ImageEnhance.Brightness(img).enhance(1.06)
img = img.filter(ImageFilter.UnsharpMask(radius=2, percent=55, threshold=2))
# bake hillshade into the imagery (brighter base so the scene reads clearly)
tex = np.asarray(img, dtype=np.float64) / 255.0
shade = 0.93 + 0.07 * hs  # near-flat: only a whisper of relief shading
tex = np.clip(tex * shade[:, :, None] + 0.04, 0, 1)
tex = np.clip((tex - 0.5) * 1.05 + 0.5, 0, 1)  # gentle contrast
Image.fromarray((tex * 255).astype(np.uint8)).save(
    os.path.join(DATA, "texture.jpg"), quality=88)

# pack 16-bit heightmap into R/G channels
hmin, hmax = float(dem.min()), float(dem.max())
q = ((dem - hmin) / (hmax - hmin) * 65535.0).astype(np.uint16)
packed = np.zeros((GRID_H, GRID_W, 4), dtype=np.uint8)
packed[:, :, 0] = (q >> 8) & 0xFF
packed[:, :, 1] = q & 0xFF
packed[:, :, 2] = 255; packed[:, :, 3] = 255
Image.fromarray(packed, "RGBA").save(os.path.join(DATA, "heightmap.png"))

# sample DEM under each site, bilinear on the grid
def sample(lon, lat):
    n2 = 2 ** Z_DEM
    fx = (lon + 180.0) / 360.0 * n2 * 256
    fy = (1.0 - math.log(math.tan(math.radians(lat)) + 1.0 / math.cos(math.radians(lat))) / math.pi) / 2.0 * n2 * 256
    pxf = (fx - (px(W))) / (px(E) - px(W)) * (GRID_W - 1)
    pyf = (fy - (py(N))) / (py(S) - py(N)) * (GRID_H - 1)
    x0, y0 = int(pxf), int(pyf)
    x1, y1 = min(x0 + 1, GRID_W - 1), min(y0 + 1, GRID_H - 1)
    dx, dy = pxf - x0, pyf - y0
    return float(dem[y0, x0] * (1 - dx) * (1 - dy) + dem[y0, x1] * dx * (1 - dy)
                 + dem[y1, x0] * (1 - dx) * dy + dem[y1, x1] * dx * dy), pxf, pyf

def px(lon):
    return (lon + 180.0) / 360.0 * 2 ** Z_DEM * 256
def py(lat):
    r = math.radians(lat)
    return (1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * 2 ** Z_DEM * 256

for s in sites:
    e, gx, gy = sample(s["lon"], s["lat"])
    s["elev_dem"] = round(e, 1)
    s["gx"], s["gy"] = gx, gy
for p in PLACES:
    e, gx, gy = sample(p["lon"], p["lat"])
    p["elev_dem"] = round(e, 1)
    p["gx"], p["gy"] = gx, gy

# ---------------------------------------------------------------- OSM vectors
# Public Overpass mirrors are often blocked; use the Geofabrik Colombia PBF
# (https://download.geofabrik.de/south-america/colombia/colombia-latest.osm.pbf)
# with pyosmium and filter ways in the bbox. Requires: pip install pyosmium
import subprocess, tempfile
PBF = os.path.join(tempfile.gettempdir(), "colombia-latest.osm.pbf")
if not os.path.exists(PBF):
    subprocess.run(["curl", "-s", "-L", "-m", "550", "-o", PBF,
                    "https://download.geofabrik.de/south-america/colombia/colombia-latest.osm.pbf"],
                   check=True)
import osmium
S_, N_, W_, E_ = S, N, W, E
KEYS = ("highway", "landuse", "natural", "waterway", "leisure", "building")
cats = {k: [] for k in ["forest", "urban", "farmland", "roads", "water"]}
buildings = []
for obj in osmium.FileProcessor(PBF).with_locations():
    if obj.type_str() != "w":
        continue
    tags = obj.tags
    if not any(k in tags for k in KEYS):
        continue
    try:
        geom = [[nd.lat, nd.lon] for nd in obj.nodes]
    except Exception:
        continue
    if not geom:
        continue
    lats = [g[0] for g in geom]; lons = [g[1] for g in geom]
    if max(lats) < S_ or min(lats) > N_ or max(lons) < W_ or min(lons) > E_:
        continue
    if "building" in tags:
        hgt = 8.0
        if "height" in tags:
            try: hgt = min(120.0, float(str(tags["height"]).replace("m", "").replace(",", ".")))
            except ValueError: pass
        elif "building:levels" in tags:
            try: hgt = min(120.0, float(tags["building:levels"]) * 3.0 + 2.0)
            except ValueError: pass
        m_per_deg_lon = 111320.0 * math.cos(math.radians((S_ + N_) / 2))
        w_m = (max(lons) - min(lons)) * m_per_deg_lon
        d_m = (max(lats) - min(lats)) * 111320.0
        if w_m < 4 or d_m < 4:
            continue
        clat, clon = (min(lats) + max(lats)) / 2, (min(lons) + max(lons)) / 2
        cx = (clon - W_) / (E_ - W_) * width_m - width_m / 2
        cz = (N_ - clat) / (N_ - S_) * height_m - height_m / 2
        buildings.append([round(cx, 1), round(cz, 1), round(w_m, 1), round(d_m, 1), round(hgt, 1)])
    elif "highway" in tags:
        if tags["highway"] in ("motorway", "trunk", "primary", "secondary"):
            cats["roads"].append(geom)
    elif "waterway" in tags:
        cats["water"].append(geom)
    elif tags.get("natural") in ("wood", "scrub") or tags.get("landuse") == "forest" or tags.get("leisure") == "park":
        cats["forest"].append(geom)
    elif tags.get("landuse") in ("residential", "commercial", "industrial"):
        cats["urban"].append(geom)
    elif tags.get("landuse") in ("farmland", "orchard", "meadow", "grass"):
        cats["farmland"].append(geom)

def decimate(poly, maxpts):
    n = len(poly)
    if n <= maxpts:
        return poly
    step = -(-n // maxpts)
    out = poly[::step]
    if out[-1] != poly[-1]:
        out.append(poly[-1])
    return out

for k, mx in {"forest": 30, "urban": 30, "farmland": 30, "roads": 10, "water": 10}.items():
    cats[k] = [decimate(p, mx) for p in cats[k]]
with open(os.path.join(DATA, "osm.json"), "w") as f:
    json.dump(cats, f, separators=(",", ":"))
print("osm:", {k: len(v) for k, v in cats.items()},
      os.path.getsize(os.path.join(DATA, "osm.json")) // 1024, "KB")
buildings.sort(key=lambda b: -(b[2] * b[3]))
buildings = buildings[:120000]
with open(os.path.join(DATA, "buildings.json"), "w") as f:
    json.dump(buildings, f, separators=(",", ":"))
print("buildings:", len(buildings),
      os.path.getsize(os.path.join(DATA, "buildings.json")) // 1024, "KB")

# ------------------------------------------------- ESA WorldCover 10m land cover
# Public S3 tiles (3x3 deg) -> class map for the bbox, colorized to PNG.
# Requires: pip install rasterio
import rasterio
from rasterio.transform import rowcol
tiles = []
lat0 = int(math.floor(S / 3) * 3); lat1 = int(math.floor((N - 1e-6) / 3) * 3)
lon0 = int(math.floor(W / 3) * 3); lon1 = int(math.floor((E - 1e-6) / 3) * 3)
for la in range(lat0, lat1 + 3, 3):
    for lo in range(lon0, lon1 - 3, 3):
        nm = f"N{la:02d}W{-lo:03d}" if lo < 0 else f"N{la:02d}E{lo:03d}"
        tiles.append(nm)
WC = os.path.join(tempfile.gettempdir(), "wc")
os.makedirs(WC, exist_ok=True)
cls = np.zeros((GRID_H, GRID_W), dtype=np.uint8)
cov = np.zeros((GRID_H, GRID_W), bool)
lons = W + (np.arange(GRID_W) + 0.5) / GRID_W * (E - W)
lats = N - (np.arange(GRID_H) + 0.5) / GRID_H * (N - S)
LON, LAT = np.meshgrid(lons, lats)
for nm in tiles:
    fp = os.path.join(WC, nm + ".tif")
    if not os.path.exists(fp):
        subprocess.run(["curl", "-s", "-L", "-m", "150", "-o", fp,
                        f"https://esa-worldcover.s3.amazonaws.com/v200/2021/map/"
                        f"ESA_WorldCover_10m_2021_v200_{nm}_Map.tif"], check=True)
    with rasterio.open(fp) as src:
        rows, cols = rowcol(src.transform, LON.ravel(), LAT.ravel())
        rows = np.asarray(rows); cols = np.asarray(cols)
        valid = (rows >= 0) & (rows < src.height) & (cols >= 0) & (cols < src.width) & (~cov.ravel())
        if not valid.any():
            continue
        data = src.read(1)
        vals = np.zeros(rows.size, dtype=np.uint8)
        vals[valid] = data[rows[valid], cols[valid]]
        cls.ravel()[valid] = vals[valid]; cov.ravel()[valid] = True
PAL = {10: (0, 100, 0), 20: (255, 187, 34), 30: (255, 255, 100), 40: (255, 170, 0),
       50: (170, 170, 170), 60: (255, 245, 208), 70: (255, 255, 255), 80: (0, 80, 220),
       90: (0, 70, 200), 95: (0, 120, 160)}
rgb = np.full((GRID_H, GRID_W, 3), 200, dtype=np.uint8)
for k, c in PAL.items():
    rgb[cls == k] = c
Image.fromarray(rgb).save(os.path.join(DATA, "worldcover.png"), optimize=True)
print("worldcover: coverage", round(float(cov.mean()), 4))

meta = {"bbox": {"S": S, "N": N, "W": W, "E": E}, "grid": {"w": GRID_W, "h": GRID_H},
        "hmin": hmin, "hmax": hmax, "width_m": width_m, "height_m": height_m,
        "places": PLACES,
        "dem_source": "Mapbox terrain-rgb (SRTM/NASADEM) z13, ~19 m",
        "imagery": "Esri World Imagery z14", "exaggeration_default": 1.5}
with open(os.path.join(DATA, "meta.json"), "w") as f:
    json.dump(meta, f, indent=1)
with open(os.path.join(DATA, "sites.json"), "w") as f:
    json.dump(sites, f, indent=1)
print(f"elev range {hmin:.0f}..{hmax:.0f} m; wrote data/ files")
