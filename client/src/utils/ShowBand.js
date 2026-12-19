// State chooses the backing track. Only live events can start a performance,
// so reconnecting a remote never replays an answer or a celebration.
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

const now = () => performance.now() / 1000;

export default class ShowBand {
    constructor(sound) {
        this.sound = sound;
        this.players = [];
        this.lead = null;
        this.victoryAt = null;
    }

    sync(state) {
        const st = state.settings || {};
        const s = this.sound;
        const scene = sceneFor(state);
        if (this.victoryAt !== null && scene !== 'victory') this.stop();
        s.setVolume(st.volume ?? 0.7);
        if (!s.volume) {
            if (this.release) this.stop();
            s.cancelDip();
        }
        s.setMusic(st.music !== false, st.musicVolume ?? 0.4);
        s.setChoices(st.sounds);
        s.setScene(scene, { delay: 0 });
        s.setDuck(state.timer?.running || state.steal ? 0.4 : state.faceoff ? 0.64 : 1);
    }

    stop(fade = 0.08) {
        for (const player of this.players) player.stop(fade);
        this.players.length = 0;
        this.lead = null;
        this.victoryAt = null;
        if (this.release) {
            clearTimeout(this.release);
            this.release = null;
            this.sound.releaseMusic(0.8);
        }
        this.sound.cancelDip();
    }

    play(slot, delay = 0, gain = 1) {
        const player = this.sound.play(slot, { delay, gain });
        this.players.push(player);
        return player;
    }

    // One tap can emit two events (answer + duel, bank or final). Hand over
    // on the recorded downbeat, retaining both handles for a possible undo.
    segue(after, fallback) {
        const first = this.lead;
        if (!first || !after.includes(first.slot) || now() - first.at > 0.3) return 0;
        const wait = Math.max(0, first.at + (first.player.segue ?? fallback) - now());
        first.player.stop(0.09, Math.max(0, wait - 0.06));
        return wait;
    }

    phrase(slot, segue = 0) {
        if (['entry', 'stop', 'timer', 'whoosh'].includes(slot)) {
            this.sound.play(slot);
            return;
        }
        if (this.release && !['reset', 'round', 'final'].includes(slot)) return;
        // Opening the unused rows after the payout should not cut off the band.
        if (slot === 'reveal' && this.lead?.slot === 'award' && now() < this.lead.until) return;
        const delay = segue || this.sound.beatDelay(slot);
        if (!segue) this.stop(delay + 0.1);
        const player = this.play(slot, delay);
        const duration = player.duration || 0.8;
        const at = now() + delay;
        this.lead = { slot, at, until: at + duration, player };
        if (this.sound.volume && slot !== 'reset') {
            // Let the rhythm section come back under the natural room decay.
            const tail = Math.min(0.95, duration * 0.24);
            this.sound.dipMusic(duration < 1 ? 0.48 : 0.08, delay + duration - tail, segue ? 0.06 : delay + 0.06);
        }
        return delay;
    }

    tick(seconds) {
        if (seconds > 0 && seconds <= 5 && (!this.lead || now() - this.lead.at > 0.25)) {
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
            case 'faceoff_won':
                return this.phrase(event.type === 'faceoff_again' ? 'again' : 'duel', this.segue(['ding', 'strike'], 0.54));
            case 'off': if (event.why === 'cancelled') this.phrase('reset');
        }
    }

    celebrate(results) {
        // Going to the podium continues the same performance, even if the
        // host changes screens during the pickup or after the final chord.
        if (this.victoryAt !== null) return Math.max(0.06, this.victoryAt - now());
        const s = this.sound;
        const roll = results && s.ready('drumroll');
        const segue = !results && this.segue(['final-points'], 1);
        if (!segue) this.stop();
        const hit = results ? (roll ? s.hitTime('drumroll') : 0.6) : (segue || 1);
        this.victoryAt = now() + hit;
        if (roll) this.play('drumroll');
        const win = this.play('win', hit);
        this.play('cheer', hit + 0.08, 0.45);
        if (s.volume && win.duration) {
            s.holdMusic(0.28);
            this.release = setTimeout(() => {
                this.release = null;
                s.releaseMusic(1.2);
            }, (hit + Math.max(0.5, win.duration - 1)) * 1000);
        }
        return hit;
    }

    event(data) {
        switch (data.sound) {
            case 'turn':
                this.phrase(turn(data.team));
                break;
            case 'triple_strike':
                this.phrase('triple');
                if (data.steal) {
                    const steal = this.play('steal', 1.05);
                    if (this.sound.volume) this.sound.dipMusic(0.08, 1.05 + steal.duration * 0.8);
                }
                break;
            case 'award': {
                const failed = data.steal && data.success === false;
                const delay = this.phrase('award', failed ? this.segue(['strike'], 1.2) : this.segue(['ding'], 0.54));
                this.play('applause', delay + 0.32, 0.4);
                return { ...data, awardAt: delay };
            }
            case 'final_points':
                this.phrase(data.points > 0 ? 'final-points' : 'strike');
                break;
            case 'final_win':
            case 'results':
                return { ...data, celebrateAt: this.celebrate(data.sound === 'results') };
            default:
                if (Object.hasOwn(RESPONSES, data.sound)) this.phrase(RESPONSES[data.sound]);
        }
        return data;
    }
}
