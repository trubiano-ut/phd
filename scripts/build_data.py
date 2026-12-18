"""Build DEM + imagery + site data for the Antioquia 3D terrain model."""
import json, math, os, urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TILES_DEM = os.path.join(ROOT, "tiles_dem")
TILES_IMG = os.path.join(ROOT, "tiles_img")
DATA = os.path.join(ROOT, "data")
os.makedirs(DATA, exist_ok=True)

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
TRG333.p	6.14856	-75.40771	2107	Rionegro		Pines	"""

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
PAD = 0.045
lats = [s["lat"] for s in sites]; lons = [s["lon"] for s in sites]
S, N = min(lats) - PAD, max(lats) + PAD
W, E = min(lons) - PAD, max(lons) + PAD
print(f"bbox S={S:.5f} N={N:.5f} W={W:.5f} E={E:.5f}")

Z_DEM, Z_IMG = 13, 14
GRID_W = 1920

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

def fetch_set(z, folder, prefix, url_fmt):
    x0, x1, y0, y1 = tile_range(z, S, N, W, E)
    jobs = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    print(f"{prefix}: z{z} tiles {x1-x0+1}x{y1-y0+1} = {len(jobs)}")
    with ThreadPoolExecutor(max_workers=16) as ex:
        list(ex.map(lambda j: fetch(url_fmt.format(z=z, x=j[0], y=j[1]),
                                    os.path.join(folder, f"{j[0]}_{j[1]}.png")), jobs))

fetch_set(Z_DEM, TILES_DEM, "DEM",
          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png")
fetch_set(Z_IMG, TILES_IMG, "IMG",
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}")

def mosaic(z, folder):
    x0, x1, y0, y1 = tile_range(z, S, N, W, E)
    w = (x1 - x0 + 1) * 256; h = (y1 - y0 + 1) * 256
    out = Image.new("RGB", (w, h))
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            p = os.path.join(folder, f"{x}_{y}.png")
            if os.path.exists(p):
                out.paste(Image.open(p).convert("RGB"),
                          ((x - x0) * 256, (y - y0) * 256))
    return out, x0, y0

def crop_to_bbox(img, z, x0, y0):
    n2 = 2 ** z
    def px(lon): return (lon + 180.0) / 360.0 * n2 * 256 - x0 * 256
    def py(lat):
        r = math.radians(lat)
        return (1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * n2 * 256 - y0 * 256
    l, t = px(W), py(N); r, b = px(E), py(S)
    return img.crop((int(l), int(t), int(math.ceil(r)), int(math.ceil(b))))

dem_tiles, dx0, dy0 = mosaic(Z_DEM, TILES_DEM)
img_tiles, ix0, iy0 = mosaic(Z_IMG, TILES_IMG)
dem_crop = crop_to_bbox(dem_tiles, Z_DEM, dx0, dy0)
img_crop = crop_to_bbox(img_tiles, Z_IMG, ix0, iy0)

# grid aspect from real-world metres at mean latitude
mean_lat = math.radians((S + N) / 2)
m_per_deg_lat = 111320.0
m_per_deg_lon = 111320.0 * math.cos(mean_lat)
width_m = (E - W) * m_per_deg_lon
height_m = (N - S) * m_per_deg_lat
GRID_H = int(round(GRID_W * height_m / width_m))
print(f"grid {GRID_W}x{GRID_H}  ({width_m/1000:.1f} km x {height_m/1000:.1f} km)")

# decode terrarium -> metres
dem_full = np.asarray(dem_crop, dtype=np.float64)
h = dem_full[:, :, 0] * 256.0 + dem_full[:, :, 1] + dem_full[:, :, 2] / 256.0 - 32768.0
dem = np.asarray(Image.fromarray(h.astype(np.float32)).resize((GRID_W, GRID_H), Image.BILINEAR),
                 dtype=np.float32)
img = img_crop.resize((GRID_W, GRID_H), Image.BILINEAR)

# hillshade (sun NW, alt 45 deg)
px_m = width_m / GRID_W; py_m = height_m / GRID_H
zy, zx = np.gradient(dem, py_m, px_m)
slope = np.arctan(np.sqrt(zx * zx + zy * zy))
az = math.radians(315.0); alt = math.radians(45.0)
aspect = np.arctan2(-zx, zy)
hs = (np.sin(alt) * np.cos(slope)
      + np.cos(alt) * np.sin(slope) * np.cos(az - aspect))
hs = np.clip(hs, 0, 1)

# bake hillshade into the imagery
tex = np.asarray(img, dtype=np.float64) / 255.0
shade = 0.45 + 0.55 * hs
tex = np.clip(tex * shade[:, :, None], 0, 1)
tex = np.clip((tex - 0.5) * 1.06 + 0.5, 0, 1)  # gentle contrast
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

meta = {"bbox": {"S": S, "N": N, "W": W, "E": E}, "grid": {"w": GRID_W, "h": GRID_H},
        "hmin": hmin, "hmax": hmax, "width_m": width_m, "height_m": height_m,
        "dem_source": "Mapbox terrain-rgb (SRTM/NASADEM) z13, ~19 m",
        "imagery": "Esri World Imagery z14", "exaggeration_default": 1.5}
with open(os.path.join(DATA, "meta.json"), "w") as f:
    json.dump(meta, f, indent=1)
with open(os.path.join(DATA, "sites.json"), "w") as f:
    json.dump(sites, f, indent=1)
print(f"elev range {hmin:.0f}..{hmax:.0f} m; wrote data/ files")
