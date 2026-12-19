import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import FeudGame from '../server/FeudGame.js';
import ShowBand from '../client/src/utils/ShowBand.js';
import manager from '../client/src/utils/SoundManager.js';

const lib = new URL('../client/dist/sounds/lib/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('catalog.json', lib), 'utf8'));

// Use the real game and event order without loading or saving the host's session.
class TestGame extends FeudGame {
    restore() {}
    scheduleSave() {}
}

function recording(slot) {
    const group = catalog.slots[slot];
    const find = id => group.candidates.find(c => c.id === id);
    const chosen = find(group.default);
    return chosen.takes ? find(chosen.takes[0]) : chosen;
}

function setup(t) {
    const calls = [];
    const audio = {
        holds: 0,
        volume: 0.7,
        setVolume(value) { this.volume = value; },
        setChoices() {}, setMusic() {}, beatDelay() { return 0; },
        dipMusic(value, seconds) { this.dip = { value, seconds }; },
        cancelDip() { this.dip = null; },
        setDuck(value) { this.duck = value; },
        setScene(scene) { this.scene = scene; },
        holdMusic() { this.holds++; },
        releaseMusic() { this.holds--; },
        play(slot, opts) {
            assert.ok(catalog.slots[slot], slot);
            const { seconds, segue } = recording(slot);
            const call = {
                slot, ...opts, duration: seconds, segue,
                stop(fade, wait = 0) { this.stopped = true; this.wait = wait; }
            };
            calls.push(call);
            return call;
        },
        ready() { return true; },
        hitTime(slot) { return recording(slot).hit; }
    };
    const band = new ShowBand(audio);
    const game = new TestGame({ emit(type, payload) {
        if (type === 'feud_sound') band.event(payload);
        if (type === 'buzz_event') band.buzz(payload);
        if (type === 'game_state') band.sync(payload);
    } });
    t.after(() => {
        band.stop();
        clearTimeout(game.splashTimer);
        game.stopTimer(false);
    });
    const act = (type, payload) => game.handleInput(null, { type: 'feud_' + type, payload });
    return { band, game, act, audio, calls, slots: () => calls.map(c => c.slot) };
}

test('all catalog entries, default tracks and alternate takes ship in the build', () => {
    for (const [slot, s] of Object.entries(catalog.slots)) {
        const ids = new Set(s.candidates.map(c => c.id));
        assert.ok(ids.has(s.default), slot);
        for (const c of s.candidates) {
            assert.ok(statSync(new URL(c.file, lib)).size > 0);
            for (const id of c.takes || []) assert.ok(ids.has(id));
            if (s.kind === 'music') assert.ok(c.file.endsWith('.mp3') && c.seconds > 90);
            c.url = '/sounds/lib/' + c.file;
        }
    }
    manager.catalog = catalog;
    const takes = Array.from({ length: 6 }, () => manager._nextTake('ding'));
    assert.equal(new Set(takes.map(take => take.url)).size, 6);
    assert.ok(takes.every(take => take.seconds > 3 && take.bpm === 120));
    assert.equal(takes[0], manager._nextTake('ding'));
    assert.ok(recording('award').seconds >= 8);
    assert.ok(recording('win').seconds >= 24);
    for (const slot of ['music-round', 'music-final']) {
        assert.equal(recording(slot).bpm, 120);
        assert.equal(recording(slot).seconds % 2, 0);
        assert.ok(recording(slot).seamless);
    }
    manager.setChoices({ ding: 'band-ding-b', 'music-theme': 'mixkit-943' });
    assert.equal(manager._nextTake('ding'), takes[1]);
    assert.equal(manager._nextTake('ding'), takes[1]);
    assert.equal(manager.candidate('music-theme').id, 'on-air');
});

test('accepted changes play once, a reconnect and a repeated action stay silent', t => {
    const { game, act, audio, slots } = setup(t);
    game.broadcastState();
    assert.equal(audio.scene, 'theme');
    act('set_splash', { on: false });
    act('show_question', { on: true });
    act('show_question', { on: true });
    act('set_active_team', { team: 'team2' });
    act('set_music_volume', { volume: 0.3 });
    game.broadcastState();
    assert.equal(audio.scene, 'round');
    assert.deepEqual(slots(), ['round', 'question', 'turn-blue']);
});

test('one button win, one duel, last card leads into the bank, undo stops the crowd', t => {
    const { game, band, act, calls, slots } = setup(t);
    band.buzz({ type: 'winner', team: 'team1' });
    game.buzzWinner('team1');
    game.question().answers.forEach((_, cardIndex) => act('reveal_card', { cardIndex }));
    assert.deepEqual(slots().slice(0, 3), ['turn', 'ding', 'duel']);
    assert.deepEqual(slots().slice(-3), ['ding', 'award', 'applause']);
    assert.ok(calls.at(-2).delay > 0);
    act('undo');
    assert.ok(calls.at(-2).stopped);
    assert.equal(slots().at(-1), 'reset');
});

test('a failed steal pays after the cross and cancels any pending drum fill', t => {
    const { act, calls, audio, slots } = setup(t);
    act('set_active_team', { team: 'team1' });
    act('reveal_card', { cardIndex: 0 });
    for (let i = 0; i < 3; i++) act('strike');
    assert.equal(audio.duck, 0.4);
    act('steal_result', { success: false });
    assert.deepEqual(slots().slice(-5), ['triple', 'steal', 'strike', 'award', 'applause']);
    assert.ok(calls.at(-4).stopped);
    assert.ok(calls.at(-2).delay > 1.3 && calls.at(-2).delay <= 1.5);
    assert.ok(calls.at(-3).wait > 1.2);
});

test('hidden final answers sound identical and leaving the podium cancels the celebration', t => {
    const { act, audio, slots, calls } = setup(t);
    act('final_start', { team: 'team1' });
    act('set_splash', { on: false });
    act('timer_start', { seconds: 20 });
    act('final_answer', { player: 1, slot: 0, answer: 0 });
    act('final_answer', { player: 1, slot: 1, answer: -1 });
    assert.equal(audio.scene, 'final');
    assert.deepEqual(slots().slice(-3), ['timer', 'entry', 'entry']);
    act('timer_stop');
    act('final_show', { player: 1, slot: 0, level: 1 });
    act('final_show', { player: 1, slot: 0, level: 2 });
    assert.deepEqual(slots().slice(-3), ['stop', 'final-reveal', 'final-points']);
    act('show_results');
    assert.equal(audio.holds, 1);
    assert.equal(calls.at(-2).delay, recording('drumroll').hit);
    act('back_to_game');
    assert.equal(audio.holds, 0);
    assert.ok(calls.at(-2).stopped);
});

test('a take owns its actual length, and only matching backing tracks quantize the answer', () => {
    const s = new manager.constructor();
    s.catalog = catalog;
    s.scene = 'round';
    const el = { readyState: 4, currentTime: 9.11 };
    s.track = { voices: new Set([{ el }]) };
    assert.ok(Math.abs(s.beatDelay('ding') - 0.14) < 0.001);
    el.currentTime = 0.01;
    assert.equal(s.beatDelay('ding'), 0);
    el.currentTime = 8.15;
    s.setChoices({ 'music-round': 'afterhours' });
    assert.equal(s.beatDelay('ding'), 0);
    const durations = Array.from({ length: 6 }, () => s.play('ding').duration);
    assert.deepEqual(durations, catalog.slots.ding.candidates.filter(c => !c.takes).map(c => c.seconds));
});

test('the payout continues through unscored reveals, undo brings the backing track back', t => {
    const { audio, band, calls } = setup(t);
    audio.beatDelay = () => 0.13;
    band.event({ sound: 'ding' });
    const data = band.event({ sound: 'award' });
    assert.ok(data.awardAt > 2 && data.awardAt <= 2.13);
    assert.ok(audio.dip.seconds > 10);
    const award = calls.at(-2);
    band.event({ sound: 'entry' });
    band.event({ sound: 'reveal_all' });
    assert.ok(!award.stopped);
    band.event({ sound: 'reset' });
    assert.equal(award.wait, 0);
    assert.equal(audio.dip, null);
});

test('scoring the final and opening results is a single uninterrupted number', t => {
    const { act, game, calls, audio, slots } = setup(t);
    act('final_start', { team: 'team1' });
    act('set_splash', { on: false });
    act('set_final_option', { key: 'finalTarget', value: 10 });
    act('final_answer', { player: 1, slot: 0, answer: 0 });
    act('final_show', { player: 1, slot: 0, level: 2 });
    assert.ok(game.s.final.won);
    assert.deepEqual(slots().slice(-3), ['final-points', 'win', 'cheer']);
    const win = calls.at(-2);
    assert.ok(win.delay > 1.85 && win.delay <= 2);
    act('show_results');
    game.broadcastState();
    assert.equal(slots().filter(slot => slot === 'win').length, 1);
    assert.ok(!slots().includes('drumroll'));
    assert.ok(!win.stopped);
    assert.equal(audio.holds, 1);
    act('new_game');
    assert.ok(win.stopped);
    assert.equal(audio.holds, 0);
    assert.equal(audio.scene, 'theme');
});

test('muting the band leaves the background playing through a celebration', t => {
    const { act, audio } = setup(t);
    act('set_volume', { volume: 0 });
    act('reveal_card', { cardIndex: 0 });
    assert.equal(audio.dip, null);
    act('show_results');
    assert.equal(audio.holds, 0);
    assert.equal(audio.scene, 'victory');
});

test('a second remote can take over a preview without the first remote stopping it', () => {
    const calls = [];
    const game = new TestGame({ emit: type => calls.push(type) });
    const a = new EventEmitter(), b = new EventEmitter();
    const start = { type: 'feud_preview_sound', payload: { slot: 'win', id: 'band-win' } };
    game.handleInput(a, start);
    game.handleInput(b, start);
    a.emit('disconnect');
    game.handleInput(a, { type: 'feud_stop_preview' });
    b.emit('disconnect');
    assert.deepEqual(calls, ['feud_preview', 'feud_preview', 'feud_preview_stop']);
});

// Stand in for the audio device, keeping the real catalog selection, channel
// replacement and background mixing logic.
function soundboard() {
    const s = new manager.constructor();
    s.ctx = { state: 'running', currentTime: 0 };
    s.catalog = structuredClone(catalog);
    for (const slot of ['applause', 'laugh', 'cheer', 'rimshot', 'drumroll', 'trombone']) {
        const group = s.catalog.slots[slot];
        assert.equal(group.kind, 'sfx');
        for (const item of group.candidates) {
            item.url = '/sounds/lib/' + item.file;
            s.buffers.set(item.url, { duration: item.seconds });
        }
    }
    s.duckGain = { gain: { setTargetAtTime(level) { s.background = level; } } };
    s._playBuffer = (buffer, gain, delay, end) => ({
        buffer, gain, delay, end,
        stop() { this.stopped = true; }
    });
    return s;
}

test('the soundboard layers an audience reaction over the drums and retriggers only its own row', () => {
    const s = soundboard();
    s.choices = { laugh: 'mixkit-424' };
    assert.deepEqual(s.playPad('rimshot', 'band'), { seconds: recording('rimshot').seconds });
    const drums = s.pads.get('band');
    s.playPad('applause', 'audience');
    const applause = s.pads.get('audience');
    assert.equal(s.playPad('laugh', 'audience').seconds, 4.125);
    assert.ok(applause.stopped);
    assert.ok(!drums.stopped);
    const laugh = s.pads.get('audience');
    applause.end();
    assert.equal(s.pads.get('audience'), laugh);
    s.playPad('laugh', 'audience');
    assert.ok(laugh.stopped);
    assert.equal(s.pads.size, 2);
    drums.end();
    assert.equal(s.pads.size, 1);
    assert.ok(s.background < 1);
    s.pads.get('audience').end();
    assert.equal(s.pads.size, 0);
    assert.equal(s.background, 1);
});

test('manual stop preserves the automated cues and their music levels', () => {
    const s = soundboard();
    const auto = s.play('cheer');
    s.dipping = true;
    s.dipLevel = 0.08;
    s.holds = 1;
    s.playPad('cheer', 'audience');
    s.playPad('trombone', 'band');
    const manual = [...s.pads.values()];
    s.playPad('stop');
    assert.ok(manual.every(clip => clip.stopped));
    assert.ok(!auto.node.stopped);
    assert.equal(s.background, 0.08);
    assert.equal(s.holds, 1);
    assert.equal(s.pads.size, 0);
});

test('a blocked, muted or unavailable pad never queues a late sound', () => {
    const s = soundboard();
    s.ctx.state = 'suspended';
    assert.ok(s.playPad('rimshot', 'band').error);
    s.ctx.state = 'running';
    s.volume = 0;
    assert.ok(s.playPad('laugh', 'audience').error);
    s.volume = 0.7;
    s.buffers.clear();
    assert.ok(s.playPad('drumroll', 'band').error);
    assert.equal(s.pads.size, 0);
    assert.equal(s.loading.size, 0);
});
