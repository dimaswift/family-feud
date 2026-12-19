// Sounds and music of the board.
//
// Everything is a real recording: the library shipped with the game (client/public/sounds/lib,
// described by catalog.json) plus the host's own files from the "sounds" folder next to the exe,
// both listed by GET /api/sounds. Every moment of the game is a "slot" (correct answer, strike,
// theme music...) with several candidates; the host picks one on the remote's sounds page
// (settings.sounds), the first candidate is the default.
//
// Short accents are decoded ahead of time. Stream long tracks through WebAudio
// so the board can start playing before the whole recording is in memory.

export const MUSIC_SLOTS = { theme: 'music-theme', round: 'music-round', final: 'music-final', victory: 'music-victory' };
const SCENE_GAIN = { theme: 1, round: 1, final: 1, victory: 1 };
const LOOP_XF = 2.2;            // seconds of crossfade where a track loops back to its start
const PREVIEW_SECONDS = 45;     // music tried from the remote plays this long on the board
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

function rampTo(param, ctx, value, seconds) {
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + Math.max(0.02, seconds));
}

// A scene owns its playback, so switching scenes can also cancel a pending start.
class MusicTrack {
    constructor(mgr, url, { gain = 1, fadeIn = 1.5, delay = 0, loop = true, seamless = false, dest = null } = {}) {
        this.mgr = mgr;
        this.ctx = mgr.ctx;
        this.url = url;
        this.loop = loop;
        this.seamless = loop && seamless;
        this.voices = new Set();
        this.stopping = false;
        this.out = this.ctx.createGain();
        this.out.gain.value = gain;
        this.out.connect(dest || mgr.duckGain);
        this.startTimer = setTimeout(() => this._spawn(fadeIn), Math.max(0, delay) * 1000);
    }

    _spawn(fadeIn) {
        if (this.stopping) return;
        const el = new Audio();
        el.preload = 'auto';
        // The studio mixes already end on a downbeat. Only crossfade user
        // tracks, as overlapping two drum grooves would put them out of time.
        el.loop = this.seamless;
        el.src = this.url;
        let src;
        try {
            src = this.ctx.createMediaElementSource(el);
        } catch (e) {
            return;
        }
        const g = this.ctx.createGain();
        src.connect(g);
        g.connect(this.out);
        if (fadeIn > 0.05) {
            g.gain.value = 0;
            el.addEventListener('playing', () => {
                if (!this.stopping) rampTo(g.gain, this.ctx, 1, fadeIn);
            }, { once: true });
        }
        const voice = { el, src, g, next: false };
        this.voices.add(voice);
        el.addEventListener('timeupdate', () => {
            if (!this.loop || this.seamless || voice.next || this.stopping) return;
            const d = el.duration;
            if (Number.isFinite(d) && d > LOOP_XF * 4 && el.currentTime >= d - LOOP_XF) {
                voice.next = true;
                this._spawn(0.4);
                this._fade(voice, LOOP_XF);
            }
        });
        el.addEventListener('ended', () => {
            if (this.loop && !voice.next && !this.stopping) {
                voice.next = true;
                this._spawn(0);
            }
            this._drop(voice);
        });
        el.addEventListener('error', () => this._drop(voice));
        this._play(voice);
    }

    _play(voice) {
        const p = voice.el.play();
        if (p && typeof p.catch === 'function') {
            p.catch((err) => { if (err && err.name === 'NotAllowedError') this.mgr._setBlocked(true); });
        }
    }

    // after the browser allowed sound (first click), start what was refused
    resume() {
        for (const v of this.voices) if (v.el.paused && !v.el.ended) this._play(v);
    }

    _fade(voice, seconds) {
        rampTo(voice.g.gain, this.ctx, 0, seconds);
        setTimeout(() => this._drop(voice), seconds * 1000 + 120);
    }

    _drop(voice) {
        if (!this.voices.delete(voice)) return;
        if (!this.loop && !this.stopping && this.mgr.preview?.track === this) this.mgr.stopPreview();
        try { voice.el.pause(); } catch (e) { /* already gone */ }
        voice.el.removeAttribute('src');
        try { voice.el.load(); } catch (e) { /* already gone */ }
        try { voice.src.disconnect(); voice.g.disconnect(); } catch (e) { /* already gone */ }
    }

    setGain(v) {
        if (!this.stopping) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.25);
    }

    stop(fade = 1) {
        if (this.stopping) return;
        this.stopping = true;
        clearTimeout(this.startTimer);
        rampTo(this.out.gain, this.ctx, 0, fade);
        setTimeout(() => {
            for (const v of [...this.voices]) this._drop(v);
            try { this.out.disconnect(); } catch (e) { /* already gone */ }
        }, fade * 1000 + 150);
    }
}

class SoundManager {
    constructor() {
        this.ctx = null;
        this.volume = 0.7;
        this.musicVolume = 0.4;
        this.takeIndex = new Map();
        this.pads = new Map();
        this.musicOn = true;
        this.catalog = null;         // { slots: { slot: { kind, default, candidates: [{ id, url, title, hit? }] } } }
        this.catalogAt = 0;
        this.choices = {};           // slot -> candidate id
        this.choicesKey = '{}';
        this.buffers = new Map();    // url -> AudioBuffer, or null when the file could not be used
        this.loading = new Map();    // url -> Promise
        this.scene = null;
        this.sceneOpts = null;
        this.track = null;           // the music playing now
        this.holds = 0;              // > 0: music silenced for a big moment (drum roll, fanfare)
        this.duck = 1;
        this.dipping = false;
        this.dipLevel = 1;
        this.preview = null;
        this.blocked = false;        // the browser keeps sound off until a click
        this.onBlockedChange = null;
    }

    // Safe to call at any time; browsers that require a click keep the sound off until unlock()
    init() {
        if (this.ctx) {
            this.unlock();
            return;
        }
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx({ latencyHint: 'interactive' });
        this.ctx = ctx;
        // effects and music meet in a soft limiter, so applause + fanfare + music never clip
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -4;
        limiter.knee.value = 4;
        limiter.ratio.value = 8;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.2;
        limiter.connect(ctx.destination);
        this.master = ctx.createGain();
        this.master.connect(limiter);
        this.sfxBus = ctx.createGain();
        this.sfxBus.gain.value = this.volume;
        this.sfxBus.connect(this.master);
        this.musicBus = ctx.createGain();
        this.musicBus.gain.value = this._musicLevel();
        this.musicBus.connect(this.master);
        this.duckGain = ctx.createGain();
        this.duckGain.connect(this.musicBus);
        this.previewBus = ctx.createGain();
        this.previewBus.connect(this.master);
        ctx.onstatechange = () => {
            this._setBlocked(ctx.state !== 'running');
            if (ctx.state === 'running') this._resumeMusic();
        };
        this.unlock();
        setTimeout(() => this._setBlocked(ctx.state !== 'running'), 700);
        this._preload();
        this._applyScene();
    }

    unlock() {
        if (!this.ctx) {
            this.init();
            return;
        }
        if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
        this._resumeMusic();
    }

    _setBlocked(b) {
        if (this.blocked === b) return;
        this.blocked = b;
        if (this.onBlockedChange) this.onBlockedChange(b);
    }

    _resumeMusic() {
        if (this.track) this.track.resume();
        if (this.preview) this.preview.track.resume();
    }

    // ---------------------------------------------------------------- library and choices
    loadCatalog() {
        this.catalogAt = Date.now();
        return fetch('/api/sounds', { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : null))
            .then(cat => {
                if (!cat || !cat.slots) return;
                this.catalog = cat;
                this._preload();
                this._applyScene();
            })
            .catch(() => {});
    }

    setChoices(map) {
        const next = map && typeof map === 'object' ? map : {};
        const key = JSON.stringify(next);
        if (key === this.choicesKey) return;
        this.choicesKey = key;
        this.choices = { ...next };
        this._preload();
        this._applyScene();
    }

    candidate(slot, id) {
        const s = this.catalog?.slots?.[slot];
        if (!s) return null;
        const want = id || this.choices[slot];
        const found = want ? s.candidates.find(c => c.id === want) : null;
        // an unknown choice is probably a file just added to the sounds folder
        if (typeof want === 'string' && want.startsWith('user:') && !found && Date.now() - this.catalogAt > 4000) this.loadCatalog();
        return found || s.candidates.find(c => c.id === s.default) || s.candidates[0] || null;
    }

    _url(slot, id) {
        return this.candidate(slot, id)?.url || null;
    }

    _load(url) {
        if (!this.ctx || !url) return Promise.resolve(null);
        if (this.buffers.has(url)) return Promise.resolve(this.buffers.get(url));
        if (this.loading.has(url)) return this.loading.get(url);
        const p = fetch(url)
            // a missing file is answered with the app page, so check that it really is audio
            .then(r => (r.ok && !/text\/html/.test(r.headers.get('content-type') || '') ? r.arrayBuffer() : null))
            .then(buf => (buf ? this.ctx.decodeAudioData(buf) : null))
            .catch(() => null)
            .then(decoded => {
                this.buffers.set(url, decoded || null);
                this.loading.delete(url);
                return decoded || null;
            });
        this.loading.set(url, p);
        return p;
    }

    _preload() {
        if (!this.ctx || !this.catalog) return;
        for (const [slot, s] of Object.entries(this.catalog.slots)) {
            if (s.kind === 'music') continue;
            const chosen = this.candidate(slot);
            this._load(chosen?.url);
            for (const id of chosen?.takes || []) this._load(this._url(slot, id));
        }
    }

    _nextTake(slot) {
        const c = this.candidate(slot);
        if (!c?.takes?.length) return c;
        const i = (this.takeIndex.get(slot) || 0) % c.takes.length;
        this.takeIndex.set(slot, i + 1);
        return this.candidate(slot, c.takes[i]);
    }

    // Use the actual playhead, including after a loop, rather than a wall-clock
    // metronome. An eighth-note pickup keeps the response within a card flip.
    beatDelay(slot) {
        if (!this.track || !this.musicVolume || !this.volume) return 0;
        const bpm = this.candidate(slot)?.bpm;
        if (!bpm || bpm !== this.candidate(MUSIC_SLOTS[this.scene])?.bpm) return 0;
        const voice = this.track.voices.values().next().value;
        if (!voice || voice.el.paused || voice.el.readyState < 3) return 0;
        const step = 30 / bpm;
        const phase = voice.el.currentTime % step;
        return phase < 0.035 ? 0 : step - phase;
    }

    // is the chosen recording of a slot loaded and ready to play?
    ready(slot) {
        const url = this._url(slot);
        return !!(url && this.buffers.get(url));
    }

    duration(slot) {
        const url = this._url(slot);
        const b = url && this.buffers.get(url);
        return b ? b.duration : (this.candidate(slot)?.seconds || 0);
    }

    // the climax of a sound (the cymbal of a drum roll), seconds from its start
    hitTime(slot) {
        const hit = this.candidate(slot)?.hit;
        return Number.isFinite(hit) ? hit : Math.min(3, this.duration(slot));
    }

    // ---------------------------------------------------------------- effects
    setVolume(v) {
        this.volume = clamp01(v);
        if (this.sfxBus && !this.preview) this.sfxBus.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }

    // Plays an effect: play('ding'), play('applause', { delay: 0.3, gain: 0.8 }).
    // A follow-up can fade the first phrase on a future beat. A correction can
    // still cancel both sources immediately, even while the files are loading.
    play(slot, opts = {}) {
        this.stopPreview();
        const take = this._nextTake(slot);
        const url = take?.url;
        const buf = url ? this.buffers.get(url) : null;
        const handle = {
            duration: buf?.duration ?? take?.seconds ?? 0,
            segue: take?.segue,
            stop(fade = 0.2, wait = 0) {
                this.cut = { fade, at: performance.now() / 1000 + wait };
                this.node?.stop(fade, wait);
            }
        };
        if (!this.ctx) return handle;
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        const delay = Math.max(0, Number(opts.delay) || 0);
        const gain = opts.gain ?? 1;
        if (buf) {
            handle.node = this._playBuffer(buf, gain, delay);
        } else if (url && !this.buffers.has(url)) {
            // still loading (the first seconds after start): play it if it arrives in time
            const asked = performance.now();
            this._load(url).then(b => {
                const late = (performance.now() - asked) / 1000;
                const wait = handle.cut && handle.cut.at - performance.now() / 1000;
                if (!b || late >= delay + 0.4 || (handle.cut && wait <= 0)) return;
                handle.node = this._playBuffer(b, gain, Math.max(0, delay - late));
                if (handle.cut) handle.node.stop(handle.cut.fade, wait);
            });
        }
        return handle;
    }

    // Manual pads use the group's volume but own their sources. Stopping them
    // must not cut off a game cue, release a held victory or reset the timer.
    playPad(slot, channel) {
        if (slot === 'stop') {
            this.stopPads();
            return { seconds: 0 };
        }
        if (!this.ctx || this.ctx.state !== 'running') return { error: 'Нажмите на табло, чтобы включить звук' };
        if (!this.volume) return { error: 'Поднимите громкость «Группа» на пульте' };
        const url = this._url(slot);
        const buf = this.buffers.get(url);
        if (!buf) return { error: this.buffers.has(url) ? 'Не удалось прочитать запись' : 'Звуки ещё загружаются' };

        this.stopPreview();
        this.pads.get(channel)?.stop(0.06);
        const player = this._playBuffer(buf, 0.9, 0, () => {
            if (this.pads.get(channel) !== player) return;
            this.pads.delete(channel);
            this._updateDuck(0.45);
        });
        this.pads.set(channel, player);
        this._updateDuck(0.08);
        return { seconds: buf.duration };
    }

    stopPads() {
        for (const player of this.pads.values()) player.stop(0.1);
        this.pads.clear();
        this._updateDuck(0.35);
    }

    _playBuffer(buffer, gain, delay, onEnded) {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const g = ctx.createGain();
        g.gain.value = gain;
        src.connect(g);
        g.connect(this.sfxBus);
        const at = ctx.currentTime + delay;
        src.start(at);
        src.onended = () => {
            g.disconnect();
            onEnded?.();
        };
        return {
            stop: (fade, wait = 0) => {
                const end = ctx.currentTime + wait;
                if (end < at) { src.stop(); return; }
                g.gain.cancelScheduledValues(ctx.currentTime);
                g.gain.setValueAtTime(g.gain.value, end);
                g.gain.linearRampToValueAtTime(0, end + fade);
                src.stop(end + fade + 0.02);
            }
        };
    }

    // ---------------------------------------------------------------- music
    setMusic(on, volume) {
        const vol = volume === undefined ? this.musicVolume : clamp01(volume);
        if (this.musicOn === !!on && vol === this.musicVolume) return;
        this.musicOn = !!on;
        this.musicVolume = vol;
        if (this.musicBus) this.musicBus.gain.setTargetAtTime(this._musicLevel(), this.ctx.currentTime, 0.1);
        this._applyScene();
    }

    _musicLevel() {
        return this.musicOn ? this.musicVolume : 0;
    }

    // theme | round | final | victory | null. opts apply only if the music changes:
    // { fadeOut, delay, fadeIn } — the old track fades out, the new one comes in after `delay`
    setScene(scene, opts) {
        this.scene = scene || null;
        this.sceneOpts = opts || null;
        this._applyScene();
    }

    _applyScene() {
        if (!this.ctx) return;
        const scene = this.musicOn && this.holds === 0 ? this.scene : null;
        const choice = scene && this.candidate(MUSIC_SLOTS[scene]);
        const url = choice?.url;
        const cur = this.track;
        const o = this.sceneOpts || {};
        this.sceneOpts = null;
        if (cur && cur.url === url) {
            cur.setGain(SCENE_GAIN[scene] ?? 1);
            return;
        }
        if (!cur && !url) return;
        if (cur) cur.stop(o.fadeOut ?? 1.2);
        this.track = url
            ? new MusicTrack(this, url, { seamless: choice.seamless, gain: SCENE_GAIN[scene] ?? 1, fadeIn: o.fadeIn ?? 1.5, delay: o.delay ?? (cur ? 0.4 : 0) })
            : null;
    }

    // Silence the music for a big moment; releaseMusic() brings the scene back from its start
    holdMusic(fadeOut = 0.6) {
        this.holds++;
        this.sceneOpts = { fadeOut };
        this._applyScene();
    }

    releaseMusic(fadeIn = 1.2) {
        if (!this.holds) return;
        this.holds--;
        this.sceneOpts = { fadeIn, delay: 0 };
        this._applyScene();
    }

    // background level while something important happens (countdown, steal): 0..1
    setDuck(level) {
        const v = clamp01(level);
        if (v === this.duck) return;
        this.duck = v;
        this._updateDuck(0.5);
    }

    // a short dip under a stinger or applause
    cancelDip() {
        clearTimeout(this.dipTimer);
        this.dipping = false;
        this._updateDuck(0.65);
    }

    dipMusic(level, seconds, attack = 0.055) {
        clearTimeout(this.dipTimer);
        this.dipping = true;
        this.dipLevel = clamp01(level);
        this._updateDuck(attack);
        this.dipTimer = setTimeout(() => this.cancelDip(), seconds * 1000);
    }

    _updateDuck(time) {
        if (!this.duckGain) return;
        const pads = !this.volume || !this.pads.size ? 1 : this.pads.has('band') ? 0.32 : 0.7;
        const level = this.preview ? 0 : Math.min(this.duck, pads, this.dipping ? this.dipLevel : 1);
        this.duckGain.gain.setTargetAtTime(level, this.ctx.currentTime, time / 3);
    }

    // ---------------------------------------------------------------- trying sounds from the remote
    async previewSound(slot, id) {
        if (!this.ctx) return;
        this.unlock();
        this.stopPreview();
        const request = this.previewRequest;
        const find = () => this.catalog?.slots?.[slot]?.candidates.find(x => x.id === id);
        if (!find()) await this.loadCatalog();
        const c = find();
        if (!c || this.previewRequest !== request) return;
        const music = this.catalog.slots[slot].kind === 'music';
        const level = music ? Math.max(this.musicVolume, 0.35) : this.volume;
        this.sfxBus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.018);
        this.preview = { track: new MusicTrack(this, c.url, {
            gain: level, fadeIn: music ? 0.4 : 0, loop: false, dest: this.previewBus
        }) };
        if (music) this.preview.timer = setTimeout(() => this.stopPreview(), PREVIEW_SECONDS * 1000);
        this._updateDuck(0.1);
    }

    stopPreview() {
        this.previewRequest = (this.previewRequest || 0) + 1;
        const p = this.preview;
        if (!p) return;
        this.preview = null;
        clearTimeout(p.timer);
        p.track.stop(0.08);
        this.sfxBus.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
        this._updateDuck(0.6);
    }

    stopAll() {
        this.stopPads();
        clearTimeout(this.dipTimer);
        this.dipping = false;
        this.duck = 1;
        this._updateDuck(0.05);
        this.scene = null;
        this.holds = 0;
        this.stopPreview();
        if (this.track) {
            this.track.stop(0.4);
            this.track = null;
        }
    }
}

export default new SoundManager();
