import * as THREE from 'three';
import { CANVAS } from './painters.js';

// A canvas-backed texture with a content key: repaint() only redraws when the
// key changes, so state broadcasts never trigger useless uploads.
export class ScreenTexture {
    constructor(kind, renderer) {
        const [w, h] = CANVAS[kind];
        this.kind = kind;
        this.canvas = document.createElement('canvas');
        this.canvas.width = w;
        this.canvas.height = h;
        this.ctx = this.canvas.getContext('2d');
        this.texture = new THREE.CanvasTexture(this.canvas);
        this.texture.colorSpace = THREE.SRGBColorSpace;
        this.texture.generateMipmaps = true;
        this.texture.minFilter = THREE.LinearMipmapLinearFilter;
        this.texture.magFilter = THREE.LinearFilter;
        this.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        this.key = null;
    }

    repaint(key, painter, args) {
        if (key === this.key) return false;
        this.key = key;
        painter(this.ctx, this.canvas.width, this.canvas.height, args || {});
        this.texture.needsUpdate = true;
        return true;
    }

    invalidate() {
        this.key = null;
    }

    dispose() {
        this.texture.dispose();
        this.canvas.width = 1;
        this.canvas.height = 1;
    }
}

// Original diode spacing and contrast, in panel coordinates. A diode remains
// in the same position on the glass as the card turns or the TV resolution changes.
const LED = {
    card:      [78, 18, 0.70],
    finalTile: [78, 15, 0.70],
    question:  [180, 20, 0.65],
    bank:      [44, 23, 0.75],
    info:      [76, 15, 0.60],
    score:     [66, 49, 0.75]
};

// The LEDs sit behind a thin layer of cover glass. The reflected
// softboxes are tied to the viewing direction, so a flipping card catches the
// lights even with the camera locked.
const GLASS = {
    vertexShader: /* glsl */`
        varying vec2 vUv;
        varying vec3 vEye;
        varying vec3 vNormalView;
        void main() {
            vec4 p = modelViewMatrix * vec4(position, 1.);
            vUv = uv;
            vNormalView = normalMatrix * normal;
            vEye = -p.xyz;
            gl_Position = projectionMatrix * p;
        }`,
    fragmentShader: /* glsl */`
        uniform sampler2D map;
        uniform vec3 uLed;
        uniform float uBoost;
        uniform float uAspect;
        uniform float uSweep;
        varying vec2 vUv;
        varying vec3 vEye;
        varying vec3 vNormalView;

        void main() {
            vec3 eye = normalize(vEye);
            vec3 normalV = normalize(vNormalView);
            vec3 reflected = reflect(-eye, normalV);
            float facing = clamp(dot(eye, normalV), 0., 1.);
            vec2 p = vUv - 0.5;
            vec2 d = (0.5 - abs(p)) * vec2(uAspect, 1.);
            float edge = min(d.x, d.y);
            float aa = max(fwidth(edge), 0.001);

            // Preserve strokes on a projector and still mip-filter tilting screens.
            vec3 image = texture2D(map, vUv, -0.42).rgb;
            float light = max(image.r, max(image.g, image.b));
            // Restore the round emitters and the 30% light bleed between
            // them. Fade only when either axis becomes too narrow to resolve.
            vec2 grid = vUv * uLed.xy;
            vec2 pitch = fwidth(grid);
            float pixels = 1. / max(max(pitch.x, pitch.y), 0.00001);
            float amount = uLed.z * smoothstep(2., 4., pixels);
            float gap = smoothstep(0.30, 0.48, length(fract(grid) - 0.5));
            vec3 panel = image * uBoost * (1. - 0.70 * gap * amount);
            panel *= 0.66 + 0.34 * smoothstep(0., 0.052, edge);

            // Cool, angled overhead strip with a thin reflected lower lip.
            float tilt = (reflected.y - 0.18 * reflected.x) * 0.53;
            float line = vUv.y + 0.115 * p.x + 0.13 * p.x * p.x + tilt;
            float footprint = max(fwidth(line), 0.003);
            float window = smoothstep(0.74 - footprint, 0.74 + footprint, line);
            float rim = 1. - smoothstep(0., aa * 0.7 + 0.006, edge);
            float box = 1. - smoothstep(0.02, 0.20, abs(reflected.y - 0.72));
            float side = abs(p.x * uAspect - 0.38 * p.y + reflected.x * 0.4);
            float soft = 1. - smoothstep(0.01, 0.25, abs(side - 0.42 * uAspect));
            float shine = 0.014 * window + 0.014 * soft + 0.105 * box;
            shine += 0.125 * rim * (0.45 + vUv.y);
            shine += 0.24 * pow(1. - facing, 4.);
            // A travelling highlight only at the instant an answer locks in.
            float sweep = 1. - smoothstep(0., 0.19, abs(vUv.x - 0.12 * p.y - uSweep));
            vec3 glass = vec3(0.54, 0.75, 1.) * shine * (1. - 0.7 * light);
            vec3 col = panel + glass + sweep * (0.13 + 0.30 * image);
            // The reflective border catches more stray light than the
            // anti-reflective centre. Alpha is read by the HDR bloom blend.
            float spill = mix(0.64, 0.14, smoothstep(0., 0.13, edge));
            gl_FragColor = vec4(col, spill);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
        }`
};

export function makeScreenMaterial(screen, boost = 1.12) {
    return new THREE.ShaderMaterial({
        uniforms: {
            map: { value: screen.texture },
            uLed: { value: new THREE.Vector3(...LED[screen.kind]) },
            uAspect: { value: screen.canvas.width / screen.canvas.height },
            uBoost: { value: boost },
            uSweep: { value: -1 }
        },
        ...GLASS,
        fog: false
    });
}
