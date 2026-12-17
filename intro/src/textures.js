/*
 * Selbst erzeugte Texturen (Canvas statt Bilddateien): keine Downloads, keine Lizenzfragen.
 */
import * as THREE from 'three';

function makeCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return { canvas, ctx: canvas.getContext('2d') };
}

// Einfacher Zufallsgenerator mit Startwert: gleiche Textur bei jedem Laden
function seeded(seed) {
    let s = seed;
    return function () {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
    };
}

function toTexture(canvas, repeatX = 1, repeatY = 1) {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
    texture.anisotropy = 4;
    return texture;
}

/* Abgenutztes Holz: Maserung, Äste, Kratzer und hell abgewetzte Kanten */
export function woodCanvas({ size = 512, base, dark, light, seed = 1, worn = 0.6 }) {
    const { canvas, ctx } = makeCanvas(size, size);
    const rand = seeded(seed);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 90; i++) {
        const y0 = rand() * size;
        const amp = 2 + rand() * 6;
        const freq = 0.004 + rand() * 0.01;
        const phase = rand() * 6.28;
        ctx.strokeStyle = rand() < 0.7 ? dark : light;
        ctx.globalAlpha = 0.06 + rand() * 0.18;
        ctx.lineWidth = 0.6 + rand() * 2.4;
        ctx.beginPath();
        for (let x = -10; x <= size + 10; x += 6) {
            const y = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.1 + phase * 2) * amp * 0.3;
            if (x === -10) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        ctx.stroke();
    }

    for (let k = 0; k < 2; k++) {
        const kx = rand() * size;
        const ky = rand() * size;
        ctx.strokeStyle = dark;
        ctx.lineWidth = 1.2;
        for (let r = 3; r < 26; r += 3) {
            ctx.globalAlpha = 0.12;
            ctx.beginPath();
            ctx.ellipse(kx, ky, r * 2.2, r * 0.7, 0, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    if (worn > 0) {
        for (let i = 0; i < Math.round(160 * worn); i++) {
            const x = rand() * size;
            const y = rand() * size;
            const len = 4 + rand() * 22;
            const angle = (rand() - 0.5) * 0.8;
            ctx.globalAlpha = 0.12 + rand() * 0.25;
            ctx.strokeStyle = light;
            ctx.lineWidth = 0.6 + rand() * 0.8;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
            ctx.stroke();
        }
        for (let i = 0; i < Math.round(60 * worn); i++) {
            ctx.globalAlpha = 0.08 + rand() * 0.15;
            ctx.fillStyle = dark;
            ctx.beginPath();
            ctx.arc(rand() * size, rand() * size, 1 + rand() * 5, 0, Math.PI * 2);
            ctx.fill();
        }
        // abgewetzte Kanten (die Textur liegt genau einmal auf der Front)
        const edge = size * 0.07;
        for (let i = 0; i < Math.round(260 * worn); i++) {
            const side = Math.floor(rand() * 4);
            const t = rand() * size;
            const d = Math.pow(rand(), 2) * edge;
            const x = side === 0 || side === 1 ? t : (side === 2 ? d : size - d);
            const y = side === 2 || side === 3 ? t : (side === 0 ? d : size - d);
            ctx.globalAlpha = 0.1 + rand() * 0.22;
            ctx.fillStyle = light;
            ctx.fillRect(x, y, 1 + rand() * 7, 1 + rand() * 3);
        }
    }
    ctx.globalAlpha = 1;
    return canvas;
}

export function woodTexture(options, repeatX = 1, repeatY = 1) {
    return toTexture(woodCanvas(options), repeatX, repeatY);
}

/*
 * Bedienfeld rechts: Zahlenskala um den grossen Knopf, Lautsprechergitter, LED-Fassung, Schrauben.
 * Masse: 256 × 868 px entsprechen 0.255 × 0.865 Welteinheiten (siehe scene.js).
 */
export function panelTexture() {
    const w = 256;
    const h = 868;
    const { canvas, ctx } = makeCanvas(w, h);
    const rand = seeded(42);

    ctx.fillStyle = '#1d1a17';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 5000; i++) {
        ctx.globalAlpha = 0.05;
        ctx.fillStyle = rand() < 0.5 ? '#000000' : '#8a7f70';
        ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 4, 1);
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = 'rgba(255, 240, 220, 0.12)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(10, 10, w - 20, h - 20, 16);
    ctx.stroke();

    // Skala um den grossen Knopf (Mitte bei y = 183)
    const cx = w / 2;
    const cy = 183;
    ctx.fillStyle = '#d8cfbd';
    ctx.strokeStyle = '#d8cfbd';
    ctx.font = '600 19px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 12; i++) {
        const angle = -Math.PI / 2 + (i / 12) * Math.PI * 2;
        ctx.globalAlpha = 0.85;
        ctx.fillText(String(i === 0 ? 12 : i), cx + Math.cos(angle) * 100, cy + Math.sin(angle) * 100);
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle + 0.26) * 84, cy + Math.sin(angle + 0.26) * 84);
        ctx.lineTo(cx + Math.cos(angle + 0.26) * 90, cy + Math.sin(angle + 0.26) * 90);
        ctx.stroke();
    }

    // Striche um den kleinen Knopf (Mitte bei y = 404)
    for (let i = 0; i < 9; i++) {
        const angle = Math.PI * 0.75 + (i / 8) * Math.PI * 1.5;
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * 60, 404 + Math.sin(angle) * 60);
        ctx.lineTo(cx + Math.cos(angle) * 68, 404 + Math.sin(angle) * 68);
        ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Lautsprechergitter
    ctx.fillStyle = '#0d0b0a';
    ctx.beginPath();
    ctx.roundRect(30, 606, w - 60, 156, 12);
    ctx.fill();
    for (let y = 618; y < 752; y += 13) {
        ctx.fillStyle = '#050404';
        ctx.beginPath();
        ctx.roundRect(42, y, w - 84, 6, 3);
        ctx.fill();
        ctx.fillStyle = 'rgba(120, 108, 94, 0.35)';
        ctx.fillRect(44, y + 7, w - 88, 1);
    }

    // LED-Fassung
    ctx.fillStyle = '#0b0a09';
    ctx.beginPath();
    ctx.arc(cx, 810, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(200, 190, 170, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Schrauben
    [[26, 26], [w - 26, 26], [26, h - 26], [w - 26, h - 26]].forEach(function (p) {
        ctx.fillStyle = '#6b655c';
        ctx.beginPath();
        ctx.arc(p[0], p[1], 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#2a2622';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p[0] - 4, p[1] - 2);
        ctx.lineTo(p[0] + 4, p[1] + 2);
        ctx.stroke();
    });

    return toTexture(canvas);
}

/* Weicher Lichtschein (für den Bildschirm-Glow und Staubteilchen) */
export function glowTexture(size = 256) {
    const { canvas, ctx } = makeCanvas(size, size);
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}
