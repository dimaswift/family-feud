const fs = require('fs');
const path = require('path');
const questionStore = require('./questionStore');

// The board has 2 columns x 4 rows; a question may have fewer answers.
const MAX_CARDS = 8;
const FINAL_SLOTS = 5;
const HISTORY_LIMIT = 50;
const STATE_FILE = path.join(__dirname, 'data', 'game_state.json');

// One game = three rounds with a growing multiplier, then the reverse round
// (the rarest answers are worth the most). Rounds after the plan are extra, ×1.
const PLAN = [
    { mult: 1, reverse: false },
    { mult: 2, reverse: false },
    { mult: 3, reverse: false },
    { mult: 1, reverse: true }       // fixed points by rarity (REVERSE_POINTS), no multiplier
];

// «Игра наоборот», as on TV: an answer's points depend only on how rare it is, not on its survey
// numbers. The rarest answer is worth 240, then 180, 120, 60, 30, and the most popular of six 15
// (a 7th and 8th answer: 10 and 5; a question with fewer answers starts from the rarest just the same).
const REVERSE_POINTS = [240, 180, 120, 60, 30, 15, 10, 5];

const DEFAULT_SETTINGS = {
    volume: 0.7,          // band accents and crowd
    music: true,
    musicVolume: 0.4,
    sounds: {},           // slot -> chosen candidate id (see /api/sounds); empty = defaults
    quality: 'auto',      // auto | high | medium | low (graphics of the board)
    finalTarget: 200,
    finalTime1: 20,
    finalTime2: 25
};
const QUALITY = ['auto', 'high', 'medium', 'low'];
const FINAL_STAGES = ['p1', 'p1reveal', 'p2', 'p2reveal', 'done'];

const clone = (o) => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const other = (team) => (team === 'team1' ? 'team2' : 'team1');

function freshTeams() {
    return {
        team1: { id: 'team1', name: 'Красные', score: 0, color: '#e8443a' },
        team2: { id: 'team2', name: 'Синие', score: 0, color: '#3d8bff' }
    };
}

// The one and only game of the app. It lives as long as the server and is saved
// to server/data/game_state.json, so neither F5 nor a restart loses the score.
class FeudGame {
    constructor(io) {
        this.io = io;
        this.packs = questionStore.load();
        this.history = [];
        this.timer = { running: false, durationMs: 0, endsAt: 0 };
        this.timerTimeout = null;
        this.timerDoneTimeout = null;
        this.splashTimer = null;
        this.saveTimer = null;
        // A preview belongs to the last remote that requested it, outside saved game state and undo.
        this.previewOwner = null;
        this.stopPreview = () => {
            this.previewOwner?.off('disconnect', this.stopPreview);
            this.previewOwner = null;
            this.io.emit('feud_preview_stop');
        };
        this.buzzers = null;          // the big buttons (server/buzzers.js), when connected
        this.s = this.defaultState();
        this.restore();
    }

    defaultState() {
        return {
            packId: this.packs[0].id,
            played: {},              // packId -> ids of questions already shown in a game
            teams: freshTeams(),
            phase: 'round',          // round | final | results
            roundIndex: 0,
            questionId: this.packs[0].questions[0].id,
            revealed: [],            // per answer: 0 closed, 1 opened for points, 2 shown without points
            awarded: null,           // { team, points } once the bank of this question is given away
            strikes: 0,
            activeTeam: null,
            steal: null,             // { team, from } after the third strike
            faceoff: null,           // the captains' contest for the round, see startFaceoff()
            faceoffAgain: false,     // neither captain's answer was on the board: other players come up
            splash: true,            // the wall is turned to the logo
            splashAuto: false,       // ...only for a moment, between rounds (the music keeps going)
            questionShown: false,    // the question screen is lowered
            final: null,
            results: null,
            settings: { ...DEFAULT_SETTINGS }
        };
    }

    // ------------------------------------------------------------ persistence
    restore() {
        let saved;
        try {
            saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        } catch (e) {
            if (e.code !== 'ENOENT') console.error('[game] Could not read the saved game: ' + e.message);
            return;
        }
        if (!saved || typeof saved !== 'object') return;
        const s = this.defaultState();
        for (const key of Object.keys(s)) if (saved[key] !== undefined) s[key] = saved[key];
        const teams = freshTeams();
        s.teams = {
            team1: { ...teams.team1, ...(saved.teams && saved.teams.team1) },
            team2: { ...teams.team2, ...(saved.teams && saved.teams.team2) }
        };
        s.settings = { ...DEFAULT_SETTINGS, ...(saved.settings || {}) };
        // saved by a version without real music (it was off by default there): turn it on once
        if (saved.settings && saved.settings.musicVolume === undefined) s.settings.music = true;
        s.splash = true;             // after a restart the board opens on the logo
        s.splashAuto = false;
        s.questionShown = false;
        this.s = s;
        this.validate();
        console.log('[game] Restored the saved game');
    }

    scheduleSave() {
        clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            fs.writeFile(STATE_FILE, JSON.stringify(this.s), (err) => {
                if (err) console.error('[game] Could not save the game: ' + err.message);
            });
        }, 400);
    }

    // Repairs the state after a restore, an undo or an edit of the questions
    validate() {
        const s = this.s;
        if (!this.packs.some(p => p.id === s.packId)) s.packId = this.packs[0].id;
        if (!s.played || typeof s.played !== 'object') s.played = {};
        if (!['round', 'final', 'results'].includes(s.phase)) s.phase = 'round';
        if (!Number.isInteger(s.roundIndex) || s.roundIndex < 0) s.roundIndex = 0;
        if (!this.questions().some(q => q.id === s.questionId)) {
            s.questionId = this.questions()[this.nextUnplayedIndex(-1)].id;
            this.clearBoard();
        }
        const n = this.question().answers.length;
        const prev = Array.isArray(s.revealed) ? s.revealed : [];
        s.revealed = Array.from({ length: n }, (_, i) => ([0, 1, 2].includes(prev[i]) ? prev[i] : 0));
        s.strikes = clamp(Number(s.strikes) || 0, 0, 3);
        if (!s.teams[s.activeTeam]) s.activeTeam = null;
        const f = s.faceoff;
        if (f && (s.phase !== 'round' || !s.teams[f.first] || !s.teams[s.activeTeam] || s.awarded || s.steal)) s.faceoff = null;
        if (s.steal && (!s.teams[s.steal.team] || !s.teams[s.steal.from])) s.steal = null;
        if (!QUALITY.includes(s.settings.quality)) s.settings.quality = 'auto';
        if (!s.settings.sounds || typeof s.settings.sounds !== 'object' || Array.isArray(s.settings.sounds)) s.settings.sounds = {};
        s.settings.musicVolume = clamp(Number(s.settings.musicVolume ?? DEFAULT_SETTINGS.musicVolume) || 0, 0, 1);
        if (s.final) this.validateFinal();
        if (s.phase === 'final' && !s.final) s.phase = 'round';
    }

    validateFinal() {
        const f = this.s.final;
        if (!f || !Array.isArray(f.slots) || !f.slots.length) { this.s.final = null; return; }
        if (!FINAL_STAGES.includes(f.stage)) f.stage = 'p1';
        if (!this.s.teams[f.team]) f.team = this.leader();
        f.slots.forEach((sl, i) => {
            if (!this.findQuestion(sl.qid, false)) {
                const [qid] = this.pickQuestions(1, new Set(f.slots.map(x => x.qid)));
                f.slots[i] = this.emptySlot(qid || this.question().id);
                return;
            }
            const count = this.findQuestion(sl.qid).answers.length;
            for (const key of ['p1', 'p2']) {
                if (!sl[key]) sl[key] = { answer: null, shown: 0 };
                if (sl[key].answer !== null && (sl[key].answer < -1 || sl[key].answer >= count)) sl[key] = { answer: null, shown: 0 };
            }
        });
    }

    // ------------------------------------------------------------ questions
    pack() { return this.packs.find(p => p.id === this.s.packId) || this.packs[0]; }
    questions() { return this.pack().questions; }
    questionIndex() {
        const i = this.questions().findIndex(q => q.id === this.s.questionId);
        return i < 0 ? 0 : i;
    }
    question() { return this.questions()[this.questionIndex()]; }

    findQuestion(qid, fallback = true) {
        const q = this.questions().find(x => x.id === qid);
        if (q) return q;
        for (const p of this.packs) {
            const found = p.questions.find(x => x.id === qid);
            if (found) return found;
        }
        return fallback ? this.question() : null;
    }

    playedSet() { return new Set(this.s.played[this.pack().id] || []); }

    markPlayed(qid) {
        const id = this.pack().id;
        const list = this.s.played[id] || (this.s.played[id] = []);
        if (!list.includes(qid)) list.push(qid);
    }

    // The next question after `from` that has not been played yet (wraps around)
    nextUnplayedIndex(from) {
        const qs = this.questions();
        const played = this.playedSet();
        for (let k = 1; k <= qs.length; k++) {
            const i = (from + k + qs.length) % qs.length;
            if (i !== from && !played.has(qs[i].id)) return i;
        }
        return (from + 1 + qs.length) % qs.length;   // everything played: just go on
    }

    // Up to `count` question ids after the current one, unplayed first
    pickQuestions(count, exclude = new Set()) {
        const qs = this.questions();
        const played = this.playedSet();
        const start = this.questionIndex();
        const order = Array.from({ length: qs.length }, (_, k) => qs[(start + 1 + k) % qs.length]);
        const fresh = order.filter(q => !played.has(q.id) && !exclude.has(q.id));
        const used = order.filter(q => played.has(q.id) && !exclude.has(q.id));
        return [...fresh, ...used].slice(0, count).map(q => q.id);
    }

    // Hot-reload questions saved from the editor without restarting the game
    replaceQuestions(packs) {
        if (!Array.isArray(packs) || packs.length === 0) return;
        this.packs = packs;
        this.validate();
        this.broadcastState();
    }

    // ------------------------------------------------------------ rules
    roundInfo() {
        const i = this.s.roundIndex;
        const p = PLAN[i];
        return {
            index: i,
            number: i + 1,
            total: PLAN.length,
            mult: p ? p.mult : 1,
            reverse: p ? p.reverse : false,
            extra: !p,
            isLast: i >= PLAN.length - 1
        };
    }

    // Points of an answer in this round: in the reverse round, fixed points by rarity
    pointsOf(q, i) {
        const a = q.answers;
        if (!a[i]) return 0;
        if (!this.roundInfo().reverse) return a[i].points;
        // rank 0 = the most popular (more survey points; a tie goes to the answer listed first)
        const rank = a.filter((x, j) => x.points > a[i].points || (x.points === a[i].points && j < i)).length;
        return REVERSE_POINTS[a.length - 1 - rank] || 0;
    }

    // The bank is derived from the opened answers, so it can never drift
    bank() {
        if (this.s.awarded) return 0;
        const q = this.question();
        let sum = 0;
        this.s.revealed.forEach((r, i) => { if (r === 1) sum += this.pointsOf(q, i); });
        return sum * this.roundInfo().mult;
    }

    leader() {
        const { team1, team2 } = this.s.teams;
        return team2.score > team1.score ? 'team2' : 'team1';
    }

    clearBoard() {
        const n = this.question().answers.length;
        Object.assign(this.s, {
            revealed: new Array(n).fill(0),
            awarded: null,
            strikes: 0,
            activeTeam: null,
            steal: null,
            faceoff: null,
            faceoffAgain: false,
            questionShown: false
        });
    }

    loadQuestion(index) {
        const q = this.questions()[index] || this.questions()[0];
        this.s.questionId = q.id;
        this.clearBoard();
        this.stopTimer(false);
    }

    // ------------------------------------------------------------ input
    handleInput(socket, data) {
        const { type } = data || {};
        const p = (data && data.payload) || {};
        switch (type) {
            // ---- round (undoable)
            case 'feud_reveal_card': return this.commit(() => this.revealCard(p.cardIndex));
            case 'feud_hide_card': return this.commit(() => this.hideCard(p.cardIndex), { cue: 'reset' });
            case 'feud_reveal_all': return this.commit(() => this.revealAll());
            case 'feud_strike': return this.commit(() => this.addStrike());
            case 'feud_clear_strikes': return this.commit(() => this.clearStrikes(), { cue: 'reset' });
            case 'feud_award_bank': return this.commit(() => this.awardBank(p.team));
            case 'feud_steal_result': return this.commit(() => this.stealResult(!!p.success));
            case 'feud_set_active_team': return this.commit(() => this.setActiveTeam(p.team), { cue: 'turn' });
            case 'feud_faceoff_skip': return this.commit(() => this.skipFaceoff());
            case 'feud_next_round':
            case 'feud_next_question': return this.commit(() => this.nextRound());
            case 'feud_change_question': return this.commit(() => this.changeQuestion(p.dir === -1 ? -1 : 1), { cue: 'whoosh' });
            case 'feud_prev_question': return this.commit(() => this.changeQuestion(-1), { cue: 'whoosh' });
            case 'feud_select_question': return this.commit(() => this.selectQuestion(p.index), { cue: 'whoosh' });
            case 'feud_set_round': return this.commit(() => this.setRound(p.index !== undefined ? p.index : Number(p.round) - 1), { cue: 'round' });
            case 'feud_adjust_score': return this.commit(() => this.setScore(p.team, (this.s.teams[p.team] ? this.s.teams[p.team].score : 0) + Number(p.delta)), { cue: 'entry' });
            case 'feud_set_score': return this.commit(() => this.setScore(p.team, Number(p.score)), { cue: 'entry' });
            case 'feud_rename_team': return this.commit(() => this.renameTeam(p.team, p.name));
            case 'feud_new_game':
            case 'feud_reset_game': return this.commit(() => this.newGame());
            case 'feud_show_results': return this.commit(() => this.showResults());
            case 'feud_back_to_game': return this.commit(() => this.backToGame(), { cue: 'round' });
            case 'feud_select_pack': return this.commit(() => this.selectPack(p.packId));
            case 'feud_reset_played': return this.commit(() => this.resetPlayed());
            case 'feud_undo': return this.undo();

            // ---- final (undoable)
            case 'feud_final_start': return this.commit(() => this.finalStart(p.team));
            case 'feud_final_swap': return this.commit(() => this.finalSwap(p.slot), { cue: 'reset' });
            // Same quiet response for hits and misses until the host reveals the score.
            case 'feud_final_answer': return this.commit(() => this.finalAnswer(p.player, p.slot, p.answer), { cue: 'entry' });
            case 'feud_final_show': return this.commit(() => this.finalShow(p.player, p.slot, p.level));
            case 'feud_final_stage': return this.commit(() => this.finalStage(p.stage), { cue: 'question' });
            case 'feud_final_end': return this.commit(() => this.finalEnd());
            case 'feud_final_cancel': return this.commit(() => this.finalCancel(), { cue: 'reset' });

            // ---- presentation and settings (not undoable)
            case 'feud_set_splash': return this.commit(() => this.setSplash(!!p.on), { undoable: false });
            case 'feud_show_question': return this.commit(() => this.showQuestion(!!p.on), { undoable: false, cue: p.on ? 'question' : 'whoosh' });
            case 'feud_set_music': return this.commit(() => this.setSetting('music', !!p.on), { undoable: false });
            case 'feud_set_volume': return this.commit(() => this.setSetting('volume', clamp(Number(p.volume) || 0, 0, 1)), { undoable: false });
            case 'feud_set_music_volume': return this.commit(() => this.setSetting('musicVolume', clamp(Number(p.volume) || 0, 0, 1)), { undoable: false });
            case 'feud_set_sound': return this.commit(() => this.setSound(p.slot, p.id), { undoable: false });
            case 'feud_preview_sound':
                if (!/^[a-z-]{2,30}$/.test(String(p.slot)) || !p.id) return undefined;
                if (socket && socket !== this.previewOwner) {
                    this.previewOwner?.off('disconnect', this.stopPreview);
                    this.previewOwner?.emit('feud_preview_replaced');
                    this.previewOwner = socket;
                    socket.once('disconnect', this.stopPreview);
                }
                this.io.emit('feud_preview', { slot: String(p.slot), id: String(p.id).slice(0, 200) });
                return undefined;
            case 'feud_stop_preview':
                if (socket === this.previewOwner) this.stopPreview();
                return undefined;
            case 'feud_set_quality': return this.commit(() => QUALITY.includes(p.quality) && this.setSetting('quality', p.quality), { undoable: false });
            case 'feud_set_final_option': return this.commit(() => this.setFinalOption(p.key, p.value), { undoable: false });
            case 'feud_timer_start': return this.startTimer(p.seconds);
            case 'feud_timer_stop': return this.stopTimer();
            case 'feud_play_sound': if (p.sound) this.emitSound(String(p.sound)); return undefined;
            case 'feud_buzz_test': if (this.buzzers) this.buzzers.test(p.team); return undefined;
            case 'feud_buzz_arm': if (this.buzzers) this.buzzers.arm(); return undefined;
            case 'feud_buzz_go': if (this.buzzers) this.buzzers.go(); return undefined;
            case 'feud_buzz_cancel': if (this.buzzers) this.buzzers.cancel(); return undefined;
            default: return undefined;
        }
    }

    // Runs a mutation; a mutation returns false when nothing changed.
    commit(fn, { undoable = true, cue } = {}) {
        const before = undoable ? clone(this.s) : null;
        const changed = fn();
        if (changed === false) return;
        // Emit once for an accepted action. Reconnects and state refreshes stay silent.
        if (cue) this.emitSound(cue, cue === 'turn' ? { team: this.s.activeTeam } : {});
        if (before) {
            this.history.push(before);
            if (this.history.length > HISTORY_LIMIT) this.history.shift();
        }
        this.broadcastState();
    }

    undo() {
        const prev = this.history.pop();
        if (!prev) return;
        // presentation stays as it is now: undo is about the game, not about the screen
        const keep = { splash: this.s.splash, questionShown: this.s.questionShown, settings: this.s.settings };
        this.s = { ...prev, ...keep };
        this.validate();
        this.stopTimer(false);
        this.emitSound('reset');
        this.broadcastState({ undone: true });
    }

    // ------------------------------------------------------------ round actions
    revealCard(i) {
        const q = this.question();
        if (this.s.phase !== 'round' || !Number.isInteger(i) || !q.answers[i] || i >= MAX_CARDS || this.s.revealed[i]) return false;
        const scored = !this.s.awarded;                 // after the bank is given, answers are just shown
        this.s.revealed[i] = scored ? 1 : 2;
        this.markPlayed(q.id);
        this.emitSound(scored ? 'ding' : 'reveal', { cardIndex: i, points: this.pointsOf(q, i) });
        if (scored && this.s.faceoff) this.faceoffAnswer(i);
        // every row opened for points: the bank goes to the team that plays the round
        // (a steal is still closed by the host with «Удался»)
        const allOpen = q.answers.slice(0, MAX_CARDS).every((_, j) => this.s.revealed[j] === 1);
        if (allOpen && scored && this.s.activeTeam && !this.s.steal) this.giveBank(this.s.activeTeam);
        return true;
    }

    // ---- face-off: the captains play for the round
    // It starts when a team gets the turn on an untouched board (a button won, or the host tapped the team).
    // The first captain answers: the top row wins at once, otherwise the other captain answers too and the
    // higher row wins. Opened rows stay in the bank; a miss here is not one of the three strikes.
    // Neither on the board: nobody has the turn and other players come up.
    // faceoff = { first: team, try: null | { card: index or -1 } } (the first captain's answer)
    untouched() {
        const s = this.s;
        return s.phase === 'round' && !s.awarded && !s.steal && !s.strikes && !s.revealed.some(Boolean);
    }

    startFaceoff(team) {
        this.s.faceoff = { first: team, try: null };
        this.s.faceoffAgain = false;
    }

    faceoffAnswer(card) {
        const s = this.s;
        const f = s.faceoff;
        const q = this.question();
        const points = (i) => (i < 0 ? -1 : this.pointsOf(q, i));
        if (!f.try) {
            const top = Math.max(...q.answers.map((_, i) => this.pointsOf(q, i)));
            if (card >= 0 && points(card) === top) return this.endFaceoff(f.first);
            f.try = { card };
            s.activeTeam = other(f.first);
            return;
        }
        if (card < 0 && f.try.card < 0) return this.endFaceoff(null);
        this.endFaceoff(points(card) > points(f.try.card) ? other(f.first) : f.first);
    }

    endFaceoff(team) {
        this.s.faceoff = null;
        this.s.faceoffAgain = !team;
        this.s.activeTeam = team;
        this.io.emit('buzz_event', team ? { type: 'faceoff_won', team } : { type: 'faceoff_again' });
    }

    // The team that has the turn plays the round, without the rest of the face-off
    skipFaceoff() {
        if (!this.s.faceoff) return false;
        this.endFaceoff(this.s.activeTeam);
        return true;
    }

    hideCard(i) {
        if (!Number.isInteger(i) || !this.s.revealed[i]) return false;
        this.s.revealed[i] = 0;
        // the first captain's row was opened by mistake: that captain answers again
        const f = this.s.faceoff;
        if (f && f.try && f.try.card === i) {
            f.try = null;
            this.s.activeTeam = f.first;
        }
        return true;
    }

    revealAll() {
        const q = this.question();
        let any = false;
        for (let i = 0; i < Math.min(MAX_CARDS, q.answers.length); i++) {
            if (!this.s.revealed[i]) { this.s.revealed[i] = 2; any = true; }
        }
        if (!any) return false;
        this.s.faceoff = null;
        this.markPlayed(q.id);
        this.emitSound('reveal_all');
        return true;
    }

    addStrike() {
        if (this.s.phase !== 'round' || this.s.awarded) return false;
        if (this.s.steal) return this.stealResult(false);        // a miss while stealing = the steal failed
        if (this.s.faceoff) {                                    // a miss in the face-off is not a strike
            this.emitSound('steal_fail');                        // the big cross, no strike lamp
            this.faceoffAnswer(-1);
            return true;
        }
        if (this.s.strikes >= 3) return false;
        this.s.strikes++;
        if (this.s.strikes === 3) {
            if (this.s.activeTeam) {
                this.s.steal = { team: other(this.s.activeTeam), from: this.s.activeTeam };
                this.s.activeTeam = this.s.steal.team;
            }
            this.emitSound('triple_strike', { strikes: 3, steal: this.s.steal });
        } else {
            this.emitSound('strike', { strikes: this.s.strikes });
        }
        return true;
    }

    clearStrikes() {
        if (!this.s.strikes && !this.s.steal) return false;
        if (this.s.steal) {
            this.s.activeTeam = this.s.steal.from;
            this.s.steal = null;
        }
        this.s.strikes = 0;
        return true;
    }

    giveBank(team, extra = {}) {
        const points = this.bank();
        if (points > 0) {
            this.s.teams[team].score += points;
            this.emitSound('award', { team, points, ...extra });
        }
        this.s.awarded = { team, points };
        this.s.steal = null;
        this.s.faceoff = null;
        this.s.activeTeam = team;
        this.stopTimer(false);
    }

    awardBank(team) {
        if (!this.s.teams[team] || this.s.phase !== 'round' || this.bank() <= 0) return false;
        this.giveBank(team);
        return true;
    }

    stealResult(success) {
        const steal = this.s.steal;
        if (!steal || this.s.phase !== 'round') return false;
        if (!success) this.emitSound('steal_fail');
        this.giveBank(success ? steal.team : steal.from, { steal: true, success });
        return true;
    }

    setActiveTeam(team) {
        const t = this.s.teams[team] ? team : null;
        if (this.s.activeTeam === t) return false;
        const fresh = t && !this.s.activeTeam && this.untouched();
        this.s.faceoff = null;                          // choosing a team by hand overrides a face-off
        this.s.activeTeam = t;
        if (fresh) this.startFaceoff(t);
        return true;
    }

    // A big button won the turn contest: that team gets the turn (undoable)
    buzzWinner(team) {
        this.commit(() => this.s.phase === 'round' && !this.s.activeTeam && this.setActiveTeam(team));
    }

    // The host started a turn contest: nobody has the turn until a button wins it
    clearTurnForContest() {
        this.commit(() => this.setActiveTeam(null));
    }

    nextRound() {
        if (this.s.phase !== 'round') return false;
        this.s.roundIndex++;
        this.loadQuestion(this.nextUnplayedIndex(this.questionIndex()));
        this.setSplash(true, 3800);                     // interstitial between rounds
        return true;
    }

    changeQuestion(dir) {
        if (this.s.phase !== 'round') return false;
        const n = this.questions().length;
        if (n < 2) return false;
        this.loadQuestion((this.questionIndex() + dir + n) % n);
        return true;
    }

    selectQuestion(index) {
        const i = Math.round(Number(index));
        if (this.s.phase !== 'round' || !this.questions()[i] || i === this.questionIndex()) return false;
        this.loadQuestion(i);
        return true;
    }

    setRound(index) {
        const i = Math.round(Number(index));
        if (!Number.isFinite(i) || i < 0 || i > PLAN.length || i === this.s.roundIndex) return false;
        this.s.roundIndex = i;                          // the bank follows: it is derived
        return true;
    }

    setScore(team, score) {
        const t = this.s.teams[team];
        if (!t || !Number.isFinite(score)) return false;
        const v = Math.max(0, Math.round(score));
        if (v === t.score) return false;
        t.score = v;
        return true;
    }

    renameTeam(team, name) {
        const t = this.s.teams[team];
        const v = String(name || '').trim().slice(0, 24);
        if (!t || !v || v === t.name) return false;
        t.name = v;
        return true;
    }

    newGame() {
        const s = this.s;
        s.teams.team1.score = 0;
        s.teams.team2.score = 0;
        s.phase = 'round';
        s.roundIndex = 0;
        s.final = null;
        s.results = null;
        // continue with questions nobody has seen yet instead of starting from #1
        const cur = this.questionIndex();
        this.loadQuestion(this.playedSet().has(this.question().id) ? this.nextUnplayedIndex(cur) : cur);
        this.setSplash(true);
        return true;
    }

    showResults() {
        const { team1, team2 } = this.s.teams;
        const winner = team1.score === team2.score ? null : (team1.score > team2.score ? 'team1' : 'team2');
        const f = this.s.final;
        this.s.results = {
            winner,
            final: f ? { team: f.team, total: this.finalTotal(), target: this.s.settings.finalTarget, won: !!f.won } : null
        };
        this.s.phase = 'results';
        this.s.strikes = 0;
        this.s.steal = null;
        this.s.activeTeam = winner;
        this.s.questionShown = false;
        clearTimeout(this.splashTimer);
        this.s.splash = false;
        this.s.splashAuto = false;
        this.stopTimer(false);
        this.emitSound('results', { winner });
        return true;
    }

    backToGame() {
        if (this.s.phase !== 'results') return false;
        this.s.phase = 'round';
        this.s.results = null;
        this.s.final = null;
        return true;
    }

    selectPack(packId) {
        if (!this.packs.some(p => p.id === packId) || packId === this.s.packId) return false;
        this.s.packId = packId;
        this.loadQuestion(this.nextUnplayedIndex(-1));
        return true;
    }

    resetPlayed() {
        const id = this.pack().id;
        if (!this.s.played[id] || !this.s.played[id].length) return false;
        delete this.s.played[id];
        return true;
    }

    // ------------------------------------------------------------ final round
    emptySlot(qid) {
        return { qid, p1: { answer: null, shown: 0 }, p2: { answer: null, shown: 0 } };
    }

    finalStart(team) {
        if (this.s.phase === 'final') return false;
        const ids = this.pickQuestions(FINAL_SLOTS, new Set([this.question().id]));
        if (!ids.length) return false;
        this.s.final = {
            team: this.s.teams[team] ? team : this.leader(),
            stage: 'p1',
            won: false,
            slots: ids.map(qid => this.emptySlot(qid))
        };
        this.s.phase = 'final';
        this.s.results = null;
        this.s.steal = null;
        this.s.faceoff = null;
        this.s.strikes = 0;
        this.s.activeTeam = this.s.final.team;
        this.s.questionShown = false;
        this.stopTimer(false);
        this.setSplash(true, 3800);
        return true;
    }

    finalSwap(slot) {
        const f = this.s.final;
        if (!f || !f.slots[slot]) return false;
        const [qid] = this.pickQuestions(1, new Set(f.slots.map(x => x.qid)));
        if (!qid) return false;
        f.slots[slot] = this.emptySlot(qid);
        return true;
    }

    finalAnswer(player, slot, answer) {
        const f = this.s.final;
        const sl = f && f.slots[slot];
        if (!sl) return false;
        const key = Number(player) === 2 ? 'p2' : 'p1';
        const q = this.findQuestion(sl.qid);
        const a = answer === null || answer === undefined ? null : Math.round(Number(answer));
        if (a !== null && (!Number.isFinite(a) || a < -1 || a >= q.answers.length)) return false;
        if (key === 'p2' && a !== null && a >= 0 && sl.p1.answer === a) {
            this.emitSound('repeat', { slot });          // the same answer as player 1: ask for another one
            return false;
        }
        if (sl[key].answer === a) return false;
        sl[key] = { answer: a, shown: 0 };
        this.markPlayed(sl.qid);
        return true;
    }

    finalPoints(sl, key) {
        const a = sl[key].answer;
        const q = this.findQuestion(sl.qid);
        return a !== null && a >= 0 && q.answers[a] ? q.answers[a].points : 0;
    }

    finalTotal() {
        const f = this.s.final;
        if (!f) return 0;
        let sum = 0;
        for (const sl of f.slots) {
            for (const key of ['p1', 'p2']) if (sl[key].shown === 2) sum += this.finalPoints(sl, key);
        }
        return sum;
    }

    finalShow(player, slot, level) {
        const f = this.s.final;
        const sl = f && f.slots[slot];
        if (!sl) return false;
        const key = Number(player) === 2 ? 'p2' : 'p1';
        const lv = clamp(Math.round(Number(level) || 0), 0, 2);
        if ((sl[key].answer === null && lv > 0) || sl[key].shown === lv) return false;
        const target = this.s.settings.finalTarget;
        const before = this.finalTotal();
        sl[key].shown = lv;
        if (lv === 0) this.emitSound('reset');
        if (lv === 1) this.emitSound('final_reveal', { player: key === 'p2' ? 2 : 1, slot });
        if (lv === 2) this.emitSound('final_points', { player: key === 'p2' ? 2 : 1, slot, points: this.finalPoints(sl, key) });
        const total = this.finalTotal();
        if (!f.won && before < target && total >= target) {
            f.won = true;
            this.emitSound('final_win', { total });
        }
        return true;
    }

    finalStage(stage) {
        const f = this.s.final;
        if (!f || !FINAL_STAGES.includes(stage) || f.stage === stage) return false;
        f.stage = stage;
        this.stopTimer(false);
        return true;
    }

    finalEnd() {
        if (!this.s.final) return false;
        this.s.final.stage = 'done';
        return this.showResults();
    }

    finalCancel() {
        if (this.s.phase !== 'final') return false;
        this.s.phase = 'round';
        this.s.final = null;
        this.stopTimer(false);
        return true;
    }

    // ------------------------------------------------------------ presentation
    setSplash(on, autoHideMs) {
        clearTimeout(this.splashTimer);
        this.splashTimer = null;
        const changed = this.s.splash !== on;
        this.s.splash = on;
        this.s.splashAuto = !!(on && autoHideMs);
        if (changed || autoHideMs) this.emitSound(on ? 'whoosh' : this.s.phase === 'final' ? 'final' : 'round');
        if (on) this.s.questionShown = false;
        if (on && autoHideMs) {
            this.splashTimer = setTimeout(() => {
                this.setSplash(false);
                this.broadcastState();
            }, autoHideMs);
        }
        return changed || !!autoHideMs;
    }

    showQuestion(on) {
        if ((on && this.s.splash) || this.s.phase !== 'round' || this.s.questionShown === on) return false;
        this.s.questionShown = on;
        if (on) this.markPlayed(this.question().id);
        return true;
    }

    setSetting(key, value) {
        if (this.s.settings[key] === value) return false;
        this.s.settings[key] = value;
        return true;
    }

    // The host picked another recording for a sound or music slot (see the sounds page)
    setSound(slot, id) {
        const k = String(slot || '');
        const v = String(id || '').slice(0, 200);
        if (!/^[a-z-]{2,30}$/.test(k) || !v || this.s.settings.sounds[k] === v) return false;
        this.s.settings.sounds = { ...this.s.settings.sounds, [k]: v };
        return true;
    }

    setFinalOption(key, value) {
        const limits = { finalTarget: [10, 2000], finalTime1: [5, 120], finalTime2: [5, 120] };
        if (!limits[key]) return false;
        const v = clamp(Math.round(Number(value) || 0), limits[key][0], limits[key][1]);
        return this.setSetting(key, v);
    }

    startTimer(seconds) {
        const sec = clamp(Math.round(Number(seconds) || 0), 1, 600);
        clearTimeout(this.timerTimeout);
        clearTimeout(this.timerDoneTimeout);
        const durationMs = sec * 1000;
        const endsAt = Date.now() + durationMs;
        this.timer = { running: true, durationMs, endsAt };
        this.emitSound('timer');
        this.timerTimeout = setTimeout(() => {
            this.timerTimeout = null;
            this.timer = { running: false, durationMs, endsAt, done: true };
            this.emitSound('timeup');
            this.broadcastState();
            // "time is up" stays on the board for a moment, then the screen goes back to normal
            this.timerDoneTimeout = setTimeout(() => {
                this.timerDoneTimeout = null;
                if (this.timer.done) this.stopTimer();
            }, 4000);
        }, durationMs);
        this.broadcastState();
    }

    stopTimer(broadcast = true) {
        const wasRunning = this.timer.running;
        const wasActive = this.timer.running || this.timer.done;
        clearTimeout(this.timerTimeout);
        clearTimeout(this.timerDoneTimeout);
        this.timerTimeout = null;
        this.timerDoneTimeout = null;
        this.timer = { running: false, durationMs: 0, endsAt: 0 };
        if (broadcast && wasActive) {
            if (wasRunning) this.emitSound('stop');
            this.broadcastState();
        }
    }

    emitSound(sound, extra = {}) {
        this.io.emit('feud_sound', { sound, ...extra });
    }

    // ------------------------------------------------------------ state out
    broadcastState(extra) {
        this.io.emit('game_state', this.getState(extra));
        this.scheduleSave();
        if (this.buzzers) this.buzzers.onGameState();
    }

    sendStateTo(socket) {
        socket.emit('game_state', this.getState());
    }

    finalPayload() {
        const f = this.s.final;
        if (!f) return null;
        const slots = f.slots.map(sl => {
            const q = this.findQuestion(sl.qid);
            const side = (key) => {
                const a = sl[key].answer;
                const ans = a !== null && a >= 0 ? q.answers[a] : null;
                return {
                    answer: a,
                    shown: sl[key].shown,
                    text: a === null ? '' : (ans ? ans.text : ''),
                    miss: a === -1,
                    points: ans ? ans.points : 0
                };
            };
            return { qid: sl.qid, text: q.text, answers: q.answers, p1: side('p1'), p2: side('p2') };
        });
        return {
            team: f.team,
            stage: f.stage,
            won: !!f.won,
            total: this.finalTotal(),
            target: this.s.settings.finalTarget,
            slots
        };
    }

    getState(extra = {}) {
        const s = this.s;
        const q = this.question();
        const round = this.roundInfo();
        const played = this.playedSet();
        const count = Math.min(MAX_CARDS, q.answers.length);
        const cards = [];
        const hostCards = [];
        for (let i = 0; i < count; i++) {
            const r = s.revealed[i] || 0;
            const points = this.pointsOf(q, i);
            hostCards.push({ index: i, revealed: r > 0, missed: r === 2, text: q.answers[i].text, points });
            cards.push({ index: i, revealed: r > 0, missed: r === 2, text: r ? q.answers[i].text : '', points: r ? points : 0 });
        }
        return {
            gameMode: 'FEUD',
            phase: s.phase,
            teams: s.teams,
            activeTeam: s.activeTeam,
            round,
            plan: PLAN,
            roundBank: this.bank(),
            roundMultiplier: round.mult,
            strikes: s.strikes,
            steal: s.steal,
            faceoff: s.faceoff ? { first: s.faceoff.first, second: !!s.faceoff.try, firstMissed: !!s.faceoff.try && s.faceoff.try.card < 0 } : null,
            faceoffAgain: !!s.faceoffAgain,
            awarded: s.awarded,
            questionId: q.id,
            currentQuestionIndex: this.questionIndex(),
            totalQuestions: this.questions().length,
            questionText: q.text,
            questionPlayed: played.has(q.id),
            questionTitles: this.questions().map(x => ({ id: x.id, text: x.text, played: played.has(x.id) })),
            unplayed: this.questions().filter(x => !played.has(x.id)).length,
            splash: s.splash,
            splashAuto: !!s.splashAuto,
            questionShown: s.questionShown,
            music: s.settings.music,
            settings: s.settings,
            timer: { ...this.timer, serverNow: Date.now() },
            maxCards: MAX_CARDS,
            cards,
            hostCards,
            final: this.finalPayload(),
            results: s.results,
            packId: this.pack().id,
            packs: this.packs.map(p => ({ id: p.id, name: p.name, count: p.questions.length, played: (s.played[p.id] || []).length })),
            canUndo: this.history.length > 0,
            buzzers: this.buzzers ? this.buzzers.snapshot() : null,
            ...extra
        };
    }
}

module.exports = FeudGame;
