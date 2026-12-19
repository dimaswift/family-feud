import React from 'react';
import { C } from './ui';

const seconds = ms => (ms / 1000).toFixed(2).replace('.', ',') + ' с';

function Help({ color, title, caption, children }) {
    return (
        <details className="turn-help" style={{ '--team': color }}>
            <summary>
                <strong>{title}</strong>
                {caption && <span>{caption}</span>}
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </summary>
            <div className="turn-note">{children}</div>
        </details>
    );
}

function Contest({ state, act }) {
    const b = state.buzzers;
    const c = b?.contest;
    const teams = state.teams;
    const f = state.faceoff;
    const active = teams[state.activeTeam];
    const arm = () => act('feud_buzz_arm');
    const cancel = () => act('feud_buzz_cancel');
    const result = c?.phase === 'won' && c.reactionMs != null && (
        <span className="turn-time">
            {c.team === state.activeTeam ? 'Реакция' : teams[c.team].name} · {seconds(c.reactionMs)}
            {c.marginMs != null && ` · раньше на ${seconds(c.marginMs)}`}
        </span>
    );

    if (state.awarded) {
        const team = teams[state.awarded.team];
        return (
            <div className="turn-line turn-award" style={{ '--team': team.color }}>
                <strong>Банк {state.awarded.points} → {team.name}</strong>
                <span>Дальше без очков</span>
            </div>
        );
    }

    if (state.steal) {
        const team = teams[state.steal.team];
        return (
            <Help key="steal" color={team.color} title={`Блиц · ${team.name}`} caption="Решает капитан">
                Начните с последнего игрока. Капитан отвечает в конце и может выбрать любую версию или назвать свою.
                Проверьте только его ответ. Если он есть среди закрытых строк, откройте его и нажмите «Удался». Иначе нажмите «Не удался».
            </Help>
        );
    }

    if (f && active) {
        const tip = !f.second ? 'Если открыт самый дорогой ответ, команда сразу играет раунд. Иначе отвечает второй капитан.'
            : f.firstMissed ? 'Первый капитан промахнулся. Чтобы забрать раунд, достаточно открыть любой ответ.'
                : 'Чтобы забрать раунд, нужен ответ дороже, чем у первого капитана.';
        return (
            <>
                <Help key={f.second ? 'second' : 'first'} color={active.color} title={`Капитан ${f.second ? 2 : 1} · ${active.name}`}
                    caption={f.second ? 'Ответ соперников' : 'Розыгрыш'}>
                    {tip} При промахе нажмите «Мимо без штрафа».
                </Help>
                {result}
                <div className="turn-actions">
                    <button className="turn-button" onClick={() => act('feud_faceoff_skip')}>Отдать раунд → {active.name}</button>
                    {b?.connected && <button className="turn-button" onClick={arm}>↻ Переиграть</button>}
                </div>
            </>
        );
    }

    if (b?.connected && (c?.phase === 'armed' || c?.phase === 'live')) {
        const live = c.phase === 'live';
        return (
            <>
                <div className="turn-actions">
                    {live ? <strong role="status">Ждём первую кнопку…</strong>
                        : <button className="turn-button turn-go" onClick={() => act('feud_buzz_go')}>СТАРТ ▶</button>}
                    <button className="turn-button" onClick={cancel}>Отмена</button>
                </div>
                {!live && <span className="turn-note">Дочитайте вопрос и нажмите «Старт». Раннее нажатие игрока — фальстарт.</span>}
                {!!c.falseStarts?.length && <span className="turn-error">Фальстарт · {c.falseStarts.map(id => teams[id].name).join(', ')} без права ответа</span>}
            </>
        );
    }

    const noWinner = c?.phase === 'no_winner';
    const repeat = state.faceoffAgain || noWinner;
    const prompt = noWinner ? (c.why === 'false_starts' ? 'Обе команды нажали раньше старта' : 'Никто не нажал')
        : state.faceoffAgain ? 'Оба мимо. Пригласите следующих игроков' : 'Выберите команду';
    if (active && !repeat) {
        return (
            <div className="turn-actions">
                <div className="turn-current">
                    <strong>Ход · {active.name}</strong>
                    {result}
                </div>
                {b?.connected && b.canContest && <button className="turn-button" onClick={arm}>
                    {c?.phase === 'won' ? '↻ Переиграть' : 'Розыгрыш хода'}
                </button>}
            </div>
        );
    }

    if (!b?.connected) {
        return (
            <div className="turn-line">
                <strong>{prompt}</strong>
                {b?.enabled && <span title="Для кнопок нужен хаб Fractonica с приложением tap-race">Кнопки не в сети</span>}
            </div>
        );
    }

    return (
        <>
            {repeat && <span className="turn-note">{prompt}</span>}
            <div className="turn-actions">
                <button className="turn-button turn-arm" onClick={arm} disabled={!b.canContest}>
                    {repeat ? '↻ Ещё раз' : '⚡ Розыгрыш хода'}
                </button>
            </div>
        </>
    );
}

// Use the same state and socket as the answers. Manual play is always available, even without the hub.
export default function TurnPanel({ state, act }) {
    const b = state.buzzers;
    return (
        <section className="host-turn" aria-label="Розыгрыш и команды">
            <Contest state={state} act={act} />
            {b?.connected && b.error && <div role="alert" className="turn-error">{b.error}</div>}
            <div className="turn-teams">
                {['team1', 'team2'].map(key => {
                    const team = state.teams[key];
                    const active = state.activeTeam === key;
                    const device = b?.connected && b.players.find(p => p.team === key);
                    const status = device && (device.ready ? 'Готова' : device.online ? 'Связь…' : 'Не в сети');
                    return (
                        <button key={key} className="turn-team" aria-pressed={active} style={{ '--team': team.color }}
                            onClick={() => act('feud_set_active_team', { team: active ? null : key })}
                            aria-label={`${active ? 'Снять ход' : 'Передать ход'} · ${team.name} · ${team.score}${device ? ' · Кнопка ' + status : ''}`}>
                            <i />
                            <span className="turn-label">
                                <span>{team.name}</span>
                                {device && (
                                    <small title={`${device.device} · ${status}`}>
                                        <i style={{ background: device.ready ? C.green : device.online ? C.gold : C.red }} />
                                        {status}
                                    </small>
                                )}
                            </span>
                            <strong>{team.score}</strong>
                        </button>
                    );
                })}
            </div>
        </section>
    );
}
