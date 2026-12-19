import React from 'react';
import { C, Sheet } from './ui';

export default function QuestionsSheet({ state, act, ask, close }) {
    const pack = (state.packs || []).find(p => p.id === state.packId);
    const progress = (state.hostCards || []).some(c => c.revealed) && !state.awarded;
    const pick = (i) => {
        const go = () => { act('feud_select_question', { index: i }); close(); };
        if (progress && state.roundBank > 0) ask({ title: 'Сменить вопрос?', text: `Банк ${state.roundBank} ещё не отдан — он пропадёт.`, okLabel: 'Сменить', ok: go });
        else go();
    };
    return (
        <Sheet title="Вопросы" close={close}>
            <div style={{ fontSize: '0.8rem', color: C.dim, marginTop: '-0.6rem' }}>
                Набор «{pack?.name}» · не сыграно {state.unplayed} из {state.totalQuestions}. Переход сбрасывает открытые ответы этого вопроса.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {(state.questionTitles || []).map((q, i) => {
                    const current = i === state.currentQuestionIndex;
                    return (
                        <button key={q.id} className="btn" onClick={() => !current && pick(i)}
                            style={{ background: current ? 'rgba(255,215,106,0.16)' : C.panel, border: `1px solid ${current ? C.goldDark : C.line}`, padding: '0.7rem 0.8rem', textAlign: 'left', fontSize: '0.9rem', fontWeight: 600, display: 'grid', gridTemplateColumns: '28px 1fr auto', gap: 6, alignItems: 'center', opacity: q.played && !current ? 0.55 : 1 }}>
                            <span style={{ color: C.dim }}>{i + 1}.</span>
                            <span>{q.text}</span>
                            {q.played && <span style={{ fontSize: '0.68rem', color: C.dim, whiteSpace: 'nowrap' }}>был</span>}
                        </button>
                    );
                })}
            </div>
        </Sheet>
    );
}
