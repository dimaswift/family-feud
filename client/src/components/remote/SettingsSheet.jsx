import React, { useEffect, useState } from 'react';
import { C, Sheet, SectionTitle, VolumeRow } from './ui';
import { startFinalAsk } from './RoundPanel';

const QUALITY = [
    { key: 'auto', label: 'Авто' },
    { key: 'high', label: 'Высокое' },
    { key: 'medium', label: 'Среднее' },
    { key: 'low', label: 'Низкое' }
];

function TeamRow({ teamKey, team, act }) {
    const [name, setName] = useState(team.name);
    const [score, setScore] = useState(String(team.score));
    useEffect(() => setName(team.name), [team.name]);
    useEffect(() => setScore(String(team.score)), [team.score]);
    const saveName = () => { if (name.trim() && name.trim() !== team.name) act('feud_rename_team', { team: teamKey, name: name.trim() }); };
    const saveScore = () => { const v = Number(score); if (Number.isFinite(v) && v !== team.score) act('feud_set_score', { team: teamKey, score: v }); else setScore(String(team.score)); };
    return (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '0.5rem', alignItems: 'center' }}>
            <input className="field" value={name} maxLength={24} onChange={e => setName(e.target.value)} onBlur={saveName} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} style={{ border: `2px solid ${team.color}` }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button className="btn" onClick={() => act('feud_adjust_score', { team: teamKey, delta: -10 })} style={{ background: C.panel, border: `1px solid ${C.line}`, width: 42, height: 42, fontSize: '0.8rem' }}>−10</button>
                <input className="field" inputMode="numeric" value={score} onChange={e => setScore(e.target.value.replace(/[^0-9]/g, ''))} onBlur={saveScore} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} style={{ width: 64, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }} />
                <button className="btn" onClick={() => act('feud_adjust_score', { team: teamKey, delta: 10 })} style={{ background: C.panel, border: `1px solid ${C.line}`, width: 42, height: 42, fontSize: '0.8rem' }}>+10</button>
            </div>
        </div>
    );
}

function NumberSetting({ label, value, suffix, onSave }) {
    const [v, setV] = useState(String(value));
    useEffect(() => setV(String(value)), [value]);
    return (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.75rem', color: C.dim, fontWeight: 700 }}>
            {label}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input className="field" inputMode="numeric" value={v} onChange={e => setV(e.target.value.replace(/[^0-9]/g, ''))}
                    onBlur={() => (Number(v) && Number(v) !== value ? onSave(Number(v)) : setV(String(value)))} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                    style={{ width: '100%', textAlign: 'center' }} />
                {suffix && <span>{suffix}</span>}
            </div>
        </label>
    );
}

export default function SettingsSheet({ state, act, ask, close, navigate }) {
    const settings = state.settings || {};
    const plan = state.plan || [];
    const roundIdx = state.round.index;
    const phase = state.phase;
    const rounds = [...plan.map((p, i) => ({ i, label: p.reverse ? 'Наоборот' : `Раунд ${i + 1} · ×${p.mult}`, reverse: p.reverse })), { i: plan.length, label: 'Доп. раунд · ×1' }];
    const music = settings.music !== false;

    return (
        <Sheet close={close}>
            {phase === 'round' && (
                <>
                    <SectionTitle hint="Раунд меняется сам, когда вы переходите к следующему. Здесь — если нужно поправить вручную.">Раунд</SectionTitle>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                        {rounds.map(r => {
                            const on = roundIdx === r.i || (r.i === plan.length && roundIdx >= plan.length);
                            return (
                                <button key={r.i} className="btn" onClick={() => act('feud_set_round', { index: r.i })}
                                    style={{ background: on ? (r.reverse ? '#6d3fb8' : C.goldDark) : C.panel, color: on && !r.reverse ? C.ink : '#fff', border: `1px solid ${C.line}`, padding: '0.7rem', fontSize: '0.88rem' }}>
                                    {r.label}
                                </button>
                            );
                        })}
                    </div>
                </>
            )}

            <SectionTitle hint="Имя сохраняется, когда убираете курсор из поля. Счёт можно вписать точным числом.">Команды</SectionTitle>
            <TeamRow teamKey="team1" team={state.teams.team1} act={act} />
            <TeamRow teamKey="team2" team={state.teams.team2} act={act} />

            <SectionTitle hint="Сыгранные вопросы отмечаются и не попадаются снова, пока вы не сбросите отметки.">Вопросы</SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {(state.packs || []).map(p => (
                    <button key={p.id} className="btn" onClick={() => p.id !== state.packId && ask({ title: `Набор «${p.name}»?`, text: 'Текущий вопрос сменится на первый несыгранный из этого набора.', okLabel: 'Выбрать', ok: () => act('feud_select_pack', { packId: p.id }) })}
                        style={{ background: p.id === state.packId ? 'rgba(255,215,106,0.16)' : C.panel, border: `1px solid ${p.id === state.packId ? C.goldDark : C.line}`, padding: '0.7rem 0.8rem', textAlign: 'left', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span>{p.name}</span>
                        <span style={{ color: C.dim, fontWeight: 600, fontSize: '0.8rem', whiteSpace: 'nowrap' }}>{p.count - Math.min(p.played, p.count)} из {p.count} не было</span>
                    </button>
                ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <button className="btn" onClick={() => navigate('/questions')} style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.75rem', fontSize: '0.88rem' }}>✎ Редактор</button>
                <button className="btn" onClick={() => ask({ title: 'Сбросить отметки?', text: 'Все вопросы набора снова станут «несыгранными».', okLabel: 'Сбросить', ok: () => act('feud_reset_played') })}
                    style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.75rem', fontSize: '0.88rem', color: C.dim }}>Сбросить «было»</button>
            </div>

            <SectionTitle hint="Два игрока одной команды, 5 вопросов на время. Нужно набрать цель вместе.">Финал</SectionTitle>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem' }}>
                <NumberSetting label="Цель" value={settings.finalTarget ?? 200} onSave={v => act('feud_set_final_option', { key: 'finalTarget', value: v })} />
                <NumberSetting label="Игрок 1" value={settings.finalTime1 ?? 20} suffix="с" onSave={v => act('feud_set_final_option', { key: 'finalTime1', value: v })} />
                <NumberSetting label="Игрок 2" value={settings.finalTime2 ?? 25} suffix="с" onSave={v => act('feud_set_final_option', { key: 'finalTime2', value: v })} />
            </div>
            {phase === 'round' && (
                <button className="btn" onClick={() => { close(); startFinalAsk(state, act, ask); }} style={{ background: `linear-gradient(135deg, ${C.gold}, ${C.goldDark})`, color: C.ink, padding: '0.8rem' }}>Начать финал</button>
            )}

            <SectionTitle hint="Можно отключить фон и оставить только реакции группы и зала. Звук идёт с табло.">Звук и музыка</SectionTitle>
            <button className="btn" onClick={() => act('feud_set_music', { on: !music })} style={{ background: music ? 'rgba(46,204,113,0.18)' : C.panel, border: `1px solid ${music ? C.green : C.line}`, padding: '0.8rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>🎵 Фоновая музыка</span>
                <span style={{ fontSize: '0.8rem', color: music ? C.green : C.dim }}>{music ? 'ВКЛ' : 'ВЫКЛ'}</span>
            </button>
            <VolumeRow icon="🎵" label="Фон" value={settings.musicVolume ?? 0.4} disabled={!music} onCommit={v => act('feud_set_music_volume', { volume: v })} />
            <VolumeRow icon="🔊" label="Группа" value={settings.volume ?? 0.7} onCommit={v => act('feud_set_volume', { volume: v })} />
            <button className="btn" onClick={() => navigate('/sounds')} style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.8rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>🎧 Выбрать звуки и музыку</span>
                <span style={{ color: C.dim }}>→</span>
            </button>

            <SectionTitle hint="Если табло на слабом ноутбуке подтормаживает, выберите «Среднее» или «Низкое». «Авто» снижает само.">Графика табло</SectionTitle>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.4rem' }}>
                {QUALITY.map(q => (
                    <button key={q.key} className={`chip${(settings.quality || 'auto') === q.key ? ' on' : ''}`} onClick={() => act('feud_set_quality', { quality: q.key })} style={{ padding: '0.6rem 0.2rem', fontSize: '0.8rem' }}>{q.label}</button>
                ))}
            </div>

            <SectionTitle>Игра</SectionTitle>
            {phase !== 'results' && (
                <button className="btn" onClick={() => { close(); act('feud_show_results'); }} style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.8rem' }}>🏆 Показать итоги на табло</button>
            )}
            <button className="btn" onClick={() => ask({ title: 'Новая игра?', text: 'Счёт команд обнулится, раунды начнутся сначала. Сыгранные вопросы не повторятся.', okLabel: 'Начать заново', danger: true, ok: () => { act('feud_new_game'); close(); } })}
                style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.8rem', color: '#ff8a80' }}>
                Новая игра…
            </button>
            <div style={{ fontSize: '0.75rem', color: C.dim, textAlign: 'center' }}>Ошиблись? Кнопка ↶ вверху отменяет последнее действие.</div>
        </Sheet>
    );
}
