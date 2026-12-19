// Only the board plays the band. State chooses the bed, events trigger the players.
// In particular, reconnecting a remote must never repeat an answer or a celebration.
const RESPONSES = {
    ding: 'ding', reveal: 'reveal', reveal_all: 'reveal', strike: 'strike',
    steal_fail: 'strike', timeup: 'timeup', repeat: 'repeat', final_reveal: 'final-reveal',
    reset: 'reset', entry: 'entry', timer: 'timer', stop: 'stop', question: 'question',
    whoosh: 'whoosh', round: 'round', final: 'final'
};

function sceneFor(s) {
    if (s.phase === 'results') return 'victory';
    if (s.splash && !s.splashAuto) return 'theme';
    if (s.phase === 'final') return s.final?.won ? 'victory' : 'final';
    return 'round';
}

function turn(team) {
    return team === 'team1' ? 'turn' : team === 'team2' ? 'turn-blue' : 'reset';
}

export default class ShowBand {
    constructor(sound) {
        this.sound = sound;
        this.players = [];
        this.last = null;
        this.lastAt = -Infinity;
    }

    sync(state) {
        const st = state.settings || {};
        const s = this.sound;
        s.setVolume(st.volume ?? 0.7);
        s.setMusic(st.music !== false, st.musicVolume ?? 0.4);
        s.setChoices(st.sounds);
        s.setScene(sceneFor(state));
        s.setDuck(state.timer?.running || state.steal ? 0.4 : state.faceoff ? 0.64 : 1);
    }

    // Keep scheduled notes and crowd audio in the same phrase. A correction or a
    // quick next answer also cancels the parts that haven't started playing yet.
    stop() {
        for (const player of this.players) player.stop(0.055);
        this.players.length = 0;
        if (this.release) {
            clearTimeout(this.release);
            this.release = null;
            this.sound.releaseMusic(0.8);
        }
        this.last = null;
        this.lastAt = -Infinity;
    }

    play(slot, delay = 0, gain = 1) {
        this.players.push(this.sound.play(slot, { delay, gain }));
    }

    // The host can open the last answer and win the bank with a single tap.
    // Let the answer lead into the payout instead of sounding both on one beat.
    phrase(slot, delay = 0) {
        if (!delay) this.stop();
        this.last = slot;
        this.lastAt = performance.now();
        this.play(slot, delay);
        const soft = ['entry', 'reset', 'stop', 'whoosh'].includes(slot);
        const duration = Math.min(4, this.sound.duration(slot) || 0.8);
        this.sound.dipMusic(soft ? 0.8 : 0.28, delay + duration * 0.78);
    }

    tick(seconds) {
        if (seconds > 0 && seconds <= 5 && performance.now() - this.lastAt > 250) {
            this.sound.play('tick');
        }
    }

    buzz(event) {
        switch (event.type) {
            case 'armed': return this.phrase('ready');
            case 'go': return this.phrase('go');
            case 'winner': return this.phrase(turn(event.team));
            case 'false_start': return this.phrase('false-start');
            case 'faceoff_again':
            case 'faceoff_won': {
                const afterAnswer = ['ding', 'strike'].includes(this.last) && performance.now() - this.lastAt < 200;
                return this.phrase(event.type === 'faceoff_again' ? 'again' : 'duel', afterAnswer ? 0.54 : 0);
            }
            case 'off': if (event.why === 'cancelled') this.phrase('reset');
        }
    }

    celebrate(results) {
        const s = this.sound;
        const roll = results && s.ready('drumroll');
        const hit = results ? (roll ? s.hitTime('drumroll') : 0.6) : 1;
        // The last score has just sounded in the final. The screen celebrates
        // one second later. On the results page, follow the drummer's downbeat.
        if (results || this.last !== 'final-points') this.stop();
        s.holdMusic(0.38);
        if (roll) this.play('drumroll');
        this.play('win', hit);
        this.play('cheer', hit + 0.08, 0.45);
        this.release = setTimeout(() => {
            this.release = null;
            s.releaseMusic(1.2);
        }, (hit + Math.max(2.5, s.duration('win') - 0.6)) * 1000);
        return hit;
    }

    // Return the event for the stage, with the exact confetti time on results.
    event(data) {
        switch (data.sound) {
            case 'turn':
                this.phrase(turn(data.team));
                break;
            case 'triple_strike':
                this.phrase('triple');
                if (data.steal) this.play('steal', 1.05);
                break;
            case 'award': {
                const recent = performance.now() - this.lastAt < 200;
                const delay = data.steal && data.success === false ? 1.2 : recent && this.last === 'ding' ? 0.54 : 0;
                this.phrase('award', delay);
                this.play('applause', delay + 0.32, 0.4);
                return { ...data, awardAt: delay };
            }
            case 'final_points':
                this.phrase(data.points > 0 ? 'final-points' : 'strike');
                break;
            case 'final_win':
                this.celebrate(false);
                break;
            case 'results':
                return { ...data, celebrateAt: this.celebrate(true) };
            default:
                if (Object.hasOwn(RESPONSES, data.sound)) this.phrase(RESPONSES[data.sound]);
        }
        return data;
    }
}
