import * as THREE from 'three';

const DEFAULT_PALETTE = ['#FFBC38', '#FFD76A', '#FFEAB4', '#EAA034'];
const rand = (a, b) => a + Math.random() * (b - a);
const DRAG = 2.3;
const FLOOR = -4.85;

// A shallow bend catches the studio lights along a travelling strip as the foil rolls.
function foilGeometry() {
    const geo = new THREE.PlaneGeometry(1, 1, 3, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setZ(i, 0.32 * (0.25 - x * x));
    }
    geo.computeVertexNormals();
    return geo;
}

export class Confetti {
    constructor(scene, count = 380, palette = DEFAULT_PALETTE) {
        this.count = count;
        this.palette = palette;
        const foil = new THREE.MeshStandardMaterial({
            side: THREE.DoubleSide, fog: false, roughness: 0.23, metalness: 0.63, envMapIntensity: 1.65
        });
        this.mesh = new THREE.InstancedMesh(foilGeometry(), foil, count);
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 6;
        scene.add(this.mesh);
        this.parts = Array.from({ length: count }, () => ({ color: new THREE.Color() }));
        this.dummy = new THREE.Object3D();
        this.reset();
    }

    reset() {
        this.remaining = 0;
        this.acc = 0;
        this.alive = 0;
        this.side = 1;
        this.mesh.count = 0;
        this.mesh.visible = false;
    }

    /** A short volley for the bank or a sustained pair of fountains for the winner. */
    burst(seconds, { rate = 200, accent } = {}) {
        if (!(seconds > 0 && rate > 0 && this.count > 0)) return;
        this.remaining = Math.max(this.remaining, seconds);
        // Spread the pool across the flight time so a long celebration never stalls.
        this.rate = Math.min(rate, this.count / Math.min(this.remaining, 4));
        this.accent = accent;
        this.mesh.visible = true;
    }

    _spawn(age) {
        const p = this.parts[this.alive++];
        p.age = age;
        this.side *= -1;
        p.side = this.side;
        p.phase = rand(0, Math.PI * 2);
        p.flutter = rand(3.2, 6);
        p.spin = rand(3, 8) * (Math.random() < 0.5 ? -1 : 1);
        p.length = rand(0.09, 0.205);
        p.width = p.length * rand(0.26, 0.62);
        p.speed = rand(23, 34);
        p.fall = rand(3.5, 4.7);
        // The wide spray passes behind the set. Only the outer jets pass in front,
        // beyond the score glass, so moving foil cannot obscure text or numbers.
        const front = Math.random() < 0.2;
        p.z = front ? rand(1.1, 1.65) : rand(-1.65, -0.65);
        p.x = front ? rand(8.15, 8.32) : rand(8.4, 9.1);
        p.vx = front ? rand(0, 1.35) : rand(-10, 2.5);
        const tint = this.accent != null && Math.random() < 0.42;
        p.color.set(tint ? this.accent : this.palette[Math.floor(Math.random() * this.palette.length)]);
    }

    update(dt) {
        if (!this.mesh.visible || dt <= 0) return;
        if (this.remaining > 0) {
            const span = Math.min(dt, this.remaining);
            this.remaining -= span;
            this.acc += this.rate * span;
            const n = Math.floor(this.acc + 1e-9);
            this.acc = Math.max(0, this.acc - n);
            for (let j = n - 1; j >= 0 && this.alive < this.count; j--) {
                // Fractional birth times keep each jet smooth even on a slow projector.
                this._spawn((this.acc + j) / this.rate - span);
            }
        }

        const d = this.dummy;
        for (let i = 0; i < this.alive;) {
            const p = this.parts[i];
            // Closed form for gravity and linear drag, independent of the frame step.
            p.age += dt;
            const age = p.age;
            const travel = (1 - Math.exp(-DRAG * age)) / DRAG;
            const y = FLOOR + (p.speed + p.fall) * travel - p.fall * age;
            if (y < FLOOR) {
                // Keep live instances contiguous; no searches, allocations or hidden draws.
                this.parts[i] = this.parts[--this.alive];
                this.parts[this.alive] = p;
                continue;
            }
            const flutter = Math.sin(p.phase + age * p.flutter);
            const x = p.x + (p.vx + 0.56 * flutter) * travel;
            // A non-zero scale keeps normals valid on the exact birth frame.
            const size = Math.max(0.01, THREE.MathUtils.smoothstep(y, FLOOR, FLOOR + 0.85));
            d.position.set(p.side * x, y, p.z + 0.18 * Math.cos(p.phase + age * 2));
            d.rotation.set(p.phase + age * p.spin, 0.85 * flutter, p.phase + p.spin * travel + 1.5 * age);
            d.scale.set(p.length * size, p.width * size, p.length * size);
            d.updateMatrix();
            this.mesh.setMatrixAt(i, d.matrix);
            this.mesh.setColorAt(i, p.color);
            i++;
        }
        this.mesh.count = this.alive;
        if (this.alive) {
            this.mesh.instanceMatrix.needsUpdate = true;
            this.mesh.instanceColor.needsUpdate = true;
        } else if (this.remaining <= 0) {
            this.mesh.visible = false;
        }
    }

    dispose() {
        this.reset();
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
        this.mesh.dispose();
    }
}
