import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { socket } from '../socket';
import { BRAND } from '../brand';
import { C, css, buzz, SectionTitle, VolumeRow } from './remote/ui';

// ---------------------------------------------------------------------------
// Choosing sounds and music (remote → ⋯ → «Выбрать звуки и музыку»).
// Every moment of the game has a few recordings to choose from; ▶ plays one on the
// phone, 📺 plays it on the board, «Выбрать» saves the choice at once.
// ---------------------------------------------------------------------------

const GROUPS = [
    { key: 'Музыка', hint: 'Играет на табло фоном и меняется сама: заставка → раунды → финал → итоги.' },
    { key: 'Розыгрыш', hint: 'У каждой команды своё вступление. Группа отмечает старт, фальстарт и победу в дуэли.' },
    { key: 'Раунд', hint: 'Группа чередует короткие фразы. Выберите любимую запись, чтобы закрепить её.' },
    { key: 'Таймер', hint: 'Последние пять секунд отсчитывает барабанщик.' },
    { key: 'Финал', hint: null },
    { key: 'Победа', hint: 'На последнем ударе барабанов вступает вся группа и летит конфетти.' }
];

const fmtLength = (sec, music) => {
    if (!sec) return '';
    if (!music) return `${String(Math.round(sec * 10) / 10).replace('.', ',')} с`;
    const s = Math.round(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function SoundPicker() {
    const navigate = useNavigate();
    const [catalog, setCatalog] = useState(null);
    const [failed, setFailed] = useState(false);
    const [state, setState] = useState(null);
    const [connected, setConnected] = useState(socket.connected);
    const [playing, setPlaying] = useState(null);      // "slot|id" playing on this phone
    const audioRef = useRef(null);

    const loadCatalog = useCallback(() => {
        setFailed(false);
        fetch('/api/sounds', { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
            .then(setCatalog)
            .catch(() => setFailed(true));
    }, []);

    useEffect(() => {
        document.title = `Звуки · ${BRAND.name}`;
        loadCatalog();
        const onState = (s) => { if (s?.gameMode === 'FEUD') { setState(s); setConnected(true); } };
        const onConnect = () => { setConnected(true); socket.emit('request_state'); };
        const onDisconnect = () => setConnected(false);
        socket.on('game_state', onState);
        socket.on('connect', onConnect);
        socket.on('disconnect', onDisconnect);
        setConnected(socket.connected);    // it may have connected before this effect ran
        socket.emit('request_state');
        return () => {
            document.title = BRAND.name;
            socket.off('game_state', onState);
            socket.off('connect', onConnect);
            socket.off('disconnect', onDisconnect);
            if (audioRef.current) audioRef.current.pause();
        };
    }, [loadCatalog]);

    const act = (type, payload = {}) => {
        socket.emit('feud_action', { type, payload });
        buzz();
    };

    const stopLocal = () => {
        if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current = null;
        }
        setPlaying(null);
    };

    // ▶ on the phone; music stops by itself after 45 seconds
    const listen = (slot, c, music) => {
        const key = `${slot}|${c.id}`;
        const same = playing === key;
        stopLocal();
        if (same) return;
        const a = new Audio(c.url);
        audioRef.current = a;
        setPlaying(key);
        const done = () => { if (audioRef.current === a) { audioRef.current = null; setPlaying(null); } };
        a.onended = done;
        a.onerror = done;
        if (music) a.ontimeupdate = () => { if (a.currentTime > 45) { a.pause(); done(); } };
        a.play().catch(done);
    };

    const settings = state?.settings || {};
    const choices = settings.sounds || {};
    const music = settings.music !== false;
    const slots = catalog ? Object.entries(catalog.slots || {}) : [];

    return (
        <div className="rc" style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom))' }}>
            <style>{css}</style>
            <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'rgba(10,14,23,0.94)', backdropFilter: 'blur(8px)', borderBottom: `1px solid ${C.line}`, padding: '0.7rem 1rem', display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                <button className="btn" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/control'))}
                    style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.5rem 0.8rem', fontSize: '0.85rem', color: C.dim }}>← Пульт</button>
                <div style={{ fontWeight: 800, fontSize: '1.05rem', flex: 1 }}>🎧 Звуки и музыка</div>
                <span title={connected ? 'на связи' : 'нет связи с игрой'} style={{ width: 10, height: 10, borderRadius: '50%', background: connected ? C.green : C.red, flexShrink: 0 }} />
            </div>

            <div style={{ maxWidth: 640, margin: '0 auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                <div style={{ fontSize: '0.84rem', color: C.dim, lineHeight: 1.45 }}>
                    <b style={{ color: C.text }}>▶</b> — послушать на телефоне, <b style={{ color: C.text }}>📺</b> — проиграть на табло, «Выбрать» — сохраняется сразу.
                </div>

                {state && (
                    <div className="panel" style={{ padding: '0.9rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                        <button className="btn" onClick={() => act('feud_set_music', { on: !music })} style={{ background: music ? 'rgba(46,204,113,0.18)' : C.panelHi, border: `1px solid ${music ? C.green : C.line}`, padding: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>🎵 Фоновая музыка</span>
                            <span style={{ fontSize: '0.8rem', color: music ? C.green : C.dim }}>{music ? 'ВКЛ' : 'ВЫКЛ'}</span>
                        </button>
                        <VolumeRow icon="🎵" label="Фон" value={settings.musicVolume ?? 0.4} disabled={!music} onCommit={v => act('feud_set_music_volume', { volume: v })} />
                        <VolumeRow icon="🔊" label="Группа" value={settings.volume ?? 0.7} onCommit={v => act('feud_set_volume', { volume: v })} />
                    </div>
                )}

                {failed && (
                    <div className="panel" style={{ padding: '1rem', color: C.dim, textAlign: 'center' }}>
                        Не удалось загрузить список звуков.
                        <div><button className="btn" onClick={loadCatalog} style={{ marginTop: 10, background: C.panelHi, border: `1px solid ${C.line}`, padding: '0.6rem 1rem' }}>Повторить</button></div>
                    </div>
                )}
                {!catalog && !failed && <div style={{ color: C.dim, textAlign: 'center', padding: '2rem 0' }}>Загрузка…</div>}

                {catalog && GROUPS.map(group => {
                    const list = slots.filter(([, s]) => s.group === group.key);
                    if (!list.length) return null;
                    return (
                        <div key={group.key} style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                            <SectionTitle hint={group.hint}>{group.key}</SectionTitle>
                            {list.map(([slot, s]) => {
                                const isMusic = s.kind === 'music';
                                const chosen = s.candidates.some(c => c.id === choices[slot]) ? choices[slot] : s.default;
                                return (
                                    <div key={slot} className="panel" style={{ padding: '0.7rem 0.75rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                                            <span style={{ fontWeight: 800, fontSize: '0.95rem' }}>{s.label}</span>
                                            <code style={{ fontSize: '0.7rem', color: C.dim }}>{slot}</code>
                                        </div>
                                        {s.candidates.map(c => {
                                            const on = c.id === chosen;
                                            const isPlaying = playing === `${slot}|${c.id}`;
                                            return (
                                                <div key={c.id} style={{
                                                    display: 'grid', gridTemplateColumns: '42px 1fr auto 40px', gap: 8, alignItems: 'center', padding: '0.35rem',
                                                    borderRadius: 12, background: on ? 'rgba(255,215,106,0.10)' : 'transparent', border: `1px solid ${on ? 'rgba(255,215,106,0.45)' : 'transparent'}`
                                                }}>
                                                    <button className="btn" onClick={() => listen(slot, c, isMusic)} aria-label="Послушать"
                                                        style={{ width: 42, height: 42, borderRadius: '50%', background: isPlaying ? C.gold : C.panelHi, color: isPlaying ? C.ink : '#fff', border: `1px solid ${C.line}`, fontSize: '0.9rem' }}>
                                                        {isPlaying ? '■' : '▶'}
                                                    </button>
                                                    <div style={{ minWidth: 0 }}>
                                                        <div style={{ fontWeight: 700, fontSize: '0.88rem', lineHeight: 1.2, overflowWrap: 'anywhere' }}>{c.ru || c.title}</div>
                                                        <div style={{ fontSize: '0.72rem', color: C.dim, lineHeight: 1.3, marginTop: 2, overflowWrap: 'anywhere' }}>
                                                            {[c.ru ? c.title : null, fmtLength(c.seconds, isMusic), c.id === s.default ? 'по умолчанию' : null].filter(Boolean).join(' · ')}
                                                        </div>
                                                    </div>
                                                    {on ? (
                                                        <span style={{ color: C.gold, fontWeight: 800, fontSize: '0.8rem', padding: '0 0.3rem', whiteSpace: 'nowrap' }}>✓ Выбрано</span>
                                                    ) : (
                                                        <button className="btn" disabled={!state} onClick={() => act('feud_set_sound', { slot, id: c.id })}
                                                            style={{ background: C.panelHi, border: `1px solid ${C.line}`, padding: '0.5rem 0.7rem', fontSize: '0.8rem' }}>Выбрать</button>
                                                    )}
                                                    <button className="btn" disabled={!connected} onClick={() => act('feud_preview_sound', { slot, id: c.id })} aria-label="Проиграть на табло"
                                                        style={{ width: 40, height: 40, background: 'transparent', border: `1px solid ${C.line}`, fontSize: '1rem' }}>📺</button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                );
                            })}
                        </div>
                    );
                })}

                {catalog && (
                    <div className="panel" style={{ padding: '0.9rem', fontSize: '0.8rem', color: C.dim, lineHeight: 1.5 }}>
                        <div style={{ color: C.text, fontWeight: 800, marginBottom: 4 }}>Свои файлы</div>
                        Положите mp3, ogg или wav в папку <b style={{ color: C.text }}>sounds</b> рядом с «{BRAND.name}.exe».
                        Имя файла начинается с кода (он подписан серым справа от названия), например
                        <code style={{ color: C.text }}> ding-мой.mp3</code> или <code style={{ color: C.text }}>music-theme-гимн.mp3</code>.
                        Потом обновите список — файл появится среди вариантов.
                        <div><button className="btn" onClick={loadCatalog} style={{ marginTop: 10, background: C.panelHi, border: `1px solid ${C.line}`, padding: '0.55rem 0.9rem', fontSize: '0.82rem' }}>↻ Обновить список</button></div>
                        <div style={{ marginTop: 12, fontSize: '0.72rem' }}>Музыка и отбивки собраны из записей SampleRadar. Зал и дополнительные эффекты — Mixkit. <a href="/sounds/README.txt" style={{ color: C.gold }}>Об источниках</a></div>
                    </div>
                )}
            </div>
        </div>
    );
}
