import React, { useEffect, useState } from 'react';
import { socket } from '../../socket';
import { VolumeRow, buzz } from './ui';

// Each row is a separate channel. Icons use a common 32 × 28 view box.
const pads = [
    ['applause', 'Аплодисменты', <path d="M5 10 3 8m7-2L9 3m7 3 1-3M8 19l-3-4a1.6 1.6 0 0 1 2.4-2l3.2 3-2.1-7a1.45 1.45 0 0 1 2.8-.8l1.9 5.2-.8-5.8a1.45 1.45 0 0 1 2.9-.4l1 5.2.3-3.1a1.45 1.45 0 0 1 2.9.3l-.2 6.7 2-1.6c1.7-1.4 3.4.4 2.1 2l-5 6a6 6 0 0 1-8.8-1.1L8 19ZM21 7l1.3 4m.8-6 2 6 1.4-1.8c1.2-1.5 3.4-.2 2.5 1.6l-4.4 9.5a7 7 0 0 1-6.4 4.5" />],
    ['laugh', 'Смех зала', <><circle cx="16" cy="14" r="11"/><path d="m10 9 3 2-3 1m12-3-3 2 3 1M9.8 15h12.4a6.3 6.3 0 0 1-12.4 0Zm2.7 4.8q3.5-2.6 7 0"/></>],
    ['cheer', 'Овации', <><circle cx="16" cy="10" r="3.5"/><path d="M11 25v-8l-5-6m15 14v-8l5-6M6 24v-4l-4-4m24 8v-4l4-4M7 6 5 4m20 2 2-2M16 3V1"/></>],
    ['rimshot', 'Ба-дум-тсс', <path d="m4 8 13 3M5 11l11-3m-6 2v13m-4 2 4-2 4 2M19 11l4-6m1 8 5-4M15 16q6-3 14-1v6q-6 4-14 1v-6Zm0 0q7 2 14-1M23 3V1m4 4 2-2" />],
    ['drumroll', 'Дробь', <><ellipse cx="16" cy="13" rx="11" ry="3.5"/><path d="M5 13v8c0 4.8 22 4.8 22 0v-8m-21 9 4-6 5 8 5-8 5 6M3 3l11 9m15-9-11 9"/></>],
    ['trombone', 'Тромбон', <path d="M3 9h15q5 0 9-5v12q-4-5-9-5H9a4 4 0 0 0 0 8h14a2.5 2.5 0 0 0 0-5H13a4.5 4.5 0 0 0 0 9h15M3 7v4m13 3v5m12 2v4" />]
];

export default function Soundboard({ open, connected, volume, act, showToast }) {
    const [playing, setPlaying] = useState({});

    useEffect(() => {
        const timers = new Map();
        let sequence = 0;
        const clear = () => {
            timers.forEach(clearTimeout);
            timers.clear();
            setPlaying({});
        };
        // Follow what actually started on the board, including other remotes.
        const onPlayed = ({ slot, channel, seconds }) => {
            if (slot === 'stop') return clear();
            clearTimeout(timers.get(channel));
            const clip = { slot, seconds, key: ++sequence };
            setPlaying(current => ({ ...current, [channel]: clip }));
            timers.set(channel, setTimeout(() => {
                setPlaying(current => ({ ...current, [channel]: null }));
            }, seconds * 1000));
        };
        socket.on('feud_pad_played', onPlayed);
        socket.on('feud_pad_error', showToast);
        socket.on('disconnect', clear);
        return () => {
            timers.forEach(clearTimeout);
            socket.off('feud_pad_played', onPlayed);
            socket.off('feud_pad_error', showToast);
            socket.off('disconnect', clear);
        };
    }, [showToast]);

    const trigger = slot => {
        if (!socket.connected) return;
        socket.emit('feud_pad', slot);
        buzz(15);
    };

    return (
        <section className="soundboard" id="soundboard" aria-label="Звуки на табло" hidden={!open}>
            <div className="sound-pads">
                {pads.map(([slot, label, icon]) => {
                    const clip = Object.values(playing).find(c => c?.slot === slot);
                    return (
                        <button key={slot} className="sound-pad" onClick={() => trigger(slot)}
                            aria-pressed={!!clip} disabled={!connected}>
                            <svg viewBox="0 0 32 28" aria-hidden="true">{icon}</svg>
                            {label}
                            {clip && <i key={clip.key} style={{ animationDuration: clip.seconds + 's' }} />}
                        </button>
                    );
                })}
            </div>
            <div className="pad-actions">
                <VolumeRow compact label="Группа" value={volume} disabled={!connected}
                    onCommit={value => act('feud_set_volume', { volume: value })} />
                <button onClick={() => trigger('stop')} disabled={!connected} aria-label="Остановить звуки ведущего">
                    <svg aria-hidden="true" viewBox="0 0 16 16"><rect width="14" height="14" x="1" y="1" rx="3"/></svg>
                    Стоп
                </button>
            </div>
        </section>
    );
}
