import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import montserratBlack from './fonts/montserrat-black.typeface.json';

import { BRAND } from '../brand.js';
import { Tweens, Counter, ease, lerp } from './anim.js';
import { ScreenTexture, makeScreenMaterial } from './screens.js';
import { playerDisplay, teamStatus, infoContent } from './display.js';
import { Confetti } from './confetti.js';
import {
    paintCardFront, paintCardBack, paintBlank, paintQuestion, paintBanner,
    paintBank, paintInfo, paintScore, paintFinalBlank, paintFinalTile
} from './painters.js';

// Graphics presets. "auto" starts at high and steps down while the frame rate is low.
const QUALITY = {
    high: { dpr: 2, width: 3840, samples: 4 },
    medium: { dpr: 1.25, width: 2560, samples: 2 },
    low: { dpr: 1, width: 1920, samples: 0 }
};
const QUALITY_ORDER = ['high', 'medium', 'low'];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// 1 очко, 2 очка, 5 очков
const points = (n) => {
    const m10 = n % 10, m100 = n % 100;
    const word = m10 === 1 && m100 !== 11 ? 'очко' : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'очка' : 'очков');
    return `${n} ${word}`;
};
const fmtTime = (ms) => {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

// ---------------------------------------------------------------------------
// Layout (scene units). The set is a studio WALL: the bulb wall's front is the
// z = 0 plane, the camera looks straight at it. The oval and the two wings are
// ONE shape (their union) with one rim and one neon tube around it.
// ---------------------------------------------------------------------------
const L = {
    cam: { fov: 36, dist: 16.5, y: 0.6 },
    oval: { rx: 5.9, ry: 3.9, rim: 0.3 },
    wing: { xEnd: 8.68, h: 2.9, r: 0.55 },
    score: { x: 6.85, y: 0, w: 3.0, h: 2.25 },
    board: { w: 7.7, h: 4.45, y: -0.38, r: 0.3, bezel: 0.24, depth: 0.32 },
    card: { w: 3.45, h: 0.823, d: 0.12, colX: 1.78, pitch: 0.96, z: 0.2 },
    bank: { w: 2.3, h: 1.2, y: 3.55, z: 0.5 },      // in front of the neon ring (it used to cut through the screen)
    info: { w: 2.7, h: 0.5, y: 2.22 },             // round · multiplier / timer / steal; clear of the board bezel
    question: { w: 11.0, h: 1.2, y: 5.2, hiddenY: 9.6 },
    lamp: { size: 1.0, y: -3.15, x: [-1.35, 0, 1.35] },
    fixtures: { y: -4.5, z: 1.3, x: [-7.4, -4.6, -1.8, 1.8, 4.6, 7.4] },
    maxCards: 8,
    finalTile: { h: 0.68, d: 0.1, pitch: 0.78 },   // final round: 2 columns x 5 rows in the board
    finalSlots: 5
};

const TEAM_NAME_FALLBACK = { team1: 'Красные', team2: 'Синие' };
const TEAM_COLOR_FALLBACK = { team1: '#E8443A', team2: '#3D8BFF' };

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------
const HASH = /* glsl */`
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
`;

// Bulb wall: rows of glass bulbs joined by horizontal rails on a dark indigo
// panel. uFx: 0 idle, 1 correct (cyan ring + shimmer), 2 wrong (red chase),
// 3 award (warm marquee chase). uFxT: seconds since the effect started.
const BULB_SHADER = {
    uniforms: {
        uTime: { value: 0 },
        uOrigin: { value: new THREE.Vector2() },
        uFx: { value: 0 },
        uFxT: { value: 0 },
        uTeam: { value: new THREE.Color(1, 0.3, 0.2) },
        uLightDir: { value: new THREE.Vector3(-0.35, 0.6, 0.72).normalize() }
    },
    vertexShader: /* glsl */`
        varying vec2 vPos;
        varying vec3 vV;
        void main() {
            vPos = position.xy;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
        }`,
    fragmentShader: /* glsl */`
        uniform float uTime;
        uniform vec2 uOrigin;
        uniform float uFx;
        uniform float uFxT;
        uniform vec3 uTeam;
        uniform vec3 uLightDir;
        varying vec2 vPos;
        varying vec3 vV;
        ${HASH}
        void main() {
            const float P = 0.36;               // bulb pitch
            vec2 g = vPos / P;
            vec2 cell = floor(g);
            vec2 cuv = fract(g) - 0.5;
            float hsh = hash21(cell);

            // panel
            float grad = smoothstep(-4.5, 4.5, vPos.y);
            vec3 col = mix(vec3(0.006, 0.008, 0.030), vec3(0.014, 0.020, 0.062), grad);
            // faint vertical seams between panel modules
            float seam = 1.0 - smoothstep(0.0, 0.03, abs(fract(vPos.x / 1.44 + 0.5) - 0.5) - 0.47);
            col *= 0.70 + 0.30 * seam;

            // horizontal rail through each row of bulbs
            float aa = max(fwidth(g.x), fwidth(g.y)) * 0.56;
            float rail = 1.0 - smoothstep(0.082 - aa, 0.082 + aa, abs(cuv.y));
            float railHi = 1.0 - smoothstep(0.0, 0.025 + aa, abs(cuv.y - 0.04));
            float railLo = 1.0 - smoothstep(0.0, 0.03 + aa, abs(cuv.y + 0.045));
            vec3 railCol = vec3(0.018, 0.035, 0.094) + vec3(0.12, 0.23, 0.42) * railHi * 0.54 - vec3(0.03) * railLo;
            col = mix(col, railCol, rail);

            // ---- bulb colour / brightness (idle + effects)
            float wave = 0.5 + 0.5 * sin(uTime * 1.1 + cell.x * 0.33 + cell.y * 0.5 + hsh * 3.0);
            float twinkle = pow(0.5 + 0.5 * sin(uTime * (1.4 + hsh * 2.0) + hsh * 6.2831), 8.0);
            float bright = 0.31 + 0.30 * wave + 0.48 * twinkle;
            vec3 bulb = vec3(0.048, 0.32, 1.0);

            if (uFx > 0.5 && uFx < 1.5) {
                // correct: expanding cyan-white ring from the board, then a shimmer
                float env = 1.0 - smoothstep(1.4, 2.0, uFxT);
                float d = length((vPos - uOrigin) * vec2(1.0, 1.35));
                float offset = (d - uFxT * 8.5) * 0.55;
                float ring = exp(-offset * offset);
                float shimmer = 0.5 + 0.5 * sin(uTime * 9.0 + cell.x * 1.3 + cell.y * 0.8);
                bright += env * (ring * 1.3 + shimmer * 0.35);
                bulb = mix(bulb, vec3(0.35, 0.9, 1.0), env * clamp(ring * 0.8 + shimmer * 0.3, 0.0, 1.0));
            } else if (uFx > 1.5 && uFx < 2.5) {
                // wrong: everything red, a fast chase running along the rails
                float env = 1.0 - smoothstep(1.2, 1.8, uFxT);
                float chase = 0.5 + 0.5 * sin(cell.x * 0.9 - uFxT * 16.0 + cell.y * 0.4);
                float flash = exp(-uFxT * 5.0);
                bulb = mix(bulb, vec3(1.0, 0.07, 0.05), env);
                bright = mix(bright, 0.5 + 1.3 * chase + 1.5 * flash, env);
            } else if (uFx > 2.5 && uFx < 3.5) {
                // Warm white and amber travelling bulbs on the brass hits.
                float env = 1.0 - smoothstep(3.2, 4.0, uFxT);
                float chase = 0.5 + 0.5 * cos(abs(cell.x) * 0.58 + cell.y * 0.95 - uFxT * 9.);
                bulb = mix(bulb, mix(vec3(1., 0.38, 0.046), vec3(1., 0.87, 0.48), chase), env);
                bright = mix(bright, 0.72 + 1.7 * twinkle + 0.86 * chase, env);
            } else if (uFx > 3.5) {
                // team: the turn passes to a team, its colour sweeps out from the centre
                float env = 1.0 - smoothstep(1.0, 1.6, uFxT);
                float sweep = smoothstep(0.0, 1.2, uFxT * 9.0 - abs(vPos.x) - 0.3 * abs(vPos.y));
                sweep *= smoothstep(-1.5, 2., sign(uOrigin.x) * vPos.x);
                bulb = mix(bulb, uTeam, env * sweep);
                bright += env * sweep * (0.6 + 0.4 * sin(uTime * 7.0 + cell.y));
            }

            // ---- bulb as a shaded sphere with a hot core and a halo
            float r = length(cuv);
            const float R = 0.215;
            float inside = 1.0 - smoothstep(R - aa, R + aa, r);
            float z = sqrt(max(0.0, R * R - r * r));
            vec3 n = normalize(vec3(cuv, z + 0.02));
            float diff = clamp(dot(n, uLightDir), 0.0, 1.0);
            vec3 h = normalize(uLightDir + normalize(vV));
            float spec = pow(clamp(dot(n, h), 0.0, 1.0), 40.0);
            float core = exp(-r * r * 45.0);
            vec3 bulbCol = bulb * (0.35 + 0.65 * diff) * bright * 1.3 + vec3(1.0) * spec * 0.5 + vec3(0.7, 0.85, 1.0) * core * bright * 0.45;
            float halo = exp(-r * r * 10.0) * (1.0 - inside) * 0.4 * bright;
            col = mix(col, bulbCol, inside) + bulb * halo;

            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
        }`
};

// Fluted stage wings backlit by a pair of cyan spotlights in haze.
const BACKDROP_SHADER = {
    uniforms: {
        uTime: { value: 0 },
        uTint: { value: new THREE.Color(1, 0.1, 0.15) },
        uTintAmount: { value: 0 },
        uFx: { value: 0 },
        uFxT: { value: 0 },
        uTeam: { value: new THREE.Color(1, 1, 1) }
    },
    vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
    fragmentShader: /* glsl */`
        uniform float uTime;
        uniform vec3 uTint;
        uniform float uTintAmount;
        uniform float uFx;
        uniform float uFxT;
        uniform vec3 uTeam;
        varying vec2 vUv;
        float beam(float d, float width) {
            float q = d / width;
            return exp(-q * q);
        }
        void main() {
            vec2 p = (vUv - 0.5) * vec2(96., 48.);
            float x = abs(p.x);
            float down = 9.85 - p.y;
            float side = sign(p.x);
            // The dark sides of neighbouring fins face the central set.
            float u = (x + 0.045 * p.y) / 1.48;
            float facet = fract(u);
            float aa = max(fwidth(u), 0.001);
            float bevel = 1. - smoothstep(0., 0.018 + aa, abs(facet - 0.06));
            float relief = smoothstep(0.03, 0.11, facet) * (1. - facet);
            float vignette = 1. - smoothstep(14., 22., x);
            vec3 col = vec3(0.002, 0.006, 0.021);
            vec3 blue = vec3(0.018, 0.135, 0.54);
            float wash = 0.32 + 0.56 * beam(x - 11.6, 4.) + 0.29 * beam(p.y + 7., 2.);
            col += blue * (0.046 + 0.13 * relief + 0.18 * bevel) * wash;
            float drift = 0.035 * sin(0.38 * uTime + side * 0.4);
            float depth = 0.5 * (down + sqrt(down * down + 0.12));
            float ray = x - 14.15 + depth * (0.58 + drift);
            float cone = beam(ray, 0.24 + depth * 0.142) + 0.27 * beam(ray, 1. + depth * 0.24);
            float second = beam(x - 10.1 - depth * (0.43 + drift), 0.17 + depth * 0.089);
            float upper = exp(-0.15 * depth);
            float backlight = 0.31 * beam(x - 12.35 + (9. + p.y) * 0.38, 0.35 + max(0., 9. + p.y) * 0.12);
            backlight *= exp(-0.15 * max(0., 9. + p.y));

            vec3 accent = vec3(0.09, 0.48, 1.);
            if (uFx > 0.5 && uFx < 1.5) {
                accent += vec3(0.35, 1., 1.) * beam(length(p) - 13. * uFxT, 3.);
            } else if (uFx > 2.5 && uFx < 3.5) {
                float env = 1. - smoothstep(2.9, 4., uFxT);
                accent = mix(accent, vec3(1., 0.59, 0.15), env);
            } else if (uFx > 3.5) {
                accent = mix(accent, uTeam * 1.6, 1. - smoothstep(1., 1.6, uFxT));
            }
            accent = mix(accent, uTint * 2.6, uTintAmount);
            col += (accent * (0.37 * cone + 0.12 * second) + blue * relief * cone) * upper;
            col += accent * backlight * (0.85 + 0.5 * relief);
            col += vec3(0.4, 0.67, 1.) * beam(ray, 0.38) * exp(-depth * 1.8);
            col += uTint * 0.085 * uTintAmount;
            col *= 0.2 + 0.8 * vignette;
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
        }`
};

// Additive light cone for the moving heads
const CONE_SHADER = {
    uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(1.0, 0.9, 0.7) },
        uStrength: { value: 0.0 }
    },
    vertexShader: /* glsl */`
        varying vec2 vUv;
        varying vec3 vN;
        varying float vZ;
        varying vec3 vV;
        void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vZ = (modelMatrix * vec4(position, 1.)).z;
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
        }`,
    fragmentShader: /* glsl */`
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uStrength;
        varying vec2 vUv;
        varying vec3 vN;
        varying float vZ;
        varying vec3 vV;
        void main() {
            // clamp everything that feeds pow(): one NaN pixel blacks out the bloom pass
            float along = clamp(1.0 - vUv.y, 0.0, 1.0);   // 0 at apex, 1 at base
            float rim = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.4);
            float fade = smoothstep(0.54, 1.25, vZ);
            float a = 0.22 * pow(1.0 - along, 1.3) * rim * uStrength * fade;
            float smoke = 0.85 + 0.15 * sin(along * 9.0 - uTime * 0.9 + vUv.x * 12.0);
            gl_FragColor = vec4(uColor * smoke, a);
        }`
};

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
function roundedRectShape(w, h, r, cx = 0, cy = 0) {
    const s = new THREE.Shape();
    const x = cx - w / 2, y = cy - h / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y);
    s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
    s.lineTo(x + w, y + h - r);
    s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
    s.lineTo(x + r, y + h);
    s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(x, y + r);
    s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
    s.closePath();
    return s;
}

// Union outline of the oval and the two wings as one counter-clockwise point
// loop: top arc of the ellipse, left wing, bottom arc, right wing.
function setOutline(rx, ry, halfH, xEnd, r) {
    const pts = [];
    const push = (x, y) => pts.push(new THREE.Vector2(x, y));
    const xj = rx * Math.sqrt(Math.max(0, 1 - (halfH / ry) ** 2));   // junction with the wing edges
    const a0 = Math.atan2(halfH / ry, xj / rx);                        // parametric angle of the junction
    const arc = (from, to, n) => {
        for (let i = 0; i <= n; i++) {
            const a = from + (to - from) * i / n;
            push(rx * Math.cos(a), ry * Math.sin(a));
        }
    };
    const corner = (cx, cy, from, to, n) => {
        for (let i = 1; i <= n; i++) {
            const a = from + (to - from) * i / n;
            push(cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
    };
    arc(a0, Math.PI - a0, 64);                                           // top of the ellipse
    push(-(xEnd - r), halfH);                                            // left wing, top edge
    corner(-(xEnd - r), halfH - r, Math.PI / 2, Math.PI, 8);
    push(-xEnd, -(halfH - r));
    corner(-(xEnd - r), -(halfH - r), Math.PI, Math.PI * 1.5, 8);
    push(-xj, -halfH);
    arc(Math.PI + a0, Math.PI * 2 - a0, 64);                             // bottom of the ellipse
    push(xEnd - r, -halfH);                                              // right wing, bottom edge
    corner(xEnd - r, -(halfH - r), Math.PI * 1.5, Math.PI * 2, 8);
    push(xEnd, halfH - r);
    corner(xEnd - r, halfH - r, 0, Math.PI / 2, 8);
    push(xj, halfH);
    return pts;
}

// A frame = outer shape with an inner hole, extruded. Front face at z = z0 + depth (+ bevel).
function frameMesh(outer, inner, depth, z0, material, bevel = 0.03) {
    outer.holes.push(inner);
    const geo = new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 48 });
    const m = new THREE.Mesh(geo, material);
    m.position.z = z0;
    return m;
}

function neonTube(points2d, z, radius, material) {
    const pts = points2d.map(p => new THREE.Vector3(p.x, p.y, z));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.0);
    const geo = new THREE.TubeGeometry(curve, Math.max(96, points2d.length * 2), radius, 10, true);
    return new THREE.Mesh(geo, material);
}

// Neutral white radial glow, tinted by the material colour
function glowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1.0)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.65)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.25)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

function radialSpriteTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,230,150,0.9)');
    g.addColorStop(0.6, 'rgba(255,190,60,0.35)');
    g.addColorStop(1, 'rgba(255,170,40,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

// The strike "X": red glossy rounded frame with a thick bevelled X inside.
function makeStrikeX(size, mat) {
    const g = new THREE.Group();
    const outer = roundedRectShape(size, size, size * 0.18);
    const inner = roundedRectShape(size * 0.888, size * 0.888, size * 0.13);
    const insert = new THREE.Mesh(new THREE.ShapeGeometry(roundedRectShape(size, size, size * 0.18), 16),
        new THREE.MeshBasicMaterial({ color: 0x17091e }));
    insert.position.z = size * 0.012;
    g.add(insert);
    const frame = frameMesh(outer, inner, size * 0.095, 0, mat, size * 0.011);
    g.add(frame);
    const barGeo = new RoundedBoxGeometry(size * 0.90, size * 0.19, size * 0.14, 4, size * 0.041);
    const a = new THREE.Mesh(barGeo, mat);
    a.rotation.z = Math.PI / 4;
    a.position.z = size * 0.06;
    const b = new THREE.Mesh(barGeo, mat);
    b.rotation.z = -Math.PI / 4;
    b.position.z = size * 0.06;
    g.add(a, b);
    return g;
}

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------
export class FeudStage {
    /**
     * @param {HTMLElement} container
     * @param {object} [opts]
     * @param {boolean} [opts.debug]  show draw-call / frame-time overlay
     * @param {boolean} [opts.motion] idle camera sway (default true)
     */
    constructor(container, opts = {}) {
        this.container = container;
        this.opts = { debug: false, motion: true, quality: null, ...opts };
        this.disposed = false;
        this.tweens = new Tweens();
        this.state = null;
        this.prevStrikes = 0;
        this.pendingLamps = new Set();
        this.revealAllAt = -10;
        this.cards = [];
        this.answerCount = 0;
        this.cameraHitT = 1;
        this.tintAmount = 0;
        this.neonPulse = 0;
        this.fx = { type: 0, t0: -100 };
        this.lightShow = { until: -1, mode: 0, t0: 0 };
        this.splash = false;
        this.flipT = 0;          // 0 = board, 1 = logo side
        this.camDolly = 0;
        this.questionShown = false;
        this.onFlip = null;      // callback(showingSplash) when a turn starts
        this.finalTiles = [];
        this.frameT = 0;         // 1 = camera pulled back for the lowered question screen
        this.boardMode = 'cards';
        this.countdown = null;
        this.infoKey = '';
        this.lastStealFailAt = -10;
        this.bankLabel = 'БАНК';
        this.onTick = null;      // callback(secondsLeft) while the countdown runs
        const forced = this.opts.quality && (QUALITY[this.opts.quality] || this.opts.quality === 'auto');
        this.qualityLocked = !!forced;
        this.qualitySetting = forced ? this.opts.quality : 'auto';
        this.qualityLevel = QUALITY[this.qualitySetting] ? this.qualitySetting : 'high';
        this.perf = { acc: 0, frames: 0, since: 0, lastChange: 0 };

        this._initRenderer();
        this._initScene();
        this._initBackdrop();
        this._initWall();
        this._initBack();
        this._initBoard();
        this._initFinalTiles();
        this._initStrikes();
        this._initFixtures();
        this._initFx();
        this._initScreens();
        this.confetti = new Confetti(this.scene);
        this._resize();

        this._onResize = () => this._resize();
        window.addEventListener('resize', this._onResize);
        this._onFontsDone = () => this._invalidateScreens();
        document.fonts?.addEventListener?.('loadingdone', this._onFontsDone);

        this.timer = new THREE.Timer();
        if (this.opts.debug) window.__feudStage = this;
        this._loop = () => this._frame();
        this._raf = requestAnimationFrame(this._loop);
    }

    // ----------------------------------------------------------------- setup
    _initRenderer() {
        const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.0;
        renderer.shadowMap.enabled = false;
        renderer.info.autoReset = false;
        renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;';
        this.container.innerHTML = '';
        this.container.appendChild(renderer.domElement);
        this.renderer = renderer;

        const w = this.container.clientWidth || 1920;
        const h = this.container.clientHeight || 1080;
        this.camera = new THREE.PerspectiveCamera(L.cam.fov, w / h, 0.1, 80);
        this.camera.position.set(0, L.cam.y, L.cam.dist);
        this.camera.lookAt(0, L.cam.y, 0);

        this.scene = new THREE.Scene();
        this.outputPass = new OutputPass();
        this._buildComposer();

        if (this.opts.debug) {
            const d = document.createElement('div');
            d.style.cssText = 'position:absolute;left:10px;top:10px;font:12px monospace;color:#8f8;background:rgba(0,0,0,.6);padding:4px 8px;z-index:20;pointer-events:none;white-space:pre';
            this.container.appendChild(d);
            this.debugEl = d;
        }
    }

    _buildComposer() {
        const w = this.container.clientWidth || 1920;
        const h = this.container.clientHeight || 1080;
        if (this.composer) {
            this.composer.dispose();
            this.bloomPass.dispose();
        }
        const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
        this.composer = new EffectComposer(this.renderer, rt);
        this.renderPass = new RenderPass(this.scene, this.camera);
        this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.15, 0.25, 1.2);
        // Alpha in the opaque HDR target measures how much bloom reaches
        // each surface. The neon and its surroundings keep the full halo.
        Object.assign(this.bloomPass.blendMaterial, {
            // Consume the mask here and restore opaque alpha for OutputPass.
            fragmentShader: `
                varying vec2 vUv;
                uniform sampler2D tDiffuse;
                void main() { gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb, 1.); }
            `,
            blending: THREE.CustomBlending, blendSrc: THREE.DstAlphaFactor,
            blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor
        });
        this.composer.addPass(this.renderPass);
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(this.outputPass);
    }

    /** auto | high | medium | low (a quality given in the URL wins over the host setting) */
    setQuality(setting) {
        if (this.qualityLocked) return;
        this.qualitySetting = setting;
        const level = QUALITY[setting] ? setting : 'high';
        if (level !== this.qualityLevel) {
            this.qualityLevel = level;
            this._buildComposer();
            this._resize();
        }
    }

    _initScene() {
        const scene = this.scene;
        scene.background = new THREE.Color(0x020308);

        const pmrem = new THREE.PMREMGenerator(this.renderer);
        const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environment = envTex;
        scene.environmentIntensity = 0.7;
        pmrem.dispose();
        this.envTex = envTex;

        this.mat = {
            copper: new THREE.MeshStandardMaterial({ color: 0x955925, metalness: 0.86, roughness: 0.35, envMapIntensity: 0.6 }),
            copperDark: new THREE.MeshStandardMaterial({ color: 0x0b162e, metalness: 0.7, roughness: 0.55, envMapIntensity: 0.5 }),
            bronze: new THREE.MeshStandardMaterial({ color: 0x202c44, metalness: 0.77, roughness: 0.36, envMapIntensity: 0.72 }),
            chrome: new THREE.MeshStandardMaterial({ color: 0x8798b5, metalness: 0.91, roughness: 0.34, envMapIntensity: 0.8 }),
            navy: new THREE.MeshStandardMaterial({ color: 0x0b2a6b, metalness: 0.7, roughness: 0.35, envMapIntensity: 0.8 }),
            niche: new THREE.MeshStandardMaterial({ color: 0x05070f, metalness: 0.3, roughness: 0.9 }),
            steel: new THREE.MeshStandardMaterial({ color: 0x1c1f26, metalness: 0.9, roughness: 0.4 }),
            glass: new THREE.MeshPhysicalMaterial({ color: 0x050810, roughness: 0.08, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.05 }),
            neon: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 1.0, 0.13), fog: false }),
            neonSoft: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.85, 0.11), fog: false })
        };

        const key = new THREE.DirectionalLight(0xffe2c0, 2.0);
        key.position.set(-9, 10, 7);
        scene.add(key);
        const fill = new THREE.DirectionalLight(0x9fc0ff, 0.6);
        fill.position.set(8, -2, 10);
        scene.add(fill);
        const rim = new THREE.DirectionalLight(0xffb070, 0.8);
        rim.position.set(10, 6, 3);
        scene.add(rim);
        const strikeLight = new THREE.PointLight(0xff2233, 0, 20, 2);
        strikeLight.position.set(0, 0.5, 4.5);
        scene.add(strikeLight);
        this.strikeLight = strikeLight;
    }

    _initBackdrop() {
        const geo = new THREE.PlaneGeometry(60, 30);
        const mat = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.clone(BACKDROP_SHADER.uniforms),
            vertexShader: BACKDROP_SHADER.vertexShader,
            fragmentShader: BACKDROP_SHADER.fragmentShader
        });
        const m = new THREE.Mesh(geo, mat);
        m.position.set(0, 1, -12);   // far enough back that the turning set never cuts through it
        m.scale.set(1.6, 1.6, 1);
        this.scene.add(m);
        this.backdrop = m;
    }

    _initWall() {
        const O = L.oval, W = L.wing;
        const wall = new THREE.Group();
        this.scene.add(wall);
        this.wall = wall;

        this.bulbMat = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.clone(BULB_SHADER.uniforms),
            vertexShader: BULB_SHADER.vertexShader,
            fragmentShader: BULB_SHADER.fragmentShader
        });

        // one plate for the oval + wings (bulb wall), one rim, one neon tube
        const inner = setOutline(O.rx, O.ry, W.h / 2, W.xEnd, W.r);
        const outer = setOutline(O.rx + O.rim, O.ry + O.rim, W.h / 2 + O.rim, W.xEnd + O.rim, W.r + O.rim);
        const plate = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(inner), 4), this.bulbMat);
        wall.add(plate);
        wall.add(frameMesh(new THREE.Shape(outer), new THREE.Shape(inner), 0.45, -0.15, this.mat.copper));
        const neonPath = setOutline(O.rx + O.rim / 2, O.ry + O.rim / 2, W.h / 2 + O.rim / 2, W.xEnd + O.rim / 2, W.r + O.rim / 2);
        wall.add(neonTube(neonPath, 0.34, 0.08, this.mat.neon));

        // --- score screens on the wings (as large as the wing allows)
        const S = L.score;
        this.scoreScreens = {};
        for (const [key, sign] of [['team1', -1], ['team2', 1]]) {
            const cx = sign * S.x;
            wall.add(frameMesh(roundedRectShape(S.w + 0.26, S.h + 0.26, 0.18, cx, S.y), roundedRectShape(S.w, S.h, 0.08, cx, S.y), 0.24, 0.02, this.mat.bronze));
            const glass = new THREE.Mesh(new THREE.PlaneGeometry(S.w, S.h), this.mat.glass);
            glass.position.set(cx, S.y, 0.06);
            wall.add(glass);
            const screen = new THREE.Mesh(new THREE.PlaneGeometry(S.w - 0.04, S.h - 0.04), this.mat.niche);
            screen.position.set(cx, S.y, 0.07);
            wall.add(screen);
            const outlinePts = roundedRectShape(S.w + 0.44, S.h + 0.44, 0.26, cx, S.y).getPoints(10);
            const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.1, 0.02), fog: false });
            wall.add(neonTube(outlinePts, 0.27, 0.04, glowMat));
            const haloMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0, 0), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
            wall.add(neonTube(outlinePts, 0.27, 0.16, haloMat));
            this.scoreScreens[key] = { screen, glowMat, haloMat, level: 0, target: 0, color: TEAM_COLOR_FALLBACK[key], name: TEAM_NAME_FALLBACK[key], active: false, counter: null };
        }

        // --- bank: a box mounted OVER the neon ring at the top of the oval
        const B = L.bank;
        const bankBody = new THREE.Mesh(new RoundedBoxGeometry(B.w + 0.26, B.h + 0.26, B.z + 0.1, 3, 0.08), this.mat.bronze);
        bankBody.position.set(0, B.y, (B.z - 0.1) / 2);   // spans z = -0.1 .. B.z, the bezel + screen sit in front of it
        wall.add(bankBody);
        wall.add(frameMesh(roundedRectShape(B.w + 0.26, B.h + 0.26, 0.16, 0, B.y), roundedRectShape(B.w, B.h, 0.08, 0, B.y), 0.2, B.z, this.mat.bronze));
        const bankGlass = new THREE.Mesh(new THREE.PlaneGeometry(B.w, B.h), this.mat.glass);
        bankGlass.position.set(0, B.y, B.z + 0.04);
        wall.add(bankGlass);
        this.bankScreen = new THREE.Mesh(new THREE.PlaneGeometry(B.w - 0.04, B.h - 0.04), this.mat.niche);
        this.bankScreen.position.set(0, B.y, B.z + 0.05);
        wall.add(this.bankScreen);
        wall.add(neonTube(roundedRectShape(B.w + 0.4, B.h + 0.4, 0.22, 0, B.y).getPoints(10), B.z + 0.24, 0.04, this.mat.neonSoft));

        // --- round screen, centred under the bank
        const I = L.info;
        wall.add(frameMesh(roundedRectShape(I.w + 0.18, I.h + 0.18, 0.12, 0, I.y), roundedRectShape(I.w, I.h, 0.06, 0, I.y), 0.16, 0.02, this.mat.bronze));
        this.roundScreen = new THREE.Mesh(new THREE.PlaneGeometry(I.w - 0.02, I.h - 0.02), this.mat.niche);
        this.roundScreen.position.set(0, I.y, 0.07);
        wall.add(this.roundScreen);

        // --- question marquee: hangs above the ring, slides down when the host shows the question
        const Q = L.question;
        const mq = new THREE.Group();
        mq.position.set(0, Q.hiddenY, 0);
        wall.add(mq);
        this.marquee = mq;
        mq.add(frameMesh(roundedRectShape(Q.w + 0.3, Q.h + 0.3, 0.2), roundedRectShape(Q.w, Q.h, 0.1), 0.3, 0.12, this.mat.copper));
        const qBack = new THREE.Mesh(new THREE.BoxGeometry(Q.w + 0.3, Q.h + 0.3, 0.1), this.mat.copperDark);
        qBack.position.set(0, 0, 0.16);
        mq.add(qBack);
        const qGlass = new THREE.Mesh(new THREE.PlaneGeometry(Q.w, Q.h), this.mat.glass);
        qGlass.position.set(0, 0, 0.22);
        mq.add(qGlass);
        this.questionScreen = new THREE.Mesh(new THREE.PlaneGeometry(Q.w - 0.04, Q.h - 0.04), this.mat.niche);
        this.questionScreen.position.set(0, 0, 0.23);
        mq.add(this.questionScreen);
        mq.add(neonTube(roundedRectShape(Q.w + 0.18, Q.h + 0.18, 0.14).getPoints(10), 0.43, 0.045, this.mat.neon));
        // hanger rods so it reads as lowered from the grid
        const rodGeo = new THREE.CylinderGeometry(0.03, 0.03, 6, 8);
        for (const x of [-Q.w * 0.35, Q.w * 0.35]) {
            const rod = new THREE.Mesh(rodGeo, this.mat.steel);
            rod.position.set(x, Q.h / 2 + 3.0, 0.27);
            mq.add(rod);
        }
    }

    // Back of the set: the same bulb wall inside the same rim, its own neon ring,
    // and the show title as real extruded 3D letters. Seen when the wall turns around.
    _initBack() {
        const O = L.oval, W = L.wing;
        const wall = this.wall;
        // solid core between the front niche (reaches z = -0.3) and the back face
        const outer = setOutline(O.rx + O.rim, O.ry + O.rim, W.h / 2 + O.rim, W.xEnd + O.rim, W.r + O.rim);
        const slabGeo = new THREE.ExtrudeGeometry(new THREE.Shape(outer), { depth: 0.22, bevelEnabled: false, curveSegments: 48 });
        const slab = new THREE.Mesh(slabGeo, this.mat.copperDark);
        slab.position.z = -0.37;     // spans -0.37 .. -0.15
        wall.add(slab);
        // bulb wall on the back, inside the rim
        const inner = setOutline(O.rx, O.ry, W.h / 2, W.xEnd, W.r);
        const backPlate = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(inner), 4), this.bulbMat);
        backPlate.rotation.y = Math.PI;
        backPlate.position.z = -0.38;
        wall.add(backPlate);
        const rimBack = frameMesh(new THREE.Shape(outer), new THREE.Shape(inner), 0.12, -0.5, this.mat.copper);
        wall.add(rimBack);
        const neonPath = setOutline(O.rx + O.rim / 2, O.ry + O.rim / 2, W.h / 2 + O.rim / 2, W.xEnd + O.rim / 2, W.r + O.rim / 2);
        wall.add(neonTube(neonPath, -0.56, 0.08, this.mat.neon));

        // 3D title: the emblem of the game (a speech bubble with poll bars) and its name
        const font = new FontLoader().parse(montserratBlack);
        // Reflected strips in polished gold. Bounded radiance keeps the
        // silhouette and the bars readable when the letters face the key light.
        const gold = geo => new THREE.ShaderMaterial({
            uniforms: { uHeight: { value: geo.boundingBox.max.y - geo.boundingBox.min.y } },
            vertexShader: `
                uniform float uHeight;
                varying vec2 vFace;
                void main() {
                    vec4 mv = modelViewMatrix * vec4(position, 1.);
                    vec3 r = reflect(normalize(mv.xyz), normalize(normalMatrix * normal));
                    vFace = vec2(position.x + r.x * 2.6, position.y / uHeight + 0.5 + 0.23 * r.y);
                    gl_Position = projectionMatrix * mv;
                }`,
            fragmentShader: `
                varying vec2 vFace;
                void main() {
                    float y = vFace.y;
                    vec3 col = mix(vec3(0.87, 0.35, 0.036), vec3(1.35, 0.82, 0.23), y);
                    col += vec3(0.43, 0.43, 0.21) * (1. - smoothstep(0., 0.25, abs(y - 0.73)));
                    col *= 0.65 + 0.35 * smoothstep(0.42, 0.47, y);
                    col += vec3(0.6, 0.38, 0.07) * (1. - smoothstep(0., 0.32, abs(y - 0.13)));
                    float strip = abs(fract(0.26 * vFace.x - 0.13 * y) - 0.5);
                    col += vec3(0.31, 0.21, 0.09) * (1. - smoothstep(0.025, 0.14, strip));
                    gl_FragColor = vec4(col, 1.);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`
        });
        const sideMat = new THREE.MeshStandardMaterial({ color: 0x855322, metalness: 0.8, roughness: 0.38, envMapIntensity: 0.7 });
        const centre = (geo) => {
            geo.computeBoundingBox();
            const bb = geo.boundingBox;
            geo.translate(-(bb.max.x + bb.min.x) / 2, -(bb.max.y + bb.min.y) / 2, 0);
            return geo;
        };
        const makeText = (text, size, depth, y) => {
            const geo = centre(new TextGeometry(text, { font, size, depth, curveSegments: 8, bevelEnabled: true, bevelThickness: size * 0.05, bevelSize: size * 0.025, bevelSegments: 3 }));
            const m = new THREE.Mesh(geo, [gold(geo), sideMat]);
            m.position.set(0, y, 0);
            return m;
        };
        const title = new THREE.Group();
        const emblem = new THREE.Group();
        emblem.scale.setScalar(0.5);
        emblem.position.set(0, 2.24, 0.30);
        {
            // the same bubble as the app icon: rounded body with a tail at the bottom left
            const bw = 2.5, bh = 1.6, br = 0.4;
            const sh = roundedRectShape(bw, bh, br);
            // the outline starts at the left end of the bottom edge and runs right: the tail goes in there
            const pts = sh.getPoints(8);
            const bottom = -bh / 2;
            const shape = new THREE.Shape([
                pts[0],
                new THREE.Vector2(-0.62, bottom), new THREE.Vector2(-0.82, bottom - 0.48), new THREE.Vector2(-0.14, bottom),
                ...pts.slice(1)
            ]);
            const geo = centre(new THREE.ExtrudeGeometry(shape, { depth: 0.32, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 3, curveSegments: 16 }));
            emblem.add(new THREE.Mesh(geo, [gold(geo), sideMat]));
            const barMat = new THREE.MeshBasicMaterial({ color: 0x051433 });
            [[-0.42, 0.55], [0, 0.95], [0.42, 0.72]].forEach(([x, hgt]) => {
                const bar = new THREE.Mesh(new RoundedBoxGeometry(0.3, hgt, 0.12, 3, 0.06), barMat);
                bar.position.set(x, -0.3 + hgt / 2, 0.42);
                emblem.add(bar);
            });
        }
        title.add(emblem);
        const [number, ...words] = BRAND.name.split(' ');
        title.add(makeText(number, 2.34, 0.48, 0.48));
        title.add(makeText(words.join(' '), 1.36, 0.4, -1.40));
        const titlePivot = new THREE.Group();
        titlePivot.rotation.y = Math.PI;    // letters extrude away from the back face, toward the viewer
        titlePivot.position.set(0, 0.2, -0.45);
        // A pair of tapered brass inlays flank the number. They sit fixed
        // in the medallion, behind the independently moving title.
        for (const sign of [-1, 1]) {
            const shape = new THREE.Shape();
            shape.moveTo(sign * 2.57, 0.41);
            shape.lineTo(sign * 4.65, 0.48);
            shape.lineTo(sign * 2.57, 0.55);
            shape.closePath();
            const inlay = new THREE.Mesh(new THREE.ShapeGeometry(shape),
                new THREE.MeshBasicMaterial({ color: 0xffc665 }));
            titlePivot.add(inlay);
        }
        titlePivot.add(title);
        wall.add(titlePivot);
        this.title = title;
        // Recessed enamel medallion and rolled gold lip behind the title.
        const tintShape = new THREE.Shape(new THREE.EllipseCurve(0, 0, 5.4, 3.3, 0, Math.PI * 2, false, 0).getPoints(64));
        const tint = new THREE.Mesh(new THREE.ShapeGeometry(tintShape, 4),
            new THREE.ShaderMaterial({
                vertexShader: `
                    varying vec2 vP;
                    void main() {
                        vP = position.xy / vec2(5.4, 3.3);
                        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
                    }`,
                fragmentShader: `
                    varying vec2 vP;
                    void main() {
                        float r = length(vP);
                        vec3 col = mix(vec3(0.003, 0.012, 0.062), vec3(0.012, 0.079, 0.33), r * r);
                        col += vec3(0.014, 0.074, 0.2) * max(0., vP.y);
                        col *= 1. - 0.75 * smoothstep(0.88, 1., r);
                        col += vec3(0.83, 0.44, 0.10) * (1. - smoothstep(0.001, 0.009, abs(r - 0.975)));
                        gl_FragColor = vec4(col, 1.);
                        #include <tonemapping_fragment>
                        #include <colorspace_fragment>
                    }`
            }));
        tint.rotation.y = Math.PI;
        tint.position.set(0, 0.2, -0.39);
        wall.add(tint);
    }

    // Turn the whole set around (logo side ↔ board side)
    _flipTo(showSplash, immediate) {
        this.splash = showSplash;
        const to = showSplash ? 1 : 0;
        if (immediate) {
            this.flipT = to;
            this.wall.rotation.y = to * Math.PI;
            return;
        }
        if (this.onFlip) this.onFlip(showSplash);
        if (showSplash) this._marqueeTo(false, false);   // the question always goes up before the turn
        const from = this.flipT;
        this.tweens.cancel('flip');
        this.tweens.add({
            tag: 'flip', dur: 1.7, ease: ease.inOutCubic,
            update: (k, raw) => {
                this.flipT = lerp(from, to, k);
                this.wall.rotation.y = this.flipT * Math.PI;
                this.camDolly = Math.sin(raw * Math.PI) * 6.5;   // pull back while the ends sweep toward the camera
            },
            done: () => { this.camDolly = 0; }
        });
    }

    // Lower / raise the question marquee; the camera pulls back a little to keep it in frame
    _marqueeTo(shown, immediate) {
        this.questionShown = shown;
        const Q = L.question;
        const to = shown ? Q.y : Q.hiddenY;
        if (immediate) {
            this.marquee.position.y = to;
            this.frameT = shown ? 1 : 0;
            return;
        }
        const from = this.marquee.position.y;
        const fromFrame = this.frameT;
        this.tweens.cancel('marquee');
        this.tweens.add({
            tag: 'marquee', dur: 1.1, ease: shown ? ease.outBackSoft : ease.inCubic,
            update: k => { this.marquee.position.y = lerp(from, to, k); }
        });
        this.tweens.cancel('frame');
        this.tweens.add({
            tag: 'frame', dur: 1.2, ease: ease.inOutCubic,
            update: k => { this.frameT = lerp(fromFrame, shown ? 1 : 0, k); }
        });
    }

    _initBoard() {
        const Bd = L.board, C = L.card;
        const wall = this.wall;
        const innerW = Bd.w - Bd.bezel * 2, innerH = Bd.h - Bd.bezel * 2;

        // solid backing (no bulbs behind the board) + recessed niche
        const backing = new THREE.Mesh(new THREE.ShapeGeometry(roundedRectShape(Bd.w, Bd.h, Bd.r, 0, Bd.y), 24), this.mat.copperDark);
        backing.position.z = 0.01;
        wall.add(backing);
        const niche = new THREE.Mesh(new THREE.PlaneGeometry(innerW, innerH), this.mat.niche);
        niche.position.set(0, Bd.y, -0.3);
        wall.add(niche);
        wall.add(frameMesh(roundedRectShape(innerW + 0.3, innerH + 0.3, Bd.r, 0, Bd.y), roundedRectShape(innerW, innerH, Bd.r - 0.15, 0, Bd.y), 0.32, -0.3, this.mat.niche, 0.0));

        // bezel: bronze body, chrome inner lip, neon line
        wall.add(frameMesh(roundedRectShape(Bd.w, Bd.h, Bd.r, 0, Bd.y), roundedRectShape(innerW + 0.14, innerH + 0.14, Bd.r - 0.12, 0, Bd.y), Bd.depth, 0.02, this.mat.copper, 0.05));
        wall.add(frameMesh(roundedRectShape(innerW + 0.16, innerH + 0.16, Bd.r - 0.1, 0, Bd.y), roundedRectShape(innerW, innerH, Bd.r - 0.15, 0, Bd.y), Bd.depth + 0.05, 0.02, this.mat.chrome, 0.02));
        wall.add(neonTube(roundedRectShape(Bd.w - 0.12, Bd.h - 0.12, Bd.r - 0.05, 0, Bd.y).getPoints(10), Bd.depth + 0.1, 0.045, this.mat.neon));

        // 8 card prisms in 2 columns x 4 rows, always present
        const bodyGeo = new RoundedBoxGeometry(C.w, C.h, C.d, 3, 0.04);
        const faceGeo = new THREE.PlaneGeometry(C.w * 0.975, C.h * 0.975);   // same aspect as the body → no squash
        const edgeGeo = new RoundedBoxGeometry(C.w + 0.05, C.h + 0.05, C.d * 0.6, 3, 0.05);
        this.cardGeos = { bodyGeo, faceGeo };
        const rows = 4;
        const top = Bd.y + (rows - 1) * C.pitch / 2;
        for (let i = 0; i < L.maxCards; i++) {
            const g = new THREE.Group();
            const col = i < rows ? 0 : 1;
            const row = i % rows;
            g.position.set(col === 0 ? -C.colX : C.colX, top - row * C.pitch, C.z);
            const edge = new THREE.Mesh(edgeGeo, this.mat.chrome);
            g.add(edge);
            const body = new THREE.Mesh(bodyGeo, this.mat.navy);
            g.add(body);
            const front = new THREE.Mesh(faceGeo, this.mat.niche);
            front.position.z = C.d / 2 + 0.001;
            g.add(front);
            const back = new THREE.Mesh(faceGeo, this.mat.niche);
            back.position.z = -C.d / 2 - 0.001;
            back.rotation.x = Math.PI;
            g.add(back);
            wall.add(g);
            this.cards.push({ group: g, front, back, revealed: false, index: i, row, missed: false, enabled: true, frontTex: null, backTex: null });
        }
    }

    // Final round: two columns (player 1 | player 2) of five tiles, in place of the answers
    _initFinalTiles() {
        const Bd = L.board, C = L.card, F = L.finalTile;
        const bodyGeo = new RoundedBoxGeometry(C.w, F.h, F.d, 3, 0.035);
        const faceGeo = new THREE.PlaneGeometry(C.w * 0.975, F.h * 0.965);
        const edgeGeo = new RoundedBoxGeometry(C.w + 0.05, F.h + 0.05, F.d * 0.6, 3, 0.045);
        const top = Bd.y + (L.finalSlots - 1) * F.pitch / 2;
        for (let p = 0; p < 2; p++) {
            for (let slot = 0; slot < L.finalSlots; slot++) {
                const g = new THREE.Group();
                g.position.set(p === 0 ? -C.colX : C.colX, top - slot * F.pitch, C.z);
                g.add(new THREE.Mesh(edgeGeo, this.mat.chrome));
                g.add(new THREE.Mesh(bodyGeo, this.mat.navy));
                const front = new THREE.Mesh(faceGeo, this.mat.niche);
                front.position.z = F.d / 2 + 0.001;
                g.add(front);
                const back = new THREE.Mesh(faceGeo, this.mat.niche);
                back.position.z = -F.d / 2 - 0.001;
                back.rotation.x = Math.PI;
                g.add(back);
                g.scale.y = 0.0001;
                g.visible = false;
                this.wall.add(g);
                this.finalTiles.push({ group: g, front, back, player: p + 1, slot, open: false, shown: 0, frontTex: null, backTex: null });
            }
        }
    }

    _initStrikes() {
        const Lp = L.lamp;
        this.lamps = [];
        this.glowTex = glowTexture();
        const makeHalo = (size) => {
            const m = new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color(1.7, 0.12, 0.06), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
            const s = new THREE.Sprite(m);
            s.scale.setScalar(size);
            return { sprite: s, mat: m };
        };
        Lp.x.forEach((x) => {
            const mat = new THREE.MeshStandardMaterial({ color: 0x1a0304, emissive: 0xff1010, emissiveIntensity: 0, metalness: 0.25, roughness: 0.22, envMapIntensity: 0.9 });
            const g = makeStrikeX(Lp.size, mat);
            g.position.set(x, Lp.y, 0.12);
            this.wall.add(g);
            const halo = makeHalo(Lp.size * 2.1);
            halo.sprite.position.set(x, Lp.y, 0.13);
            this.wall.add(halo.sprite);
            this.lamps.push({ group: g, mat, halo: halo.mat, lit: false, level: 0 });
        });

        // giant flying X's (one per lamp), each with its own red halo
        this.giantXs = [];
        for (let i = 0; i < 3; i++) {
            const mat = new THREE.MeshStandardMaterial({ color: 0xab0207, emissive: 0xff0710, emissiveIntensity: 0.61, metalness: 0.35, roughness: 0.26, envMapIntensity: 0.9 });
            const g = makeStrikeX(4.4, mat);
            const halo = makeHalo(4.4 * 1.55);   // tight: an edge glow, not a haze
            halo.sprite.position.z = -0.2;
            halo.mat.opacity = 0.85;
            g.add(halo.sprite);
            g.visible = false;
            this.scene.add(g);
            this.giantXs.push({ group: g, mat });
        }
    }

    _initFixtures() {
        // moving heads along the bottom edge, beams pointing up across the wall
        const F = L.fixtures;
        this.fixtures = [];
        const baseGeo = new THREE.BoxGeometry(0.34, 0.08, 0.34);
        const armGeo = new THREE.BoxGeometry(0.05, 0.3, 0.05);
        const headGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.32, 16);
        const lensGeo = new THREE.CircleGeometry(0.085, 16);
        const coneGeo = new THREE.ConeGeometry(0.9, 9.0, 24, 1, true);
        coneGeo.translate(0, -4.5, 0);   // apex at the origin, opens toward -y
        F.x.forEach((x, i) => {
            const root = new THREE.Group();
            root.position.set(x, F.y, F.z);
            const base = new THREE.Mesh(baseGeo, this.mat.steel);
            root.add(base);
            const armL = new THREE.Mesh(armGeo, this.mat.steel);
            armL.position.set(-0.15, 0.18, 0);
            const armR = armL.clone();
            armR.position.x = 0.15;
            root.add(armL, armR);
            const head = new THREE.Group();
            head.position.set(0, 0.28, 0);
            root.add(head);
            const body = new THREE.Mesh(headGeo, this.mat.steel);
            head.add(body);
            const lensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.15, 0.12, 0.1), fog: false });
            const lens = new THREE.Mesh(lensGeo, lensMat);
            lens.position.y = 0.161;
            lens.rotation.x = -Math.PI / 2;
            head.add(lens);
            const coneMat = new THREE.ShaderMaterial({
                uniforms: THREE.UniformsUtils.clone(CONE_SHADER.uniforms),
                vertexShader: CONE_SHADER.vertexShader,
                fragmentShader: CONE_SHADER.fragmentShader,
                transparent: true,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide,
                fog: false
            });
            const cone = new THREE.Mesh(coneGeo, coneMat);
            cone.position.y = 0.16;
            cone.rotation.x = Math.PI;       // open upward
            cone.renderOrder = 5;
            head.add(cone);
            this.scene.add(root);
            this.fixtures.push({ root, head, lensMat, coneMat, phase: i * 0.9, side: Math.sign(x) || 1, strength: 0 });
        });
    }

    _initFx() {
        const tex = radialSpriteTexture();
        this.orbTex = tex;
        this.orbs = [];
        for (let i = 0; i < 22; i++) {
            const mat = new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(3.0, 2.2, 0.9), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
            const s = new THREE.Sprite(mat);
            s.scale.setScalar(i === 0 ? 0.82 : 0.47 - i * 0.017);
            s.visible = false;
            this.scene.add(s);
            this.orbs.push({ sprite: s, mat });
        }
    }

    _initScreens() {
        const r = this.renderer;
        this.screens = {
            question: new ScreenTexture('question', r),
            bank: new ScreenTexture('bank', r),
            round: new ScreenTexture('info', r),
            team1: new ScreenTexture('score', r),
            team2: new ScreenTexture('score', r)
        };
        this.questionScreen.material = makeScreenMaterial(this.screens.question, 1.12);
        this.bankScreen.material = makeScreenMaterial(this.screens.bank, 1.15);
        this.roundScreen.material = makeScreenMaterial(this.screens.round, 1.1);
        for (const key of ['team1', 'team2']) {
            this.scoreScreens[key].screen.material = makeScreenMaterial(this.screens[key], 1.15);
        }
        this.cards.forEach((card) => {
            card.frontTex = new ScreenTexture('card', r);
            card.backTex = new ScreenTexture('card', r);
            card.front.material = makeScreenMaterial(card.frontTex, 1.05);
            card.back.material = makeScreenMaterial(card.backTex, 1.12);
            card.backTex.repaint('empty', paintCardBack, { text: '', points: 0 });
        });
        this.finalTiles.forEach((tile) => {
            tile.frontTex = new ScreenTexture('finalTile', r);
            tile.backTex = new ScreenTexture('finalTile', r);
            tile.front.material = makeScreenMaterial(tile.frontTex, 1.05);
            tile.back.material = makeScreenMaterial(tile.backTex, 1.12);
            tile.frontTex.repaint(`fb:${tile.slot}`, paintFinalBlank, { slot: tile.slot + 1 });
            tile.backTex.repaint('empty', paintFinalTile, { text: '', points: 0, showPoints: false });
        });
        this._paintCardFronts(6);

        this.screens.question.repaint('q:', paintQuestion, { text: '' });
        this.screens.round.repaint('r:1', paintInfo, { label: 'Раунд', value: '1 · ×1' });
        this.bankCounter = new Counter(0, value => {
            const args = { label: this.bankLabel, value, target: this.bankTarget };
            this.screens.bank.repaint(JSON.stringify(args), paintBank, args);
        });
        this.bankCounter.snap(0);
        for (const key of ['team1', 'team2']) {
            const s = this.scoreScreens[key];
            s.counter = new Counter(0, v => this._paintScore(key, v));
            s.counter.snap(0);
        }
    }

    // Tiles beyond the question's answer count show a blank face and never flip
    _paintCardFronts(count) {
        this.answerCount = count;
        this.cards.forEach((card, i) => {
            card.enabled = i < count;
            if (card.enabled) card.frontTex.repaint(`front:${i + 1}`, paintCardFront, { number: i + 1 });
            else card.frontTex.repaint('blank', paintBlank, {});
        });
    }

    _paintScore(key, score) {
        const s = this.scoreScreens[key];
        const args = { name: s.name, score: s.masked ? '—' : score, color: s.color, active: s.active, status: s.status };
        this.screens[key].repaint(JSON.stringify(args), paintScore, args);
    }

    _invalidateScreens() {
        Object.values(this.screens).forEach(sc => sc.invalidate());
        this.cards.forEach(c => { c.frontTex.invalidate(); c.backTex.invalidate(); });
        this.finalTiles.forEach(t => { t.frontTex.invalidate(); t.backTex.invalidate(); });
        this.infoKey = '';
        this._paintCardFronts(this.answerCount || 6);
        if (this.state) {
            this._applyState(this.state, true);
        } else {
            this.screens.question.repaint('q:', paintQuestion, { text: '' });
            this.screens.round.repaint('r:1', paintInfo, { label: 'Раунд', value: '1 · ×1' });
            this.bankCounter.snap(this.bankCounter.to);
            for (const key of ['team1', 'team2']) this._paintScore(key, this.scoreScreens[key].counter.to);
        }
    }

    // ----------------------------------------------------------------- state
    setState(state) {
        if (!state || this.disposed) return;
        const first = !this.state;
        this._applyState(state, first);
        this.state = state;
    }

    _applyState(state, immediate) {
        const prev = this.state;
        const phase = state.phase || 'round';

        if (phase !== 'results') this.tweens.cancel('results');
        const mode = (phase === 'final' || phase === 'results') && state.final ? 'final' : 'cards';
        if (prev && (state.undone || phase !== prev.phase || state.questionId !== prev.questionId ||
            state.splash !== prev.splash || (prev.awarded && !state.awarded) ||
            (prev.final?.won && !state.final?.won) || state.strikes < prev.strikes)) {
            this._resetReactions();
        }
        if (mode !== this.boardMode) this._setBoardMode(mode, immediate);

        this._applyCards(state, immediate);
        if (state.final) this._applyFinal(state.final, immediate);
        this._applyTeams(state, prev, immediate);
        this._applyTimer(state.timer);
        this._applyInfo(state, prev, immediate);
        this._applyMarquee(state, prev, immediate);

        // ---- splash (board turned around)
        const splash = !!state.splash;
        if (immediate || splash !== this.splash) this._flipTo(splash, immediate);

        // ---- strikes (docked lamps)
        const strikes = Math.max(0, Math.min(3, state.strikes || 0));
        if (strikes < this.prevStrikes) this.pendingLamps.clear();
        this.lamps.forEach((lamp, i) => {
            lamp.group.visible = phase === 'round';
            const shouldLit = lamp.group.visible && i < strikes && !this.pendingLamps.has(i);
            if (lamp.lit !== shouldLit) {
                lamp.lit = shouldLit;
                if (immediate) lamp.level = shouldLit ? 1 : 0;
            }
        });
        this.prevStrikes = strikes;

        const q = state.settings && state.settings.quality;
        if (q && q !== this.qualitySetting) this.setQuality(q);
    }

    _applyCards(state, immediate) {
        const cards = Array.isArray(state.cards) ? state.cards : [];
        const count = Math.max(1, Math.min(L.maxCards, cards.length || 6));
        if (count !== this.answerCount) this._paintCardFronts(count);
        const animate = !immediate && this.boardMode === 'cards';
        let revealStagger = 0;
        let hideStagger = 0;
        let source = null;
        for (let i = 0; i < L.maxCards; i++) {
            const c = this.cards[i];
            const sc = cards[i] || {};
            const revealed = i < count && !!sc.revealed;
            if (revealed) {
                c.backTex.repaint(`back:${sc.text}|${sc.points}|${!!sc.missed}`, paintCardBack, { text: sc.text, points: sc.points, missed: !!sc.missed });
            }
            if (revealed !== c.revealed) {
                c.revealed = revealed;
                if (!animate) {
                    this.tweens.cancel(`flip${i}`);
                    c.group.rotation.x = revealed ? -Math.PI : 0;
                } else if (revealed) {
                    this._flipCard(c, `flip${i}`, true, revealStagger, !sc.missed);
                    revealStagger += 0.12;
                    if (!sc.missed) source = c.group.position;
                } else {
                    this._flipCard(c, `flip${i}`, false, hideStagger, false);
                    hideStagger += 0.08;
                }
            }
            c.missed = !!sc.missed;
        }
        if (source) this._startFx(1, 1.6, null, source);
    }

    _applyFinal(final, immediate) {
        const slots = final.slots || [];
        const animate = !immediate && this.boardMode === 'final';
        let stagger = 0;
        this.finalTiles.forEach((tile, n) => {
            const sl = slots[tile.slot];
            const side = sl && sl[tile.player === 1 ? 'p1' : 'p2'];
            const hidden = tile.player === 1 && final.stage === 'p2';   // player 1 is hidden while player 2 answers
            const shown = side ? side.shown : 0;
            if (!sl) tile.frontTex.repaint('blank', paintBlank, {});
            else tile.frontTex.repaint(`fb:${tile.slot}`, paintFinalBlank, { slot: tile.slot + 1 });
            if (shown > 0 && !hidden) {
                tile.backTex.repaint(`ft:${side.text}|${side.points}|${shown}|${side.miss}`, paintFinalTile, {
                    text: side.text, points: side.points, showPoints: shown >= 2, miss: side.miss
                });
            }
            const open = shown > 0 && !hidden;
            if (open !== tile.open || hidden) {
                tile.open = open;
                if (!animate || hidden) {
                    this.tweens.cancel(`fflip${n}`);
                    tile.group.rotation.x = open ? -Math.PI : 0;
                } else {
                    this._flipCard(tile, `fflip${n}`, open, stagger, open);
                    stagger += 0.1;
                }
            }
            if (animate && open && shown === 2 && tile.shown < 2) {
                if (tile.shown === 1) this._sweep(tile.back);
                if (side.points > 0) this._startFx(1, 1.0, null, tile.group.position);
            }
            tile.shown = shown;
        });
    }

    _applyTeams(state, prev, immediate) {
        const final = state.phase === 'final' && state.final;
        for (const key of ['team1', 'team2']) {
            const t = state.teams?.[final ? final.team : key] || {};
            const s = this.scoreScreens[key];
            const display = final ? playerDisplay(final, key === 'team1' ? 'p1' : 'p2') : {
                name: t.name || TEAM_NAME_FALLBACK[key],
                active: state.phase === 'results' ? state.results?.winner === key : (state.steal?.team || state.activeTeam) === key,
                score: t.score || 0,
                status: teamStatus(state, key, this.buzz)
            };
            const snap = immediate || prev?.phase !== state.phase || !!s.masked !== !!display.masked;
            s.masked = display.masked;
            s.name = display.name;
            s.color = t.color || TEAM_COLOR_FALLBACK[key];
            s.active = display.active;
            s.status = display.status;
            s.target = s.active ? 1 : 0;
            if (snap || state.undone) s.counter.snap(display.score);
            else if (!this.awardInFlight) s.counter.set(display.score, 0.68);
            this._paintScore(key, s.counter.shown);
        }
        // the turn passes to a team: a quick sweep of its colour over the bulbs
        const turnChanged = prev && state.activeTeam && prev.activeTeam !== state.activeTeam;
        if (!immediate && !state.undone && turnChanged && !state.awarded && !state.steal && state.phase === 'round') this._teamFx(state.activeTeam, 0);
    }

    _applyInfo(state, prev, immediate) {
        const phase = state.phase || 'round';
        const round = state.round || { number: 1, mult: state.roundMultiplier || 1 };
        if (!immediate && prev && prev.round && prev.round.number !== round.number && phase === 'round') this._roundChangeFx(!!round.reverse);

        // bank: the round bank, the final total, or the winner's points
        let label = 'БАНК';
        let value = state.roundBank || 0;
        let target = null;
        if (phase === 'final' && state.final) {
            const hidden = state.final.stage === 'p2';
            label = hidden ? 'ЦЕЛЬ' : 'ФИНАЛ';
            target = hidden ? null : state.final.target;
            value = hidden ? state.final.target : state.final.total;
        } else if (phase === 'results' && state.results) {
            const w = state.results.winner;
            label = w ? 'ПОБЕДА' : 'НИЧЬЯ';
            value = w ? (state.teams[w]?.score || 0) : (state.teams.team1?.score || 0);
        }
        const changed = label !== this.bankLabel || target !== this.bankTarget;
        this.bankTarget = target;
        if (changed) {
            this.bankLabel = label;
            this.bankCounter.snap(value);
        } else if (immediate || state.undone) {
            this.bankCounter.snap(value);
        } else if (!this.awardInFlight) {
            this.bankCounter.set(value, phase === 'final' ? 0.9 : 0.5);
        }

        this.infoStatic = infoContent(state);
        this.timerLabel = phase === 'final' ? 'Финал' : state.steal ? 'Перехват' :
            (round.reverse ? 'Наоборот' : this.infoStatic.label || 'Время');
        this._paintInfo();
    }

    _paintInfo() {
        let args = this.infoStatic || { label: 'Раунд', value: '1 · ×1' };
        const cd = this.countdown;
        if (cd) {
            if (cd.done) {
                args = { value: 'ВРЕМЯ!', bg: '#E8443A' };
            } else {
                const left = Math.max(0, cd.endsAt - Date.now());
                args = { label: this.timerLabel, value: fmtTime(left), valueColor: left <= 3000 ? '#FF6B6B' : undefined, progress: Math.round((left / cd.durationMs) * 60) / 60 };
            }
        }
        const key = JSON.stringify(args);
        if (key !== this.infoKey) {
            this.infoKey = key;
            this.screens.round.repaint(`r:${key}`, paintInfo, args);
        }
    }

    _applyTimer(timer) {
        if (!timer || (!timer.running && !timer.done)) {
            this.countdown = null;
            this.lastTickSecond = null;
            return;
        }
        const offset = (timer.serverNow || Date.now()) - Date.now();
        this.countdown = { running: !!timer.running, done: !!timer.done, endsAt: timer.endsAt - offset, durationMs: timer.durationMs || 1 };
    }

    // The marquee shows the question in a round and the winner in the results
    _applyMarquee(state, prev, immediate) {
        const phase = state.phase || 'round';
        let key;
        let paint;
        let shown;
        if (phase === 'results' && state.results) {
            const r = state.results;
            const t = r.winner ? state.teams[r.winner] : null;
            const parts = [t ? points(t.score) : `${state.teams.team1?.score || 0} : ${state.teams.team2?.score || 0}`];
            if (r.final) parts.push(`Финал  ${r.final.total} из ${r.final.target}`);
            const args = { title: t ? 'Победили' : 'Ничья!', name: t ? `«${t.name}»` : '', sub: parts.join(' · '), color: t?.color };
            key = `banner:${JSON.stringify(args)}`;
            paint = () => this.screens.question.repaint(key, paintBanner, args);
            shown = !state.splash;
        } else {
            const qText = state.questionText || '';
            key = `q:${qText}`;
            paint = () => this.screens.question.repaint(key, paintQuestion, { text: qText });
            shown = phase === 'round' && !!state.questionShown && !state.splash;
        }
        // Keep the previous question on the retracting banner. The next
        // question is private until the host actually lowers it.
        if (shown && (this.marqueeKey !== key || immediate || !this.questionShown)) {
            this.marqueeKey = key;
            this.tweens.cancel('qfade');
            this.questionScreen.material.uniforms.uBoost.value = 1.12;
            if (!immediate && prev && this.questionShown && shown) this._questionTransition(paint);
            else paint();
        }
        if (immediate || shown !== this.questionShown) {
            this._marqueeTo(shown, immediate);
            if (shown && !immediate) this._sweep(this.questionScreen, 0.62);
        }
    }

    // ----------------------------------------------------------------- events
    onBuzz(event) {
        if (this.disposed || !event || !this.state) return;
        this.tweens.cancel('buzz');
        this.buzz = null;
        if (this.scoreScreens[event.team] && ['winner', 'false_start', 'faceoff_won'].includes(event.type)) {
            this.buzz = event;
            this._sweep(this.scoreScreens[event.team].screen);
            this._later(2.2, () => {
                this.buzz = null;
                this._applyTeams(this.state, this.state, false);
            }, 'buzz');
        }
        this._applyTeams(this.state, this.state, false);
    }

    onSound(data) {
        if (!data || this.disposed) return;
        const t = this.timer.getElapsed();
        switch (data.sound) {
            case 'strike':
                this._strikeSlam(clamp(data.strikes || (this.prevStrikes + 1), 1, 3));
                break;
            case 'triple_strike':
                this._tripleStrike();
                if (data.steal) this._teamFx(data.steal.team, 1.16, 1.8);
                break;
            case 'steal_fail':
                this.lastStealFailAt = t;
                this._centerX();
                break;
            case 'award': {
                // after a failed steal the X goes first, then the bank flies to the team
                const delay = data.awardAt ?? (t - this.lastStealFailAt < 1.5 ? 1.2 : 0);
                this.awardInFlight = true;
                this._later(delay, () => this._award(data.team, data.points || 0), 'award');
                break;
            }
            case 'timeup':
                this._startFx(2, 0);
                this._redTint(0.35, 0.8);
                break;
            case 'repeat':
                this._startFx(2, 0);
                break;
            case 'final_win':
                this._later(data.celebrateAt ?? 1, () => this._celebrate(6, this.state?.teams?.[this.state.final?.team]?.color), 'celebrate');
                break;
            case 'results': {
                const w = data.winner && this.state?.teams?.[data.winner];
                // celebrateAt: the board times it to the cymbal of the drum roll
                this._later(data.celebrateAt ?? 0.6, () => {
                    if (this.state?.phase === 'results') this._celebrate(w ? 7 : 3, w?.color);
                }, 'results');
                break;
            }
            default:
                break;
        }
    }

    _resetReactions() {
        for (const tag of ['award', 'buzz', 'team', 'tint', 'slight', 'celebrate']) this.tweens.cancel(tag);
        this.buzz = null;
        this.neonPulse = 0;
        this.cameraHitT = 1;
        this.lastStealFailAt = -10;
        this.giantXs.forEach((x, i) => {
            this.tweens.cancel('x' + i);
            x.group.visible = false;
        });
        this.pendingLamps.clear();
        this.awardInFlight = false;
        this.orbs.forEach(o => { o.sprite.visible = false; });
        this.confetti.reset();
        this.lightShow.until = 0;
        this.fx.type = 0;
        this.tintAmount = this.strikeLight.intensity = 0;
    }

    _later(delay, fn, tag) {
        if (delay <= 0) { fn(); return; }
        this.tweens.add({ tag, dur: 0.001, delay, update: () => {}, done: fn });
    }

    // bulb-wall effect: 1 correct, 2 wrong, 3 award, 4 team colour; also drives the moving heads
    _startFx(type, lightDur, color, origin) {
        this.bulbMat.uniforms.uOrigin.value.set(origin?.x ?? 0, origin?.y ?? -0.3);
        const t = this.timer.getElapsed();
        this.fx = { type, t0: t };
        if (color) {
            this.bulbMat.uniforms.uTeam.value.set(color);
            this.backdrop.material.uniforms.uTeam.value.set(color);
        }
        // light-show mode 5 = beams in the team colour (mode 4 is the logo side)
        if (lightDur) this.lightShow = { until: t + lightDur, mode: type === 4 ? 5 : type, t0: t, color: new THREE.Color(color || '#ffffff') };
    }

    _teamFx(teamKey, delay, lightDur = 1.2) {
        const color = this.state?.teams?.[teamKey]?.color || TEAM_COLOR_FALLBACK[teamKey];
        if (!color) return;
        this._later(delay, () => {
            this._startFx(4, lightDur, color, this.scoreScreens[teamKey].screen.position);
            this._sweep(this.scoreScreens[teamKey].screen);
        }, 'team');
    }

    _celebrate(seconds, accent) {
        this.confetti.burst(seconds, { accent });
        this._startFx(3, 4.0, accent);
    }

    _redTint(peak, dur) {
        this.backdrop.material.uniforms.uTint.value.setRGB(1.0, 0.1, 0.15);
        this.tweens.cancel('tint');
        this.tweens.add({ tag: 'tint', dur, update: (k, raw) => { this.tintAmount = peak * Math.pow(1 - raw, 1.5); } });
    }

    _sweep(mesh, delay = 0) {
        const uniform = mesh.material.uniforms.uSweep;
        const tag = 'sweep' + mesh.id;
        this.tweens.cancel(tag);
        uniform.value = -1;
        this.tweens.add({
            tag, dur: 0.55, delay,
            update: k => { uniform.value = lerp(-0.3, 1.3, k); },
            done: () => { uniform.value = -1; }
        });
    }

    _flipCard(card, tag, open, delay, scored) {
        const from = card.group.rotation.x;
        const to = open ? -Math.PI : 0;
        this.tweens.cancel(tag);
        this.tweens.add({
            tag, dur: 0.58, delay,
            ease: t => ease.outBackSoft(t * (0.25 + 0.75 * t)),
            update: k => { card.group.rotation.x = lerp(from, to, k); }
        });
        if (scored) this._sweep(card.back, delay + 0.19);
        if (open) this.tweens.add({
            tag, dur: 0.8, delay,
            update: k => { this.neonPulse = Math.max(this.neonPulse, Math.sin(k * Math.PI)); }
        });
    }

    // Answers ↔ final grid: rows fold away and the others unfold in their place
    _setBoardMode(mode, immediate) {
        this.boardMode = mode;
        const toFinal = mode === 'final';
        const fold = (group, to, delay, tag) => {
            this.tweens.cancel(tag);
            if (immediate) {
                group.scale.y = Math.max(0.0001, to);
                group.visible = to > 0;
                return;
            }
            const from = group.scale.y;
            group.visible = true;
            this.tweens.add({
                tag, dur: 0.35, delay, ease: to ? ease.outBack : ease.inCubic,
                update: k => { group.scale.y = Math.max(0.0001, lerp(from, to, k)); },
                done: () => { group.visible = to > 0; }
            });
        };
        this.cards.forEach((c, i) => fold(c.group, toFinal ? 0 : 1, c.row * 0.06 + (toFinal ? 0 : 0.4), `fold${i}`));
        this.finalTiles.forEach((t, i) => fold(t.group, toFinal ? 1 : 0, t.slot * 0.06 + (toFinal ? 0.4 : 0), `ffold${i}`));
    }

    _questionTransition(repaint) {
        const u = this.questionScreen.material.uniforms.uBoost;
        const base = 1.12;
        this.tweens.cancel('qfade');
        this.tweens.add({
            tag: 'qfade', dur: 0.28, ease: ease.inQuad,
            update: k => { u.value = base * (1 - k); },
            done: () => {
                repaint();
                this.tweens.add({ tag: 'qfade', dur: 0.4, ease: ease.outCubic, update: k => { u.value = base * k; } });
            }
        });
    }

    _roundChangeFx(reverse) {
        this._startFx(1, 1.2);
        if (reverse) {
            this.backdrop.material.uniforms.uTint.value.setRGB(0.7, 0.45, 1.0);
            this.tweens.add({ tag: 'tint', dur: 1.6, update: k => { this.tintAmount = Math.sin(k * Math.PI) * 0.4; } });
        }
    }

    _strikeSlam(lampIndex1) {
        const idx = lampIndex1 - 1;
        this.pendingLamps.add(idx);
        this.lamps[idx].lit = false;
        this._flyX(this.giantXs[idx], 0, idx, 0, 1.0);
        this._strikeCommon(0.6, 0.45);
    }

    _tripleStrike() {
        [0, 1, 2].forEach(i => {
            this.pendingLamps.add(i);
            this.lamps[i].lit = false;
        });
        // Each hit of the triple drum phrase gets its own strike.
        this.giantXs.forEach((x, i) => this._flyX(x, (i - 1) * 3.6, i, [0, 0.18, 0.39][i], 0.62, 0.70, 4.5));
        this._strikeCommon(1.4, 0.6);
    }

    // a failed steal: one big X in the middle that fades away (all lamps are already lit)
    _centerX() {
        const x = this.giantXs[1];
        const g = x.group;
        this.tweens.cancel('x1');
        g.visible = true;
        g.position.set(0, 0.4, 6.0);
        this.tweens.add({
            tag: 'x1', dur: 0.14, ease: ease.outBack,
            update: k => { g.scale.setScalar(lerp(1.6, 1.0, k)); g.rotation.z = lerp(0.25, 0, k); }
        });
        this.tweens.add({ tag: 'x1', dur: 0.9, delay: 0.14, update: (k, raw) => { x.mat.emissiveIntensity = 0.62 + 0.15 * Math.cos(raw * Math.PI * 2); } });
        this.tweens.add({
            tag: 'x1', dur: 0.35, delay: 1.04, ease: ease.inCubic,
            update: k => { g.scale.setScalar(lerp(1.0, 0.01, k)); },
            done: () => { g.visible = false; }
        });
        this._strikeCommon(0.9, 0.5);
    }

    _strikeCommon(holdDur, tintPeak) {
        this._startFx(2, 0);
        this.backdrop.material.uniforms.uTint.value.setRGB(1.0, 0.1, 0.15);
        this.tweens.cancel('tint');
        this.tweens.add({ tag: 'tint', dur: holdDur + 0.6, update: (k, raw) => { this.tintAmount = tintPeak * Math.pow(1 - raw, 1.5); } });
        this.tweens.cancel('slight');
        this.tweens.add({ tag: 'slight', dur: holdDur + 0.5, update: (k, raw) => { this.strikeLight.intensity = 90 * Math.pow(1 - raw, 2) * (0.85 + 0.15 * Math.sin(raw * 60)); } });
        this.cameraHitT = 0;
    }

    _flyX(x, startX, lampIdx, delay, holdDur, scaleMul = 1, startZ = 6.0) {
        const g = x.group;
        const lamp = this.lamps[lampIdx];
        const startPos = new THREE.Vector3(startX, 0.4, startZ);
        const endPos = lamp.group.getWorldPosition(new THREE.Vector3());
        endPos.z += 0.15;
        this.tweens.cancel(`x${lampIdx}`);
        this.tweens.add({
            tag: `x${lampIdx}`, dur: 0.14, delay, ease: ease.outBack,
            update: k => {
                g.visible = true;
                g.position.copy(startPos);
                g.scale.setScalar(lerp(1.22, 1.0, k) * scaleMul);
                g.rotation.z = lerp(0.25, 0, k);
            }
        });
        this.tweens.add({
            tag: `x${lampIdx}`, dur: holdDur, delay: delay + 0.14,
            update: (k, raw) => { x.mat.emissiveIntensity = 0.62 + 0.15 * Math.cos(raw * Math.PI * 2); }
        });
        this.tweens.add({
            tag: `x${lampIdx}`, dur: 0.45, delay: delay + 0.14 + holdDur, ease: ease.inCubic,
            update: k => {
                g.position.lerpVectors(startPos, endPos, k);
                g.scale.setScalar(lerp(1.0 * scaleMul, L.lamp.size / 4.4, k));
            },
            done: () => {
                g.visible = false;
                this.pendingLamps.delete(lampIdx);
                lamp.lit = lampIdx < this.prevStrikes || (this.state && lampIdx < (this.state.strikes || 0));
                lamp.level = 1.4;
            }
        });
    }

    _award(teamKey, points) {
        const key = this.scoreScreens[teamKey] ? teamKey : (this.state?.activeTeam || 'team1');
        const s = this.scoreScreens[key];
        this.awardInFlight = true;
        const from = this.bankScreen.getWorldPosition(new THREE.Vector3());
        const to = s.screen.getWorldPosition(new THREE.Vector3());
        from.z += 0.25;
        to.z += 0.44;
        const arc = new THREE.QuadraticBezierCurve3(from, new THREE.Vector3(to.x * 0.77, from.y + 0.3, 1.4), to);
        const accent = new THREE.Color(s.color);
        this._sweep(this.bankScreen);
        this.orbs.forEach(({ sprite, mat }, i) => {
            sprite.visible = true;
            mat.color.setRGB(3.2, 2.4, 1.1).lerp(accent, i / this.orbs.length);
        });

        // Sample a fixed duration of the same path for the tail. No history
        // buffer, so its length is independent of frame rate.
        this.tweens.add({
            tag: 'award', dur: 0.79,
            update: t => {
                this.orbs.forEach(({ sprite, mat }, i) => {
                    const trail = i / this.orbs.length;
                    const u = clamp((t - 0.23 * trail) / 0.77, 0, 1);
                    arc.getPoint(u * u * (3 - 2 * u), sprite.position);
                    mat.opacity = Math.sin(Math.PI * u) * (1 - trail);
                });
            },
            done: () => {
                this.orbs.forEach(o => { o.sprite.visible = false; });
                this.awardInFlight = false;
                const st = this.state;
                this.bankCounter.set(st?.roundBank ?? 0, 0.68);
                s.counter.set(st?.teams?.[key]?.score ?? (s.counter.to + points), 0.68);
                this._sweep(s.screen);
                this._startFx(3, 3.2, s.color);
                this.confetti.burst(1.2, { rate: 160, accent: s.color });
                this.tweens.add({ tag: 'award', dur: 0.86, update: k => {
                    s.level = 1 + 1.8 * (1 - k) * Math.abs(Math.sin(k * Math.PI * 3));
                } });
            }
        });
    }

    // ----------------------------------------------------------------- frame
    _resize() {
        const w = this.container.clientWidth || window.innerWidth;
        const h = this.container.clientHeight || window.innerHeight;
        const aspect = w / h;
        const quality = QUALITY[this.qualityLevel];
        const dpr = Math.min(window.devicePixelRatio || 1, quality.width / Math.max(w, h), quality.dpr);
        // Keep the text at native resolution. On UHD, avoid allocating two
        // four-sample half-float render targets (hundreds of MB each).
        const samples = w * h * dpr * dpr > 4000000 ? 0 : Math.min(quality.samples, this.renderer.capabilities.maxSamples);
        for (const target of [this.composer.readBuffer, this.composer.writeBuffer]) {
            if (target.samples !== samples) {
                target.samples = samples;
                target.dispose();
            }
        }
        this.renderer.setPixelRatio(dpr);
        this.renderer.setSize(w, h);
        this.composer.setPixelRatio(dpr);
        this.composer.setSize(w, h);
        // Keep the halo width consistent on large displays. At low quality
        // only the blur chain runs below native HD resolution.
        const bloomScale = Math.min(1, (this.qualityLevel === 'low' ? 1280 : 1920) / (w * dpr));
        if (bloomScale < 1) this.bloomPass.setSize(w * dpr * bloomScale, h * dpr * bloomScale);
        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();
        this.camDist = aspect < 1.75 ? L.cam.dist * (1.75 / aspect) : L.cam.dist;
    }

    _autoQuality(rawDt, t) {
        if (this.qualityLocked || this.qualitySetting !== 'auto' || document.hidden || rawDt > 0.25) return;
        const p = this.perf;
        if (t < 4) return;                       // warm-up: shaders compile, fonts load
        p.acc += rawDt;
        p.frames++;
        if (t - p.since < 2.5) return;
        const avg = p.acc / Math.max(1, p.frames);
        p.acc = 0;
        p.frames = 0;
        p.since = t;
        const i = QUALITY_ORDER.indexOf(this.qualityLevel);
        if (avg > 0.024 && i < QUALITY_ORDER.length - 1 && t - p.lastChange > 4) {
            p.lastChange = t;
            this.qualityLevel = QUALITY_ORDER[i + 1];
            this._buildComposer();
            this._resize();
        }
    }

    _frame() {
        if (this.disposed) return;
        this._raf = requestAnimationFrame(this._loop);
        this.timer.update();
        const rawDt = this.timer.getDelta();
        // animation time follows real time down to ~10 fps (weak laptops), longer gaps (a hidden tab) are capped
        const dt = Math.min(rawDt, 0.1);
        const t = this.timer.getElapsed();
        const tStart = performance.now();

        this.tweens.update(dt);
        this.bankCounter.tick(dt, t);
        for (const key of ['team1', 'team2']) this.scoreScreens[key].counter.tick(dt, t);
        this.confetti.update(dt, t);

        // countdown on the info screen + a callback each second for the tick sound
        if (this.countdown) {
            this._paintInfo();
            if (this.countdown.running) {
                const sec = Math.ceil(Math.max(0, this.countdown.endsAt - Date.now()) / 1000);
                if (sec !== this.lastTickSecond) {
                    this.lastTickSecond = sec;
                    if (this.onTick) this.onTick(sec);
                }
            }
        }

        // camera: slow sway (a handheld-ish drift) + one downward hit on a strike
        const drifting = this.opts.motion && (this.splash || (!this.questionShown && this.boardMode !== 'final'));
        const sway = this.sway = lerp(this.sway ?? 0, drifting ? 1 : 0, 1 - Math.exp(-dt * 3));
        let hitY = 0;
        if (this.cameraHitT < 1) {
            this.cameraHitT = Math.min(1, this.cameraHitT + dt / 0.35);
            hitY = (this.opts.motion ? -0.07 : 0) * Math.sin(this.cameraHitT * Math.PI * 2) * (1 - this.cameraHitT);
        }
        const cam = this.camera;
        const sx = Math.sin(t * 2 * Math.PI / 19) * 0.45 * sway;
        const sy = Math.sin(t * 2 * Math.PI / 23 + 1.3) * 0.16 * sway;
        const lift = this.frameT * 0.3;          // the lowered question screen fits in frame
        cam.position.set(sx, L.cam.y + lift + sy + hitY, this.camDist + this.camDolly + this.frameT * 0.9 + Math.sin(t * 2 * Math.PI / 15) * 0.18 * sway);
        cam.lookAt(sx * 0.35, L.cam.y + lift + sy * 0.4 + hitY * 0.5, 0);
        // title side: the letters slowly turn a little so their depth shows. Frozen while the
        // board faces the camera, otherwise they poked through the wall over the answers.
        if (this.title) {
            const k = THREE.MathUtils.smoothstep(this.flipT, 0.55, 1.0);
            // the name is wide: a small swing, or its ends sink into the wall
            this.title.rotation.y = Math.sin(t * 2 * Math.PI / 7) * 0.08 * k;
            this.title.rotation.x = (-0.06 + Math.sin(t * 2 * Math.PI / 9 + 1) * 0.04) * k;
        }

        // bulb wall + backdrop
        const bu = this.bulbMat.uniforms;
        bu.uTime.value = t;
        const fxT = t - this.fx.t0;
        const fxDur = this.fx.type === 3 ? 4.0 : 2.0;
        bu.uFx.value = fxT < fxDur ? this.fx.type : 0;
        bu.uFxT.value = fxT;
        const bd = this.backdrop.material.uniforms;
        bd.uTime.value = t;
        bd.uTintAmount.value = this.tintAmount;
        bd.uFx.value = bu.uFx.value;
        bd.uFxT.value = fxT;

        // neon: idle pulse + reveal pulse
        this.neonPulse = Math.max(0, this.neonPulse - dt * 1.5);
        const neonV = 0.96 + 0.04 * Math.sin(t * 2 * Math.PI / 2.2) + this.neonPulse * 0.5;
        this.mat.neon.color.setRGB(2.8 * neonV, 1.0 * neonV, 0.13 * neonV);

        // strike lamps
        this.lamps.forEach(lamp => {
            const target = lamp.lit ? 1 : 0;
            lamp.level = lerp(lamp.level, target, Math.min(1, dt * 12));
            if (lamp.lit && lamp.level < 1.0) lamp.level = Math.max(lamp.level, target);
            const pulse = lamp.lit ? 0.85 + 0.15 * Math.sin(t * 2 * Math.PI) : 0;
            lamp.mat.emissiveIntensity = Math.min(0.5, lamp.level * (0.3 * pulse + 0.1));
            lamp.mat.color.setRGB(0.10 + lamp.level * 0.6, 0.008, 0.012);
            lamp.halo.opacity = Number(lamp.group.visible) * Math.min(1, lamp.level) * (0.18 + 0.08 * pulse);
        });

        // wing outline: dim bronze line, or the team's colour as neon + soft halo when it is their turn
        const tc = this._teamColor || (this._teamColor = new THREE.Color());
        for (const key of ['team1', 'team2']) {
            const s = this.scoreScreens[key];
            const idle = s.target > 0 ? 0.9 + 0.1 * Math.sin(t * 2 * Math.PI / 1.8) : 0;
            s.level = s.level > 1.05 ? Math.max(idle, s.level - dt * 3) : lerp(s.level, idle, Math.min(1, dt * 6));
            tc.set(s.color);
            const lv = Math.min(1, s.level);
            s.glowMat.color.setRGB(lerp(0.3, tc.r * 2.2, lv), lerp(0.1, tc.g * 2.2, lv), lerp(0.02, tc.b * 2.2, lv));
            s.haloMat.color.copy(tc);
            s.haloMat.opacity = 0.32 * s.level;
        }

        // moving heads: off in idle, sweeping during a light show
        const show = this.lightShow;
        const splashShow = this.splash || this.flipT > 0.02;
        const active = t < show.until || splashShow;
        const showT = t - (splashShow && t >= show.until ? 0 : show.t0);
        this.fixtures.forEach((f, i) => {
            const target = active ? 1 : 0;
            f.strength = lerp(f.strength, target, Math.min(1, dt * (active ? 8 : 3)));
            const mode = (splashShow && t >= show.until) ? 4 : show.mode;
            const speed = mode === 3 ? 2.6 : mode === 4 ? 1.6 : 3.4;
            const swing = active || f.strength > 0.02 ? Math.sin(showT * speed + f.phase) : 0;
            // pan toward the wall centre, tilt back so the beam grazes the wall
            f.head.rotation.z = f.side * 0.22 + swing * (splashShow ? 0.39 : 0.55);
            f.head.rotation.x = -0.31 + Math.cos(showT * speed * 0.7 + f.phase) * 0.10 * f.strength;
            f.coneMat.uniforms.uStrength.value = f.strength;
            f.coneMat.uniforms.uTime.value = t;
            if (mode === 3) {
                if (i % 2) f.coneMat.uniforms.uColor.value.copy(show.color);
                else f.coneMat.uniforms.uColor.value.setRGB(1., 0.73, 0.32);
            } else if (mode === 4) {
                f.coneMat.uniforms.uColor.value.setRGB(1.0, 0.85, 0.55);
            } else if (mode === 5) {
                f.coneMat.uniforms.uColor.value.copy(show.color);
            } else {
                f.coneMat.uniforms.uColor.value.setRGB(0.75, 0.9, 1.0);
            }
            const lensV = 0.15 + f.strength * 3.0;
            f.lensMat.color.copy(f.coneMat.uniforms.uColor.value).multiplyScalar(lensV);
        });

        this.renderer.info.reset();
        this.composer.render();
        this._autoQuality(rawDt, t);

        if (this.debugEl && (this._dbgTick = ((this._dbgTick || 0) + 1) % 15) === 0) {
            const info = this.renderer.info.render;
            this.debugEl.textContent = `calls ${info.calls}  tris ${info.triangles}  cpu ${(performance.now() - tStart).toFixed(1)}ms  frame ${(rawDt * 1000).toFixed(1)}ms  ${this.renderer.domElement.width}x${this.renderer.domElement.height}  q:${this.qualityLevel}${this.qualitySetting === 'auto' ? ' (auto)' : ''}`;
        }
    }

    // ----------------------------------------------------------------- teardown
    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        cancelAnimationFrame(this._raf);
        window.removeEventListener('resize', this._onResize);
        document.fonts?.removeEventListener?.('loadingdone', this._onFontsDone);
        this.tweens.clear();

        this.scene.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
            for (const m of mats) {
                if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u?.value?.isTexture) u.value.dispose();
                if (m.map) m.map.dispose();
                m.dispose();
            }
        });
        Object.values(this.screens).forEach(s => s.dispose());
        this.cards.forEach(c => { c.frontTex?.dispose(); c.backTex?.dispose(); });
        this.finalTiles.forEach(c => { c.frontTex?.dispose(); c.backTex?.dispose(); });
        this.confetti.dispose();
        this.envTex?.dispose();
        this.orbTex?.dispose();
        this.bloomPass.dispose();
        this.outputPass.dispose?.();
        this.composer.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
        this.renderer.domElement.remove();
        this.debugEl?.remove();
        this.timer.dispose?.();
        if (window.__feudStage === this) delete window.__feudStage;
    }
}
