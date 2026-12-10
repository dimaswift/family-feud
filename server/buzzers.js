// Buzzers: two Fractonica big buttons decide which team answers first.
//
// The race itself (who pressed first, by each device's own clock; lighting and sounding only the
// winner's button) is done by the tap-race app on the Fractonica hub. This file is its client:
// it opens a race when the host lowers the question onto the board, and gives the turn to the
// team whose button won. Player 1 is team1 (red), player 2 is team2 (blue).
//
//   question shown, nobody has the turn  -> arm + go (the question on the board is the cue)
//   a button wins                        -> that team gets the turn (undoable, like a tap on the remote);
//                                           its button stays lit while the team plays
//   the host undoes it / clears the turn -> a new race
//   the host picks a team by hand, steal, bank given, question hidden, next round -> race off, lights off
//
// Settings (environment): BUZZERS=off, TAP_RACE_URL (ws://127.0.0.1:8310/v1),
// BUZZER_TEAM1 (big-button-one), BUZZER_TEAM2 (big-button-two): device aliases or ids on the hub.

const TEAMS = ['team1', 'team2'];
const LIVE = new Set(['armed', 'live']);

class Buzzers {
    constructor(game, env = process.env) {
        this.game = game;
        this.enabled = String(env.BUZZERS || '').toLowerCase() !== 'off';
        this.url = env.TAP_RACE_URL || 'ws://127.0.0.1:8310/v1';
        this.devices = { team1: env.BUZZER_TEAM1 || 'big-button-one', team2: env.BUZZER_TEAM2 || 'big-button-two' };
        this.race = null;
        this.error = this.enabled ? null : 'off';
        this.playersSent = null;   // JSON of the players last given to tap-race
        this.roundId = null;       // the tap-race round this game opened
        this.roundKey = null;      // ...for this question
        this.won = null;           // { round, key, team, reaction_ms, margin_ms }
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
            this.schedule();
            this.publish();
        });
        race.on('winner', (w) => this.onWinner(w));
        race.on('false_start', (f) => console.log(`[buzzers] Early press: player ${f.player}`));
        race.on('state', () => { this.checkStateWinner(); this.publish(); });
    }

    // ------------------------------------------------------------ from the game
    // Called after every change of the game state
    onGameState() {
        if (this.race) this.schedule();
    }

    // What the race should be doing for the game as it is now
    desired() {
        const s = this.game.s;
        const open = s.phase === 'round' && s.questionShown && !s.splash && !s.awarded && !s.steal;
        if (!open) return { mode: 'off' };
        const key = `${s.packId}:${s.questionId}:${s.roundIndex}`;
        if (!s.activeTeam) return { mode: 'race', key };
        const w = this.won;
        if (w && w.key === key && w.team === s.activeTeam) return { mode: 'hold', key };
        return { mode: 'off' };              // the host chose the team by hand
    }

    // Lights and sounds one team's button for a second, to tell them apart
    test(team) {
        const i = TEAMS.indexOf(team);
        if (i < 0 || !this.race || !this.race.connected) return;
        this.race.test(i + 1).catch((e) => console.log(`[buzzers] Test failed: ${e.message}`));
    }

    // ------------------------------------------------------------ reconcile
    // One step at a time: tap-race answers asynchronously and the game may change meanwhile
    schedule() {
        this.chain = this.chain.then(() => this.reconcile()).catch((e) => {
            this.setError(e.message);
            console.log(`[buzzers] ${e.code || 'error'}: ${e.message}`);
        });
    }

    async reconcile() {
        const race = this.race;
        if (!race || !race.connected) return;
        const round = race.state && race.state.round;
        const busy = !!(round && LIVE.has(round.phase));
        const ours = !!(round && round.id === this.roundId);

        const d = this.desired();
        if (d.mode === 'race') {
            // still running, or decided this moment (the state came before the winner event)
            if (ours && this.roundKey === d.key && (busy || this.checkStateWinner())) return;
            // the game owns the buttons now: end a round left open by someone else (the tap-race
            // test page), since tap-race takes new players only between rounds
            if (busy) await race.reset();
            await this.syncPlayers();
            const { round: id } = await race.arm({
                players: [1, 2],
                false_start: 'ignore',          // arm and go are sent together: nobody can be early
                light: { effect: 'solid', ms: 0 },   // on until the turn ends (reset or the next arm)
                sound: 'buzz'
            });
            this.roundId = id;
            this.roundKey = d.key;
            await race.go(id);
            console.log(`[buzzers] Race ${id} open`);
            this.publish();
        } else if (d.mode === 'off' && this.roundId !== null) {
            this.roundId = null;
            this.roundKey = null;
            await race.reset();                 // stops the race and turns the winner's light off
            this.publish();
        } else if (!busy) {
            await this.syncPlayers();           // between turns: keep the labels and colours in step
        }
    }

    async syncPlayers() {
        const teams = this.game.s.teams;
        const players = TEAMS.map((t) => ({ device: this.devices[t], label: teams[t].name, color: teams[t].color }));
        const json = JSON.stringify(players);
        if (json === this.playersSent) return;
        try {
            await this.race.setPlayers(players);
            this.playersSent = json;
            this.setError(null);
        } catch (e) {
            this.playersSent = null;
            throw e;
        }
    }

    // ------------------------------------------------------------ the result
    onWinner(w) {
        this.applyWinner(w.round, w.player, w.reaction_ms, w.margin_ms);
    }

    // The state may arrive before the winner event: take the decision from it too.
    // True only when this call gave the turn (a decision already applied and then undone is not).
    checkStateWinner() {
        const r = this.race && this.race.state && this.race.state.round;
        if (!r || r.id !== this.roundId || r.phase !== 'decided' || !r.winner) return false;
        return this.applyWinner(r.id, r.winner.player, r.winner.reaction_ms, r.winner.margin_ms);
    }

    applyWinner(round, player, reactionMs, marginMs) {
        if (round !== this.roundId || (this.won && this.won.round === round)) return false;
        const team = TEAMS[player - 1];
        const d = this.desired();
        if (!team || d.mode !== 'race' || d.key !== this.roundKey) return false;   // the host has moved on
        this.won = { round, key: d.key, team, reaction_ms: reactionMs, margin_ms: marginMs };
        const margin = marginMs == null ? '' : `, ${marginMs.toFixed(1)} ms ahead`;
        console.log(`[buzzers] ${this.game.s.teams[team].name} first: ${reactionMs != null ? reactionMs.toFixed(0) : '?'} ms${margin}`);
        this.game.buzzWinner(team);
        return true;
    }

    // ------------------------------------------------------------ status for the board and the remote
    setError(message) {
        if (this.error === message) return;
        this.error = message;
        if (message) console.log(`[buzzers] ${message}`);
        this.publish();
    }

    status() {
        const race = this.race;
        const st = race && race.state;
        const round = st && st.round;
        const key = this.desired().key;
        const players = TEAMS.map((team, i) => {
            const p = st && st.players && this.playersSent !== null ? st.players.find((x) => x.id === i + 1) : null;
            return { team, device: this.devices[team], online: !!(p && p.online), ready: !!(p && p.ready) };
        });
        const live = !!(round && round.id === this.roundId && LIVE.has(round.phase));
        const won = this.won && this.won.key === key ? this.won : null;
        return {
            enabled: this.enabled,
            connected: !!(race && race.connected),
            error: this.error,
            open: live,
            winner: won ? { team: won.team, reactionMs: won.reaction_ms, marginMs: won.margin_ms } : null,
            players
        };
    }

    // Sends the game state again when the buzzers' status changed (a button went offline, ...)
    publish() {
        const json = JSON.stringify(this.status());
        if (json === this.lastStatus) return;
        this.lastStatus = json;
        this.game.io.emit('game_state', this.game.getState());
    }
}

module.exports = Buzzers;
