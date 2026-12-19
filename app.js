import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

const app = document.getElementById('app');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch (e) {
  app.innerHTML = '<p style="color:#e8eef4;padding:40px;font-family:sans-serif">WebGL is not available in this browser, so the 3D terrain cannot be rendered.</p>';
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.6;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9cfdf);
scene.fog = new THREE.Fog(0xb9cfdf, 150000, 700000);

const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 10, 500000);
camera.position.set(90000, 130000, 150000);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 500;
controls.maxDistance = 600000;
controls.target.set(0, 0, 0);

scene.add(new THREE.HemisphereLight(0xe4f0fa, 0x5a6b56, 1.15));
scene.add(new THREE.AmbientLight(0xffffff, 0.22));
const sun = new THREE.DirectionalLight(0xfff3e0, 3.1);
sun.position.set(-60000, 90000, -40000); // NW sun, matches baked hillshade
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -70000; sc.right = 70000; sc.top = 70000; sc.bottom = -70000;
sc.near = 1000; sc.far = 300000;
sun.shadow.bias = -0.0004;
scene.add(sun);

let meta, sites, osm, buildings, heights, mesh, base, frame, buildingMesh, overlayGroup, wcMesh;
let markers = [], placeLabels = [];
const buildingBase = [];
let ex = 1.5;
let baseElev = null;
let skirtTop = [], skirtBot = [];
const baseY = () => meta.hmin * ex - 800;

function loadImage(url) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = url;
  });
}

function decodeHeightmap(img, m) {
  const c = document.createElement('canvas');
  c.width = m.grid.w; c.height = m.grid.h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const n = c.width * c.height;
  const out = new Float32Array(n);
  const span = m.hmax - m.hmin;
  for (let i = 0; i < n; i++) {
    out[i] = ((d[i * 4] * 256 + d[i * 4 + 1]) / 65535) * span + m.hmin;
  }
  return out;
}

function gridToWorld(gx, gy, elev) {
  const x = (gx / (meta.grid.w - 1) - 0.5) * meta.width_m;
  const z = (gy / (meta.grid.h - 1) - 0.5) * meta.height_m;
  return new THREE.Vector3(x, elev * ex, z);
}

function latLonToWorld(lat, lon) {
  const b = meta.bbox;
  const mPerDegLon = meta.width_m / (b.E - b.W);
  const mPerDegLat = meta.height_m / (b.N - b.S);
  return [(lon - b.W) * mPerDegLon - meta.width_m / 2,
          (b.N - lat) * mPerDegLat - meta.height_m / 2];
}

function sampleHeight(wx, wz) {
  const gx = (wx / meta.width_m + 0.5) * (meta.grid.w - 1);
  const gy = (wz / meta.height_m + 0.5) * (meta.grid.h - 1);
  const x0 = Math.max(0, Math.min(meta.grid.w - 2, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(meta.grid.h - 2, Math.floor(gy)));
  const dx = gx - x0, dy = gy - y0;
  const h = heights;
  const w = meta.grid.w;
  return h[y0 * w + x0] * (1 - dx) * (1 - dy) + h[y0 * w + x0 + 1] * dx * (1 - dy)
       + h[(y0 + 1) * w + x0] * (1 - dx) * dy + h[(y0 + 1) * w + x0 + 1] * dx * dy;
}

function buildTerrain() {
  const m = meta;
  const step = 3; // 3072-wide heightmap sampled every 3rd px keeps the mesh light
  const w = Math.floor((m.grid.w - 1) / step) + 1;
  const h = Math.floor((m.grid.h - 1) / step) + 1;
  const pos = new Float32Array(w * h * 3);
  const uv = new Float32Array(w * h * 2);
  baseElev = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const gi = Math.min(i * step, m.grid.w - 1);
      const gj = Math.min(j * step, m.grid.h - 1);
      const k = j * w + i;
      const e = heights[gj * m.grid.w + gi];
      baseElev[k] = e;
      pos[k * 3] = (gi / (m.grid.w - 1) - 0.5) * m.width_m;
      pos[k * 3 + 1] = e * ex;
      pos[k * 3 + 2] = (gj / (m.grid.h - 1) - 0.5) * m.height_m;
      uv[k * 2] = gi / (m.grid.w - 1);
      uv[k * 2 + 1] = 1 - gj / (m.grid.h - 1);
    }
  }
  const idx = [];
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const perim = [];
  for (let i = 0; i < w; i++) perim.push(i);
  for (let j = 1; j < h; j++) perim.push(j * w + (w - 1));
  for (let i = w - 2; i >= 0; i--) perim.push((h - 1) * w + i);
  for (let j = h - 2; j >= 1; j--) perim.push(j * w);
  const n0 = w * h;
  const newPos = [];
  for (const k of perim) {
    newPos.push(pos[k * 3], baseY(), pos[k * 3 + 2]);
    skirtBot.push(n0 + skirtBot.length);
  }
  skirtTop = perim.slice();
  for (let n = 0; n < perim.length; n++) {
    const t0 = perim[n], t1 = perim[(n + 1) % perim.length];
    const b0 = skirtBot[n], b1 = skirtBot[(n + 1) % perim.length];
    idx.push(t0, b0, t1, t1, b0, b1);
  }
  const allPos = new Float32Array([...pos, ...newPos]);
  const allUv = new Float32Array(w * h * 2 + perim.length * 2);
  allUv.set(uv);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(allPos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(allUv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 3D buildings from OSM, extruded boxes draped on the terrain (Google-Earth style)
function addBuildings() {
  if (!buildings || !buildings.length) return;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xb8b2aa, roughness: 0.9 });
  buildingMesh = new THREE.InstancedMesh(geo, mat, buildings.length);
  buildingMesh.castShadow = true;
  buildingMesh.receiveShadow = true;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const col = new THREE.Color();
  buildings.forEach((b, i) => {
    buildingBase.push(b);
    const ground = sampleHeight(b[0], b[1]) * ex;
    v.set(b[0], ground, b[1]);
    s.set(b[2], b[4] * ex, b[3]);
    m4.compose(v, q, s);
    buildingMesh.setMatrixAt(i, m4);
    col.setHSL(0.07 + Math.random() * 0.05, 0.04 + Math.random() * 0.06, 0.34 + Math.random() * 0.16);
    buildingMesh.setColorAt(i, col);
  });
  scene.add(buildingMesh);
}

// drape OSM vector overlays (forest / urban / farmland polygons, roads, rivers)
function addOsmOverlays() {
  if (!osm) return;
  overlayGroup = new THREE.Group();
  const polyMat = {
    forest: new THREE.MeshBasicMaterial({ color: 0x1e6b2e, transparent: true, opacity: 0.16, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    urban: new THREE.MeshBasicMaterial({ color: 0x9a9aa2, transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }),
    farmland: new THREE.MeshBasicMaterial({ color: 0xc9b06a, transparent: true, opacity: 0.18, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }),
  };
  const offsets = { forest: 30, urban: 18, farmland: 24 };
  for (const kind of ['forest', 'urban', 'farmland']) {
    for (const poly of osm[kind] || []) {
      if (poly.length < 3) continue;
      const shape = new THREE.Shape();
      poly.forEach(([lat, lon], i) => {
        const [x, z] = latLonToWorld(lat, lon);
        if (i === 0) shape.moveTo(x, z); else shape.lineTo(x, z);
      });
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        p.setY(i, sampleHeight(p.getX(i), p.getZ(i)) * ex + offsets[kind]);
      }
      const m = new THREE.Mesh(g, polyMat[kind]);
      m.renderOrder = kind === 'forest' ? 1 : 2;
      overlayGroup.add(m);
    }
  }
  const lineMat = {
    roads: new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }),
    water: new THREE.LineBasicMaterial({ color: 0x2f6fd0, transparent: true, opacity: 0.9 }),
  };
  for (const kind of ['roads', 'water']) {
    const pts = [];
    for (const line of osm[kind] || []) {
      for (let i = 0; i < line.length - 1; i++) {
        const [ax, az] = latLonToWorld(line[i][0], line[i][1]);
        const [bx, bz] = latLonToWorld(line[i + 1][0], line[i + 1][1]);
        pts.push(ax, sampleHeight(ax, az) * ex + (kind === 'roads' ? 45 : 8), az,
                 bx, sampleHeight(bx, bz) * ex + (kind === 'roads' ? 45 : 8), bz);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
    const l = new THREE.LineSegments(g, lineMat[kind]);
    l.renderOrder = 3;
    overlayGroup.add(l);
  }
  overlayGroup.visible = false; // pure satellite look by default (like Google Earth); enable via checkbox
  scene.add(overlayGroup);
}

function applyExaggeration() {
  const pos = mesh.geometry.attributes.position;
  for (let i = 0; i < baseElev.length; i++) pos.array[i * 3 + 1] = baseElev[i] * ex;
  for (const k of skirtTop) pos.array[k * 3 + 1] = baseElev[k] * ex;
  for (const k of skirtBot) pos.array[k * 3 + 1] = baseY();
  pos.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  base.position.y = baseY() - 1;
  frame.position.y = baseY() + 60;
  for (const mk of markers) {
    const y = mk.site.elev_dem * ex;
    mk.pin.position.y = y + 380;
    mk.ring.position.y = y + 15;
    mk.label.position.y = y + 620 + mk.level * 300;
  }
  for (const pl of placeLabels) pl.sprite.position.y = pl.elev * ex + 900;
  if (buildingMesh) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    for (let i = 0; i < buildingBase.length; i++) {
      const b = buildingBase[i];
      v.set(b[0], sampleHeight(b[0], b[1]) * ex, b[1]);
      s.set(b[2], b[4] * ex, b[3]);
      m4.compose(v, q, s);
      buildingMesh.setMatrixAt(i, m4);
    }
    buildingMesh.instanceMatrix.needsUpdate = true;
  }
}

function makeLabel(text, opts = {}) {
  const scale = opts.scale || 12;
  const c = document.createElement('canvas');
  const f = `bold ${opts.font || 44}px "Segoe UI", sans-serif`;
  const ctx = c.getContext('2d');
  ctx.font = f;
  c.width = Math.ceil(ctx.measureText(text).width) + 40;
  c.height = 68;
  const ctx2 = c.getContext('2d');
  ctx2.font = f;
  ctx2.fillStyle = opts.bg || 'rgba(13,20,27,0.72)';
  ctx2.beginPath(); ctx2.roundRect(0, 0, c.width, c.height, 14); ctx2.fill();
  ctx2.strokeStyle = opts.border || 'rgba(255,255,255,0.55)';
  ctx2.lineWidth = 3; ctx2.stroke();
  ctx2.fillStyle = opts.fg || '#ffe9a8'; ctx2.textBaseline = 'middle';
  ctx2.fillText(text, 20, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  spr.scale.set(c.width / scale, c.height / scale, 1);
  return spr;
}

function addMarkers() {
  const pinGeo = new THREE.ConeGeometry(150, 420, 12);
  pinGeo.rotateX(Math.PI);
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xff5252, emissive: 0x881111 });
  const ringGeo = new THREE.RingGeometry(140, 230, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xff5252, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  for (const s of sites) {
    const p = gridToWorld(s.gx, s.gy, s.elev_dem);
    const y = s.elev_dem * ex;
    const pin = new THREE.Mesh(pinGeo, pinMat);
    pin.position.set(p.x, y + 380, p.z);
    pin.userData.site = s;
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(p.x, y + 15, p.z);
    const label = makeLabel(s.id, { scale: 9, font: 48 });
    label.position.set(p.x, y + 620, p.z);
    label.userData.site = s;
    scene.add(pin, ring, label);
    markers.push({ pin, ring, label, site: s, level: 0, wx: p.x, wz: p.z });
  }
  // stagger labels of pins that sit close together (Santa Elena cluster)
  const mppX = meta.width_m / (meta.grid.w - 1), mppY = meta.height_m / (meta.grid.h - 1);
  markers.sort((a, b) => (a.site.gx - b.site.gx) || (a.site.gy - b.site.gy));
  for (let i = 0; i < markers.length; i++) {
    const a = markers[i];
    let lvl = 0;
    for (let j = 0; j < i; j++) {
      const b = markers[j];
      const d = Math.hypot((a.site.gx - b.site.gx) * mppX, (a.site.gy - b.site.gy) * mppY);
      if (d < 900) lvl = Math.max(lvl, b.level + 1);
    }
    a.level = Math.min(lvl, 3);
    a.label.position.y = a.site.elev_dem * ex + 620 + a.level * 300;
  }
  const styles = {
    city: { bg: 'rgba(15,45,95,0.88)', fg: '#ffffff', border: '#9cc4ff', scale: 4.5, font: 64 },
    forest: { bg: 'rgba(15,70,35,0.85)', fg: '#d2f5d8', border: '#8fd9a0', scale: 8, font: 46 },
  };
  for (const p of (meta.places || [])) {
    const pos = gridToWorld(p.gx, p.gy, p.elev_dem);
    const st = styles[p.kind] || styles.forest;
    const sprite = makeLabel(p.name, st);
    sprite.position.set(pos.x, p.elev_dem * ex + 900, pos.z);
    scene.add(sprite);
    placeLabels.push({ sprite, elev: p.elev_dem });
  }
}

const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const info = document.getElementById('info');
const infoBody = document.getElementById('infoBody');
function showInfo(s) {
  infoBody.innerHTML =
    `<h2>${s.id}</h2>` +
    `<div><span class="kv">City:</span> ${s.city || '—'}</div>` +
    `<div><span class="kv">Sampling area:</span> ${s.area || '—'}</div>` +
    `<div><span class="kv">Habitat:</span> ${s.habitat || '—'}</div>` +
    `<div><span class="kv">Ecosystem:</span> ${s.ecosystem || '—'}</div>` +
    `<div><span class="kv">Lat/Lon:</span> ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}</div>` +
    `<div><span class="kv">Elevation (recorded):</span> ${s.elev_recorded} m &middot; <span class="kv">DEM:</span> ${s.elev_dem} m</div>`;
  info.style.display = 'block';
}
renderer.domElement.addEventListener('click', (ev) => {
  mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const objs = [];
  for (const m of markers) objs.push(m.pin, m.label);
  const hits = ray.intersectObjects(objs);
  if (hits.length) showInfo(hits[0].object.userData.site);
  else info.style.display = 'none';
});
document.getElementById('infoClose').onclick = () => info.style.display = 'none';

document.getElementById('ex').oninput = (e) => {
  ex = parseFloat(e.target.value);
  document.getElementById('exVal').textContent = ex.toFixed(2);
  applyExaggeration();
};
document.getElementById('labels').onchange = (e) => {
  for (const m of markers) m.label.visible = e.target.checked;
};
document.getElementById('buildings').onchange = (e) => {
  if (buildingMesh) buildingMesh.visible = e.target.checked;
};
document.getElementById('overlays').onchange = (e) => {
  if (overlayGroup) overlayGroup.visible = e.target.checked;
};
document.getElementById('worldcover').onchange = (e) => {
  if (wcMesh) wcMesh.visible = e.target.checked;
};
document.getElementById('top').onclick = () => {
  camera.position.set(0, 420000, 1000);
  controls.target.set(0, 0, 0); controls.update();
};
document.getElementById('iso').onclick = () => {
  camera.position.set(90000, 130000, 150000);
  controls.target.set(0, 0, 0); controls.update();
};
document.getElementById('sites').onclick = () => {
  const c = new THREE.Vector3();
  markers.forEach(m => c.add(m.pin.position));
  c.divideScalar(markers.length);
  controls.target.copy(c);
  camera.position.set(c.x + 9000, c.y + 11000, c.z + 13000);
  controls.update();
};

const scaleBar = document.getElementById('scaleBar');
const scaleLabel = document.getElementById('scaleLabel');
function updateScaleBar() {
  const dist = camera.position.distanceTo(controls.target);
  const visH = 2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const visW = visH * camera.aspect;
  const steps = [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
  const target = visW / 5;
  const len = steps.reduce((a, b) => Math.abs(b - target) < Math.abs(a - target) ? b : a);
  const px = Math.max(30, len / visW * renderer.domElement.clientWidth);
  scaleBar.style.width = px + 'px';
  scaleLabel.textContent = len >= 1000 ? (len / 1000) + ' km' : len + ' m';
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

async function main() {
  let m, s, o, b, hmImg, texImg, wcImg;
  if (window.TERRAIN) { // standalone build: data inlined as data-URIs (works from file://)
    m = window.TERRAIN.meta; s = window.TERRAIN.sites; o = window.TERRAIN.osm; b = window.TERRAIN.buildings;
    [hmImg, texImg, wcImg] = await Promise.all([
      loadImage(window.TERRAIN.heightmap), loadImage(window.TERRAIN.texture),
      loadImage(window.TERRAIN.worldcover)]);
  } else { // served over http: fetch the data files
    [m, s, o, b, hmImg, texImg, wcImg] = await Promise.all([
      fetch('data/meta.json').then(r => r.json()),
      fetch('data/sites.json').then(r => r.json()),
      fetch('data/osm.json').then(r => r.json()),
      fetch('data/buildings.json').then(r => r.json()),
      loadImage('data/heightmap.png'),
      loadImage('data/texture.jpg'),
      loadImage('data/worldcover.png'),
    ]);
  }
  meta = m; sites = s; osm = o; buildings = b;
  document.getElementById('extent').textContent =
    `Box: ${(m.width_m / 1000).toFixed(1)} × ${(m.height_m / 1000).toFixed(1)} km · ` +
    `elevation ${Math.round(m.hmin)}–${Math.round(m.hmax)} m · regions: Antioquia (W), Boyacá (E), Tolima (S)`;
  heights = decodeHeightmap(hmImg, m);
  // Google-Earth-style color grade: gamma lift brightens shadows, saturation
  // boost gives the vivid greens/earth tones of satellite view
  const tc = document.createElement('canvas');
  tc.width = texImg.width; tc.height = texImg.height;
  const tctx = tc.getContext('2d', { willReadFrequently: true });
  tctx.drawImage(texImg, 0, 0);
  const td = tctx.getImageData(0, 0, tc.width, tc.height);
  const tp = td.data;
  const gamma = 0.62, sat = 1.35;
  for (let i = 0; i < tp.length; i += 4) {
    let r = Math.pow(tp[i] / 255, gamma) * 255;
    let g = Math.pow(tp[i + 1] / 255, gamma) * 255;
    let b = Math.pow(tp[i + 2] / 255, gamma) * 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = lum + (r - lum) * sat; g = lum + (g - lum) * sat; b = lum + (b - lum) * sat;
    tp[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    tp[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    tp[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
  tctx.putImageData(td, 0, 0);
  const tex = new THREE.Texture(tc);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96, metalness: 0.0, side: THREE.DoubleSide });
  mesh = new THREE.Mesh(buildTerrain(), mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  scene.add(mesh);
  base = new THREE.Mesh(
    new THREE.PlaneGeometry(m.width_m * 1.15, m.height_m * 1.15).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x39493c, roughness: 1 }));
  base.position.y = baseY() - 1;
  base.receiveShadow = true;
  scene.add(base);
  const fw = m.width_m / 2, fh = m.height_m / 2;
  const frameGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-fw, 0, -fh), new THREE.Vector3(fw, 0, -fh),
    new THREE.Vector3(fw, 0, fh), new THREE.Vector3(-fw, 0, fh),
  ]);
  frame = new THREE.LineLoop(frameGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }));
  frame.position.y = baseY() + 60;
  scene.add(frame);
  // ESA WorldCover 10m land-cover layer, draped on the terrain (shares geometry,
  // so it follows the exaggeration slider automatically)
  if (wcImg) {
    const wcTex = new THREE.Texture(wcImg);
    wcTex.colorSpace = THREE.SRGBColorSpace;
    wcTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    wcMesh = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({
      map: wcTex, transparent: true, opacity: 0.55, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    wcMesh.renderOrder = 2;
    scene.add(wcMesh);
  }
  addOsmOverlays();
  addBuildings();
  addMarkers();
  (function loop() {
    requestAnimationFrame(loop);
    controls.update();
    updateScaleBar();
    renderer.render(scene, camera);
  })();
}
main();
