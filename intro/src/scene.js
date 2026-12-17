/*
 * 3D-Szene mit Three.js: dunkler Raum, Holztisch, alter Fernseher und ein Propellerflugzeug.
 * Alles ist aus einfachen Grundformen gebaut (keine fremden 3D-Modelle).
 *
 * Einheiten: 1 = ca. 1 Meter. Der Fernseher steht bei x = 0 auf dem Tisch (y = 0).
 */
import * as THREE from 'three';
import { woodTexture, panelTexture, glowTexture } from './textures.js';
import { createTvWorld, TV_ASPECT } from './tv-world.js';

// Auflösung des Fernsehbilds (Render-Target) und Zeilenzahl der Röhre
const RT_W = 512;
const RT_H = Math.round(RT_W / TV_ASPECT);
const SCANLINES = 180;

const TV = { w: 1.6, h: 1.1, d: 0.75, legH: 0.19 };
const TV_Y = TV.legH + TV.h / 2;
const FRONT = TV.d / 2;
const SCREEN = { w: 0.92, h: 0.69, x: -0.16, y: 0, bulge: 0.03 };
const PANEL_X = 0.59;

// Helligkeit von Bildschirmlicht und Schein, wenn der Fernseher an ist
export const LEVELS = { screenLight: 0.9, halo: 0.1, key: 60 };

/* ---------- Geometrie-Helfer ---------- */

function roundedRect(target, w, h, r) {
    const x = -w / 2;
    const y = -h / 2;
    target.moveTo(x + r, y);
    target.lineTo(x + w - r, y);
    target.quadraticCurveTo(x + w, y, x + w, y + r);
    target.lineTo(x + w, y + h - r);
    target.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    target.lineTo(x + r, y + h);
    target.quadraticCurveTo(x, y + h, x, y + h - r);
    target.lineTo(x, y + r);
    target.quadraticCurveTo(x, y, x + r, y);
    return target;
}

// Abgerundeter Quader; die Vorderseite liegt bei z = d / 2
function roundedBox(w, h, d, r, bevel) {
    const shape = roundedRect(new THREE.Shape(), w - 2 * bevel, h - 2 * bevel, Math.max(r - bevel, 0.002));
    const depth = d - 2 * bevel;
    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 10
    });
    geometry.translate(0, 0, -depth / 2);
    return geometry;
}

// Dünner Balken von Punkt a nach Punkt b (Streben, Fahrwerk)
function beam(a, b, thickness, material) {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, thickness, from.distanceTo(to)), material);
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.lookAt(to);
    return mesh;
}

/* ---------- Umgebung für Metall-Reflexe ---------- */

function makeEnvironment(renderer) {
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(
        new THREE.BoxGeometry(10, 6, 10),
        new THREE.MeshBasicMaterial({ color: '#2a1f2e', side: THREE.BackSide })
    ));
    const warm = new THREE.Mesh(new THREE.PlaneGeometry(3, 2),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb070').multiplyScalar(4) }));
    warm.position.set(-3.5, 2, 2);
    warm.lookAt(0, 0, 0);
    envScene.add(warm);
    const cool = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#7a6ad8').multiplyScalar(1.6) }));
    cool.position.set(3.5, 1.5, -2);
    cool.lookAt(0, 0, 0);
    envScene.add(cool);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const texture = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();
    return texture;
}

/* ---------- Röhrenbildschirm (Shader) ---------- */

const screenVertex = /* glsl */ `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const screenFragment = /* glsl */ `
    uniform sampler2D uMap;
    uniform float uOn;      // 0 = aus, 1 = Bild ganz offen
    uniform float uLine;    // Lichtlinie beim Einschalten
    uniform float uNoise;   // Bildrauschen
    uniform float uTime;
    uniform float uBright;
    uniform vec2 uRes;
    varying vec2 vUv;

    float hash(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
        vec2 c = vUv - 0.5;
        vec2 uv = 0.5 + c * (1.0 + 0.10 * dot(c, c));          // Wölbung der Röhre

        vec2 q = abs(c) * 2.0;                                   // abgerundete Ecken
        vec2 r = vec2(0.16, 0.2);
        float mask = 1.0 - smoothstep(0.92, 1.0, length(max(q - (1.0 - r), 0.0) / r));

        vec3 img = texture2D(uMap, clamp(uv, 0.0, 1.0)).rgb;
        // Zeilen; werden ausgeblendet, wenn sie feiner als ca. 3 Bildschirmpixel sind (sonst Moiré auf kleinen Displays)
        float lines = uv.y * uRes.y;
        float scanAmp = 0.2 * (1.0 - smoothstep(0.25, 0.45, fwidth(lines)));
        float scan = 0.8 + scanAmp * cos((fract(lines) - 0.5) * 6.28318);
        vec3 col = img * scan * uBright;
        col *= 0.985 + 0.015 * sin(uTime * 40.0);               // sehr leichtes Flimmern
        col *= 1.0 - 0.6 * pow(length(c) * 1.3, 2.5);            // Vignette

        float n = hash(floor(uv * uRes) + floor(uTime * 24.0));
        col = mix(col, vec3(n * 0.9), uNoise);

        float open = 1.0 - smoothstep(uOn * 0.5 - 0.01, uOn * 0.5, abs(c.y));
        vec3 color = mix(vec3(0.006, 0.009, 0.01), col, open);

        float line = (1.0 - smoothstep(0.0, 0.012, abs(c.y)))
            * (1.0 - smoothstep(uLine * 0.5 - 0.02, uLine * 0.5, abs(c.x)))
            * (1.0 - uOn);
        color += vec3(0.85, 0.9, 1.0) * line * 3.0;

        float refl = 1.0 - smoothstep(0.0, 0.6, length((vUv - vec2(0.3, 0.8)) * vec2(1.0, 1.5)));
        color += vec3(0.022, 0.022, 0.028) * refl;               // Spiegelung im Glas

        gl_FragColor = vec4(color * mask, 1.0);
        #include <colorspace_fragment>
    }
`;

/* ---------- Fernseher ---------- */

function buildTV(screenTexture) {
    const tv = new THREE.Group();
    tv.position.set(0, TV_Y, 0);

    const wood = woodTexture({ base: '#5e3319', dark: '#2a1207', light: '#a8693c', seed: 7, worn: 0.85 },
        1 / TV.w, 1 / TV.h);
    wood.offset.set(0.5, 0.5);
    const woodMat = new THREE.MeshPhysicalMaterial({
        map: wood, roughness: 0.6, clearcoat: 0.2, clearcoatRoughness: 0.5
    });
    const cabinet = new THREE.Mesh(roundedBox(TV.w, TV.h, TV.d, 0.13, 0.035), woodMat);
    cabinet.castShadow = true;
    cabinet.receiveShadow = true;
    tv.add(cabinet);

    // Metallrahmen um den Bildschirm
    const frameShape = roundedRect(new THREE.Shape(), 1.12, 0.9, 0.1);
    frameShape.holes.push(roundedRect(new THREE.Path(), 0.97, 0.74, 0.11));
    const bezel = new THREE.Mesh(
        new THREE.ExtrudeGeometry(frameShape, {
            depth: 0.025, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 3, curveSegments: 12
        }),
        // gebürstetes, silber-beiges Metall
        new THREE.MeshStandardMaterial({ color: '#b2ada2', metalness: 0.55, roughness: 0.45 })
    );
    bezel.position.set(SCREEN.x, SCREEN.y, FRONT);
    bezel.castShadow = true;
    tv.add(bezel);

    const recess = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.75), new THREE.MeshBasicMaterial({ color: '#050405' }));
    recess.position.set(SCREEN.x, SCREEN.y, FRONT + 0.002);
    tv.add(recess);

    // Gewölbter Bildschirm
    const screenGeometry = new THREE.PlaneGeometry(SCREEN.w, SCREEN.h, 24, 18);
    const pos = screenGeometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const nx = (2 * pos.getX(i)) / SCREEN.w;
        const ny = (2 * pos.getY(i)) / SCREEN.h;
        pos.setZ(i, SCREEN.bulge * (1 - nx * nx) * (1 - ny * ny));
    }
    screenGeometry.computeVertexNormals();
    const uniforms = {
        uMap: { value: screenTexture },
        uOn: { value: 0 },
        uLine: { value: 0 },
        uNoise: { value: 0 },
        uTime: { value: 0 },
        uBright: { value: 1.3 },
        uRes: { value: new THREE.Vector2(Math.round(SCANLINES * TV_ASPECT), SCANLINES) }
    };
    const screen = new THREE.Mesh(screenGeometry, new THREE.ShaderMaterial({
        uniforms, vertexShader: screenVertex, fragmentShader: screenFragment
    }));
    screen.position.set(SCREEN.x, SCREEN.y, FRONT + 0.006);
    tv.add(screen);

    // Bedienfeld
    const panel = new THREE.Mesh(roundedBox(0.27, 0.88, 0.03, 0.035, 0.008),
        new THREE.MeshStandardMaterial({ color: '#1b1815', metalness: 0.3, roughness: 0.6 }));
    panel.position.set(PANEL_X, 0, FRONT);
    tv.add(panel);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.255, 0.865),
        new THREE.MeshStandardMaterial({ map: panelTexture(), metalness: 0.35, roughness: 0.55 }));
    face.position.set(PANEL_X, 0, FRONT + 0.016);
    tv.add(face);

    const metal = new THREE.MeshStandardMaterial({ color: '#b3ada3', metalness: 0.9, roughness: 0.3 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: '#2a2622', metalness: 0.6, roughness: 0.5 });

    function knob(y, radius, depth, angle) {
        const group = new THREE.Group();
        group.position.set(PANEL_X, y, FRONT + 0.016);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.25, radius * 1.25, 0.01, 40), darkMetal);
        base.rotation.x = Math.PI / 2;
        base.position.z = 0.005;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.05, depth, 40), metal);
        body.rotation.x = Math.PI / 2;
        body.position.z = depth / 2 + 0.008;
        body.castShadow = true;
        const ridge = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.2, radius * 1.7, 0.016), darkMetal);
        ridge.position.z = depth + 0.01;
        const turn = new THREE.Group();
        turn.add(body, ridge);
        turn.rotation.z = angle;
        group.add(base, turn);
        tv.add(group);
        return turn;
    }
    const bigKnob = knob(0.25, 0.07, 0.055, 0);
    knob(0.03, 0.047, 0.04, 0.7);

    const led = new THREE.Mesh(new THREE.SphereGeometry(0.013, 16, 12),
        new THREE.MeshStandardMaterial({ color: '#2a0f0c', emissive: '#ff4030', emissiveIntensity: 0.6 }));
    led.position.set(PANEL_X, -0.375, FRONT + 0.02);
    tv.add(led);

    // Beine, leicht gespreizt
    const legMat = new THREE.MeshStandardMaterial({ color: '#4a2512', map: wood, roughness: 0.6 });
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(function (side) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.017, TV.legH + 0.04, 10), legMat);
        leg.position.set(side[0] * 0.6, -TV.h / 2 - TV.legH / 2 + 0.01, side[1] * 0.22);
        leg.rotation.z = side[0] * 0.2;
        leg.rotation.x = side[1] * 0.15;
        leg.castShadow = true;
        tv.add(leg);
    });

    return { tv, screen, uniforms, bigKnob, led };
}

/* ---------- Propellerflugzeug (Low-Poly) ---------- */

export function buildPlane() {
    const white = new THREE.MeshStandardMaterial({ color: '#f2eee6', roughness: 0.45, flatShading: true });
    const red = new THREE.MeshStandardMaterial({ color: '#d23a3a', roughness: 0.5, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: '#211d2b', roughness: 0.7, flatShading: true });
    const glass = new THREE.MeshStandardMaterial({ color: '#3f5f96', roughness: 0.15, metalness: 0.4, flatShading: true });

    const body = new THREE.Group(); // Nase zeigt nach +x
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.035, 0.62, 8), white);
    fuselage.rotation.z = -Math.PI / 2;
    fuselage.position.x = 0.02;
    body.add(fuselage);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.13), white);
    cabin.position.set(0.1, 0.06, 0);
    const windows = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.045, 0.136), glass);
    windows.position.set(0.09, 0.065, 0);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.12), glass);
    windshield.position.set(0.21, 0.06, 0);
    windshield.rotation.z = 0.6;
    body.add(cabin, windows, windshield);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.016, 0.98), white);
    wing.position.set(0.08, 0.11, 0);
    body.add(wing);
    [-1, 1].forEach(function (s) {
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.152, 0.018, 0.09), red);
        tip.position.set(0.08, 0.11, s * 0.45);
        body.add(tip);
        body.add(beam([0.1, 0.105, s * 0.24], [0.06, -0.03, s * 0.05], 0.012, dark));
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.022, 10), dark);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(0.02, -0.12, s * 0.12);
        body.add(wheel);
        body.add(beam([0.04, -0.04, s * 0.04], [0.02, -0.11, s * 0.12], 0.012, dark));
        const stabTip = new THREE.Mesh(new THREE.BoxGeometry(0.087, 0.014, 0.05), red);
        stabTip.position.set(-0.27, 0.02, s * 0.15);
        body.add(stabTip);
    });

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.018, 0.13), red);
    stripe.position.set(0, -0.01, 0);
    body.add(stripe);

    const finShape = new THREE.Shape();
    finShape.moveTo(0.02, 0);
    finShape.lineTo(-0.14, 0);
    finShape.lineTo(-0.16, 0.17);
    finShape.lineTo(-0.1, 0.17);
    finShape.lineTo(0.02, 0);
    const finGeometry = new THREE.ExtrudeGeometry(finShape, { depth: 0.012, bevelEnabled: false });
    finGeometry.translate(0, 0, -0.006);
    const fin = new THREE.Mesh(finGeometry, red);
    fin.position.set(-0.17, 0.02, 0);
    body.add(fin);

    const stabilizer = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.012, 0.34), white);
    stabilizer.position.set(-0.27, 0.02, 0);
    body.add(stabilizer);

    const noseWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.02, 10), dark);
    noseWheel.rotation.x = Math.PI / 2;
    noseWheel.position.set(0.27, -0.115, 0);
    body.add(noseWheel, beam([0.29, -0.04, 0], [0.27, -0.1, 0], 0.012, dark));

    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.07, 8), red);
    spinner.rotation.z = -Math.PI / 2;
    spinner.position.set(0.37, 0, 0);
    body.add(spinner);

    const prop = new THREE.Group();
    prop.position.set(0.39, 0, 0);
    prop.add(new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.34, 0.03), dark));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.17, 20),
        new THREE.MeshBasicMaterial({ color: '#dddddd', transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
    disc.rotation.y = Math.PI / 2;
    prop.add(disc);
    body.add(prop);

    // Äussere Gruppe: Nase zeigt nach +z, damit lookAt() die Flugrichtung setzen kann
    body.rotation.y = -Math.PI / 2;
    const plane = new THREE.Group();
    plane.add(body);
    plane.visible = false;
    return { plane, prop };
}

/* ---------- Raum ---------- */

function buildRoom(scene) {
    const tableTexture = woodTexture({ base: '#2e1c12', dark: '#140a05', light: '#5a3a22', seed: 21, worn: 0.25 }, 3, 1.2);
    const table = new THREE.Mesh(new THREE.BoxGeometry(8, 0.1, 3.4),
        new THREE.MeshPhysicalMaterial({ map: tableTexture, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
    table.position.set(0, -0.05, 0.3);
    table.receiveShadow = true;
    scene.add(table);

    const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 8),
        new THREE.MeshStandardMaterial({ color: '#2e1d24', roughness: 0.95 }));
    wall.position.set(0, 2.5, -2.6);
    wall.receiveShadow = true;
    scene.add(wall);

    // zwei Bilderrahmen im Halbdunkel
    const frameMat = new THREE.MeshStandardMaterial({ color: '#3a2617', roughness: 0.7 });
    const innerMat = new THREE.MeshStandardMaterial({ color: '#2a1d26', roughness: 0.9 });
    [[-2.5, 1.9, 1.1, 0.8], [2.7, 1.7, 0.8, 1.0]].forEach(function (f) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(f[2], f[3], 0.05), frameMat);
        frame.position.set(f[0], f[1], -2.56);
        const inner = new THREE.Mesh(new THREE.PlaneGeometry(f[2] - 0.12, f[3] - 0.12), innerMat);
        inner.position.set(f[0], f[1], -2.53);
        scene.add(frame, inner);
    });
}

function buildDust(scene, texture) {
    const count = 140;
    const positions = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        positions[i * 3] = -2.2 + Math.random() * 3.6;
        positions[i * 3 + 1] = 0.1 + Math.random() * 2.7;
        positions[i * 3 + 2] = -1.2 + Math.random() * 3.4;
        speeds[i] = 0.02 + Math.random() * 0.05;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
        size: 0.018, map: texture, color: '#ffd2a8', transparent: true, opacity: 0.55,
        depthWrite: false, blending: THREE.AdditiveBlending
    }));
    scene.add(points);
    return function update(t, dt) {
        const p = geometry.attributes.position;
        for (let i = 0; i < count; i++) {
            let y = p.getY(i) + speeds[i] * dt;
            if (y > 2.8) {
                y = 0.1;
            }
            p.setY(i, y);
            p.setX(i, p.getX(i) + Math.sin(t * 0.4 + i) * 0.0006);
        }
        p.needsUpdate = true;
    };
}

/* ---------- Szene zusammensetzen ---------- */

export function createScene(canvas) {
    // Wirft einen Fehler, wenn WebGL nicht verfügbar ist → main.js zeigt dann das Standbild
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c0b12');
    scene.fog = new THREE.Fog('#0c0b12', 6, 13);
    scene.environment = makeEnvironment(renderer);
    scene.environmentIntensity = 0.55;

    const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);

    // Licht: warmes Spotlicht von links oben, kühles Gegenlicht, Lampenschein, Bildschirmlicht
    scene.add(new THREE.HemisphereLight('#6a5a8c', '#1a0f0c', 0.7));
    // warmer Schein auf der Wand hinter dem Fernseher
    const backGlow = new THREE.PointLight('#ff8a4a', 5, 5, 2);
    backGlow.position.set(0.5, 1.3, -1.7);
    scene.add(backGlow);
    const key = new THREE.SpotLight('#ffb27a', LEVELS.key, 14, 0.5, 0.85, 2);
    key.position.set(-2.4, 3.1, 2.6);
    key.target.position.set(0, 0.6, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    scene.add(key, key.target);
    const rim = new THREE.DirectionalLight('#8c78e0', 1.1);
    rim.position.set(2.8, 2.4, -2.6);
    scene.add(rim);
    const lamp = new THREE.PointLight('#ff9a52', 4, 6, 2);
    lamp.position.set(-2.3, 1.0, 1.0);
    scene.add(lamp);

    buildRoom(scene);

    // Low-Poly-Welt im Fernseher: eigene Szene, wird in ein Render-Target gezeichnet
    const world = createTvWorld({ buildPlane });
    const screenTarget = new THREE.WebGLRenderTarget(RT_W, RT_H, { samples: 4 });
    screenTarget.texture.colorSpace = THREE.SRGBColorSpace; // sRGB-Speicher: keine Farbstufen in dunklen Verläufen

    const { tv, screen, uniforms, bigKnob, led } = buildTV(screenTarget.texture);
    scene.add(tv);
    tv.updateMatrixWorld(true);

    const screenCenter = screen.localToWorld(new THREE.Vector3(0, 0, SCREEN.bulge));

    const screenLight = new THREE.PointLight('#c08ce8', 0, 5, 2);
    screenLight.position.copy(screenCenter).add(new THREE.Vector3(0, 0, 0.6));
    scene.add(screenLight);

    const glow = glowTexture();
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.35), new THREE.MeshBasicMaterial({
        map: glow, color: '#9d6fe0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    halo.position.copy(screenCenter).add(new THREE.Vector3(0, 0, 0.08));
    scene.add(halo);

    const updateDust = buildDust(scene, glow);
    const { plane, prop } = buildPlane();
    scene.add(plane);

    // Eckpunkte des Fernsehers (für die unsichtbare Klickfläche im HTML)
    const tvCorners = [];
    [-1, 1].forEach(function (sx) {
        [-1, 1].forEach(function (sy) {
            [-1, 1].forEach(function (sz) {
                const y = sy > 0 ? TV.h / 2 : -TV.h / 2 - TV.legH;
                tvCorners.push(tv.localToWorld(new THREE.Vector3(sx * TV.w / 2, y, sz * TV.d / 2)));
            });
        });
    });

    /* Kamera */
    const target = new THREE.Vector3(0, TV_Y + 0.02, 0);
    let baseDistance = 4;
    let portrait = false;

    function resize() {
        const w = canvas.clientWidth || window.innerWidth;
        const h = canvas.clientHeight || window.innerHeight;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); // auch nach Wechsel auf einen anderen Monitor
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        const tan = Math.tan((camera.fov * Math.PI) / 360);
        portrait = camera.aspect < 0.9;
        // Hochformat: mehr Rand, damit das Bedienfeld nicht abgeschnitten wird
        const fitWidth = portrait ? 1.5 : 1.35;
        baseDistance = Math.max((TV.h * 2 + 0.2) / (2 * tan), (TV.w * fitWidth) / (2 * tan * camera.aspect));
        scene.fog.near = baseDistance + 1.5;
        scene.fog.far = baseDistance + 9;
    }

    const camPos = new THREE.Vector3();
    const camLook = new THREE.Vector3();
    const dir = new THREE.Vector3();

    function updateCamera(rig, t, animate) {
        const d = baseDistance * (1 - (portrait ? 0.05 : 0.22) * rig.dolly);
        dir.set(0.32 - 0.2 * rig.dolly + rig.px * 0.14, 0.3 - 0.12 * rig.dolly + rig.py * 0.07, 1).normalize();
        camPos.copy(target).addScaledVector(dir, d);
        if (animate) {
            camPos.x += Math.sin(t * 0.35) * 0.03;
            camPos.y += Math.sin(t * 0.5) * 0.015;
        }
        camLook.copy(target).lerp(screenCenter, Math.min(1, rig.dolly * (portrait ? 0.1 : 0.4)));
        // Beim Abflug schaut die Kamera dem Flugzeug ein Stück nach
        if (rig.follow > 0 && flight.active) {
            camLook.lerp(plane.position, rig.follow * 0.1);
        }
        camera.position.copy(camPos);
        camera.lookAt(camLook);
    }

    /* Abflug: Das Flugzeug kommt aus dem Bildschirm und fliegt in einer weiten Kurve davon */
    const FLIGHT_SCALE = 0.36; // Grösse des Flugzeugs im Raum (Spannweite ca. 0,35 m)
    const flight = { t: 0, curve: null, active: false, startScale: 0.4 };
    const tangent = new THREE.Vector3();
    const ahead = new THREE.Vector3();

    function launchPlane(start, startScale) {
        flight.curve = new THREE.CatmullRomCurve3([
            start.clone().add(new THREE.Vector3(0, 0, 0.03)),
            start.clone().add(new THREE.Vector3(0.08, 0.04, 0.35)),   // aus dem Glas heraus
            new THREE.Vector3(0.6, TV_Y + 0.35, 0.65),                // Kurve nach rechts vor dem Fernseher
            new THREE.Vector3(1.05, TV_Y + 0.5, -0.7),                // dreht am Fernseher vorbei nach hinten
            new THREE.Vector3(-0.4, TV_Y + 0.95, -6)                  // fliegt über dem Fernseher klein ins Dunkel
        ], false, 'centripetal');
        flight.t = 0;
        flight.startScale = Math.min(startScale, FLIGHT_SCALE * 0.8);
        flight.active = true;
        plane.visible = true;
    }

    function updateFlight(dt) {
        if (!flight.active) {
            return;
        }
        const t = Math.min(flight.t, 1);
        flight.curve.getPointAt(t, plane.position);
        flight.curve.getTangentAt(t, tangent);
        plane.lookAt(ahead.copy(plane.position).add(tangent));
        plane.rotateZ(-Math.sin(Math.min(t * 1.6, 1) * Math.PI) * 0.7);   // weich in die Kurve legen und wieder aufrichten
        plane.scale.setScalar(flight.startScale + Math.min(t * 3, 1) * (FLIGHT_SCALE - flight.startScale));
        prop.rotation.x += dt * 45;
    }

    let ledOn = false;
    function setLed(on) {
        ledOn = on;
        led.material.color.set(on ? '#0d3a18' : '#2a0f0c');
        led.material.emissive.set(on ? '#36ff6a' : '#ff4030');
        led.material.emissiveIntensity = on ? 3 : 0.6;
    }

    let screenOn = false;

    function update(t, dt, rig, animate) {
        uniforms.uTime.value = t;
        if (screenOn) {
            world.update(t, dt, { animate, hover: rig.hover });
        }
        if (!ledOn) {
            led.material.emissiveIntensity = animate ? 0.5 + 0.35 * Math.sin(t * 2.2) : 0.6;
        }
        if (animate) {
            updateDust(t, dt);
        }
        updateFlight(dt);
        updateCamera(rig, t, animate);
    }

    /* Umrechnung 3D → Bildschirmkoordinaten (CSS-Pixel) für die HTML-Klickflächen */
    const tmp = new THREE.Vector3();
    function projectCss(v) {
        tmp.copy(v).project(camera);
        return {
            x: ((tmp.x + 1) / 2) * canvas.clientWidth,
            y: ((1 - tmp.y) / 2) * canvas.clientHeight
        };
    }

    function tvRectCss() {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        tvCorners.forEach(function (corner) {
            const p = projectCss(corner);
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
        });
        return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }

    // Punkt auf dem Fernsehbild (u, v von 0 bis 1, v = 0 oben) → Punkt im Raum
    function screenPointWorld(u, v, out = new THREE.Vector3()) {
        const x = (u - 0.5) * SCREEN.w;
        const y = (0.5 - v) * SCREEN.h;
        const nx = (2 * x) / SCREEN.w;
        const ny = (2 * y) / SCREEN.h;
        out.set(x, y, SCREEN.bulge * Math.max(0, 1 - nx * nx) * Math.max(0, 1 - ny * ny));
        return screen.localToWorld(out);
    }

    // Wo liegt das Flugzeug der Fernsehwelt auf dem Bild? → u, v und Breite (Anteil der Bildbreite)
    const wingTip = new THREE.Vector3();
    const planePos = new THREE.Vector3();
    const onGlass = new THREE.Vector3();
    function planeOnScreen() {
        world.plane.updateMatrixWorld(true);
        planePos.setFromMatrixPosition(world.plane.matrixWorld);
        tmp.copy(planePos).project(world.camera);
        const u = (tmp.x + 1) / 2;
        const v = (1 - tmp.y) / 2;
        // halbe Spannweite neben dem Flugzeug, in Kamerarichtung gesehen
        wingTip.set(0.5 * world.plane.scale.x, 0, 0).applyQuaternion(world.camera.quaternion)
            .add(planePos).project(world.camera);
        const width = Math.abs(wingTip.x - tmp.x) / 2; // NDC (−1…1) → Anteil der Bildbreite (0…1)
        return { u, v, width };
    }

    function planeHotspotCss() {
        const p = planeOnScreen();
        const center = projectCss(screenPointWorld(p.u, p.v, onGlass));
        const edge = projectCss(screenPointWorld(p.u + p.width, p.v, onGlass));
        return { x: center.x, y: center.y, halfWidth: Math.abs(edge.x - center.x) };
    }

    // Grösse des Flugzeugs auf dem Glas in Raum-Einheiten (für einen nahtlosen Wechsel ins 3D)
    function planeHandoff() {
        const p = planeOnScreen();
        const start = screenPointWorld(p.u, p.v);
        const span = p.width * SCREEN.w; // halbe Spannweite auf dem Glas
        return { start, scale: span / 0.49 }; // halbe Spannweite des Modells = 0.49
    }

    function setScreenOn(on) {
        screenOn = on;
    }

    return {
        renderer,
        uniforms,
        world,
        screenLight,
        halo,
        keyLight: key,
        bigKnob,
        flight,
        setLed,
        setScreenOn,
        launchPlane,
        planeHandoff,
        planeHotspotCss,
        tvRectCss,
        resize,
        update,
        render: function () {
            if (screenOn) {
                renderer.setRenderTarget(screenTarget);
                renderer.render(world.scene, world.camera);
                renderer.setRenderTarget(null);
            }
            renderer.render(scene, camera);
        }
    };
}
