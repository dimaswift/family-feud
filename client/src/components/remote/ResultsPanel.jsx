import React from 'react';
import { C } from './ui';

export default function ResultsPanel({ state, act, ask }) {
    const r = state.results || {};
    const { team1, team2 } = state.teams;
    const winner = r.winner ? state.teams[r.winner] : null;
    return (
        <>
            <section className="panel" style={{ padding: '1.2rem 1rem', textAlign: 'center', borderColor: winner ? winner.color : C.line }}>
                <div className="label">Итоги игры</div>
                <div style={{ fontSize: '1.6rem', fontWeight: 900, marginTop: 6, color: winner ? winner.color : '#fff' }}>
                    {winner ? `Победили «${winner.name}»` : 'Ничья!'}
                </div>
                <div style={{ fontSize: '2.4rem', fontWeight: 900, marginTop: 8, fontVariantNumeric: 'tabular-nums' }}>
                    <span style={{ color: team1.color }}>{team1.score}</span>
                    <span style={{ color: C.dim }}> : </span>
                    <span style={{ color: team2.color }}>{team2.score}</span>
                </div>
                {r.final && (
                    <div style={{ marginTop: 10, fontSize: '0.95rem', color: r.final.won ? C.green : C.dim }}>
                        Финал: {r.final.total} из {r.final.target} {r.final.won ? '— цель взята!' : `— не хватило ${r.final.target - r.final.total}`}
                    </div>
                )}
            </section>
            <div style={{ fontSize: '0.85rem', color: C.dim, lineHeight: 1.4 }}>
                На табло сейчас экран победителя. Новая игра обнулит счёт и продолжит с вопросов, которые ещё не звучали.
            </div>
            <button className="btn" onClick={() => ask({ title: 'Новая игра?', text: 'Счёт команд обнулится. Отмеченные «сыгранные» вопросы не повторятся.', okLabel: 'Начать', ok: () => act('feud_new_game') })}
                style={{ background: `linear-gradient(135deg, ${C.gold}, ${C.goldDark})`, color: C.ink, padding: '1rem', fontSize: '1.05rem' }}>
                Новая игра
            </button>
            <button className="btn" onClick={() => act('feud_back_to_game')} style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.85rem', fontSize: '0.95rem' }}>
                ← Вернуться к раундам
            </button>
        </>
    );
}
