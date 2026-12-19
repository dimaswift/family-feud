import React, { useState } from 'react';
import { C, useCountdown, fmtTime } from './ui';
import TurnPanel from './TurnPanel';

const TIMER_PRESETS = [5, 10, 15, 20, 30];

// "Next round" with a guard: an unawarded bank would be lost
export function useNextRound(state, act, ask) {
    return () => {
        const go = () => act('feud_next_round');
        if (state.roundBank > 0 && !state.awarded) {
            ask({ title: 'Банк не отдан', text: `В банке ${state.roundBank} — он пропадёт. Перейти к следующему раунду?`, okLabel: 'Всё равно дальше', danger: true, ok: go });
        } else {
            go();
        }
    };
}

export function startFinalAsk(state, act, ask) {
    const { team1, team2 } = state.teams;
    const leader = team2.score > team1.score ? 'team2' : 'team1';
    const order = leader === 'team1' ? ['team1', 'team2'] : ['team2', 'team1'];
    ask({
        title: 'Финал',
        text: 'Два игрока одной команды отвечают на 5 вопросов на время. Какая команда играет?',
        options: order.map(key => ({
            label: `${state.teams[key].name} · ${state.teams[key].score}${key === leader ? ' (лидер)' : ''}`,
            color: state.teams[key].color,
            onClick: () => act('feud_final_start', { team: key })
        }))
    });
}

function TimerChip({ state, act }) {
    const cd = useCountdown(state.timer);
    const [open, setOpen] = useState(false);
    if (cd) {
        return (
            <button className="round-timer" onClick={() => act('feud_timer_stop')} data-danger={cd.left <= 3000}>
                <span>{cd.done ? 'Время!' : 'Стоп'}</span>
                <strong>{fmtTime(cd.left)}</strong>
            </button>
        );
    }
    return (
        <div className="timer-wrap">
            <button className="round-timer" onClick={() => setOpen(o => !o)} aria-expanded={open}>
                <span>Таймер</span>
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="14" r="8" /><path d="M10 2h4m-2 0v3m6 3 2-2m-8 8V9" /></svg>
            </button>
            {open && (
                <div className="pop timer-options">
                    {TIMER_PRESETS.map(s => (
                        <button key={s} onClick={() => { act('feud_timer_start', { seconds: s }); setOpen(false); }}>{s} с</button>
                    ))}
                </div>
            )}
        </div>
    );
}

function RoundStats({ state, act }) {
    const canClear = (state.strikes > 0 || state.steal) && !state.awarded;
    return (
        <section className="round-stats" aria-label="Состояние раунда">
            <div className="round-bank">
                <span>Банк{state.round.mult > 1 ? ` · ×${state.round.mult}` : ''}</span>
                <strong>{state.roundBank}</strong>
            </div>
            <div className="round-strikes">
                <span>Промахи</span>
                <div aria-label={`Промахов ${state.strikes} из трёх`}>
                    {[0, 1, 2].map(i => <i key={i} data-lit={i < state.strikes} aria-hidden="true" />)}
                </div>
                {canClear && (
                    <button onClick={() => act('feud_clear_strikes')} aria-label="Сбросить промахи" title="Сбросить промахи">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1.5 7M4 4v6h6" /></svg>
                    </button>
                )}
            </div>
            <TimerChip state={state} act={act} />
        </section>
    );
}

export default function RoundPanel({ state, act, ask, openQuestions }) {
    const cards = state.hostCards || [];
    const round = state.round;
    const bank = state.roundBank;
    const progress = (cards.some(c => c.revealed) || state.strikes > 0) && !state.awarded;
    const nextRound = useNextRound(state, act, ask);
    const allRevealed = cards.length > 0 && cards.every(c => c.revealed);

    const changeQuestion = (dir) => {
        const go = () => act('feud_change_question', { dir });
        if (progress) {
            ask({ title: 'Сменить вопрос?', text: bank > 0 ? `Банк ${bank} ещё не отдан — он пропадёт.` : 'Открытые ответы и промахи этого вопроса сбросятся.', okLabel: 'Сменить', ok: go });
        } else {
            go();
        }
    };

    const revealAll = () => {
        if (state.awarded || !bank) act('feud_reveal_all');
        else ask({ title: 'Открыть все ответы?', text: 'Оставшиеся ответы откроются без очков. Обычно так делают в конце раунда, когда банк уже отдан.', okLabel: 'Открыть', ok: () => act('feud_reveal_all') });
    };

    const shown = state.questionShown;
    return (
        <>
            <section className="host-question">
                <div className="question-tools">
                    <button onClick={() => changeQuestion(-1)} aria-label="Предыдущий вопрос">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
                    </button>
                    <button className="question-index" onClick={openQuestions} aria-label="Открыть список вопросов">
                        Вопрос {state.currentQuestionIndex + 1} / {state.totalQuestions}
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                    </button>
                    <button onClick={() => changeQuestion(1)} aria-label="Следующий вопрос">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
                    </button>
                    <button className="question-toggle" onClick={() => act('feud_show_question', { on: !shown })}
                        aria-label={state.splash ? 'На табло заставка' : shown ? 'Убрать вопрос с табло' : 'Показать вопрос на табло'}
                        aria-pressed={shown} disabled={state.splash}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <rect x="2" y="4" width="20" height="13" rx="2.5" />
                            <path d="M12 17v3m-4 0h8" />
                            {shown && <path d="m9 10 2 2 4-4" />}
                        </svg>
                        {state.splash ? 'Заставка' : shown ? 'Убрать' : 'На табло'}
                    </button>
                </div>
                <button className="question-text" onClick={openQuestions}>{state.questionText}</button>
                {state.questionPlayed && !shown && <span className="question-played">Вопрос уже звучал</span>}
            </section>

            <TurnPanel state={state} act={act} />
            <RoundStats state={state} act={act} />

            <section className="host-answers">
                <div className="answers-head">
                    <h2>Ответы <span>{cards.filter(c => c.revealed).length}/{cards.length}</span></h2>
                    {round.reverse && <strong>Редкие дороже</strong>}
                    <button onClick={revealAll} disabled={allRevealed}>Открыть все</button>
                </div>
                {cards.map(card => (
                    <button key={card.index} className="answer-row"
                        aria-pressed={card.revealed} data-missed={card.missed}
                        onClick={() => act(card.revealed ? 'feud_hide_card' : 'feud_reveal_card', { cardIndex: card.index })}>
                        <span className="answer-rank">
                            {card.revealed
                                ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10" /></svg>
                                : card.index + 1}
                        </span>
                        <span className="answer-text">{card.text}</span>
                        <span className="answer-value">{card.points}</span>
                    </button>
                ))}
            </section>

            {!state.awarded && (
                <button className="round-skip" onClick={nextRound}>
                    {round.isLast ? 'Добавить раунд ›' : 'Пропустить раунд ›'}
                </button>
            )}
        </>
    );
}

function BankButton({ team, outcome, disabled, onClick }) {
    return (
        <button className="bank-action" style={{ '--team': team.color }} disabled={disabled}
            data-success={outcome === true} onClick={onClick}>
            <span>{outcome === undefined ? 'Банк →' : outcome ? '✓ Удался' : '✕ Не удался'}</span>
            <strong>{outcome !== undefined && 'Банк → '}{team.name}</strong>
        </button>
    );
}

// Bottom bar of a round: the actions of the moment, always under the thumb
export function RoundBar({ state, act, ask }) {
    const nextRound = useNextRound(state, act, ask);
    const teams = state.teams;
    if (state.steal) {
        return (
            <div className="host-actions steal-actions">
                <BankButton team={teams[state.steal.team]} outcome={true} onClick={() => act('feud_steal_result', { success: true })} />
                <BankButton team={teams[state.steal.from]} outcome={false} onClick={() => act('feud_steal_result', { success: false })} />
            </div>
        );
    }
    if (state.awarded) {
        if (state.round.isLast) {
            return (
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '0.5rem' }}>
                    <button className="btn" onClick={() => startFinalAsk(state, act, ask)} style={{ background: `linear-gradient(135deg, ${C.gold}, ${C.goldDark})`, color: C.ink, padding: '0.95rem', fontSize: '1.02rem' }}>Финал ›</button>
                    <button className="btn" onClick={() => act('feud_show_results')} style={{ background: C.panelHi, border: `1px solid ${C.line}`, padding: '0.95rem', fontSize: '0.92rem' }}>Итоги</button>
                </div>
            );
        }
        return (
            <button className="btn" onClick={nextRound} style={{ width: '100%', background: `linear-gradient(135deg, ${C.green}, #1f9d55)`, padding: '0.95rem', fontSize: '1.05rem' }}>
                Следующий раунд ›
            </button>
        );
    }
    return (
        <div className="host-actions">
            <button className="miss-action" onClick={() => act('feud_strike')} disabled={state.strikes >= 3}>
                {state.faceoff ? <>Мимо <small>без штрафа</small></> : '✕ Промах'}
            </button>
            {['team1', 'team2'].map(key => (
                <BankButton key={key} team={teams[key]} disabled={state.roundBank === 0} onClick={() => act('feud_award_bank', { team: key })} />
            ))}
        </div>
    );
}
