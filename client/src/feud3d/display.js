// The audience sees only public, revealed results. The remote also receives
// the correct answers and the private choices of both finalists.
export function playerDisplay(final, side) {
    const hidden = side === 'p1' && final.stage === 'p2';
    const active = final.stage.startsWith(side);
    const shown = final.slots.filter(slot => slot[side]?.shown === 2);
    return {
        name: side === 'p1' ? 'Игрок 1' : 'Игрок 2',
        active,
        masked: hidden || !shown.length,
        score: hidden ? 0 : shown.reduce((sum, slot) => sum + slot[side].points, 0),
        status: hidden ? 'СКРЫТО' : final.stage === side ? 'ОТВЕЧАЕТ'
            : shown.length ? shown.length + ' ИЗ ' + final.slots.length : ''
    };
}

export function teamStatus(state, key, buzz) {
    if (state.phase === 'results') return state.results?.winner === key ? 'ПОБЕДА' : '';
    if (state.awarded) return state.awarded.team === key ? '+' + state.awarded.points : '';
    if (state.steal) return state.steal.team === key ? 'ПЕРЕХВАТ' : '';
    const c = state.buzzers?.contest;
    if (buzz?.team === key) {
        if (buzz.type === 'winner' && buzz.reactionMs != null) return Math.round(buzz.reactionMs) + ' МС';
        if (buzz.type === 'false_start') return 'ФАЛЬСТАРТ';
        if (buzz.type === 'faceoff_won') return 'ХОД КОМАНДЫ';
    }
    if (c?.phase === 'armed' || c?.phase === 'live') {
        if (c.falseStarts?.includes(key)) return 'ФАЛЬСТАРТ';
        return c.phase === 'armed' ? 'ВНИМАНИЕ' : 'СТАРТ';
    }
    if (state.faceoff) {
        if (state.faceoff.first === key && state.faceoff.firstMissed) return 'ПРОМАХ';
        return state.activeTeam === key ? 'КАПИТАН' : '';
    }
    if (state.faceoffAgain) return 'СМЕНА ИГРОКОВ';
    if (c?.phase === 'no_winner') return c.why === 'false_starts' ? 'ФАЛЬСТАРТ' : 'НЕТ НАЖАТИЯ';
    return state.activeTeam === key ? 'ХОД' : '';
}

export function infoContent(state) {
    const round = state.round || { number: 1, mult: state.roundMultiplier || 1 };
    if (state.phase === 'results') return { value: 'ИТОГ ИГРЫ' };
    if (state.phase === 'final' && state.final) {
        const { target, total, stage } = state.final;
        if (stage === 'p2') return { value: 'ВТОРОЙ ИГРОК' };
        if (stage === 'p1') return { value: 'ПЕРВЫЙ ИГРОК' };
        if (total >= target) return { value: 'ЦЕЛЬ ВЗЯТА', bg: '#186f5a' };
        return { label: 'Осталось', value: target - total };
    }
    if (state.steal) return { value: 'ПЕРЕХВАТ', bg: state.teams[state.steal.team]?.color || '#7145ad' };
    if (round.reverse) {
        const highest = Math.max(0, ...(state.hostCards || []).map(c => c.points));
        return { label: 'Наоборот', value: highest ? 'до ' + highest : '', bg: '#6734af' };
    }
    if (round.extra) return { value: 'ДОП. РАУНД' };
    return { label: 'Раунд ' + round.number, value: '×' + round.mult };
}
