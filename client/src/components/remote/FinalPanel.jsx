import React, { useEffect, useState } from 'react';
import { C, useCountdown, fmtTime } from './ui';

const STEPS = [
    { key: 'p1', label: 'Игрок 1' },
    { key: 'p1reveal', label: 'Показ 1' },
    { key: 'p2', label: 'Игрок 2' },
    { key: 'p2reveal', label: 'Показ 2' }
];

function answerLabel(sl, side) {
    if (side.answer === null || side.answer === undefined) return null;
    if (side.answer === -1) return 'мимо';
    return `${sl.answers[side.answer]?.text} · ${sl.answers[side.answer]?.points}`;
}

function FinalTimer({ state, act, seconds }) {
    const cd = useCountdown(state.timer);
    const live = cd && (cd.running || cd.done);
    return (
        <button className="btn" onClick={() => (live ? act('feud_timer_stop') : act('feud_timer_start', { seconds }))}
            style={{ background: live ? (cd.left <= 3000 ? C.red : C.panelHi) : `linear-gradient(135deg, ${C.blue}, ${C.blueDeep})`, border: `1px solid ${live ? C.line : '#5b9cff'}`, padding: '0.8rem', fontSize: '1.05rem', width: '100%' }}>
            {live ? `⏱ ${fmtTime(cd.left)} · стоп` : `▶ Запустить таймер ${seconds} с`}
        </button>
    );
}

// Entering the answers of one player: questions as an accordion, tap an answer → next question
function AnswerEntry({ state, act, ask, player }) {
    const f = state.final;
    const key = player === 1 ? 'p1' : 'p2';
    const firstEmpty = f.slots.findIndex(sl => sl[key].answer === null);
    const [open, setOpen] = useState(firstEmpty < 0 ? 0 : firstEmpty);
    useEffect(() => { setOpen(firstEmpty < 0 ? 0 : firstEmpty); }, [player]); // eslint-disable-line react-hooks/exhaustive-deps

    const choose = (slot, answer) => {
        act('feud_final_answer', { player, slot, answer });
        if (slot < f.slots.length - 1) setOpen(slot + 1);
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {f.slots.map((sl, i) => {
                const side = sl[key];
                const label = answerLabel(sl, side);
                const expanded = open === i;
                const p1 = player === 2 ? sl.p1.answer : null;
                return (
                    <div key={sl.qid} className="panel" style={{ overflow: 'hidden', borderColor: expanded ? C.blue : C.line }}>
                        <div role="button" className="tap" onClick={() => setOpen(expanded ? -1 : i)} style={{ padding: '0.7rem 0.8rem', display: 'grid', gridTemplateColumns: '26px 1fr', gap: 8, alignItems: 'start' }}>
                            <span style={{ width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center', fontWeight: 900, fontSize: '0.85rem', background: label ? C.blue : C.gold, color: label ? '#fff' : C.ink }}>{label ? '✓' : i + 1}</span>
                            <div>
                                <div style={{ fontWeight: 700, fontSize: '0.95rem', lineHeight: 1.3 }}>{sl.text}</div>
                                {label && <div style={{ marginTop: 4, color: C.gold, fontWeight: 800, fontSize: '0.85rem', textTransform: label === 'мимо' ? 'none' : 'uppercase' }}>{label}</div>}
                            </div>
                        </div>
                        {expanded && (
                            <div style={{ padding: '0 0.8rem 0.8rem', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {sl.answers.map((a, ai) => {
                                    const taken = p1 === ai;
                                    return (
                                        <button key={ai} className={`chip${side.answer === ai ? ' on' : ''}`} disabled={taken} onClick={() => choose(i, ai)} title={taken ? 'Этот ответ уже назвал игрок 1' : ''}>
                                            {a.text} <span style={{ opacity: 0.6 }}>· {a.points}</span>{taken ? ' (у 1-го)' : ''}
                                        </button>
                                    );
                                })}
                                <button className={`chip${side.answer === -1 ? ' on' : ''}`} onClick={() => choose(i, -1)} style={{ borderStyle: 'dashed' }}>Нет в списке · 0</button>
                                {side.answer !== null && <button className="chip" onClick={() => act('feud_final_answer', { player, slot: i, answer: null })} style={{ color: C.dim }}>Очистить</button>}
                                {player === 1 && sl.p1.answer === null && sl.p2.answer === null && (
                                    <button className="chip" onClick={() => ask({ title: 'Заменить вопрос?', text: 'Возьмём следующий несыгранный вопрос из набора.', okLabel: 'Заменить', ok: () => act('feud_final_swap', { slot: i }) })} style={{ color: C.dim }}>↻ Другой вопрос</button>
                                )}
                            </div>
                        )}
                    </div>
                );
            })}
            {player === 2 && <div style={{ fontSize: '0.78rem', color: C.dim, lineHeight: 1.4 }}>Если игрок 2 называет ответ игрока 1 — на табло прозвучит «повтор», попросите другой ответ.</div>}
        </div>
    );
}

// Showing the answers on the board: answer first, then its points
function Reveal({ state, act, player }) {
    const f = state.final;
    const key = player === 1 ? 'p1' : 'p2';
    const next = f.slots.findIndex(sl => sl[key].answer !== null && sl[key].shown < 2);
    const step = (i) => {
        const side = f.slots[i][key];
        act('feud_final_show', { player, slot: i, level: Math.min(2, side.shown + 1) });
    };
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <button className="btn" disabled={next < 0} onClick={() => step(next)} style={{ background: `linear-gradient(135deg, ${C.gold}, ${C.goldDark})`, color: C.ink, padding: '0.95rem', fontSize: '1.05rem' }}>
                {next < 0 ? 'Все ответы показаны' : f.slots[next][key].shown === 0 ? `Показать ответ ${next + 1} ›` : `Показать очки ${next + 1} ›`}
            </button>
            {f.slots.map((sl, i) => {
                const side = sl[key];
                const label = side.answer === null ? 'нет ответа' : side.answer === -1 ? 'мимо' : sl.answers[side.answer]?.text;
                return (
                    <div key={sl.qid} className="panel tap" role="button" onClick={() => side.answer !== null && step(i)}
                        style={{ padding: '0.65rem 0.8rem', display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center', opacity: side.answer === null ? 0.5 : 1 }}>
                        <div>
                            <div style={{ fontSize: '0.74rem', color: C.dim }}>{i + 1}. {sl.text}</div>
                            <div style={{ fontWeight: 800, textTransform: label === 'мимо' || label === 'нет ответа' ? 'none' : 'uppercase', marginTop: 2 }}>{label}</div>
                        </div>
                        <span style={{ fontWeight: 900, fontSize: '0.85rem', padding: '0.3rem 0.55rem', borderRadius: 8, background: side.shown === 2 ? C.gold : 'rgba(255,255,255,0.07)', color: side.shown === 2 ? C.ink : C.dim, whiteSpace: 'nowrap' }}>
                            {side.shown === 0 ? 'скрыт' : side.shown === 1 ? 'ответ ✓' : `${side.points} ✓`}
                        </span>
                    </div>
                );
            })}
        </div>
    );
}

export default function FinalPanel({ state, act, ask }) {
    const f = state.final;
    const team = state.teams[f.team];
    const stage = f.stage;
    const player = stage === 'p2' || stage === 'p2reveal' ? 2 : 1;
    const settings = state.settings || {};
    const answering = stage === 'p1' || stage === 'p2';
    const stepIndex = STEPS.findIndex(s => s.key === stage);
    return (
        <>
            <section className="panel" style={{ padding: '0.8rem 0.9rem', display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', gap: 8, borderColor: team.color }}>
                <div>
                    <div className="label">Финал · играют</div>
                    <div style={{ fontWeight: 900, fontSize: '1.15rem', color: team.color }}>{team.name}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                    <div className="label">Сумма / цель</div>
                    <div style={{ fontWeight: 900, fontSize: '1.5rem', fontVariantNumeric: 'tabular-nums' }}>
                        <span style={{ color: f.total >= f.target ? C.green : C.gold }}>{f.total}</span><span style={{ color: C.dim }}> / {f.target}</span>
                    </div>
                </div>
            </section>

            <section style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                {STEPS.map((s, i) => (
                    <div key={s.key} style={{ textAlign: 'center', fontSize: '0.72rem', fontWeight: 800, padding: '0.45rem 0.2rem', borderRadius: 10, background: i === stepIndex ? C.blue : i < stepIndex ? 'rgba(47,123,255,0.25)' : C.panel, color: i <= stepIndex ? '#fff' : C.dim }}>
                        {s.label}
                    </div>
                ))}
            </section>

            {answering && (
                <>
                    <div style={{ fontSize: '0.85rem', color: C.dim, lineHeight: 1.4 }}>
                        {player === 1
                            ? 'Игрок 1 отвечает на 5 вопросов подряд. Слушайте и отмечайте его ответы — на табло пока ничего не видно.'
                            : 'Игрок 2 отвечает на те же вопросы. Ответы игрока 1 на табло скрыты.'}
                    </div>
                    <FinalTimer state={state} act={act} seconds={player === 1 ? settings.finalTime1 || 20 : settings.finalTime2 || 25} />
                    <AnswerEntry state={state} act={act} ask={ask} player={player} />
                </>
            )}
            {(stage === 'p1reveal' || stage === 'p2reveal') && <Reveal state={state} act={act} player={player} />}
            {stage === 'done' && <div className="panel" style={{ padding: '1rem', textAlign: 'center' }}>Финал завершён</div>}

            <button className="btn" onClick={() => ask({ title: 'Выйти из финала?', text: 'Ответы финала сбросятся, игра вернётся к раундам.', okLabel: 'Выйти', danger: true, ok: () => act('feud_final_cancel') })}
                style={{ background: 'transparent', color: C.dim, padding: '0.6rem', fontSize: '0.82rem', fontWeight: 600 }}>
                Выйти из финала
            </button>
        </>
    );
}

export function FinalBar({ state, act, ask }) {
    const f = state.final;
    const stage = f.stage;
    const key = stage === 'p1' || stage === 'p1reveal' ? 'p1' : 'p2';
    const missing = f.slots.filter(sl => sl[key].answer === null).length;
    const go = (label, action, payload, warn) => (
        <button className="btn" onClick={() => (warn ? ask({ ...warn, ok: () => act(action, payload) }) : act(action, payload))}
            style={{ width: '100%', background: `linear-gradient(135deg, ${C.green}, #1f9d55)`, padding: '0.95rem', fontSize: '1.02rem' }}>
            {label}
        </button>
    );
    const missingWarn = missing ? { title: 'Не все ответы отмечены', text: `Без ответа: ${missing}. Они будут засчитаны как 0.`, okLabel: 'Дальше' } : null;
    if (stage === 'p1') return go('Показать ответы игрока 1 ›', 'feud_final_stage', { stage: 'p1reveal' }, missingWarn);
    if (stage === 'p1reveal') return go('Ход игрока 2 ›', 'feud_final_stage', { stage: 'p2' });
    if (stage === 'p2') return go('Показать ответы игрока 2 ›', 'feud_final_stage', { stage: 'p2reveal' }, missingWarn);
    return go('Завершить финал → итоги ›', 'feud_final_end', {});
}
