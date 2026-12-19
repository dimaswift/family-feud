// Tiny time-based tween helper for the 3D board. Everything is driven by
// elapsed/duration + easing so it stays deterministic at any frame rate.

export const ease = {
    linear: t => t,
    inQuad: t => t * t,
    outQuad: t => 1 - (1 - t) * (1 - t),
    inOutCubic: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    inCubic: t => t * t * t,
    outCubic: t => 1 - Math.pow(1 - t, 3),
    outQuart: t => 1 - Math.pow(1 - t, 4),
    outBack: t => {
        const c1 = 1.70158, c3 = c1 + 1;
        return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    },
    // overshooting flip: goes slightly past 1 and settles
    outBackSoft: t => {
        const c1 = 0.9, c3 = c1 + 1;
        return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    },
    outElastic: t => {
        if (t === 0 || t === 1) return t;
        return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI) / 3) + 1;
    }
};

export const clamp01 = v => Math.min(1, Math.max(0, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export class Tweens {
    constructor() {
        this.list = [];
    }

    /**
     * @param {object} o
     * @param {number} o.dur seconds
     * @param {number} [o.delay] seconds
     * @param {(t:number)=>number} [o.ease]
     * @param {(k:number, raw:number)=>void} o.update eased progress 0..1
     * @param {()=>void} [o.done]
     * @param {string} [o.tag] tag to cancel by
     */
    add(o) {
        const tw = {
            t: -(o.delay || 0),
            dur: Math.max(0.0001, o.dur),
            ease: o.ease || ease.linear,
            update: o.update,
            done: o.done,
            tag: o.tag || null,
            finished: false
        };
        this.list.push(tw);
        return tw;
    }

    cancel(tag) {
        for (const tw of this.list) if (tw.tag === tag) tw.finished = true;
    }

    update(dt) {
        for (const tw of this.list) {
            if (tw.finished) continue;
            tw.t += dt;
            if (tw.t < 0) continue;
            const raw = clamp01(tw.t / tw.dur);
            tw.update(tw.ease(raw), raw);
            if (raw >= 1) {
                tw.finished = true;
                if (tw.done) tw.done();
            }
        }
        if (this.list.length > 32 || this.list.some(t => t.finished)) {
            this.list = this.list.filter(t => !t.finished);
        }
    }

    clear() {
        this.list.length = 0;
    }
}

// Animated number that repaints a screen while counting. Call tick(dt) each frame.
export class Counter {
    constructor(initial, onChange) {
        this.value = initial;
        this.shown = initial;
        this.from = initial;
        this.to = initial;
        this.t = 1;
        this.dur = 0.5;
        this.onChange = onChange;
        this.lastPaint = -1;
    }

    set(target, dur = 0.5) {
        if (target === this.to) return;
        this.from = this.shown;
        this.to = target;
        this.t = 0;
        this.dur = dur;
    }

    snap(target) {
        this.from = this.to = this.shown = target;
        this.t = 1;
        this.onChange(target);
    }

    tick(dt, now) {
        if (this.t >= 1) return;
        this.t = Math.min(1, this.t + dt / this.dur);
        const k = ease.outQuart(this.t);
        const v = Math.round(lerp(this.from, this.to, k));
        // cap repaints at ~30/s while counting, always paint the final value
        if (v !== this.shown && (this.t >= 1 || now - this.lastPaint > 1 / 30)) {
            this.shown = v;
            this.lastPaint = now;
            this.onChange(v);
        } else if (this.t >= 1 && this.shown !== this.to) {
            this.shown = this.to;
            this.onChange(this.to);
        }
    }
}
