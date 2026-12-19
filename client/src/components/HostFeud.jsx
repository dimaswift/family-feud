import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'react-qr-code';
import { socket } from '../socket';
import SoundManager from '../utils/SoundManager';
import ShowBand from '../utils/ShowBand.js';
import { FeudStage } from '../feud3d/FeudStage.js';
import { BRAND } from '../brand';

const C = BRAND.colors;

// Error boundary of the board: whatever happens, the big screen offers a reload
class FeudErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null };
    }
    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }
    componentDidCatch(error, errorInfo) {
        console.error('[FeudErrorBoundary] Caught error:', error, errorInfo);
    }
    render() {
        if (this.state.hasError) {
            return (
                <div style={{ width: '100vw', height: '100vh', background: '#05070f', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif', padding: '2rem' }}>
                    <h2 style={{ color: '#ff3344' }}>Ошибка экрана игры</h2>
                    <p style={{ maxWidth: '600px', opacity: 0.8 }}>{String(this.state.error)}</p>
                    <button onClick={() => window.location.reload()} style={{ padding: '0.8rem 2rem', marginTop: '1rem', background: C.gold, color: '#000', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
                        Перезагрузить экран
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}

// Make sure the board font is ready before the first textures are painted
// (they are repainted anyway when fonts finish loading, this just avoids a flash).
async function waitForFonts() {
    if (!document.fonts?.load) return;
    const faces = ['900 100px Montserrat', '800 100px Montserrat', '600 100px Montserrat'];
    await Promise.race([
        Promise.all(faces.map(f => document.fonts.load(f, 'Абв123'))).catch(() => {}),
        new Promise(r => setTimeout(r, 2000))
    ]);
}

const QR_IP_KEY = 'feud_qr_ip';

const HostFeudInner = () => {
    const mountRef = useRef(null);
    const [showQr, setShowQr] = useState(false);
    const [info, setInfo] = useState(null);
    const [pickedIp, setPickedIp] = useState(() => {
        try { return localStorage.getItem(QR_IP_KEY) || null; } catch { return null; }
    });
    const [idle, setIdle] = useState(false);
    const [soundBlocked, setSoundBlocked] = useState(false);

    // LAN addresses of this computer for the remote's QR code (the page itself is on localhost)
    useEffect(() => {
        const onInfo = (d) => setInfo(d);
        socket.on('system_info', onInfo);
        socket.emit('request_system_info');
        return () => socket.off('system_info', onInfo);
    }, []);

    // 3D stage lifecycle
    useEffect(() => {
        const container = mountRef.current;
        if (!container) return undefined;
        let cancelled = false;
        let stage = null;
        let pendingState = null;
        const params = new URLSearchParams(window.location.search);

        const band = new ShowBand(SoundManager);
        const onBuzz = event => {
            band.buzz(event);
            stage?.onBuzz(event);
        };
        const onGameState = (state) => {
            if (state?.gameMode !== 'FEUD') return;
            if (stage) stage.setState(state);
            else pendingState = state;
            band.sync(state);
        };
        const onSound = (data) => {
            if (!data) return;
            const stageData = band.event(data);
            if (stage) stage.onSound(stageData);
        };
        // the host tries a sound or a piece of music from the remote's sounds page
        const onPreview = (d) => { if (d && d.slot && d.id) SoundManager.previewSound(d.slot, d.id); };
        const onPreviewStop = () => SoundManager.stopPreview();
        const joinBoard = () => socket.emit('feud_board', true);
        const onPad = ({ slot, channel }, reply) => reply(SoundManager.playPad(slot, channel));
        socket.on('feud_pad', onPad);
        socket.on('connect', joinBoard);
        if (socket.connected) joinBoard();
        socket.on('game_state', onGameState);
        socket.on('feud_sound', onSound);
        socket.on('buzz_event', onBuzz);
        socket.on('feud_preview', onPreview);
        socket.on('feud_preview_stop', onPreviewStop);
        // the game lives on the server, so reopening the screen never resets scores
        socket.emit('request_state');

        waitForFonts().then(() => {
            if (cancelled) return;
            stage = new FeudStage(container, {
                debug: params.get('debug') === '1',
                motion: params.get('motion') !== 'off',
                quality: params.get('quality') || null
            });
            stage.onTick = sec => band.tick(sec);
            if (pendingState) stage.setState(pendingState);
        });

        // The game's own window (the exe) lets the music start by itself; an ordinary
        // browser tab keeps sound off until the first click or key press.
        SoundManager.onBlockedChange = setSoundBlocked;
        if (params.get('debug') === '1') {
            window.__sound = SoundManager;
            window.__buzz = onBuzz;
        }
        SoundManager.loadCatalog();
        SoundManager.init();
        const unlock = () => SoundManager.unlock();
        window.addEventListener('pointerdown', unlock);
        window.addEventListener('keydown', unlock);

        return () => {
            cancelled = true;
            window.removeEventListener('pointerdown', unlock);
            window.removeEventListener('keydown', unlock);
            SoundManager.onBlockedChange = null;
            if (window.__buzz === onBuzz) delete window.__buzz;
            band.stop();
            SoundManager.stopAll();
            socket.off('connect', joinBoard);
            socket.off('feud_pad', onPad);
            if (socket.connected) socket.emit('feud_board', false);
            socket.off('game_state', onGameState);
            socket.off('feud_sound', onSound);
            socket.off('buzz_event', onBuzz);
            socket.off('feud_preview', onPreview);
            socket.off('feud_preview_stop', onPreviewStop);
            if (stage) stage.dispose();
        };
    }, []);

    // The hint and the mouse cursor disappear when nobody touches the computer
    useEffect(() => {
        let timer = null;
        const wake = (ms = 3000) => {
            setIdle(false);
            clearTimeout(timer);
            timer = setTimeout(() => setIdle(true), ms);
        };
        wake(8000);
        const onMove = () => wake();
        window.addEventListener('mousemove', onMove);
        window.addEventListener('keydown', onMove);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('keydown', onMove);
        };
    }, []);

    // Keyboard: Q — QR code of the remote, F — fullscreen
    useEffect(() => {
        const onKeyDown = (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const k = e.key.toLowerCase();
            if (k === 'q' || k === 'й') {
                setShowQr(prev => !prev);
            } else if (k === 'f' || k === 'а') {
                if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
                else document.exitFullscreen().catch(() => {});
            } else if (e.key === 'Escape') {
                setShowQr(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    const addresses = info?.allIps || [];
    const ip = (pickedIp && addresses.some(a => a.address === pickedIp)) ? pickedIp : (info?.ip || window.location.hostname || 'localhost');
    const port = window.location.port ? `:${window.location.port}` : '';
    const controlUrl = `${window.location.protocol}//${ip}${port}/control`;
    const pickIp = (address) => {
        setPickedIp(address);
        try { localStorage.setItem(QR_IP_KEY, address); } catch { /* private mode */ }
    };

    return (
        <div style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: '#05070f', userSelect: 'none', cursor: idle && !showQr ? 'none' : 'default', zIndex: 1000 }}>
            <div ref={mountRef} style={{ position: 'absolute', inset: 0 }} />

            <div style={{
                position: 'absolute', bottom: 10, right: 15, fontSize: '0.8rem', color: 'rgba(255,255,255,0.45)', letterSpacing: '1px',
                pointerEvents: 'none', zIndex: 10, opacity: idle ? 0 : 1, transition: 'opacity .6s ease'
            }}>
                [Q] пульт ведущего • [F] весь экран
            </div>

            {soundBlocked && (
                <div onClick={() => SoundManager.unlock()} style={{
                    position: 'absolute', bottom: 10, left: 15, zIndex: 11, cursor: 'pointer', fontFamily: '"Montserrat", sans-serif',
                    fontSize: '0.85rem', fontWeight: 700, color: C.gold, background: 'rgba(10,14,23,0.78)', border: '1px solid rgba(255,215,106,0.45)',
                    borderRadius: 999, padding: '0.45rem 0.9rem', boxShadow: '0 4px 18px rgba(0,0,0,0.5)'
                }}>
                    🔇 Нажмите здесь, чтобы включить звук и музыку
                </div>
            )}

            {showQr && (
                <div onClick={() => setShowQr(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.88)', backdropFilter: 'blur(12px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                    <div onClick={(e) => e.stopPropagation()} style={{
                        background: C.panel, border: `3px solid ${C.gold}`, borderRadius: 24, padding: '2.2rem 2.5rem', display: 'flex', flexDirection: 'column',
                        alignItems: 'center', gap: '1.1rem', maxWidth: 460, textAlign: 'center', cursor: 'default', fontFamily: '"Montserrat", sans-serif',
                        boxShadow: '0 25px 80px rgba(0, 0, 0, 0.9), 0 0 40px rgba(255, 215, 106, 0.25)'
                    }}>
                        <img src="/favicon.svg" alt="" width={56} height={56} />
                        <h2 style={{ margin: 0, fontSize: '1.7rem', color: C.gold }}>Пульт ведущего</h2>
                        <p style={{ margin: 0, color: 'rgba(255,255,255,0.8)', fontSize: '0.95rem', lineHeight: 1.4 }}>
                            Отсканируйте камерой телефона. Телефон должен быть в той же Wi-Fi сети, что и этот компьютер.
                        </p>
                        <div style={{ background: '#fff', padding: '1.1rem', borderRadius: 16 }}>
                            <QRCode value={controlUrl} size={220} />
                        </div>
                        <div style={{ fontSize: '0.9rem', color: C.gold, wordBreak: 'break-all', background: 'rgba(255,215,106,0.08)', padding: '0.5rem 1rem', borderRadius: 8, border: '1px solid rgba(255,215,106,0.25)' }}>
                            {controlUrl}
                        </div>
                        {addresses.length > 1 && (
                            <div style={{ width: '100%' }}>
                                <div style={{ fontSize: '0.78rem', color: C.dim, marginBottom: 6 }}>Не открывается? Выберите другой адрес:</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
                                    {addresses.map(a => (
                                        <button key={a.address} onClick={() => pickIp(a.address)} title={a.name} style={{
                                            border: `1px solid ${a.address === ip ? C.gold : C.line}`, background: a.address === ip ? 'rgba(255,215,106,0.15)' : 'rgba(255,255,255,0.05)',
                                            color: a.virtual ? C.dim : '#fff', borderRadius: 8, padding: '0.35rem 0.6rem', fontSize: '0.78rem', cursor: 'pointer', fontFamily: 'inherit'
                                        }}>
                                            {a.address}<span style={{ opacity: 0.6 }}> · {a.name.length > 18 ? a.name.slice(0, 17) + '…' : a.name}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        <div style={{ display: 'flex', gap: '1rem', width: '100%', marginTop: '0.3rem' }}>
                            <button onClick={() => window.open(controlUrl, '_blank')} style={{ flex: 1, padding: '0.8rem', borderRadius: 10, border: 'none', background: `linear-gradient(135deg, ${C.gold}, ${C.goldDark})`, color: C.ink, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
                                Открыть здесь
                            </button>
                            <button onClick={() => setShowQr(false)} style={{ flex: 1, padding: '0.8rem', borderRadius: 10, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.08)', color: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
                                Закрыть (Esc)
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const HostFeud = (props) => (
    <FeudErrorBoundary>
        <HostFeudInner {...props} />
    </FeudErrorBoundary>
);

export default HostFeud;
