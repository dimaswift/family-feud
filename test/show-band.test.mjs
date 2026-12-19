import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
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

function setup(t) {
    const calls = [];
    const audio = {
        holds: 0,
        setChoices() {}, setVolume() {}, setMusic() {}, dipMusic() {},
        setDuck(value) { this.duck = value; },
        setScene(scene) { this.scene = scene; },
        holdMusic() { this.holds++; },
        releaseMusic() { this.holds--; },
        play(slot, opts) {
            assert.ok(catalog.slots[slot], slot);
            const call = { slot, ...opts, stop() { this.stopped = true; } };
            calls.push(call);
            return call;
        },
        duration() { return 1; },
        ready() { return true; },
        hitTime() { return 3; }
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
    const takes = Array.from({ length: 4 }, () => manager._nextTake('ding'));
    assert.equal(new Set(takes).size, 3);
    assert.equal(takes[0], takes[3]);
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
    assert.equal(calls.at(-2).delay, 1.2);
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
    assert.equal(calls.at(-2).delay, 3);
    act('back_to_game');
    assert.equal(audio.holds, 0);
    assert.ok(calls.at(-2).stopped);
});
