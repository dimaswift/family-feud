import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { socket } from '../socket';
import { BRAND } from '../brand';
import { C, css, Confirm, Toast, buzz } from './remote/ui';
import RoundPanel, { RoundBar } from './remote/RoundPanel';
import FinalPanel, { FinalBar } from './remote/FinalPanel';
import ResultsPanel from './remote/ResultsPanel';
import SettingsSheet from './remote/SettingsSheet';
import QuestionsSheet from './remote/QuestionsSheet';
import Soundboard from './remote/Soundboard';
import './remote/control.css';

// ---------------------------------------------------------------------------
// Host remote. The screen follows the game: a round (question → answers →
// strikes → bank), the final round, the results. The actions of the moment sit
// in the bottom bar under the thumb; rare ones live behind "⋯".
// ---------------------------------------------------------------------------

// Keeps the phone screen on where the browser allows it (https or localhost)
function useWakeLock() {
    useEffect(() => {
        let lock = null;
        const request = async () => {
            try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed over plain http */ }
        };
        const onVisible = () => { if (document.visibilityState === 'visible') request(); };
        request();
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            document.removeEventListener('visibilitychange', onVisible);
            try { lock?.release(); } catch { /* already released */ }
        };
    }, []);
}

const FeudControl = () => {
    const navigate = useNavigate();
    const [state, setState] = useState(null);
    const [connected, setConnected] = useState(socket.connected);
    const [sheet, setSheet] = useState(null);       // null | 'settings' | 'questions'
    const [padsOpen, setPadsOpen] = useState(false);
    const [confirm, setConfirm] = useState(null);
    const [toast, setToast] = useState(null);
    useWakeLock();

    const showToast = useCallback((text) => setToast({ text, id: Date.now() }), []);

    useEffect(() => {
        document.title = `Пульт · ${BRAND.name}`;
        return () => { document.title = BRAND.name; };
    }, []);

    useEffect(() => {
        const onState = (s) => { if (s?.gameMode === 'FEUD') { setState(s); setConnected(true); } };
        const onSound = (d) => { if (d?.sound === 'repeat') { showToast('Повтор: этот ответ уже назвал игрок 1'); buzz(120); } };
        const onBuzz = event => { if (event?.type === 'winner') buzz([60, 40, 60]); };
        const onConnect = () => { setConnected(true); socket.emit('request_state'); };
        const onDisconnect = () => setConnected(false);
        socket.on('game_state', onState);
        socket.on('feud_sound', onSound);
        socket.on('buzz_event', onBuzz);
        socket.on('connect', onConnect);
        socket.on('disconnect', onDisconnect);
        // the socket may have connected between the first render and this effect
        setConnected(socket.connected);
        // the game lives on the server, so reopening the remote never resets the score
        socket.emit('request_state');
        return () => {
            socket.off('game_state', onState);
            socket.off('feud_sound', onSound);
            socket.off('buzz_event', onBuzz);
            socket.off('connect', onConnect);
            socket.off('disconnect', onDisconnect);
        };
    }, [showToast]);

    const act = (type, payload = {}) => {
        socket.emit('feud_action', { type, payload });
        const contest = type.startsWith('feud_buzz_') || type === 'feud_faceoff_skip';
        buzz(type === 'feud_buzz_go' ? 40 : contest ? 15 : 12);
    };
    const ask = (opts) => setConfirm(opts);

    if (!state) {
        return (
            <div className="rc" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
                <style>{css}</style>
                <div style={{ textAlign: 'center', color: C.dim }}>
                    <img src="/favicon.svg" alt="" width={64} height={64} style={{ marginBottom: 12 }} />
                    <div>{connected ? 'Загрузка игры…' : 'Подключение к игре…'}</div>
                </div>
            </div>
        );
    }

    const phase = state.phase;
    const r = state.round;
    const title = phase === 'final' ? 'Финал'
        : phase === 'results' ? 'Итоги'
            : r.reverse ? 'Наоборот'
                : r.extra ? 'Доп. раунд'
                    : `Раунд ${r.number}/${r.total}`;

    return (
        <div className="rc host-remote">
            <style>{css}</style>

            <header className="host-head">
                <div className="host-tools">
                    <img src="/favicon.svg" alt="" width={30} height={30} />
                    <button className="host-title" onClick={() => setSheet('settings')}>
                        <span><i style={{ background: connected ? C.green : C.red }} />{connected ? 'На связи' : 'Нет связи'}</span>
                        <strong style={{ color: phase === 'round' && r.reverse ? C.reverse : C.gold }}>{title}</strong>
                    </button>
                    <button className="host-tool" onClick={() => { act('feud_undo'); showToast('Последнее действие отменено'); }} disabled={!state.canUndo} aria-label="Отменить">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2" /></svg>
                    </button>
                    <button className="host-tool host-splash" onClick={() => act('feud_set_splash', { on: !state.splash })} data-splash={state.splash}>
                        {state.splash ? '▶ Табло' : '★ Заставка'}
                    </button>
                    <button className="host-tool host-audio" onClick={() => setPadsOpen(open => !open)}
                        aria-expanded={padsOpen} aria-controls="soundboard">
                        <svg viewBox="0 0 28 20" aria-hidden="true"><path d="M2 9v2m4-6v10m4-13v16m4-11v6m4-10v14m4-11v8m4-5v2" /></svg>
                        Звуки
                    </button>
                    <button className="host-tool" onClick={() => setSheet('settings')} aria-label="Настройки">⋯</button>
                </div>
                <Soundboard open={padsOpen} connected={connected} volume={state.settings?.volume ?? 0.7}
                    act={act} showToast={showToast} />
            </header>

            {!connected && (
                <div style={{ background: '#5a1d1d', color: '#ffd0cc', fontSize: '0.85rem', fontWeight: 700, padding: '0.55rem 0.9rem', textAlign: 'center' }}>
                    Нет связи с игрой — переподключаюсь… Проверьте, что телефон в той же Wi-Fi сети.
                </div>
            )}

            <main className={phase === 'round' ? 'host-round' : ''}>
                {phase === 'round' && <RoundPanel state={state} act={act} ask={ask} openQuestions={() => setSheet('questions')} />}
                {phase === 'final' && state.final && <FinalPanel state={state} act={act} ask={ask} />}
                {phase === 'results' && <ResultsPanel state={state} act={act} ask={ask} />}
            </main>

            {(phase === 'round' || (phase === 'final' && state.final)) && (
                <footer className="host-foot">
                    <div>
                        {phase === 'round' ? <RoundBar state={state} act={act} ask={ask} /> : <FinalBar state={state} act={act} ask={ask} />}
                    </div>
                </footer>
            )}

            {sheet === 'settings' && <SettingsSheet state={state} act={act} ask={ask} close={() => setSheet(null)} navigate={navigate} />}
            {sheet === 'questions' && <QuestionsSheet state={state} act={act} ask={ask} close={() => setSheet(null)} />}
            {confirm && <Confirm {...confirm} close={() => setConfirm(null)} />}
            {toast && <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />}
        </div>
    );
};

export default FeudControl;
