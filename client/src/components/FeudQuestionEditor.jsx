import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BRAND } from '../brand';

// ---------------------------------------------------------------------------
// Question editor (server/data/feud_questions.json). Questions live in packs —
// sets for different events; the host picks the pack on the remote.
// Left: packs and the questions of the current pack. Right: the selected question
// with up to 8 answers. Saving sends everything to the server, which also hot-swaps
// it into a running game.
// ---------------------------------------------------------------------------

const C = BRAND.colors;
const MAX_ANSWERS = 8;
const LONG_ANSWER = 26;   // longer answers wrap to two lines on the board and get smaller

const css = `
.fq * { box-sizing: border-box; }
.fq button, .fq input, .fq textarea, .fq select { font-family: inherit; }
.fq .btn { border: none; border-radius: 12px; color: #fff; font-weight: 800; cursor: pointer; transition: transform .08s, filter .12s, opacity .15s; }
.fq .btn:active { transform: scale(0.97); filter: brightness(1.15); }
.fq .btn:disabled { opacity: .35; cursor: default; }
.fq input, .fq textarea, .fq select { background: #0e1524; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; color: #fff; padding: 0.6rem 0.7rem; font-size: 1rem; width: 100%; outline: none; }
.fq input:focus, .fq textarea:focus, .fq select:focus { border-color: ${C.gold}; }
.fq .row:hover { background: #1a2338; }
@media (max-width: 760px) { .fq .layout { grid-template-columns: 1fr !important; } .fq .list { max-height: 34vh !important; } }
`;

const uid = (p) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const newQuestion = () => ({ id: uid('q'), text: '', answers: [{ text: '', points: 0 }, { text: '', points: 0 }, { text: '', points: 0 }] });
const newPack = (name) => ({ id: uid('pack'), name, questions: [newQuestion()] });
const clone = (o) => JSON.parse(JSON.stringify(o));

// Accepts both the current format ({ packs }) and the old one (a bare list of questions)
function normalize(data, fallbackName = 'Основной набор') {
    const packs = Array.isArray(data) ? [{ id: 'main', name: fallbackName, questions: data }] : (data && Array.isArray(data.packs) ? data.packs : []);
    return packs.map((p, i) => ({
        id: String(p.id || uid('pack')),
        name: String(p.name || `Набор ${i + 1}`),
        questions: (Array.isArray(p.questions) ? p.questions : []).map(q => ({
            id: String(q.id || uid('q')),
            text: String(q.text || ''),
            answers: (Array.isArray(q.answers) ? q.answers : []).slice(0, MAX_ANSWERS).map(a => ({ text: String(a.text || ''), points: Number(a.points) || 0 }))
        }))
    }));
}

const FeudQuestionEditor = () => {
    const navigate = useNavigate();
    const [packs, setPacks] = useState(null);
    const [packIdx, setPackIdx] = useState(0);
    const [sel, setSel] = useState(0);
    const [dirty, setDirty] = useState(false);
    const [status, setStatus] = useState('');
    const [saving, setSaving] = useState(false);
    const fileRef = useRef(null);

    useEffect(() => {
        document.title = `Вопросы · ${BRAND.name}`;
        return () => { document.title = BRAND.name; };
    }, []);

    useEffect(() => {
        fetch('/api/feud/questions')
            .then(r => r.json())
            .then(data => {
                const list = normalize(data);
                setPacks(list.length ? list : [newPack('Основной набор')]);
            })
            .catch(() => { setPacks([newPack('Основной набор')]); setStatus('⚠ Не удалось загрузить вопросы с сервера'); });
    }, []);

    useEffect(() => {
        if (!dirty) return undefined;
        const h = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', h);
        return () => window.removeEventListener('beforeunload', h);
    }, [dirty]);

    const update = (fn) => {
        setPacks(ps => { const next = clone(ps); fn(next); return next; });
        setDirty(true);
        setStatus('');
    };

    if (!packs) {
        return <div className="fq" style={{ minHeight: '100vh', background: C.bg, color: '#fff', display: 'grid', placeItems: 'center' }}>Загрузка…</div>;
    }

    const pack = packs[Math.min(packIdx, packs.length - 1)];
    const pi = packs.indexOf(pack);
    const questions = pack.questions;
    const q = questions[Math.min(sel, questions.length - 1)];
    const qi = questions.indexOf(q);
    const total = (qq) => qq.answers.reduce((s, a) => s + (Number(a.points) || 0), 0);
    const editQ = (fn) => update(ps => fn(ps[pi].questions[qi], ps[pi]));

    const save = async () => {
        setSaving(true);
        setStatus('');
        try {
            const r = await fetch('/api/feud/questions', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packs }) });
            const data = await r.json();
            if (!r.ok || !data.success) throw new Error(data.message || 'Ошибка сохранения');
            setDirty(false);
            setStatus(`Сохранено: ${data.packs} набор(ов), ${data.count} вопр.`);
        } catch (e) {
            setStatus('⚠ ' + e.message);
        } finally {
            setSaving(false);
        }
    };

    const download = (obj, name) => {
        const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };

    // An imported file becomes new pack(s); nothing existing is overwritten
    const importJson = async (file) => {
        if (!file) return;
        try {
            const data = JSON.parse(await file.text());
            const imported = normalize(data, file.name.replace(/\.json$/i, ''));
            if (!imported.length || !imported.some(p => p.questions.length)) throw new Error('в файле нет вопросов');
            update(ps => { imported.forEach(p => { p.id = uid('pack'); ps.push(p); }); });
            setPackIdx(packs.length);
            setSel(0);
            setStatus(`Импортировано наборов: ${imported.length} — не забудьте сохранить`);
        } catch (e) {
            setStatus('⚠ Не удалось прочитать файл: ' + e.message);
        }
    };

    const addPack = () => {
        const name = window.prompt('Название нового набора', 'Новый набор');
        if (!name || !name.trim()) return;
        update(ps => ps.push(newPack(name.trim())));
        setPackIdx(packs.length);
        setSel(0);
    };
    const renamePack = () => {
        const name = window.prompt('Название набора', pack.name);
        if (!name || !name.trim()) return;
        update(ps => { ps[pi].name = name.trim(); });
    };
    const deletePack = () => {
        if (packs.length <= 1) return;
        if (!window.confirm(`Удалить набор «${pack.name}» вместе с ${questions.length} вопросами?`)) return;
        update(ps => ps.splice(pi, 1));
        setPackIdx(Math.max(0, pi - 1));
        setSel(0);
    };

    const small = { background: C.panel, border: `1px solid ${C.line}`, padding: '0.5rem 0.6rem', fontSize: '0.78rem', color: C.dim };

    return (
        <div className="fq" style={{ minHeight: '100vh', background: C.bg, color: '#fff', fontFamily: '"Montserrat", "Outfit", -apple-system, "Segoe UI", Roboto, sans-serif' }}>
            <style>{css}</style>

            <header style={{ position: 'sticky', top: 0, zIndex: 20, background: 'rgba(10,14,23,0.94)', backdropFilter: 'blur(12px)', borderBottom: `1px solid ${C.line}`, padding: '0.6rem 0.9rem', display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <button className="btn" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/control'))} style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.5rem 0.8rem', fontSize: '0.85rem', color: C.dim }}>← Назад</button>
                <img src="/favicon.svg" alt="" width={26} height={26} />
                <div style={{ fontWeight: 800, fontSize: '1rem' }}>Вопросы</div>
                <div style={{ flex: 1, fontSize: '0.8rem', color: status.startsWith('⚠') ? '#ff8a80' : C.green, textAlign: 'right' }}>{status}{dirty && !status ? 'Есть несохранённые изменения' : ''}</div>
                <button className="btn" onClick={save} disabled={saving || !dirty} style={{ background: `linear-gradient(135deg, ${C.gold}, ${C.goldDark})`, color: C.ink, padding: '0.6rem 1.1rem', fontSize: '0.95rem' }}>
                    {saving ? 'Сохраняю…' : 'Сохранить'}
                </button>
            </header>

            <main className="layout" style={{ maxWidth: 1100, margin: '0 auto', padding: '0.9rem', display: 'grid', gridTemplateColumns: '310px 1fr', gap: '0.9rem' }}>
                {/* ---------------- packs + list ---------------- */}
                <aside style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '0.4rem' }}>
                        <select value={pi} onChange={e => { setPackIdx(Number(e.target.value)); setSel(0); }} style={{ fontWeight: 700 }}>
                            {packs.map((p, i) => <option key={p.id} value={i}>{p.name} ({p.questions.length})</option>)}
                        </select>
                        <button className="btn" onClick={addPack} title="Новый набор" style={{ ...small, color: C.gold, padding: '0.5rem 0.8rem', fontSize: '1rem' }}>+</button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
                        <button className="btn" onClick={renamePack} style={small}>Переименовать</button>
                        <button className="btn" onClick={deletePack} disabled={packs.length <= 1} style={{ ...small, color: '#ff8a80' }}>Удалить набор</button>
                    </div>

                    <div className="list" style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', overflowY: 'auto', maxHeight: 'calc(100vh - 290px)', paddingRight: 2 }}>
                        {questions.map((item, i) => (
                            <div key={item.id} className="row" role="button" onClick={() => setSel(i)}
                                style={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: 8, alignItems: 'center', padding: '0.55rem 0.6rem', borderRadius: 10, cursor: 'pointer', background: i === qi ? 'rgba(255,215,106,0.14)' : C.panel, border: `1px solid ${i === qi ? C.goldDark : C.line}` }}>
                                <span style={{ color: C.dim, fontSize: '0.8rem', fontWeight: 700 }}>{i + 1}</span>
                                <span style={{ fontSize: '0.88rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: item.text ? '#fff' : '#ff8a80' }}>{item.text || 'Без текста'}</span>
                            </div>
                        ))}
                    </div>
                    <button className="btn" onClick={() => { update(ps => ps[pi].questions.push(newQuestion())); setSel(questions.length); }} style={{ background: 'rgba(46,204,113,0.16)', border: `1px solid ${C.green}`, padding: '0.7rem' }}>+ Новый вопрос</button>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
                        <button className="btn" onClick={() => download(pack.questions, `${pack.name}.json`)} style={small}>Экспорт набора</button>
                        <button className="btn" onClick={() => fileRef.current?.click()} style={small}>Импорт JSON</button>
                        <button className="btn" onClick={() => download({ version: 2, packs }, 'вопросы-все-наборы.json')} style={{ ...small, gridColumn: '1 / -1' }}>Экспорт всех наборов</button>
                        <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={e => { importJson(e.target.files?.[0]); e.target.value = ''; }} />
                    </div>
                </aside>

                {/* ---------------- editor ---------------- */}
                {q && (
                    <section style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 16, padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.9rem', alignSelf: 'start' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <div style={{ fontWeight: 800, color: C.dim, fontSize: '0.8rem', letterSpacing: '1.5px' }}>ВОПРОС {qi + 1} ИЗ {questions.length}</div>
                            <div style={{ flex: 1 }} />
                            <button className="btn" title="Выше" disabled={qi === 0} onClick={() => { update(ps => { const a = ps[pi].questions; [a[qi - 1], a[qi]] = [a[qi], a[qi - 1]]; }); setSel(qi - 1); }} style={{ background: C.panelHi, width: 40, height: 36 }}>↑</button>
                            <button className="btn" title="Ниже" disabled={qi === questions.length - 1} onClick={() => { update(ps => { const a = ps[pi].questions; [a[qi + 1], a[qi]] = [a[qi], a[qi + 1]]; }); setSel(qi + 1); }} style={{ background: C.panelHi, width: 40, height: 36 }}>↓</button>
                            <button className="btn" title="Дублировать" onClick={() => { update(ps => ps[pi].questions.splice(qi + 1, 0, { ...clone(q), id: uid('q') })); setSel(qi + 1); }} style={{ background: C.panelHi, height: 36, padding: '0 0.7rem', fontSize: '0.8rem' }}>Копия</button>
                            {packs.length > 1 && (
                                <select title="Перенести в другой набор" value="" onChange={e => { const to = Number(e.target.value); update(ps => { const [moved] = ps[pi].questions.splice(qi, 1); ps[to].questions.push(moved); if (!ps[pi].questions.length) ps[pi].questions.push(newQuestion()); }); setSel(Math.max(0, qi - 1)); }}
                                    style={{ width: 'auto', height: 36, padding: '0 0.5rem', fontSize: '0.8rem', fontWeight: 700 }}>
                                    <option value="" disabled>В набор…</option>
                                    {packs.map((p, i) => (i !== pi ? <option key={p.id} value={i}>{p.name}</option> : null))}
                                </select>
                            )}
                            <button className="btn" title="Удалить" disabled={questions.length <= 1} onClick={() => { if (window.confirm('Удалить этот вопрос?')) { update(ps => ps[pi].questions.splice(qi, 1)); setSel(Math.max(0, qi - 1)); } }} style={{ background: 'rgba(232,68,58,0.18)', border: `1px solid ${C.red}`, height: 36, padding: '0 0.7rem', fontSize: '0.8rem', color: '#ff8a80' }}>Удалить</button>
                        </div>

                        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <span style={{ fontSize: '0.8rem', color: C.dim, fontWeight: 700 }}>Текст вопроса</span>
                            <textarea rows={2} value={q.text} placeholder="Что чаще всего забывают дома?" onChange={e => editQ(x => { x.text = e.target.value; })} style={{ fontSize: '1.05rem', fontWeight: 700, resize: 'vertical' }} />
                        </label>

                        <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6, gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.8rem', color: C.dim, fontWeight: 700 }}>Ответы (сверху — самые популярные)</span>
                                <span style={{ fontSize: '0.8rem', color: total(q) === 100 ? C.green : C.dim }}>Сумма баллов: <b>{total(q)}</b>{total(q) !== 100 ? ' (обычно 100)' : ''}</span>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                {q.answers.map((a, ai) => (
                                    <div key={ai}>
                                        <div style={{ display: 'grid', gridTemplateColumns: '28px 1fr 84px 36px', gap: 8, alignItems: 'center' }}>
                                            <span style={{ color: C.dim, fontWeight: 800, textAlign: 'center' }}>{ai + 1}</span>
                                            <input value={a.text} placeholder="Ответ" onChange={e => editQ(x => { x.answers[ai].text = e.target.value; })} />
                                            <input type="number" min={0} max={100} value={a.points} onChange={e => editQ(x => { x.answers[ai].points = e.target.value === '' ? '' : Number(e.target.value); })} style={{ textAlign: 'center', fontWeight: 800, color: C.gold }} />
                                            <button className="btn" title="Убрать ответ" disabled={q.answers.length <= 1} onClick={() => editQ(x => { x.answers.splice(ai, 1); })} style={{ background: C.panelHi, height: 38, color: '#ff8a80' }}>✕</button>
                                        </div>
                                        {a.text.trim().length > LONG_ANSWER && (
                                            <div style={{ fontSize: '0.72rem', color: '#f5c46b', margin: '3px 0 0 36px' }}>Длинный ответ — на табло перенесётся на две строки и будет мельче.</div>
                                        )}
                                    </div>
                                ))}
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem', flexWrap: 'wrap' }}>
                                <button className="btn" disabled={q.answers.length >= MAX_ANSWERS} onClick={() => editQ(x => { x.answers.push({ text: '', points: 0 }); })} style={{ background: C.panelHi, border: `1px solid ${C.line}`, padding: '0.6rem 0.9rem', fontSize: '0.85rem' }}>+ Ответ ({q.answers.length}/{MAX_ANSWERS})</button>
                                <button className="btn" onClick={() => editQ(x => { x.answers.sort((p1, p2) => (Number(p2.points) || 0) - (Number(p1.points) || 0)); })} style={{ background: C.panelHi, border: `1px solid ${C.line}`, padding: '0.6rem 0.9rem', fontSize: '0.85rem', color: C.dim }}>Отсортировать по баллам</button>
                            </div>
                        </div>

                        <div style={{ fontSize: '0.78rem', color: C.dim, lineHeight: 1.45 }}>
                            На табло 8 плиток. Первые четыре ответа занимают левый столбец сверху вниз. Пустые ответы при сохранении отбрасываются.
                            В раунде «Наоборот» стоимость зависит от места в опросе. Самый редкий ответ приносит 240 очков,
                            остальные по мере роста популярности — 180, 120, 60, 30, 15, 10 и 5. Множителя нет.
                        </div>
                    </section>
                )}
            </main>
        </div>
    );
};

export default FeudQuestionEditor;
