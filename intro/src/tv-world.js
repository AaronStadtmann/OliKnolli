/*
 * Low-Poly-3D-Welt für den Fernsehbildschirm.
 *
 * Abendstimmung im Indie-Game-Stil: violetter Himmel mit Sonnenuntergang, grosser Schneeberg
 * links der Mitte, kleiner Berg rechts, See mit Spiegelung, Tannen im Vordergrund, rosa Wolken
 * und das rot-weisse Propellerflugzeug aus scene.js.
 *
 * Alles wird im Code erzeugt (keine Bilder, keine fremden Modelle), flach schattiert und mit
 * wenigen, gedämpften Farben. Die Szene wird in main.js/scene.js in ein Render-Target gezeichnet
 * und danach durch den Röhren-Shader gezeigt. Farben deshalb normal (linear) rendern.
 *
 * Einheiten: 1 = ca. 1 Meter. Die Kamera steht bei z = 22, die Berge liegen weit hinten (z < -40).
 */
import * as THREE from 'three';

export const TV_ASPECT = 4 / 3;

// Farbpalette (sRGB-Hex; THREE.Color rechnet automatisch in lineare Farben um)
const PALETTE = {
    skyTop: '#1d1745',
    skyMid: '#6a4194',
    skyLow: '#d96f86',
    horizon: '#f39a6c',
    sun: '#ffe2a0',
    sunGlow: '#ff9a5c',
    rockDark: '#3d3170',
    rockLight: '#7a64b4',
    snow: '#f4eeff',
    snowShade: '#c3b2e8',
    lake: '#3b2f74',
    hill: '#2c2556',
    hillLight: '#4a3d80',
    tree: '#1f2a4a',
    treeLight: '#2f3d62',
    trunk: '#2a1a2e',
    cloud: '#e98a9c',
    cloudLight: '#ffd2b4'
};

const CAMERA = { fov: 40, pos: [0, 3, 22], look: [0, 7.2, -30] };
const SUN_DIR = new THREE.Vector3(0.24, 0.07, -1).normalize();
const PLANE_SCALE = 1.0;
const PLANE_DIST = 5.3;               // Abstand Kamera - Flugzeug in Ruhe
const REST_NDC = { x: 0.36, y: 0.5 }; // wie PLANE_REST (130/192, 34/144) im Pixelbild

/* ---------- Zufall und Rauschen (immer gleich, damit die Welt stabil bleibt) ---------- */

function seededRandom(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hash2(x, y, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

// Einfaches Wert-Rauschen mit weicher Interpolation, Ergebnis 0..1
function valueNoise(x, y, seed) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed);
    const b = hash2(ix + 1, iy, seed);
    const c = hash2(ix, iy + 1, seed);
    const d = hash2(ix + 1, iy + 1, seed);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

// Mehrere Oktaven übereinander (fbm), Ergebnis ca. 0..1
function fbm(x, y, seed, octaves) {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
        sum += valueNoise(x, y, seed + i * 17) * amp;
        norm += amp;
        x *= 2.03;
        y *= 2.03;
        amp *= 0.5;
    }
    return sum / norm;
}

function smoothstep(a, b, x) {
    const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
}

function srgb(hex) {
    return new THREE.Color(hex);
}

/* ---------- Geometrie-Helfer ---------- */

// Mehrere Geometrien zu einer zusammenfügen, jede bekommt eine eigene Farbe (vertex color)
function mergeColored(parts) {
    const positions = [];
    const colors = [];
    parts.forEach(function (part) {
        const geo = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
            const c = typeof part.color === 'function' ? part.color(pos.getY(i), i) : part.color;
            colors.push(c.r, c.g, c.b);
        }
        geo.dispose();
        part.geometry.dispose();
    });
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    merged.computeVertexNormals();
    return merged;
}

// Höhenfeld als Low-Poly-Fläche; jedes Dreieck bekommt eine Farbe aus colorFn(mittlere Höhe, Zufall)
function heightField(w, d, segW, segD, cx, cz, heightFn, colorFn, seed) {
    const geo = new THREE.PlaneGeometry(w, d, segW, segD);
    geo.rotateX(-Math.PI / 2);
    geo.translate(cx, 0, cz);
    const rand = seededRandom(seed);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        // kleine Verschiebung, damit das Gitter nicht so regelmässig aussieht
        const x = pos.getX(i) + (rand() - 0.5) * (w / segW) * 0.5;
        const z = pos.getZ(i) + (rand() - 0.5) * (d / segD) * 0.5;
        pos.setXYZ(i, x, heightFn(x, z), z);
    }
    const flat = geo.toNonIndexed();
    geo.dispose();
    const p = flat.attributes.position;
    const colors = new Float32Array(p.count * 3);
    const color = new THREE.Color();
    for (let i = 0; i < p.count; i += 3) {
        const h = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
        const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
        const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
        colorFn(color, h, x, z, rand());
        for (let k = 0; k < 3; k++) {
            colors[(i + k) * 3] = color.r;
            colors[(i + k) * 3 + 1] = color.g;
            colors[(i + k) * 3 + 2] = color.b;
        }
    }
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    flat.computeVertexNormals();
    return flat;
}

/* ---------- Himmel, Sonne, Sterne ---------- */

function buildSky(group) {
    const geo = new THREE.SphereGeometry(300, 32, 48);
    const stops = [
        [-0.2, PALETTE.horizon], [0.0, PALETTE.horizon], [0.06, PALETTE.skyLow],
        [0.2, PALETTE.skyMid], [0.42, PALETTE.skyTop], [1.0, PALETTE.skyTop]
    ].map(function (s) {
        return [s[0], srgb(s[1])];
    });
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
        const e = pos.getY(i) / 300; // Sinus der Höhe über dem Horizont
        let k = 1;
        while (k < stops.length - 1 && e > stops[k][0]) {
            k++;
        }
        const a = stops[k - 1];
        const b = stops[k];
        const f = smoothstep(a[0], b[0], e);
        c.copy(a[1]).lerp(b[1], f);
        colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false
    }));
    sky.renderOrder = -10;
    group.add(sky);

    // Sonne: flache Scheibe mit weichem, additivem Schein (Farbverlauf über Vertex-Farben)
    const sunPos = SUN_DIR.clone().multiplyScalar(250).add(new THREE.Vector3(...CAMERA.pos));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(10, 24),
        new THREE.MeshBasicMaterial({ color: PALETTE.sun, fog: false }));
    disc.position.copy(sunPos);
    disc.lookAt(new THREE.Vector3(...CAMERA.pos));
    disc.renderOrder = -8;
    group.add(disc);

    const glow = new THREE.Mesh(radialGlow([0, 10, 22, 48, 80], [1.0, 0.75, 0.35, 0.12, 0], PALETTE.sunGlow),
        new THREE.MeshBasicMaterial({
            vertexColors: true, blending: THREE.AdditiveBlending, transparent: true,
            depthWrite: false, fog: false
        }));
    glow.position.copy(sunPos).addScaledVector(SUN_DIR, 5);
    glow.lookAt(new THREE.Vector3(...CAMERA.pos));
    glow.renderOrder = -9;
    group.add(glow);

    // Ein paar Sterne im oberen, dunklen Himmel
    const rand = seededRandom(7);
    const starPos = [];
    for (let i = 0; i < 70; i++) {
        const az = (rand() - 0.5) * 1.4;
        const el = 0.22 + rand() * 0.6;
        const v = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
        starPos.push(v.x * 280, v.y * 280, v.z * 280);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
        color: '#ffd9f0', size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8,
        depthWrite: false
    }));
    stars.renderOrder = -9;
    group.add(stars);

    return { sky, disc, glow, stars, sunPos };
}

// Kreisfläche mit Ringen; Farbe nimmt nach aussen ab (für additiven Schein)
function radialGlow(radii, strengths, hex) {
    const base = srgb(hex);
    const seg = 32;
    const positions = [];
    const colors = [];
    function ringPoint(r, a) {
        return [Math.cos(a) * r, Math.sin(a) * r, 0];
    }
    for (let ring = 0; ring < radii.length - 1; ring++) {
        for (let s = 0; s < seg; s++) {
            const a0 = (s / seg) * Math.PI * 2;
            const a1 = ((s + 1) / seg) * Math.PI * 2;
            const quad = [
                [radii[ring], a0, strengths[ring]], [radii[ring + 1], a0, strengths[ring + 1]],
                [radii[ring + 1], a1, strengths[ring + 1]], [radii[ring], a0, strengths[ring]],
                [radii[ring + 1], a1, strengths[ring + 1]], [radii[ring], a1, strengths[ring]]
            ];
            quad.forEach(function (q) {
                positions.push(...ringPoint(q[0], q[1]));
                colors.push(base.r * q[2], base.g * q[2], base.b * q[2]);
            });
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geo;
}

/* ---------- Berge ---------- */

const PEAKS = [
    { x: -14, z: -85, h: 38, r: 34, seed: 1 },   // grosser Schneeberg links der Mitte
    { x: 40, z: -70, h: 20, r: 20, seed: 2 },    // kleiner Berg rechts
    { x: -60, z: -120, h: 26, r: 30, seed: 3 },  // Kette dahinter
    { x: 14, z: -135, h: 24, r: 28, seed: 4 },
    { x: 75, z: -125, h: 27, r: 30, seed: 5 },
    { x: -95, z: -95, h: 22, r: 26, seed: 6 },
    { x: 115, z: -100, h: 20, r: 26, seed: 8 }
];

function mountainHeight(x, z) {
    let h = -2;
    PEAKS.forEach(function (p) {
        const dx = x - p.x;
        const dz = (z - p.z) * 0.8;
        const d = Math.sqrt(dx * dx + dz * dz);
        const warp = 1 + (fbm(x * 0.05, z * 0.05, p.seed, 2) - 0.5) * 0.5;
        const f = Math.max(0, 1 - d / (p.r * warp));
        h = Math.max(h, p.h * Math.pow(f, 1.25));
    });
    // Grate und Rinnen, weiter oben stärker
    const ridges = (fbm(x * 0.07, z * 0.07, 11, 3) - 0.5) * (4 + h * 0.25);
    // Vorgelagerte Hügel am Seeufer
    const hills = 3.5 * fbm(x * 0.04, z * 0.04, 21, 2) * smoothstep(-36, -50, z);
    return Math.max(h + ridges, hills + ridges * 0.3) - 0.5;
}

function buildMountains(group) {
    const rock0 = srgb(PALETTE.rockDark);
    const rock1 = srgb(PALETTE.rockLight);
    const snow = srgb(PALETTE.snow);
    const snowShade = srgb(PALETTE.snowShade);
    const geo = heightField(320, 170, 110, 46, 0, -122, mountainHeight, function (c, h, x, z, r) {
        const line = 15 + (r - 0.5) * 3 + Math.sin(x * 0.15) * 1.5;
        if (h > line) {
            c.copy(r > 0.35 ? snow : snowShade);
        } else {
            c.copy(rock0).lerp(rock1, smoothstep(-1, line, h) * 0.85 + r * 0.15);
        }
    }, 31);
    const mountains = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    group.add(mountains);

    // Spiegelung im See: gleiche Form, an y = 0 gespiegelt, unbeleuchtet und dunkler
    const mirror = geo.clone();
    const p = mirror.attributes.position;
    for (let i = 0; i < p.count; i++) {
        p.setY(i, -Math.max(p.getY(i), 0) * 0.9 - 0.05);
    }
    const col = mirror.attributes.color;
    for (let i = 0; i < col.count; i++) {
        col.setXYZ(i, col.getX(i) * 0.8, col.getY(i) * 0.75, col.getZ(i) * 0.9);
    }
    mirror.computeVertexNormals();
    const reflection = new THREE.Mesh(mirror, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    group.add(reflection);
    return { mountains, reflection };
}

/* ---------- See ---------- */

function buildLake(group, sunPos) {
    const lake = new THREE.Mesh(new THREE.PlaneGeometry(400, 220),
        new THREE.MeshBasicMaterial({ color: PALETTE.lake, transparent: true, opacity: 0.6, depthWrite: false }));
    lake.rotation.x = -Math.PI / 2;
    lake.position.set(0, 0, -60);
    lake.renderOrder = 1;
    group.add(lake);

    // Sonnenstreifen: schmale, flache Balken in Richtung Sonne (additiv)
    const cam = new THREE.Vector3(...CAMERA.pos);
    const dir = new THREE.Vector3(sunPos.x - cam.x, 0, sunPos.z - cam.z).normalize();
    const parts = [];
    const rand = seededRandom(41);
    for (let i = 0; i < 11; i++) {
        const dist = 22 + i * i * 0.55;
        const width = 0.6 + dist * 0.09 * (1 - i / 14);
        const depth = 0.12 + dist * 0.008;
        const bar = new THREE.PlaneGeometry(width, depth);
        bar.rotateX(-Math.PI / 2);
        bar.translate(cam.x + dir.x * dist + (rand() - 0.5) * 0.6, 0.03, cam.z + dir.z * dist);
        const f = 0.55 + (i / 10) * 0.45;
        parts.push({ geometry: bar, color: srgb(i > 6 ? PALETTE.sun : PALETTE.sunGlow).multiplyScalar(f) });
    }
    const streak = new THREE.Mesh(mergeColored(parts), new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    streak.renderOrder = 2;
    group.add(streak);

    // Glitzerpunkte auf dem Wasser (Instanzen, Grösse pulsiert)
    const sparkleGeo = new THREE.PlaneGeometry(1, 0.08);
    sparkleGeo.rotateX(-Math.PI / 2);
    const sparkles = new THREE.InstancedMesh(sparkleGeo, new THREE.MeshBasicMaterial({
        color: '#b9a4f0', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false
    }), 18);
    sparkles.renderOrder = 2;
    const sparkleData = [];
    for (let i = 0; i < 18; i++) {
        sparkleData.push({
            x: (rand() - 0.5) * (30 + i * 3),
            z: 4 - rand() * 50,
            w: 0.5 + rand() * 1.2,
            phase: rand() * Math.PI * 2,
            speed: 1.2 + rand() * 1.6
        });
    }
    group.add(sparkles);
    return { lake, streak, sparkles, sparkleData };
}

/* ---------- Vordergrund: Hügel und Tannen ---------- */

function groundHeight(x, z) {
    // Links ein grosser Hügel, rechts ein flacher; in der Mitte taucht er unter den See
    const left = 3.6 * smoothstep(1, -9, x) * smoothstep(-2, 9, z);
    const right = 2.4 * smoothstep(0, 3.5, x) * smoothstep(9, 16, z);
    const bumps = (fbm(x * 0.12, z * 0.12, 51, 3) - 0.45) * 1.6;
    const shore = smoothstep(-2, 16, z) * 1.2;
    return left + right + bumps + shore - 1.4;
}

function buildGround(group) {
    const dark = srgb(PALETTE.hill);
    const light = srgb(PALETTE.hillLight);
    const geo = heightField(90, 34, 46, 18, 0, 3, groundHeight, function (c, h, x, z, r) {
        c.copy(dark).lerp(light, Math.min(1, Math.max(0, h * 0.12)) * 0.6 + r * 0.25);
    }, 61);
    const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    group.add(ground);
    return ground;
}

function buildTrees(group) {
    const cone1 = new THREE.ConeGeometry(0.9, 1.9, 6);
    cone1.translate(0, 1.55, 0);
    const cone2 = new THREE.ConeGeometry(0.65, 1.5, 6);
    cone2.translate(0, 2.45, 0);
    const trunk = new THREE.CylinderGeometry(0.12, 0.16, 0.8, 5);
    trunk.translate(0, 0.4, 0);
    const geo = mergeColored([
        { geometry: trunk, color: srgb(PALETTE.trunk) },
        { geometry: cone1, color: srgb(PALETTE.tree) },
        { geometry: cone2, color: srgb(PALETTE.treeLight) }
    ]);
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

    // Standorte: dichter Wald links, einzelne Tannen rechts, kleine am fernen Ufer
    const rand = seededRandom(77);
    const spots = [];
    for (let i = 0; i < 30; i++) {
        const x = -16 + rand() * 15;
        const z = 1 + rand() * 13;
        spots.push([x, z, 0.55 + rand() * 0.6]);
    }
    for (let i = 0; i < 7; i++) {
        spots.push([2.2 + rand() * 2.8, 11 + rand() * 4, 0.2 + rand() * 0.2]);
    }
    for (let i = 0; i < 40; i++) {
        spots.push([-110 + rand() * 220, -46 - rand() * 12, 0.9 + rand() * 0.7]);
    }

    const trees = new THREE.InstancedMesh(geo, material, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const tint = new THREE.Color();
    const yAxis = new THREE.Vector3(0, 1, 0);
    let count = 0;
    spots.forEach(function (spot) {
        const far = spot[1] < -20;
        const y = far ? mountainHeight(spot[0], spot[1]) : groundHeight(spot[0], spot[1]);
        if (y < 0.15 || (far && y > 3.5)) {
            return; // nicht im Wasser und hinten nur am Ufer
        }
        p.set(spot[0], y - 0.1, spot[1]);
        q.setFromAxisAngle(yAxis, rand() * Math.PI);
        const sc = spot[2];
        s.set(sc, sc * (0.9 + rand() * 0.35), sc);
        m.compose(p, q, s);
        trees.setMatrixAt(count, m);
        tint.setScalar(0.85 + rand() * 0.3);
        trees.setColorAt(count, tint);
        count++;
    });
    trees.count = count;
    trees.instanceMatrix.needsUpdate = true;
    if (trees.instanceColor) {
        trees.instanceColor.needsUpdate = true;
    }
    group.add(trees);
    return trees;
}

/* ---------- Wolken ---------- */

function buildClouds(group) {
    const rand = seededRandom(91);
    const base = srgb(PALETTE.cloud);
    const top = srgb(PALETTE.cloudLight);
    const material = new THREE.MeshLambertMaterial({
        vertexColors: true, flatShading: true, emissive: srgb('#5c2848')
    });
    const setups = [
        { x: -38, y: 30, z: -95, s: 4.2, v: 0.9 },
        { x: -4, y: 38, z: -110, s: 5.0, v: 0.6 },
        { x: 38, y: 24, z: -85, s: 3.4, v: 1.1 },
        { x: -6, y: 18, z: -70, s: 2.6, v: 1.3 }
    ];
    return setups.map(function (c, index) {
        const parts = [];
        const blobs = 4 + (index % 2);
        for (let i = 0; i < blobs; i++) {
            const r = 0.8 + rand() * 0.7 - Math.abs(i - (blobs - 1) / 2) * 0.18;
            const ico = new THREE.IcosahedronGeometry(r, 0);
            ico.rotateY(rand() * Math.PI);
            ico.rotateX(rand() * Math.PI);
            ico.scale(1, 0.75, 0.85);
            ico.translate((i - (blobs - 1) / 2) * 1.0, (rand() - 0.3) * 0.4, (rand() - 0.5) * 0.6);
            parts.push({
                geometry: ico,
                color: function (y) {
                    return base.clone().lerp(top, smoothstep(-0.4, 0.8, y));
                }
            });
        }
        const mesh = new THREE.Mesh(mergeColored(parts), material);
        mesh.position.set(c.x, c.y, c.z);
        mesh.scale.setScalar(c.s);
        mesh.userData.speed = c.v;
        group.add(mesh);
        return mesh;
    });
}

/* ---------- Öffentliche Schnittstelle ---------- */

export function createTvWorld(options) {
    const scene = new THREE.Scene();
    scene.background = srgb(PALETTE.skyTop);
    scene.fog = new THREE.Fog(srgb(PALETTE.horizon).lerp(srgb(PALETTE.skyLow), 0.35), 45, 230);

    const camera = new THREE.PerspectiveCamera(CAMERA.fov, TV_ASPECT, 0.1, 700);
    camera.position.set(...CAMERA.pos);
    camera.lookAt(new THREE.Vector3(...CAMERA.look));
    camera.updateMatrixWorld();

    // Licht: Himmel/Boden-Licht plus warmes Abendlicht von rechts
    const hemi = new THREE.HemisphereLight(srgb('#b9a2ff'), srgb('#3a2050'), 1.5);
    const sunLight = new THREE.DirectionalLight(srgb('#ffb27a'), 2.4);
    sunLight.position.set(70, 45, 20);
    scene.add(hemi, sunLight);

    const world = new THREE.Group();
    scene.add(world);
    const skyParts = buildSky(world);
    buildMountains(world);
    const lake = buildLake(world, skyParts.sunPos);
    buildGround(world);
    buildTrees(world);
    const clouds = buildClouds(world);

    // Flugzeug aus scene.js
    const built = options && options.buildPlane ? options.buildPlane() : null;
    const plane = built ? built.plane : new THREE.Group();
    const prop = built ? built.prop : null;
    plane.visible = true;
    // Etwas Eigenhelligkeit, damit Rot und Weiss auch auf der Schattenseite klar wirken
    plane.traverse(function (child) {
        if (child.isMesh && child.material.emissive) {
            child.material.emissive.copy(child.material.color).multiplyScalar(0.35);
        }
    });
    plane.scale.setScalar(PLANE_SCALE);
    scene.add(plane);

    // Ruheposition: oberes rechtes Drittel, PLANE_DIST vor der Kamera
    const restPosition = new THREE.Vector3(REST_NDC.x, REST_NDC.y, 0.5).unproject(camera)
        .sub(camera.position).normalize();
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    restPosition.multiplyScalar(PLANE_DIST / restPosition.dot(forward)).add(camera.position);

    // Einflug von links ausserhalb des Bildes, sanfte Kurve, kommt leicht auf die Kamera zu
    const entryPath = new THREE.CatmullRomCurve3([
        restPosition.clone().add(new THREE.Vector3(-8.5, -2.0, -5)),
        restPosition.clone().add(new THREE.Vector3(-4.8, -1.4, -3.2)),
        restPosition.clone().add(new THREE.Vector3(-2.0, -0.3, -1.0)),
        restPosition.clone()
    ], false, 'centripetal');

    const base = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    const tangent = new THREE.Vector3();
    const tangent2 = new THREE.Vector3();
    const target = new THREE.Vector3();

    function setFlightT(t) {
        t = Math.min(Math.max(t, 0), 1);
        entryPath.getPointAt(t, plane.position);
        entryPath.getTangentAt(t, tangent);
        // Querlage aus der Krümmung: Änderung der Flugrichtung
        entryPath.getTangentAt(Math.min(t + 0.04, 1), tangent2);
        const turn = Math.atan2(tangent.x, tangent.z) - Math.atan2(tangent2.x, tangent2.z);
        const settle = 1 - smoothstep(0.75, 1, t);
        const roll = THREE.MathUtils.clamp(turn * 9, -0.6, 0.6) * settle + 0.12 * settle;
        // Ende: Nase nach rechts und leicht zur Kamera, damit die Seite gut sichtbar ist
        tangent.y *= 0.6;
        plane.lookAt(target.copy(plane.position).add(tangent));
        plane.rotateZ(roll);
        base.position.copy(plane.position);
        base.quaternion.copy(plane.quaternion);
    }
    setFlightT(0);

    const sway = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const dummy = new THREE.Object3D();

    function update(time, dt, opts) {
        const animate = !opts || opts.animate !== false;
        if (!animate) {
            return;
        }
        const hover = opts && opts.hover;

        clouds.forEach(function (cloud) {
            cloud.position.x += cloud.userData.speed * dt;
            if (cloud.position.x > 90) {
                cloud.position.x -= 180;
            }
        });

        if (prop) {
            prop.rotation.x += dt * 45;
        }

        // Schweben: leichtes Auf und Ab mit etwas Schaukeln
        plane.position.copy(base.position);
        plane.quaternion.copy(base.quaternion);
        if (hover) {
            plane.position.y += Math.sin(time * 1.7) * 0.07;
            plane.position.x += Math.sin(time * 0.8) * 0.03;
            euler.set(Math.sin(time * 1.7 + 0.8) * 0.04, 0, Math.sin(time * 1.1) * 0.07);
            plane.quaternion.multiply(sway.setFromEuler(euler));
        }

        // Wasser: Sonnenstreifen flimmert, Glitzerpunkte pulsieren
        lake.streak.material.opacity = 0.8 + Math.sin(time * 2.3) * 0.12 + Math.sin(time * 5.1) * 0.06;
        lake.streak.scale.x = 1 + Math.sin(time * 1.3) * 0.03;
        lake.sparkleData.forEach(function (sp, i) {
            const k = Math.max(0, Math.sin(time * sp.speed + sp.phase));
            dummy.position.set(sp.x + Math.sin(time * 0.3 + i) * 0.4, 0.04, sp.z);
            dummy.scale.set(sp.w * k + 0.0001, 1, 1);
            dummy.updateMatrix();
            lake.sparkles.setMatrixAt(i, dummy.matrix);
        });
        lake.sparkles.instanceMatrix.needsUpdate = true;
    }

    // Glitzerpunkte am Anfang einmal setzen (auch ohne Animation)
    (function initSparkles() {
        lake.sparkleData.forEach(function (sp, i) {
            dummy.position.set(sp.x, 0.04, sp.z);
            dummy.scale.set(sp.w * (0.3 + 0.7 * Math.abs(Math.sin(sp.phase))), 1, 1);
            dummy.updateMatrix();
            lake.sparkles.setMatrixAt(i, dummy.matrix);
        });
        lake.sparkles.instanceMatrix.needsUpdate = true;
    })();

    function dispose() {
        scene.traverse(function (obj) {
            if (obj.geometry) {
                obj.geometry.dispose();
            }
            if (obj.material) {
                (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach(function (m) {
                    m.dispose();
                });
            }
        });
    }

    return { scene, camera, plane, restPosition, entryPath, setFlightT, update, dispose };
}
