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
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9db8cf);
scene.fog = new THREE.Fog(0x9db8cf, 60000, 160000);

const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 10, 400000);
camera.position.set(30000, 38000, 55000);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 500;
controls.maxDistance = 220000;

scene.add(new THREE.HemisphereLight(0xcfe4f5, 0x3a4a3a, 0.75));
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
sun.position.set(-60000, 80000, -40000); // NW sun, matches baked hillshade
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -60000; sc.right = 60000; sc.top = 60000; sc.bottom = -60000;
sc.near = 1000; sc.far = 250000;
sun.shadow.bias = -0.0004;
scene.add(sun);

let meta, sites, heights, mesh, markers = [];
let ex = 1.5;
let baseElev = null; // Float32Array of mesh-vertex elevations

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
  const step = 2; // sample every 2nd heightmap pixel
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
  const idx = new Uint32Array((w - 1) * (h - 1) * 6);
  let p = 0;
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx[p++] = a; idx[p++] = c; idx[p++] = b;
      idx[p++] = b; idx[p++] = c; idx[p++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

function applyExaggeration() {
  const pos = mesh.geometry.attributes.position;
  for (let i = 0; i < baseElev.length; i++) pos.array[i * 3 + 1] = baseElev[i] * ex;
  pos.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  for (const mk of markers) {
    mk.pin.position.y = mk.site.elev_dem * ex + 280;
    mk.label.position.y = mk.site.elev_dem * ex + 420;
  }
}

function makeLabel(text) {
  const c = document.createElement('canvas');
  const f = 'bold 44px "Segoe UI", sans-serif';
  const ctx = c.getContext('2d');
  ctx.font = f;
  c.width = Math.ceil(ctx.measureText(text).width) + 36;
  c.height = 64;
  const ctx2 = c.getContext('2d');
  ctx2.font = f;
  ctx2.fillStyle = 'rgba(13,20,27,0.72)';
  ctx2.beginPath(); ctx2.roundRect(0, 0, c.width, c.height, 14); ctx2.fill();
  ctx2.fillStyle = '#ffe9a8'; ctx2.textBaseline = 'middle';
  ctx2.fillText(text, 18, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  spr.scale.set(c.width / 14, c.height / 14, 1);
  return spr;
}

function addMarkers() {
  const pinGeo = new THREE.ConeGeometry(90, 320, 12);
  pinGeo.rotateX(Math.PI); // point down
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xff5252, emissive: 0x661111 });
  for (const s of sites) {
    const p = gridToWorld(s.gx, s.gy, s.elev_dem);
    const pin = new THREE.Mesh(pinGeo, pinMat);
    pin.position.set(p.x, s.elev_dem * ex + 160 + 120, p.z);
    pin.userData.site = s;
    const label = makeLabel(s.id);
    label.position.set(p.x, s.elev_dem * ex + 420, p.z);
    scene.add(pin, label);
    markers.push({ pin, label, site: s });
  }
}

const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const info = document.getElementById('info');
const infoBody = document.getElementById('infoBody');
renderer.domElement.addEventListener('click', (ev) => {
  mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const pins = markers.map(m => m.pin);
  const hit = ray.intersectObjects(pins)[0];
  if (hit) {
    const s = hit.object.userData.site;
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
  camera.position.set(0, 130000, 1000);
  controls.target.set(0, 0, 0); controls.update();
};
document.getElementById('iso').onclick = () => {
  camera.position.set(30000, 38000, 55000);
  controls.target.set(0, 0, 0); controls.update();
};
document.getElementById('sites').onclick = () => {
  const c = new THREE.Vector3();
  markers.forEach(m => c.add(m.pin.position));
  c.divideScalar(markers.length);
  controls.target.copy(c);
  camera.position.set(c.x + 18000, c.y + 22000, c.z + 26000);
  controls.update();
};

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
  heights = decodeHeightmap(hmImg, m);
  const tex = new THREE.Texture(texImg);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96, metalness: 0.0 });
  mesh = new THREE.Mesh(buildTerrain(), mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  scene.add(mesh);
  const base = new THREE.Mesh(
    new THREE.PlaneGeometry(m.width_m * 1.6, m.height_m * 1.6).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x2e4034, roughness: 1 }));
  base.position.y = m.hmin * ex - 600;
  base.receiveShadow = true;
  scene.add(base);
  addMarkers();
  (function loop() {
    requestAnimationFrame(loop);
    controls.update();
    renderer.render(scene, camera);
  })();
}
main();
