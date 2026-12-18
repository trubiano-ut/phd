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
renderer.toneMappingExposure = 1.3;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xaec6da);
scene.fog = new THREE.Fog(0xaec6da, 70000, 200000);

const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 10, 500000);
camera.position.set(32000, 45000, 70000);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 500;
controls.maxDistance = 250000;
controls.target.set(0, 0, 0);

scene.add(new THREE.HemisphereLight(0xdcebf7, 0x51624e, 1.05));
scene.add(new THREE.AmbientLight(0xffffff, 0.25));
const sun = new THREE.DirectionalLight(0xfff3e0, 2.8);
sun.position.set(-60000, 90000, -40000); // NW sun, matches baked hillshade
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -70000; sc.right = 70000; sc.top = 70000; sc.bottom = -70000;
sc.near = 1000; sc.far = 300000;
sun.shadow.bias = -0.0004;
scene.add(sun);

let meta, sites, heights, mesh, base, frame;
let markers = [], placeLabels = [];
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

function buildTerrain() {
  const m = meta;
  const step = 2;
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
  // skirt curtain around the border so there is no gap below the terrain edge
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
    mk.label.position.y = y + 620;
  }
  for (const pl of placeLabels) pl.sprite.position.y = pl.elev * ex + 900;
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
    const label = makeLabel(s.id, { scale: 10 });
    label.position.set(p.x, y + 620, p.z);
    scene.add(pin, ring, label);
    markers.push({ pin, ring, label, site: s });
  }
  const styles = { city: { bg: 'rgba(30,60,110,0.8)', fg: '#cfe6ff', scale: 7, font: 52 },
                   forest: { bg: 'rgba(20,70,40,0.8)', fg: '#c9f2cf', scale: 8, font: 46 } };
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
renderer.domElement.addEventListener('click', (ev) => {
  mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects(markers.map(m => m.pin));
  if (hits.length) {
    const s = hits[0].object.userData.site;
    infoBody.innerHTML =
      `<h2>${s.id}</h2>` +
      `<div><span class="kv">City:</span> ${s.city || '—'}</div>` +
      `<div><span class="kv">Sampling area:</span> ${s.area || '—'}</div>` +
      `<div><span class="kv">Habitat:</span> ${s.habitat || '—'}</div>` +
      `<div><span class="kv">Ecosystem:</span> ${s.ecosystem || '—'}</div>` +
      `<div><span class="kv">Lat/Lon:</span> ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}</div>` +
      `<div><span class="kv">Elevation (recorded):</span> ${s.elev_recorded} m &middot; <span class="kv">DEM:</span> ${s.elev_dem} m</div>`;
    info.style.display = 'block';
  } else info.style.display = 'none';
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
document.getElementById('top').onclick = () => {
  camera.position.set(0, 150000, 1000);
  controls.target.set(0, 0, 0); controls.update();
};
document.getElementById('iso').onclick = () => {
  camera.position.set(32000, 45000, 70000);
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
  const steps = [500, 1000, 2000, 5000, 10000, 20000, 50000];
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
  let m, s, hmImg, texImg;
  if (window.TERRAIN) { // standalone build: data inlined as data-URIs (works from file://)
    m = window.TERRAIN.meta; s = window.TERRAIN.sites;
    [hmImg, texImg] = await Promise.all([
      loadImage(window.TERRAIN.heightmap), loadImage(window.TERRAIN.texture)]);
  } else { // served over http: fetch the data files
    [m, s, hmImg, texImg] = await Promise.all([
      fetch('data/meta.json').then(r => r.json()),
      fetch('data/sites.json').then(r => r.json()),
      loadImage('data/heightmap.png'),
      loadImage('data/texture.jpg'),
    ]);
  }
  meta = m; sites = s;
  document.getElementById('extent').textContent =
    `Box: ${(m.width_m / 1000).toFixed(1)} × ${(m.height_m / 1000).toFixed(1)} km · ` +
    `elevation ${Math.round(m.hmin)}–${Math.round(m.hmax)} m · includes Medellín (valley) & Santa Elena (forest)`;
  heights = decodeHeightmap(hmImg, m);
  const tex = new THREE.Texture(texImg);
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
  addMarkers();
  (function loop() {
    requestAnimationFrame(loop);
    controls.update();
    updateScaleBar();
    renderer.render(scene, camera);
  })();
}
main();
