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
    { key: 'Музыка', hint: 'Фон меняется по ходу игры. На телефоне можно послушать первые 45 секунд каждого трека.' },
    { key: 'Ведущий', hint: 'Эти эффекты включаются кнопкой «Звуки» на пульте. Аплодисменты можно выбрать в разделе «Раунд», дробь и овации — в разделе «Победа».' },
    { key: 'Розыгрыш', hint: 'У каждой команды своё вступление. Группа отмечает старт, фальстарт и победу в дуэли.' },
    { key: 'Раунд', hint: 'Группа может чередовать проигрыши или повторять выбранную запись.' },
    { key: 'Таймер', hint: 'Последние пять секунд отсчитывает барабанщик.' },
    { key: 'Финал', hint: null },
    { key: 'Победа', hint: 'После барабанной дроби группа играет победный номер. Его можно послушать целиком.' }
];

const MUSIC_PREVIEW = 45;
const title = c => c.ru || c.title;
const formatTime = (sec, minutes) => {
    if (!minutes) return String(Math.round(sec * 10) / 10).replace('.', ',');
    const s = Math.round(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function durationLabel(option, takes, music) {
    const seconds = (takes.length ? takes : [option]).map(c => c.seconds).filter(s => s > 0);
    if (!seconds.length) return '';
    const minutes = music || seconds.some(sec => sec >= 60);
    const min = formatTime(Math.min(...seconds), minutes);
    const max = formatTime(Math.max(...seconds), minutes);
    return (min === max ? min : `${min}–${max}`) + (minutes ? '' : ' с');
}

// Keep stop and elapsed playback visible when the host scrolls away from a long number.
function Listening({ playing, stop }) {
    const { audio, track, music, board } = playing;
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        if (!audio) return;
        const update = () => setElapsed(audio.currentTime);
        audio.addEventListener('timeupdate', update);
        return () => audio.removeEventListener('timeupdate', update);
    }, [audio]);
    const duration = audio?.duration || track.seconds || 1;
    return (
        <>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', fontWeight: 700, fontSize: '.8rem', lineHeight: 1.15 }}>
                    {board && <span style={{ color: C.gold }}>Табло · </span>}{title(track)}
                </div>
                {!board && <progress aria-label="Прослушано" value={elapsed} max={music ? Math.min(duration, MUSIC_PREVIEW) : duration}
                    style={{ display: 'block', marginTop: 4, width: '100%', height: 6, accentColor: C.gold }} />}
            </div>
            <button className="btn" onClick={() => stop()} aria-label={board ? 'Остановить на табло' : 'Остановить на телефоне'}
                style={{ background: C.gold, color: C.ink, fontSize: '.84rem', height: 40, paddingInline: 10 }}>■ Стоп</button>
        </>
    );
}

function SoundChoice({ slot, group, option, selected, online, playing, listen, act }) {
    const music = group.kind === 'music';
    const takes = (option.takes || []).map(id => group.candidates.find(c => c.id === id)).filter(Boolean);
    const key = `${slot}|${option.id}`;
    const active = playing?.key === key;
    const local = active && !playing.board;
    const [last, setLast] = useState(null);
    // Auditioning the same series on two devices should not advance the other device or change the saved option.
    const cursor = useRef({ phone: 0, board: 0 });
    const preview = device => {
        const index = takes.length ? cursor.current[device] % takes.length : 0;
        const track = takes[index] || option;
        if (takes.length) {
            cursor.current[device] = index + 1;
            setLast({ index, device });
        }
        listen({ key, slot, track, music, rotating: takes.length > 0, board: device === 'board' });
    };
    const length = durationLabel(option, takes, music);
    const current = takes[last?.index];
    return (
        <div className="sound-choice" data-selected={selected}>
            <div className="sound-copy">
                <strong>{title(option)}</strong>
                <span>
                    {[option.ru && option.title, length, option.id === group.default && 'по умолчанию'].filter(Boolean).join(' · ')}
                </span>
                {!!takes.length && (
                    <span className="sound-take" aria-live="polite">
                        {current ? `${last.device === 'phone' ? 'Телефон' : 'Табло'} · ${last.index + 1}/${takes.length} · ${title(current)}`
                            : `Записей в серии · ${takes.length}`}
                    </span>
                )}
            </div>
            <button className="btn sound-phone" onClick={() => preview('phone')} aria-label={local ? takes.length ? 'Следующая фраза' : 'Остановить' : 'Послушать'}
                data-active={local}>
                {local ? takes.length ? '▶▏' : '■' : '▶'}
            </button>
            <button className="btn sound-board" disabled={!online} onClick={() => preview('board')} aria-label="Проиграть на табло"
                data-active={active && playing.board}>📺</button>
            {selected ? <span className="sound-checked">✓ Выбрано</span> : (
                <button className="btn sound-save" disabled={!online} onClick={() => act('feud_set_sound', { slot, id: option.id })}>Выбрать</button>
            )}
        </div>
    );
}

const pickerStyles = `
.sound-choice {
    display: grid; grid-template-columns: 42px minmax(0, 1fr) auto 42px;
    grid-template-areas: 'phone copy save board'; align-items: center; gap: 8px; padding: 8px;
    border-radius: 12px; border: 1px solid transparent;
}
.sound-choice[data-selected=true] { border-color: #ffd76a60; background: #ffd76a10; }
.sound-copy { grid-area: copy; display: grid; gap: 3px; overflow-wrap: anywhere; }
.sound-copy strong { font-size: .88rem; line-height: 1.25; }
.sound-copy span { color: #a7b3cd; font-size: .75rem; line-height: 1.35; }
.sound-copy .sound-take { color: #9dcafa; font-weight: 650; }
.sound-choice .btn { height: 42px; background: ${C.panelHi}; border: 1px solid ${C.line}; font-size: 1rem; }
.sound-choice .sound-phone { grid-area: phone; border-radius: 50%; }
.sound-choice [data-active=true] { background: ${C.gold}; color: ${C.ink}; }
.sound-board { grid-area: board; }
.sound-choice .sound-save, .sound-checked { grid-area: save; font-size: .8rem; font-weight: 800; text-align: center; padding-inline: .7rem; }
.sound-checked { color: ${C.gold}; }
@media (max-width: 459px) {
    .sound-choice { grid-template-columns: 42px 42px 1fr; grid-template-areas: 'copy copy copy' 'phone board save'; }
    .sound-save, .sound-checked { justify-self: end; }
}
`;

export default function SoundPicker() {
    const navigate = useNavigate();
    const [catalog, setCatalog] = useState(null);
    const [failed, setFailed] = useState(false);
    const [state, setState] = useState(null);
    const [connected, setConnected] = useState(socket.connected);
    const [playing, setPlaying] = useState(null);
    const previewRef = useRef(null);

    const stopPreview = useCallback((notifyBoard = true) => {
        const preview = previewRef.current;
        if (!preview) return;
        previewRef.current = null;
        clearTimeout(preview.timer);
        preview.audio?.pause();
        if (preview.board && notifyBoard && socket.connected) socket.emit('feud_action', { type: 'feud_stop_preview' });
        setPlaying(null);
    }, []);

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
        const forgetBoard = () => { if (previewRef.current?.board) stopPreview(false); };
        const onDisconnect = () => { setConnected(false); forgetBoard(); };
        const onLeave = () => stopPreview();
        socket.on('game_state', onState);
        socket.on('connect', onConnect);
        socket.on('disconnect', onDisconnect);
        socket.on('feud_preview_replaced', forgetBoard);
        window.addEventListener('pagehide', onLeave);
        setConnected(socket.connected);    // it may have connected before this effect ran
        socket.emit('request_state');
        return () => {
            document.title = BRAND.name;
            socket.off('game_state', onState);
            socket.off('connect', onConnect);
            socket.off('disconnect', onDisconnect);
            socket.off('feud_preview_replaced', forgetBoard);
            window.removeEventListener('pagehide', onLeave);
            onLeave();
        };
    }, [loadCatalog, stopPreview]);

    const act = (type, payload = {}) => {
        socket.emit('feud_action', { type, payload });
        buzz();
    };

    const listen = preview => {
        const { key, slot, track, music, rotating, board } = preview;
        const current = previewRef.current;
        // A new board request replaces the previous one atomically in SoundManager.
        stopPreview(!board);
        if (!board && current?.key === key && !current.board && !rotating) return;
        const done = () => { if (previewRef.current === preview) stopPreview(false); };
        if (board) {
            act('feud_preview_sound', { slot, id: track.id });
            // The board ends playback itself. Keep Stop available for files with unknown lengths.
            const seconds = music ? Math.min(track.seconds || MUSIC_PREVIEW, MUSIC_PREVIEW) : track.seconds;
            if (seconds > 0) preview.timer = setTimeout(done, seconds * 1000 + 500);
        } else {
            const audio = new Audio(track.url);
            preview.audio = audio;
            audio.onended = done;
            audio.onerror = done;
            if (music) audio.ontimeupdate = () => { if (audio.currentTime >= MUSIC_PREVIEW) done(); };
            audio.play().catch(done);
        }
        previewRef.current = preview;
        setPlaying(preview);
    };

    const settings = state?.settings || {};
    const choices = settings.sounds || {};
    const music = settings.music !== false;
    const slots = catalog ? Object.entries(catalog.slots || {}) : [];

    return (
        <div className="rc" style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom))' }}>
            <style>{css}{pickerStyles}</style>
            <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'rgba(10,14,23,0.94)', backdropFilter: 'blur(8px)', borderBottom: `1px solid ${C.line}`, padding: '0.7rem 1rem', display: 'flex', alignItems: 'center', gap: 'min(2.4vw, .8rem)', minHeight: 64 }}>
                <button className="btn" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/control', { replace: true }))}
                    style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.5rem 0.8rem', fontSize: '0.85rem', color: C.dim }}>← Пульт</button>
                {playing ? <Listening key={playing.track.url} playing={playing} stop={stopPreview} />
                    : <div style={{ fontWeight: 800, fontSize: 'clamp(.9rem, 4.3vw, 1.05rem)', flex: 1 }}>🎧 Звуки и музыка</div>}
                <span title={connected ? 'на связи' : 'нет связи с игрой'} style={{ width: 10, height: 10, borderRadius: '50%', background: connected ? C.green : C.red, flexShrink: 0 }} />
            </div>

            <div style={{ maxWidth: 640, margin: '0 auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                <div style={{ fontSize: '0.84rem', color: C.dim, lineHeight: 1.45 }}>
                    <b style={{ color: C.text }}>▶</b> играет на телефоне, <b style={{ color: C.text }}>📺</b> — на табло.
                    В серии каждое нажатие включает следующую фразу. «Выбрать» сразу сохраняет запись или всю серию.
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

                {catalog && (
                    <nav aria-label="Разделы звуков" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {GROUPS.filter(group => slots.some(([, s]) => s.group === group.key)).map(group => (
                            <button key={group.key} className="chip" onClick={() => document.getElementById(`sounds-${group.key}`)?.scrollIntoView()}
                                style={{ fontSize: '.78rem', padding: '.6rem .65rem' }}>{group.key}</button>
                        ))}
                    </nav>
                )}
                {catalog && GROUPS.map(group => {
                    const list = slots.filter(([, s]) => s.group === group.key);
                    if (!list.length) return null;
                    return (
                        <div key={group.key} id={`sounds-${group.key}`} style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', scrollMarginTop: 80 }}>
                            <SectionTitle hint={group.hint}>{group.key}</SectionTitle>
                            {list.map(([slot, s]) => {
                                const chosen = s.candidates.some(c => c.id === choices[slot]) ? choices[slot] : s.default;
                                return (
                                    <div key={slot} className="panel" style={{ padding: '0.7rem 0.75rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                                            <span style={{ fontWeight: 800, fontSize: '0.95rem' }}>{s.label}</span>
                                            <code style={{ fontSize: '0.7rem', color: C.dim }}>{slot}</code>
                                        </div>
                                        {s.candidates.map(c => (
                                            <SoundChoice key={c.id} slot={slot} group={s} option={c} selected={c.id === chosen}
                                                online={connected && !!state} playing={playing} listen={listen} act={act} />
                                        ))}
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
