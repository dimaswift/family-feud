import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BRAND } from '../client/src/brand.js';
import { infoContent, playerDisplay, teamStatus } from '../client/src/feud3d/display.js';
import { makeScreenMaterial } from '../client/src/feud3d/screens.js';
import { CANVAS } from '../client/src/feud3d/painters.js';

test('launcher, title, remote and installed app share the same name', () => {
    const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    assert.equal(BRAND.name, '100 к Одному');
    assert.ok(read('Launcher.cs').includes('GameTitle = "' + BRAND.name + '"'));
    for (const root of ['client/', 'client/dist/']) {
        assert.ok(read(root + 'index.html').includes('<title>' + BRAND.name + '</title>'));
    }
    const manifest = JSON.parse(read('client/dist/manifest.webmanifest'));
    assert.equal(manifest.short_name, BRAND.name);
    assert.ok(manifest.name.startsWith(BRAND.name));
});

test('screen materials preserve the original LED pitch and strength under the glass', () => {
    const specs = {
        card: [78, 18, 0.7], question: [180, 20, 0.65], info: [76, 15, 0.6],
        bank: [44, 23, 0.75], finalTile: [78, 15, 0.7], score: [66, 49, 0.75]
    };
    for (const [kind, [width, height]] of Object.entries(CANVAS)) {
        const panel = makeScreenMaterial({ kind, canvas: { width, height } });
        assert.deepEqual(panel.uniforms.uLed.value.toArray(), specs[kind]);
        assert.equal(panel.uniforms.uSweep.value, -1);
        panel.dispose();
    }
});

test('only revealed final points count and the second player sees no first-player result', () => {
    const final = {
        stage: 'p1reveal', target: 200, total: 34,
        slots: [
            { p1: { shown: 2, points: 34 }, p2: { shown: 0, points: 12 } },
            { p1: { shown: 1, points: 45 }, p2: { shown: 0, points: 8 } }
        ]
    };
    const state = { phase: 'final', final };
    assert.equal(playerDisplay(final, 'p1').score, 34);
    assert.equal(playerDisplay(final, 'p2').masked, true);
    assert.equal(infoContent(state).value, 166);
    final.stage = 'p2';
    assert.equal(playerDisplay(final, 'p1').masked, true);
    assert.equal(playerDisplay(final, 'p1').score, 0);
    assert.deepEqual(infoContent(state), { value: 'ВТОРОЙ ИГРОК' });
    final.stage = 'p2reveal';
    final.slots[0].p2.shown = 2;
    final.total += 12;
    assert.equal(playerDisplay(final, 'p1').score, 34);
    assert.equal(playerDisplay(final, 'p2').score, 12);
    assert.equal(infoContent(state).value, 154);
});

test('button state, duel, steal and payout use the appropriate wing', () => {
    const contest = { phase: 'live', falseStarts: ['team2'] };
    const state = { phase: 'round', buzzers: { contest } };
    assert.equal(teamStatus(state, 'team1'), 'СТАРТ');
    assert.equal(teamStatus(state, 'team2'), 'ФАЛЬСТАРТ');
    contest.phase = 'won';
    state.activeTeam = 'team1';
    state.faceoff = { first: 'team1' };
    const winner = { type: 'winner', team: 'team1', reactionMs: 234.8 };
    assert.equal(teamStatus(state, 'team1', winner), '235 МС');
    assert.equal(teamStatus(state, 'team1'), 'КАПИТАН');
    state.faceoff = null;
    state.steal = { team: 'team2' };
    assert.equal(teamStatus(state, 'team1', winner), '');
    assert.equal(teamStatus(state, 'team2'), 'ПЕРЕХВАТ');
    state.steal = null;
    state.awarded = { team: 'team1', points: 105 };
    assert.equal(teamStatus(state, 'team1'), '+105');
    assert.equal(teamStatus(state, 'team2'), '');
});
