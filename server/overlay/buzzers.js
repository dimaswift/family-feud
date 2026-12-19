// The turn contest on the screens: added by the server to the pages of the built client
// (see server/index.js), so it survives a rebuild of client/dist.
//   /control (the host's remote): the «Розыгрыш хода» panel under the question: start, Старт, Отмена,
//            then what to do in the captains' face-off and in the blitz of a steal
//   /        (the board): the sound and the banner of the team whose button was first, false starts
// It talks to the game over its own Socket.IO connection (game_state, buzz_event, feud_action).
(function () {
    'use strict';
    const path = location.pathname.replace(/\/+$/, '') || '/';
    const page = path === '/control' ? 'remote' : path === '/' ? 'board' : null;
    if (!page || typeof io !== 'function') return;

    const socket = io({ transports: ['websocket', 'polling'] });
    let state = null;
    const send = (type, payload = {}) => socket.emit('feud_action', { type, payload });
    const team = (id) => (state && state.teams && state.teams[id]) || { name: id, color: '#888' };
    const sec = (ms) => (ms == null ? '' : (ms / 1000).toFixed(2).replace('.', ',') + ' с');

    const css = document.createElement('style');
    css.textContent = `
.bz-panel{font-family:Montserrat,Outfit,-apple-system,"Segoe UI",Roboto,sans-serif;background:#131a2a;border:1px solid rgba(255,255,255,.09);
  border-radius:14px;padding:12px;margin:0;display:flex;flex-direction:column;gap:10px;color:#fff}
.bz-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.bz-label{font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.55)}
.bz-dots{display:flex;gap:10px;font-size:11px;font-weight:700;color:rgba(255,255,255,.55)}
.bz-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px;vertical-align:0}
.bz-row{display:flex;gap:8px}
.bz-btn{flex:1;border:0;border-radius:14px;padding:14px 10px;font-family:inherit;font-weight:800;font-size:17px;line-height:1.1;color:#fff;cursor:pointer;
  -webkit-tap-highlight-color:transparent;transition:transform .08s}
.bz-btn:active{transform:scale(.97)}
.bz-btn:disabled{opacity:.4;cursor:default;transform:none}
.bz-arm{background:linear-gradient(135deg,#f2b632,#d98a12);box-shadow:0 8px 22px rgba(242,182,50,.3);color:#1a1205}
.bz-go{background:linear-gradient(135deg,#2fcf6b,#17994a);box-shadow:0 8px 22px rgba(47,207,107,.35);font-size:22px;padding:18px 10px}
.bz-quiet{flex:0 0 auto;background:transparent;border:1px solid rgba(255,255,255,.15);color:rgba(255,255,255,.7);font-size:14px;padding:12px 14px}
.bz-msg{font-size:15px;font-weight:700;line-height:1.35;color:rgba(255,255,255,.85)}
.bz-msg small{display:block;font-size:12px;font-weight:600;color:rgba(255,255,255,.55);margin-top:2px}
.bz-win{border-radius:12px;padding:12px;font-weight:800;font-size:20px;text-align:center}
.bz-win small{display:block;font-size:12px;font-weight:700;opacity:.85;margin-top:3px;letter-spacing:.02em}
.bz-pulse{animation:bz-pulse 1s ease-in-out infinite}
@keyframes bz-pulse{50%{opacity:.55}}
.bz-err{font-size:12px;font-weight:600;color:#ff8a80}
.bz-board{position:fixed;left:50%;top:7vh;transform:translateX(-50%) scale(.6);opacity:0;z-index:2147483000;pointer-events:none;
  font-family:Montserrat,Outfit,sans-serif;text-align:center;color:#fff;border-radius:3vh;padding:2.2vh 7vh 2.6vh;
  box-shadow:0 0 0 .5vh rgba(255,255,255,.85),0 2vh 8vh rgba(0,0,0,.55);transition:transform .35s cubic-bezier(.2,1.6,.4,1),opacity .25s}
.bz-board.bz-on{transform:translateX(-50%) scale(1);opacity:1}
.bz-board .bz-k{font-size:2.6vh;font-weight:800;letter-spacing:.3em;text-transform:uppercase;opacity:.9}
.bz-board .bz-t{font-size:9vh;font-weight:900;line-height:1.05;text-transform:uppercase;text-shadow:0 .6vh 2vh rgba(0,0,0,.35)}
.bz-board .bz-s{font-size:2.6vh;font-weight:700;opacity:.9;margin-top:.6vh}
.bz-board.bz-small{top:auto;bottom:8vh;padding:1.4vh 4vh;box-shadow:0 1vh 4vh rgba(0,0,0,.5)}
.bz-board.bz-small .bz-t{font-size:4.2vh}
`;
    document.head.appendChild(css);

    // ---------------------------------------------------------------- remote
    let panel = null;
    let lastHtml = '';

    function anchor() {
        // the «Опустить вопрос на табло / Убрать вопрос с табло» button, else the first section of main
        const main = document.querySelector('main');
        if (!main) return null;
        const btn = [...main.children].find((el) => el.tagName === 'BUTTON' && /табло/i.test(el.textContent));
        return btn || main.querySelector(':scope > section');
    }

    function mount() {
        const a = anchor();
        const b = state && state.buzzers;
        const show = !!(a && b && state.phase === 'round' && (b.enabled || state.faceoff || state.faceoffAgain || state.steal));
        if (!show) {
            if (panel && panel.isConnected) panel.remove();
            return;
        }
        if (!panel) {
            panel = document.createElement('section');
            panel.className = 'bz-panel';
            panel.addEventListener('click', (e) => {
                const act = e.target.closest('[data-act]');
                if (!act || act.disabled) return;
                if (navigator.vibrate) navigator.vibrate(act.dataset.act === 'go' ? 40 : 15);
                send(act.dataset.act === 'skip' ? 'feud_faceoff_skip' : 'feud_buzz_' + act.dataset.act);
            });
        }
        if (panel.previousElementSibling !== a) a.after(panel);
        renderRemote();
    }

    function renderRemote() {
        if (!panel) return;
        const b = state.buzzers;
        const c = b.contest;
        const dots = b.players.map((p) => {
            const t = team(p.team);
            const col = p.ready ? '#2fcf6b' : p.online ? '#f2b632' : '#ff5a4f';
            const title = p.ready ? 'готова' : p.online ? 'подключается' : 'не в сети';
            return `<span title="${p.device}: ${title}"><i class="bz-dot" style="background:${col}"></i>${esc(t.name)}</span>`;
        }).join('');
        const fs = c && c.falseStarts.length ? `<small>Фальстарт: ${c.falseStarts.map((x) => esc(team(x).name)).join(', ')} — без права ответа</small>` : '';
        // how the button contest went, above the face-off
        const how = c && c.phase === 'won' ? `${esc(team(c.team).name)} — ${sec(c.reactionMs)}${c.marginMs != null ? ` · раньше на ${sec(c.marginMs)}` : ''}` : '';
        const racing = c && (c.phase === 'armed' || c.phase === 'live');
        let body;
        let label = 'Розыгрыш хода';
        if (state.steal) {
            label = 'Блиц-опрос';
            body = `<div class="bz-win" style="background:${team(state.steal.team).color}">Блиц: ${esc(team(state.steal.team).name)}</div>` +
                `<div class="bz-msg">Спросите версии по очереди, начиная с последнего игрока<small>Капитан — в конце: выбирает одну из версий или называет свою. На табло проверяется только его ответ.</small></div>`;
        } else if (state.faceoff) {
            const f = state.faceoff;
            const t = team(state.activeTeam);
            const tip = !f.second ? 'Лучшая строка — раунд сразу за ними. Другая строка или промах — отвечает второй капитан.'
                : f.firstMissed ? 'У соперников промах: любая строка на табло — и раунд играют они.'
                    : 'Нужна строка дороже, чем у соперников. Иначе раунд играют соперники.';
            body = `<div class="bz-win" style="background:${t.color}">Отвечает капитан: ${esc(t.name)}${how ? `<small>${how}</small>` : ''}</div>` +
                `<div class="bz-msg">Откройте его ответ или нажмите «Промах»<small>${tip} Этот промах не идёт в счёт трёх.</small></div>` +
                `<div class="bz-row"><button class="bz-btn bz-quiet" data-act="skip" style="flex:1">Отдать раунд: ${esc(t.name)}</button>` +
                (b.connected ? '<button class="bz-btn bz-quiet" data-act="arm">↻ Переиграть</button>' : '') + '</div>';
        } else if (state.faceoffAgain && !racing && !(c && c.phase === 'no_winner')) {
            body = `<div class="bz-msg">Оба капитана мимо<small>Вызовите следующих игроков и разыграйте ход ещё раз${b.connected ? '' : ': коснитесь команды, которая отвечает первой'}.</small></div>` +
                (b.connected ? '<div class="bz-row"><button class="bz-btn bz-arm" data-act="arm">⚡ Ещё раз</button></div>' : '');
        } else if (!b.connected) {
            body = `<div class="bz-msg">Кнопки не подключены<small>Нужен хаб Fractonica с приложением tap-race</small></div>`;
        } else if (!c) {
            const blocked = !b.canContest;
            body = `<div class="bz-row"><button class="bz-btn bz-arm" data-act="arm"${blocked ? ' disabled' : ''}>⚡ Розыгрыш хода</button></div>` +
                (blocked ? '<div class="bz-msg"><small>Банк уже отдан — розыгрыш недоступен</small></div>' : '');
        } else if (c.phase === 'armed') {
            body = `<div class="bz-msg">Прочитайте вопрос вслух<small>Дочитали — жмите «Старт». Нажатие кнопки раньше — фальстарт.</small>${fs}</div>` +
                `<div class="bz-row"><button class="bz-btn bz-go" data-act="go">СТАРТ ▶</button><button class="bz-btn bz-quiet" data-act="cancel">Отмена</button></div>`;
        } else if (c.phase === 'live') {
            body = `<div class="bz-msg bz-pulse">Жмите! Ждём первую кнопку…${fs}</div>` +
                `<div class="bz-row"><button class="bz-btn bz-quiet" data-act="cancel" style="flex:1">Отмена</button></div>`;
        } else if (c.phase === 'won') {
            const t = team(c.team);
            body = `<div class="bz-win" style="background:${t.color}">Раунд играют ${esc(t.name)}<small>${how}</small></div>` +
                `<div class="bz-row"><button class="bz-btn bz-quiet" data-act="arm" style="flex:1">↻ Переиграть</button></div>`;
        } else {
            const why = c.why === 'false_starts' ? 'Обе команды нажали раньше старта' : 'Никто не нажал';
            body = `<div class="bz-msg">${why}<small>Можно разыграть ход заново</small></div>` +
                `<div class="bz-row"><button class="bz-btn bz-arm" data-act="arm">⚡ Ещё раз</button></div>`;
        }
        const err = b.error && b.connected ? `<div class="bz-err">${esc(b.error)}</div>` : '';
        const html = `<div class="bz-head"><span class="bz-label">${label}</span><span class="bz-dots">${b.enabled ? dots : ''}</span></div>${body}${err}`;
        if (html !== lastHtml) {
            panel.innerHTML = html;
            lastHtml = html;
        }
    }

    // ---------------------------------------------------------------- board
    let banner = null;
    let hideTimer = null;

    function showBanner({ kicker, title, sub, color, small, ms }) {
        if (!banner) {
            banner = document.createElement('div');
            banner.className = 'bz-board';
            document.body.appendChild(banner);
        }
        banner.classList.toggle('bz-small', !!small);
        banner.style.background = `linear-gradient(160deg, ${color}, ${shade(color, -0.35)})`;
        banner.innerHTML = `${kicker ? `<div class="bz-k">${esc(kicker)}</div>` : ''}<div class="bz-t">${esc(title)}</div>${sub ? `<div class="bz-s">${esc(sub)}</div>` : ''}`;
        banner.classList.remove('bz-on');
        void banner.offsetWidth;                 // restart the pop-in
        banner.classList.add('bz-on');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hideBanner, ms);
    }

    function hideBanner() {
        clearTimeout(hideTimer);
        if (banner) banner.classList.remove('bz-on');
    }

    // The buzz-in sound: a bright two-note game-show chime, made here (the board's sound library has
    // only "wrong answer" buzzers). The board's sound-effects volume applies.
    let ctx = null;
    function audio() {
        if (!ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            ctx = new AC();
        }
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        return ctx;
    }
    ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => audio(), { passive: true }));

    function buzzSound() {
        const a = audio();
        if (!a) return;
        const vol = Math.max(0, Math.min(1, state && state.settings ? Number(state.settings.volume) : 0.8));
        if (!vol) return;
        const out = a.createGain();
        out.gain.value = 0.32 * vol;
        out.connect(a.destination);
        const t0 = a.currentTime + 0.01;
        [[784, 0], [1175, 0.11]].forEach(([f, dt]) => {
            for (const [type, mult, g] of [['square', 1, 0.35], ['sine', 2, 0.25], ['triangle', 0.5, 0.5]]) {
                const o = a.createOscillator();
                const e = a.createGain();
                o.type = type;
                o.frequency.value = f * mult;
                const t = t0 + dt;
                const len = dt ? 0.42 : 0.16;
                e.gain.setValueAtTime(0, t);
                e.gain.linearRampToValueAtTime(g, t + 0.008);
                e.gain.exponentialRampToValueAtTime(0.001, t + len);
                o.connect(e).connect(out);
                o.start(t);
                o.stop(t + len + 0.02);
            }
        });
    }

    function onBuzz(e) {
        if (page === 'remote') {
            if (e.type === 'winner' && navigator.vibrate) navigator.vibrate([60, 40, 60]);
            return;
        }
        if (e.type === 'winner') {
            const t = team(e.team);
            buzzSound();
            showBanner({ kicker: 'Отвечают', title: t.name, sub: e.reactionMs != null ? sec(e.reactionMs) : '', color: t.color, ms: 4500 });
        } else if (e.type === 'faceoff_won') {
            const t = team(e.team);
            showBanner({ title: `Раунд играют ${t.name}`, color: t.color, small: true, ms: 3500 });
        } else if (e.type === 'faceoff_again') {
            showBanner({ title: 'Ещё раз: другие игроки', color: '#6b7280', small: true, ms: 3500 });
        } else if (e.type === 'false_start') {
            const t = team(e.team);
            showBanner({ title: `${t.name} — фальстарт`, color: t.color, small: true, ms: 2500 });
        } else if (e.type === 'no_winner' && e.why === 'false_starts') {
            showBanner({ title: 'Оба фальстарт', color: '#6b7280', small: true, ms: 3000 });
        } else if (e.type === 'armed' || (e.type === 'off' && !(banner && banner.classList.contains('bz-small')))) {
            hideBanner();
        }
    }

    // ---------------------------------------------------------------- helpers
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }

    function shade(hex, k) {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
        if (!m) return hex;
        const n = parseInt(m[1], 16);
        const ch = (v) => Math.round(Math.max(0, Math.min(255, v + (k < 0 ? v * k : (255 - v) * k))));
        return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
    }

    socket.on('game_state', (s) => {
        if (!s || s.gameMode !== 'FEUD') return;
        state = s;
        if (page === 'remote') mount();
    });
    socket.on('buzz_event', onBuzz);
    // ?debug=1 (as on the board): window.__buzz({type: 'winner', team: 'team2', reactionMs: 231}) shows an event
    if (new URLSearchParams(location.search).get('debug') === '1') window.__buzz = onBuzz;
    if (page === 'remote') {
        // the remote is a React app: put the panel back if a re-render moved or dropped it
        let queued = false;
        new MutationObserver(() => {
            if (queued || !state) return;
            queued = true;
            requestAnimationFrame(() => { queued = false; mount(); });
        }).observe(document.body, { childList: true, subtree: true });
    }
})();
