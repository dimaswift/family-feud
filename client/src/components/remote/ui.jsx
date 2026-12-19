import React, { useEffect, useMemo, useState } from 'react';
import { BRAND } from '../../brand';

export const C = BRAND.colors;

export const css = `
.rc * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
.rc { min-height: 100vh; background: ${C.bg}; color: ${C.text}; font-family: "Montserrat", "Outfit", -apple-system, "Segoe UI", Roboto, sans-serif; }
.rc button, .rc input, .rc select { font-family: inherit; }
.rc .btn { border: none; border-radius: 14px; color: #fff; font-weight: 800; cursor: pointer; transition: transform .08s ease, filter .12s ease, opacity .15s ease; user-select: none; }
.rc .btn:active { transform: scale(0.97); filter: brightness(1.15); }
.rc .btn:disabled { opacity: .35; cursor: default; transform: none; filter: none; }
.rc .panel { background: ${C.panel}; border: 1px solid ${C.line}; border-radius: 16px; }
.rc .label { font-size: .72rem; font-weight: 800; letter-spacing: 1.4px; color: ${C.dim}; text-transform: uppercase; }
.rc .tap { cursor: pointer; transition: transform .08s ease, background .15s ease, border-color .15s ease; }
.rc .tap:active { transform: scale(0.985); }
.rc .chip { border: 1px solid ${C.line}; background: ${C.panelHi}; color: #fff; border-radius: 12px; padding: .55rem .7rem; font-weight: 700; font-size: .88rem; cursor: pointer; }
.rc .chip.on { background: rgba(255,215,106,.18); border-color: ${C.gold}; color: ${C.gold}; }
.rc .chip:disabled { opacity: .35; cursor: default; }
.rc .sheet { animation: rc-up .18s ease-out; }
.rc .pop { animation: rc-pop .14s ease-out; }
.rc .toast { width: max-content; animation: rc-toast 2.6s ease forwards; }
.rc input[type=range] { width: 100%; accent-color: ${C.gold}; }
.rc input.field { background: ${C.panel}; border: 1px solid rgba(255,255,255,.14); border-radius: 12px; color: #fff; padding: .6rem .75rem; font-size: 1rem; font-weight: 700; min-width: 0; outline: none; }
.rc input.field:focus { border-color: ${C.gold}; }
@keyframes rc-up { from { transform: translateY(24px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes rc-pop { from { transform: scale(.94); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes rc-toast { 0% { transform: translate(-50%, 16px); opacity: 0; } 8%, 85% { transform: translateX(-50%); opacity: 1; } 100% { opacity: 0; } }
`;

// A short vibration on phones that support it (Android); silently ignored elsewhere
export function buzz(ms = 12) {
    try { navigator.vibrate?.(ms); } catch { /* not supported */ }
}

export function fmtTime(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Remaining time of the server countdown, corrected for the phone's clock
export function useCountdown(timer) {
    const [, force] = useState(0);
    const offset = useMemo(() => (timer ? (timer.serverNow || Date.now()) - Date.now() : 0), [timer]);
    const running = !!timer?.running;
    useEffect(() => {
        if (!running) return undefined;
        const id = setInterval(() => force(n => n + 1), 200);
        return () => clearInterval(id);
    }, [running, timer?.endsAt]);
    if (!timer || (!timer.running && !timer.done)) return null;
    const left = timer.done ? 0 : Math.max(0, timer.endsAt - (Date.now() + offset));
    return { left, done: !!timer.done, running, durationMs: timer.durationMs };
}

export function Sheet({ title, close, children }) {
    return (
        <div onClick={close} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)', zIndex: 100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
            <div className="sheet" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 560, maxHeight: '90vh', overflowY: 'auto', background: C.panelHi, borderRadius: '20px 20px 0 0', padding: '0.9rem 1rem calc(1.2rem + env(safe-area-inset-bottom))', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ width: 40, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto' }} />
                {title && <h3 style={{ margin: 0, fontSize: '1.05rem' }}>{title}</h3>}
                {children}
            </div>
        </div>
    );
}

export function SectionTitle({ children, hint }) {
    return (
        <div>
            <h4 style={{ margin: 0, fontSize: '0.95rem' }}>{children}</h4>
            {hint && <div style={{ fontSize: '0.76rem', color: C.dim, marginTop: 3, lineHeight: 1.35 }}>{hint}</div>}
        </div>
    );
}

/**
 * Confirmation dialog. Either `ok` (+ okLabel) or a list of `options` [{ label, color, onClick }].
 */
export function Confirm({ title, text, ok, okLabel = 'Да', danger, options, close }) {
    return (
        <div onClick={close} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div className="pop" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 400, background: C.panelHi, border: `1px solid ${C.line}`, borderRadius: 18, padding: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{title}</div>
                {text && <div style={{ color: C.dim, fontSize: '0.92rem', lineHeight: 1.4 }}>{text}</div>}
                {options ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {options.map((o, i) => (
                            <button key={i} className="btn" onClick={() => { o.onClick(); close(); }} style={{ background: o.color || C.panel, padding: '0.85rem', fontSize: '1rem' }}>{o.label}</button>
                        ))}
                        <button className="btn" onClick={close} style={{ background: 'transparent', color: C.dim, padding: '0.6rem' }}>Отмена</button>
                    </div>
                ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                        <button className="btn" onClick={close} style={{ background: C.panel, border: `1px solid ${C.line}`, padding: '0.8rem' }}>Отмена</button>
                        <button className="btn" onClick={() => { ok(); close(); }} style={{ background: danger ? C.red : `linear-gradient(135deg, ${C.gold}, ${C.goldDark})`, color: danger ? '#fff' : C.ink, padding: '0.8rem' }}>{okLabel}</button>
                    </div>
                )}
            </div>
        </div>
    );
}

export function Toast({ text, onDone }) {
    useEffect(() => {
        const t = setTimeout(onDone, 2600);
        return () => clearTimeout(t);
    }, [onDone]);
    return (
        <div className="toast" role="status" style={{ position: 'fixed', left: '50%', bottom: 'calc(6.4rem + env(safe-area-inset-bottom))', transform: 'translateX(-50%)', zIndex: 150, pointerEvents: 'none', maxWidth: 'calc(100% - 2rem)' }}>
            <div style={{ background: '#1f2a44', border: `1px solid ${C.line}`, borderRadius: 12, padding: '0.6rem 0.9rem', fontSize: '0.88rem', fontWeight: 700, boxShadow: '0 10px 30px rgba(0,0,0,.5)' }}>{text}</div>
        </div>
    );
}

// A volume slider: moves freely under the finger, sends the value when released
export function VolumeRow({ icon, label, value, onCommit, disabled, compact }) {
    const [v, setV] = useState(value);
    useEffect(() => setV(value), [value]);
    const commit = () => { if (v !== value) onCommit(v); };
    return (
        <label style={{ display: 'grid', gridTemplateColumns: compact ? 'auto minmax(0, 1fr) 2rem' : '7.2rem 1fr 2.2rem', gap: compact ? 7 : 10, alignItems: 'center', fontSize: '0.85rem', fontWeight: 700, opacity: disabled ? 0.45 : 1 }}>
            <span>{icon} {label}</span>
            <input type="range" aria-label={label} disabled={disabled} min={0} max={100} value={Math.round(v * 100)} onChange={e => setV(Number(e.target.value) / 100)}
                onPointerUp={commit} onKeyUp={commit} onTouchEnd={commit} />
            <span style={{ textAlign: 'right', color: C.dim, fontVariantNumeric: 'tabular-nums' }}>{Math.round(v * 100)}</span>
        </label>
    );
}

export function TeamDot({ color, size = 10 }) {
    return <span style={{ display: 'inline-block', width: size, height: size, borderRadius: '50%', background: color, marginRight: 6, verticalAlign: 'middle' }} />;
}
