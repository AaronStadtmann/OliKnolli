/*
 * Einstiegssequenz für index.html
 *   1. Fernseher anklicken (oder Enter/Leertaste) → der Bildschirm erwacht, eine Low-Poly-Berglandschaft erscheint
 *   2. Das Flugzeug fliegt in der Landschaft ins Bild
 *   3. Flugzeug anklicken → es fliegt aus dem Fernseher und davon, der Raum wird dunkel → hauptseite.html blendet ein
 *
 * Aufteilung:
 *   - scene.js     Three.js: Raum, Fernseher, Licht, Abflug des 3D-Flugzeugs
 *   - tv-world.js  Low-Poly-Welt, die auf dem Fernseher läuft
 *   - textures.js  Holz, Bedienfeld, Schein (prozedural gezeichnet)
 *   - main.js      Ablauf (GSAP), Klickflächen, Tastatur, Fallbacks
 *
 * Wird mit esbuild zu intro/intro.bundle.js gebündelt (klassisches Skript, läuft auch per Doppelklick unter file://).
 *
 * Barrierefreiheit: Fernseher und Flugzeug sind echte HTML-Elemente (button, a), die über der
 * 3D-Grafik liegen. Ohne WebGL, ohne JavaScript oder bei Ladefehlern erscheint ein Standbild mit Link.
 */
import { gsap } from 'gsap';
import { createScene, LEVELS } from './scene.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = window.matchMedia('(pointer: fine)').matches;
const animate = !reduceMotion;

const root = document.documentElement;
const stage = document.getElementById('intro-stage');
const canvas = document.getElementById('intro-canvas');
const loader = document.getElementById('intro-loader');
const power = document.getElementById('tv-power');
const planeLink = document.getElementById('plane-link');
const hint = document.getElementById('intro-hint');
const status = document.getElementById('intro-status');
const fade = document.getElementById('intro-fade');

// Ziel nach dem Abflug: Das Dashboard blendet langsam ein, wenn es "von=intro" sieht
const DASHBOARD_FROM_INTRO = planeLink.getAttribute('href') + '?von=intro';

// Werte, die GSAP animiert und die Kamera in scene.js liest
const rig = { dolly: 0, follow: 0, px: 0, py: 0, tx: 0, ty: 0, hover: false };

let api = null;
let world = null;
let state = 'loading'; // loading → off → powering → ready → departing
let navigated = false;
let introTimeline = null;

function setHint(mode) {
    hint.dataset.mode = mode;
}

function announce(text) {
    status.textContent = text;
}

function goToDashboard() {
    if (navigated) {
        return;
    }
    navigated = true;
    window.location.href = DASHBOARD_FROM_INTRO;
}

/* ---------- Fallback: Standbild mit Link ---------- */

function showFallback(reason) {
    console.warn('3D-Szene nicht verfügbar, Standbild wird gezeigt:', reason);
    if (api) {
        api.renderer.setAnimationLoop(null);
    }
    state = 'fallback';
    root.classList.add('mode-fallback');
    root.classList.remove('scene-ready', 'plane-visible');
    loader.hidden = true;
    power.hidden = true;
    planeLink.removeAttribute('style');
    setHint('fallback');
}

/* ---------- Klickflächen über der 3D-Grafik ---------- */

// Setzt Position und Grösse nur, wenn sie sich (gerundet) geändert haben – spart Style-Berechnungen pro Frame
function place(element, x, y, w, h) {
    const key = Math.round(x) + ',' + Math.round(y) + ',' + Math.round(w) + ',' + Math.round(h);
    if (element.dataset.box === key) {
        return;
    }
    element.dataset.box = key;
    element.style.left = Math.round(x) + 'px';
    element.style.top = Math.round(y) + 'px';
    element.style.width = Math.round(w) + 'px';
    element.style.height = Math.round(h) + 'px';
}

function updateHotspots() {
    if (state === 'off') {
        const r = api.tvRectCss();
        place(power, r.x, r.y, r.w, r.h);
    }
    if (world.plane.visible && state !== 'departing') {
        const p = api.planeHotspotCss();
        const w = Math.max(56, p.halfWidth * 2 + 16);
        const h = Math.max(48, w * 0.55);
        place(planeLink, p.x - w / 2, p.y - h / 2, w, h);
    }
}

function setPlaneVisible(visible) {
    world.plane.visible = visible;
    root.classList.toggle('plane-visible', visible);
}

/* ---------- 1. Einschalten ---------- */

// Fokus nur übernehmen, wenn er sonst verloren wäre (der Einschalt-Button ist inzwischen versteckt)
function focusPlane() {
    const active = document.activeElement;
    const lost = !active || active === document.body || active === power;
    if ((state === 'powering' || state === 'ready') && lost) {
        planeLink.focus({ preventScroll: true });
    }
}

function announcePlane() {
    announce('Fernseher eingeschaltet. Eine Berglandschaft erscheint. Flugzeug bereit: aktivieren, um zum Dashboard zu fliegen.');
}

function powerOn() {
    if (state !== 'off') {
        return;
    }
    state = 'powering';
    power.hidden = true;
    setHint('powering'); // kein Text, bis das Flugzeug bereit ist
    api.setScreenOn(true);

    if (!animate) {
        announcePlane();
        api.uniforms.uOn.value = 1;
        api.screenLight.intensity = LEVELS.screenLight;
        api.halo.material.opacity = LEVELS.halo;
        api.setLed(true);
        world.setFlightT(1);
        setPlaneVisible(true);
        focusPlane();
        ready();
        return;
    }

    const entry = { t: 0 };
    introTimeline = gsap.timeline({ onComplete: ready })
        // Knopf drehen, LED geht auf Grün
        .to(api.bigKnob.rotation, { z: '-=0.7', duration: 0.35, ease: 'back.out(2.5)' }, 0)
        // Hover-Aufhellung zurücknehmen (pointerleave greift nach dem Einschalten nicht mehr)
        .to(api.keyLight, { intensity: LEVELS.key, duration: 0.8, ease: 'sine.inOut' }, 0)
        .add(function () { api.setLed(true); }, 0.08)
        // Lichtlinie, dann öffnet sich das Bild mit kurzem Rauschen
        .to(api.uniforms.uLine, { value: 1, duration: 0.22, ease: 'power2.out' }, 0.1)
        .to(api.uniforms.uOn, { value: 1, duration: 0.6, ease: 'expo.out' }, 0.34)
        .fromTo(api.uniforms.uNoise, { value: 0.6 }, { value: 0, duration: 0.8, ease: 'power1.in' }, 0.34)
        // Bildschirm leuchtet in den Raum, Kamera fährt heran
        .to(api.screenLight, { intensity: LEVELS.screenLight, duration: 1.2, ease: 'sine.inOut' }, 0.35)
        .to(api.halo.material, { opacity: LEVELS.halo, duration: 1.2, ease: 'sine.inOut' }, 0.35)
        .to(rig, { dolly: 1, duration: 2.2, ease: 'power2.inOut' }, 0.2)
        // Flugzeug fliegt in einer Kurve in die Landschaft
        .add(function () {
            world.setFlightT(0);
            setPlaneVisible(true);
        }, 0.9)
        .add(function () {
            focusPlane();
            announcePlane();
        }, 1.0)
        .to(entry, {
            t: 1,
            duration: 2.4,
            ease: 'power2.out',
            onUpdate: function () { world.setFlightT(entry.t); }
        }, 0.9);
}

/* ---------- 2. Bereit ---------- */

function ready() {
    if (state !== 'powering') {
        return;
    }
    state = 'ready';
    rig.hover = true;
    setHint('on');
}

/* ---------- 3. Abflug ---------- */

function depart(event) {
    if (state === 'fallback' || !api || !animate) {
        return; // normaler Link
    }
    event.preventDefault();
    if (state === 'departing') {
        return;
    }
    // Klick schon während des Einschaltens: restliche Einschalt-Animation zügig abschliessen
    if (introTimeline && introTimeline.isActive()) {
        introTimeline.kill();
        gsap.to(api.uniforms.uOn, { value: 1, duration: 0.2 });
        gsap.to(api.uniforms.uNoise, { value: 0, duration: 0.2 });
        gsap.to(api.screenLight, { intensity: LEVELS.screenLight, duration: 0.3 });
        gsap.to(api.halo.material, { opacity: LEVELS.halo, duration: 0.3 });
    }
    state = 'departing';
    rig.hover = false;
    planeLink.classList.add('is-departing');
    announce('Abflug zum Dashboard.');
    gsap.killTweensOf(rig, 'dolly');

    // Sicherheitsnetz, falls Animationen im Hintergrund-Tab pausieren
    window.setTimeout(goToDashboard, 4000);

    // Das Flugzeug im Fernseher zieht kurz auf die Kamera zu ...
    const plane = world.plane;
    gsap.timeline({ onComplete: goToDashboard })
        .to(hint, { autoAlpha: 0, duration: 0.3 }, 0)
        .to(plane.scale, { x: plane.scale.x * 1.4, y: plane.scale.y * 1.4, z: plane.scale.z * 1.4, duration: 0.35, ease: 'power2.in' }, 0)
        // ... und wechselt nahtlos ins echte 3D vor dem Fernseher
        .add(function () {
            const handoff = api.planeHandoff();
            api.launchPlane(handoff.start, handoff.scale);
            setPlaneVisible(false);
        }, 0.35)
        // fliegt aus dem Glas, legt sich in die Kurve und verschwindet in der Ferne
        .to(api.flight, { t: 1, duration: 2.0, ease: 'power1.inOut' }, 0.35)
        .to(rig, { follow: 1, duration: 1.4, ease: 'sine.inOut' }, 0.4)
        // Raum wird ruhig dunkel, danach blendet das Dashboard ein
        .to(api.keyLight, { intensity: LEVELS.key * 0.5, duration: 1.4, ease: 'sine.inOut' }, 0.6)
        .to(fade, { autoAlpha: 1, duration: 0.7, ease: 'sine.inOut' }, 1.75);
}

/* ---------- Start ---------- */

function sceneReady() {
    // Das Zeitlimit in index.html hat schon auf das Standbild umgeschaltet
    if (root.classList.contains('mode-fallback')) {
        showFallback('Zeitlimit beim Laden überschritten');
        return;
    }
    state = 'off';
    root.classList.add('scene-ready');
    loader.hidden = true;
    power.hidden = false;
    setHint('off');
    if (window.performance && performance.mark) {
        performance.mark('intro-scene-ready');
    }
}

function boot() {
    if (root.classList.contains('mode-fallback')) {
        showFallback('Zeitlimit beim Laden überschritten');
        return;
    }
    try {
        api = createScene(canvas);
        world = api.world;
    } catch (error) {
        showFallback(error);
        return;
    }

    canvas.addEventListener('webglcontextlost', function (event) {
        event.preventDefault();
        showFallback('WebGL-Kontext verloren');
    });

    api.resize();
    window.addEventListener('resize', api.resize);

    let first = true;
    let last = performance.now();
    api.renderer.setAnimationLoop(function (now) {
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        const t = now / 1000;

        rig.px += (rig.tx - rig.px) * 0.04;
        rig.py += (rig.ty - rig.py) * 0.04;

        api.update(t, dt, rig, animate);
        api.render();
        updateHotspots();

        if (first) {
            first = false;
            sceneReady();
        }
    });
}

/* ---------- Ereignisse ---------- */

power.addEventListener('click', powerOn);
planeLink.addEventListener('click', depart);

if (animate) {
    power.addEventListener('pointerenter', function () {
        if (api) {
            gsap.to(api.keyLight, { intensity: LEVELS.key * 1.2, duration: 0.4 });
        }
    });
    power.addEventListener('pointerleave', function () {
        if (api && state === 'off') {
            gsap.to(api.keyLight, { intensity: LEVELS.key, duration: 0.6 });
        }
    });
}

if (finePointer && animate) {
    stage.addEventListener('pointermove', function (event) {
        rig.tx = (event.clientX / window.innerWidth - 0.5) * 2;
        rig.ty = -(event.clientY / window.innerHeight - 0.5) * 2;
    });
}

// Zurück-Button: Seite aus dem Browser-Cache → sauber neu starten
window.addEventListener('pageshow', function (event) {
    if (event.persisted) {
        window.location.reload();
    }
});

// Nur für automatische Tests (index.html?debug): Zugriff auf GSAP, um Animationen anzuhalten
if (/[?&]debug\b/.test(window.location.search)) {
    window.introDebug = { gsap };
}

boot();
