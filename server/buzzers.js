// Buzzers: two Fractonica big buttons decide which team answers first.
//
// The race itself (who pressed first, by each device's own clock; lighting and sounding only the
// winner's button) is done by the tap-race app on the Fractonica hub. This file is its client.
// Player 1 is team1 (red), player 2 is team2 (blue).
//
// The turn contest, run by the host from the remote:
//   «Розыгрыш хода» (feud_buzz_arm)  the race is armed; the host reads the question out loud.
//                                    A press now is a false start: that button is out of this contest.
//   «Старт» (feud_buzz_go)           the host has finished reading: from now on the first press wins.
//   a button wins                    that team gets the turn (undoable, like a tap on the remote),
//                                    the board plays a sound and shows the team; its button stays lit
//                                    while the team plays.
//   «Отмена» (feud_buzz_cancel)      the contest is called off.
// The contest also ends (lights off) when the host picks a team by hand or undoes the result, on a
// steal, when the bank is given, on another question or round, or outside the rounds.
//
// The winner's button lights in one colour for both teams (yellow), at full brightness: tap-race sets only the
// colour, and a strip boots at brightness 64, so each contest sets the brightness again through the hub's API
// (loopback only: on another machine than the hub this step is skipped and the strip keeps its brightness).
//
// Settings (environment): BUZZERS=off, TAP_RACE_URL (ws://127.0.0.1:8310/v1),
// BUZZER_TEAM1 (big-button-one), BUZZER_TEAM2 (big-button-two): device aliases or ids on the hub,
// BUZZER_COLOR (#ffff00), BUZZER_BRIGHTNESS (255, 0-255), FR_HUB (http://127.0.0.1:7420): the hub's API.

const TEAMS = ['team1', 'team2'];
const LIVE = new Set(['armed', 'live']);

class Buzzers {
    constructor(game, env = process.env) {
        this.game = game;
        this.enabled = String(env.BUZZERS || '').toLowerCase() !== 'off';
        this.url = env.TAP_RACE_URL || 'ws://127.0.0.1:8310/v1';
        this.devices = { team1: env.BUZZER_TEAM1 || 'big-button-one', team2: env.BUZZER_TEAM2 || 'big-button-two' };
        this.lightColor = /^#[0-9a-f]{6}$/i.test(env.BUZZER_COLOR || '') ? env.BUZZER_COLOR : '#ffff00';
        const level = parseInt(env.BUZZER_BRIGHTNESS, 10);
        this.brightness = Number.isInteger(level) ? Math.max(0, Math.min(255, level)) : 255;
        this.hubUrl = (env.FR_HUB || 'http://127.0.0.1:7420').replace(/\/+$/, '');
        this.brightnessError = null;
        this.race = null;
        this.error = this.enabled ? null : 'off';
        this.playersSent = null;   // JSON of the players last given to tap-race
        // The contest in progress: { key, round, phase: armed|live|won|no_winner, falseStarts: [team],
        // team, reactionMs, marginMs, why }, or null
        this.contest = null;
        this.chain = Promise.resolve();
        this.lastStatus = '';
        game.buzzers = this;
    }

    async start() {
        if (!this.enabled) return;
        if (typeof WebSocket === 'undefined') {
            this.setError('this Node has no WebSocket (needs Node 22+)');
            return;
        }
        const { TapRaceClient } = await import('./vendor/tap-race-client.mjs');
        this.attach(new TapRaceClient(this.url, { name: 'Народный ответ' }));
        console.log(`[buzzers] Looking for tap-race at ${this.url} (${this.devices.team1} = team1, ${this.devices.team2} = team2)`);
    }

    // Listens to a tap-race client (TapRaceClient, or a stand-in in tests)
    attach(race) {
        this.race = race;
        race.on('connection', ({ connected }) => {
            console.log(`[buzzers] ${connected ? 'Connected to' : 'Lost'} tap-race at ${this.url}`);
            this.playersSent = null;           // tap-race may have restarted or been used by someone else
            if (connected) this.setError(null);
            this.schedule(() => this.reconcile());
            this.publish();
        });
        race.on('winner', (w) => this.applyWinner(w.round, w.player, w.reaction_ms, w.margin_ms));
        race.on('false_start', (f) => this.onFalseStart(f));
        race.on('no_winner', (n) => this.onNoWinner(n));
        race.on('state', () => { this.checkStateWinner(); this.publish(); });
    }

    // ------------------------------------------------------------ host commands
    arm() { this.schedule(() => this.doArm()); }
    go() { this.schedule(() => this.doGo()); }
    cancel() { this.schedule(() => this.end('cancelled')); }

    // Lights and sounds one team's button for a second, to tell them apart
    test(team) {
        const i = TEAMS.indexOf(team);
        if (i < 0 || !this.connected()) return;
        this.race.test(i + 1).catch((e) => console.log(`[buzzers] Test failed: ${e.message}`));
    }

    // Called after every change of the game state
    onGameState() {
        if (this.race) this.schedule(() => this.reconcile());
    }

    // ------------------------------------------------------------ steps, one at a time
    // tap-race answers asynchronously and the game may change meanwhile
    schedule(step) {
        this.chain = this.chain.then(step).catch((e) => {
            this.setError(e.message);
            console.log(`[buzzers] ${e.code || 'error'}: ${e.message}`);
        });
    }

    connected() {
        return !!(this.race && this.race.connected);
    }

    key() {
        const s = this.game.s;
        return `${s.packId}:${s.questionId}:${s.roundIndex}`;
    }

    // A contest can run in a round, before the bank is given, outside a steal
    canContest() {
        const s = this.game.s;
        return s.phase === 'round' && !s.awarded && !s.steal;
    }

    async doArm() {
        if (!this.connected()) return this.setError('нет связи с кнопками (tap-race)');
        if (!this.canContest()) return;
        const race = this.race;
        const round = race.state && race.state.round;
        // the game owns the buttons now: end any open round (ours, or the tap-race test page's),
        // since tap-race takes new players only between rounds
        if (round && LIVE.has(round.phase)) await race.reset();
        await this.syncPlayers();
        this.setBrightness();                   // in the background: the light comes on only at the decision
        this.contest = null;
        if (this.game.s.activeTeam) this.game.clearTurnForContest();   // the contest decides the turn
        const { round: id } = await race.arm({
            players: [1, 2],
            false_start: 'lockout',             // pressing while the host still reads: out of this contest
            light: { effect: 'solid', ms: 0 },  // the winner's button stays lit until the turn ends
            sound: 'buzz'
        });
        this.contest = { key: this.key(), round: id, phase: 'armed', falseStarts: [], team: null, reactionMs: null, marginMs: null, why: null };
        this.setError(null);
        console.log(`[buzzers] Contest ${id} armed`);
        this.event({ type: 'armed' });
        this.publish();
    }

    async doGo() {
        const c = this.contest;
        if (!c || c.phase !== 'armed' || !this.connected()) return;
        await this.race.go(c.round);
        if (this.contest !== c || c.phase !== 'armed') return;   // decided meanwhile (everyone false-started)
        c.phase = 'live';
        console.log(`[buzzers] Contest ${c.round}: go`);
        this.event({ type: 'go' });
        this.publish();
    }

    // Stops the race and turns the lights off
    async end(why) {
        const c = this.contest;
        if (!c) return;
        this.contest = null;
        console.log(`[buzzers] Contest ${c.round} ended: ${why}`);
        this.event({ type: 'off', why });
        this.publish();
        const round = this.race && this.race.state && this.race.state.round;
        if (this.connected() && round && round.id === c.round) await this.race.reset();
    }

    // Ends the contest when the game has moved past it
    async reconcile() {
        const c = this.contest;
        if (!c) {
            const round = this.race && this.race.state && this.race.state.round;
            if (this.connected() && !(round && LIVE.has(round.phase))) await this.syncPlayers();   // labels follow renames
            return;
        }
        const s = this.game.s;
        if (!this.canContest() || c.key !== this.key()) return this.end('the game moved on');
        if ((c.phase === 'armed' || c.phase === 'live') && s.activeTeam) return this.end('the host chose the team');
        if (c.phase === 'won' && s.activeTeam !== c.team) return this.end('the turn was changed or undone');
    }

    async syncPlayers() {
        const teams = this.game.s.teams;
        // the board keeps the team colours; the buttons all light in one colour
        const players = TEAMS.map((t) => ({ device: this.devices[t], label: teams[t].name, color: this.lightColor }));
        const json = JSON.stringify(players);
        if (json === this.playersSent) return;
        this.playersSent = null;
        await this.race.setPlayers(players);
        this.playersSent = json;
    }

    // Full brightness on every button's strip (a rebooted button starts at 64), through the hub's API
    setBrightness() {
        if (typeof fetch !== 'function') return;
        const jobs = TEAMS.map((t) => fetch(`${this.hubUrl}/api/v1/op/command_send`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ selector: this.devices[t], command: 'strip.set', args: { brightness: this.brightness }, timeout_s: 2 }),
            signal: AbortSignal.timeout(4000)
        }).then(async (res) => {
            const body = await res.json().catch(() => null);
            const r = body && body.data && body.data.results && body.data.results[0];
            if (!res.ok || !body || !body.ok || (r && r.status !== 'ok')) {
                throw new Error(`${this.devices[t]}: ${(r && r.status) || (body && body.error && (body.error.code || body.error.message)) || 'HTTP ' + res.status}`);
            }
        }));
        Promise.all(jobs).then(() => {
            if (this.brightnessError) console.log('[buzzers] Brightness set again');
            this.brightnessError = null;
        }, (e) => {
            const msg = e.name === 'TimeoutError' || e.cause ? `the hub's API at ${this.hubUrl} is not reachable` : e.message;
            if (msg !== this.brightnessError) console.log(`[buzzers] Could not set the brightness: ${msg}`);
            this.brightnessError = msg;
        });
    }

    // ------------------------------------------------------------ from tap-race
    // The state may arrive before the winner event: take the decision from it too
    checkStateWinner() {
        const r = this.race && this.race.state && this.race.state.round;
        const c = this.contest;
        if (!c || !r || r.id !== c.round || r.phase !== 'decided' || !r.winner) return;
        this.applyWinner(r.id, r.winner.player, r.winner.reaction_ms, r.winner.margin_ms);
    }

    applyWinner(round, player, reactionMs, marginMs) {
        const c = this.contest;
        const team = TEAMS[player - 1];
        if (!c || c.round !== round || c.phase !== 'live' || !team) return;
        if (!this.canContest() || c.key !== this.key()) return;   // the host has moved on
        Object.assign(c, { phase: 'won', team, reactionMs: reactionMs ?? null, marginMs: marginMs ?? null });
        const margin = marginMs == null ? '' : `, ${marginMs.toFixed(1)} ms ahead`;
        console.log(`[buzzers] ${this.game.s.teams[team].name} first: ${reactionMs != null ? reactionMs.toFixed(0) : '?'} ms${margin}`);
        this.event({ type: 'winner', team, reactionMs: c.reactionMs, marginMs: c.marginMs });
        this.game.buzzWinner(team);             // broadcasts the state, with this contest in it
    }

    onFalseStart(f) {
        const c = this.contest;
        const team = TEAMS[f.player - 1];
        if (!c || c.round !== f.round || !team || c.falseStarts.includes(team)) return;
        c.falseStarts.push(team);
        console.log(`[buzzers] Contest ${c.round}: false start, ${this.game.s.teams[team].name}`);
        this.event({ type: 'false_start', team });
        this.publish();
    }

    onNoWinner(n) {
        const c = this.contest;
        if (!c || c.round !== n.round || n.why === 'reset' || c.phase === 'won') return;
        c.phase = 'no_winner';
        c.why = n.why;                           // false_starts: both buttons pressed too early
        this.event({ type: 'no_winner', why: n.why });
        this.publish();
    }

    // ------------------------------------------------------------ out to the board and the remote
    event(e) {
        this.game.io.emit('buzz_event', e);
    }

    setError(message) {
        if (this.error === message) return;
        this.error = message;
        if (message) console.log(`[buzzers] ${message}`);
        this.publish();
    }

    status() {
        const st = this.race && this.race.state;
        const players = TEAMS.map((team, i) => {
            const p = st && st.players && this.playersSent !== null ? st.players.find((x) => x.id === i + 1) : null;
            return { team, device: this.devices[team], online: !!(p && p.online), ready: !!(p && p.ready) };
        });
        const c = this.contest;
        return {
            enabled: this.enabled,
            connected: this.connected(),
            error: this.error,
            canContest: this.canContest(),
            contest: c ? { phase: c.phase, team: c.team, reactionMs: c.reactionMs, marginMs: c.marginMs, falseStarts: [...c.falseStarts], why: c.why } : null,
            players
        };
    }

    // The status for a game_state about to be sent; publish() compares with it
    snapshot() {
        const status = this.status();
        this.lastStatus = JSON.stringify(status);
        return status;
    }

    // Sends the game state again when the buzzers' status changed (a button went offline, ...)
    publish() {
        const json = JSON.stringify(this.status());
        if (json === this.lastStatus) return;
        this.game.io.emit('game_state', this.game.getState());
    }
}

module.exports = Buzzers;
