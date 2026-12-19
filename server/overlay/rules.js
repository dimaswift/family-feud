// «Правила» for the host: a button in the remote's «⋯» menu opens the rules and the game flow,
// worded with the remote's own button labels. Injected by the server, like buzzers.js.
(function () {
    'use strict';
    const path = location.pathname.replace(/\/+$/, '') || '/';
    if (path !== '/control') return;

    const css = document.createElement('style');
    css.textContent = `
.rl-btn{width:100%;padding:.85rem;font-size:1rem;font-weight:800;color:#1a1205;border:0;
  background:linear-gradient(135deg,#f2b632,#d98a12);box-shadow:0 6px 18px rgba(242,182,50,.25)}
.rl-sheet{position:fixed;inset:0;z-index:2147483100;background:rgba(4,7,14,.72);display:flex;justify-content:center;
  opacity:0;transition:opacity .18s;-webkit-tap-highlight-color:transparent}
.rl-sheet.rl-on{opacity:1}
.rl-card{position:relative;width:100%;max-width:560px;height:100%;overflow-y:auto;-webkit-overflow-scrolling:touch;
  background:#0d1322;color:rgba(255,255,255,.88);font-size:15px;line-height:1.45;padding:0 16px 40px;box-sizing:border-box}
.rl-top{position:sticky;top:0;display:flex;align-items:center;gap:10px;padding:12px 0 10px;background:#0d1322;
  border-bottom:1px solid rgba(255,255,255,.08);z-index:1}
.rl-top h2{flex:1;margin:0;font-size:20px;font-weight:900;color:#fff}
.rl-x{width:42px;height:40px;border-radius:10px;border:1px solid rgba(255,255,255,.12);background:#131a2a;color:#fff;
  font-size:20px;line-height:1;cursor:pointer}
.rl-nav{display:flex;flex-wrap:wrap;gap:6px;padding:10px 0 4px}
.rl-nav a{font-size:13px;font-weight:700;color:#f2b632;text-decoration:none;border:1px solid rgba(242,182,50,.35);
  border-radius:999px;padding:4px 10px}
.rl-card h3{margin:22px 0 8px;font-size:17px;font-weight:900;color:#f2b632;scroll-margin-top:64px}
.rl-card p{margin:6px 0}
.rl-card ol,.rl-card ul{margin:6px 0;padding-left:22px}
.rl-card li{margin:5px 0}
.rl-card li ul{padding-left:18px}
.rl-card b{color:#fff}
.rl-k{display:inline-block;white-space:nowrap;font-size:13px;font-weight:800;color:#fff;background:#1c2538;
  border:1px solid rgba(255,255,255,.14);border-radius:7px;padding:1px 7px}
.rl-note{font-size:13px;color:rgba(255,255,255,.6)}
.rl-tip{background:rgba(242,182,50,.1);border-left:3px solid #f2b632;border-radius:6px;padding:8px 10px;margin:10px 0}
.rl-flow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:8px 0}
.rl-flow span{font-size:13px;font-weight:800;background:#1c2538;border-radius:8px;padding:5px 9px;color:#fff}
.rl-flow i{font-style:normal;color:rgba(255,255,255,.4)}
.rl-flow .rl-rev{background:#6d3fb8}
.rl-flow .rl-fin{background:#a8740f}
.rl-pts{width:100%;table-layout:fixed;border-collapse:collapse;margin:8px 0;font-size:14px;text-align:center}
.rl-pts td,.rl-pts th{border:1px solid rgba(255,255,255,.1);padding:5px 2px}
.rl-pts th{font-size:11px;font-weight:700;color:rgba(255,255,255,.6)}
.rl-pts td{font-weight:900;color:#fff}
.rl-pts td:last-child{background:rgba(109,63,184,.45)}
`;
    document.head.appendChild(css);

    const k = (t) => `<span class="rl-k">${t}</span>`;
    const HTML = `
<div class="rl-card" role="dialog" aria-modal="true" aria-label="Правила игры">
  <div class="rl-top"><h2>Правила и ход игры</h2><button class="rl-x" data-rl-close aria-label="Закрыть">✕</button></div>
  <nav class="rl-nav">
    <a href="#rl-goal">Суть</a><a href="#rl-round">Раунд</a><a href="#rl-steal">Блиц</a>
    <a href="#rl-rev">Наоборот</a><a href="#rl-final">Финал</a><a href="#rl-fix">Ошиблись</a>
  </nav>

  <h3 id="rl-goal">Суть игры</h3>
  <p>Две команды угадывают <b>самые популярные ответы опроса</b>. Чем популярнее ответ, тем больше он стоит.
     Очки за открытые ответы копятся в <b>банке</b> раунда; банк забирает одна команда.</p>
  <div class="rl-flow">
    <span>Раунд 1 · ×1</span><i>→</i><span>Раунд 2 · ×2</span><i>→</i><span>Раунд 3 · ×3</span><i>→</i>
    <span class="rl-rev">Наоборот</span><i>→</i><span class="rl-fin">Финал</span><i>→</i><span>Итоги</span>
  </div>
  <p class="rl-note">Следующий раунд — кнопкой ${k('Следующий раунд ›')} после банка, вопрос подставится сам. После «Наоборот»
     можно сыграть доп. раунды по ×1. Поправить раунд вручную — ${k('⋯')} → «Раунд».</p>

  <h3 id="rl-round">Раунд пошагово</h3>
  <ol>
    <li>Вопрос виден на пульте, на табло его пока нет. Нужен другой — ${k('‹')} ${k('›')} рядом с вопросом.</li>
    <li><b>Розыгрыш.</b> К столу выходят капитаны. ${k('⚡ Розыгрыш хода')} → читаете вопрос вслух (нажатие сейчас —
        фальстарт) → ${k('СТАРТ ▶')} → первым отвечает тот, кто раньше нажал.
        Без кнопок — коснитесь его команды в блоке «Команды» под ответами.</li>
    <li>${k('▼ Показать вопрос на табло')} — вопрос появляется для зала.</li>
    <li><b>Ответ капитана.</b> Есть на табло — коснитесь строки, нет — ${k('✕ Промах')} (в счёт трёх он не идёт):
      <ul>
        <li>лучшая строка — раунд сразу играет его команда;</li>
        <li>другая строка или промах — отвечает второй капитан, раунд играет тот, чья строка дороже;</li>
        <li>оба мимо — выходят следующие игроки, розыгрыш повторяется.</li>
      </ul>
      Пульт передаёт ход сам. Открытые строки остаются в банке.</li>
    <li><b>Игра.</b> Опрашивайте игроков команды <b>по кругу, по одному ответу</b>. Есть на табло — откройте строку,
        очки упадут в банк. Нет — ${k('✕ Промах')}.</li>
    <li>Можно поторопить: ${k('Таймер')} запускает отсчёт на табло.</li>
    <li>Открыли все строки — банк сам уходит этой команде.</li>
    <li>Три промаха — блиц-опрос у соперников, на табло «ПЕРЕХВАТ».</li>
    <li>Банк отдан — оставшиеся ответы можно открыть уже без очков (${k('Открыть все')}), затем ${k('Следующий раунд ›')}.</li>
  </ol>
  <div class="rl-tip">У ответов на пульте — очки опроса. Банк считается сам, уже с множителем раунда: считать в уме не нужно.</div>

  <h3 id="rl-steal">Блиц-опрос и перехват</h3>
  <p>После третьего промаха спросите версии у соперников по очереди, <b>начиная с последнего игрока</b>.
     Капитан отвечает в конце: выбирает одну из услышанных версий или называет свою. Проверяется <b>только его ответ</b>.</p>
  <ul>
    <li>Ответ есть на табло — откройте его и нажмите ${k('✓ Удался →')}: <b>весь банк</b> забирают перехватчики.</li>
    <li>Ответа нет — ${k('✕ Не удался →')}: банк достаётся команде, которая играла раунд.</li>
  </ul>

  <h3 id="rl-rev">Игра наоборот</h3>
  <p>Четвёртый раунд. Теперь ценятся <b>редкие</b> ответы: очки зависят только от места ответа в опросе,
     множителя нет. Остальное как в обычном раунде; в розыгрыше лучшая строка здесь — самая редкая.</p>
  <table class="rl-pts">
    <tr><th>чаще всех</th><th>2-й</th><th>3-й</th><th>4-й</th><th>5-й</th><th>реже всех</th></tr>
    <tr><td>15</td><td>30</td><td>60</td><td>120</td><td>180</td><td>240</td></tr>
  </table>
  <p class="rl-note">Если ответов 7–8, ещё 10 и 5 за самые популярные. Если меньше шести — самый редкий всё равно 240.
     Подскажите залу: «Угадайте то, что назовут немногие!»</p>

  <h3 id="rl-final">Финал</h3>
  <p>Обычно играет команда-лидер (на пульте она отмечена), два её игрока. Цель — <b>вместе набрать 200</b> очков (меняется в ${k('⋯')} → «Финал»).</p>
  <ol>
    <li>${k('Финал ›')} после последнего раунда (или ${k('⋯')} → ${k('Начать финал')}), выберите команду.</li>
    <li>Второй игрок <b>выходит из зала</b>, чтобы не слышать ответов.</li>
    <li>Запустите таймер (20 с). Игрок 1 отвечает на 5 вопросов подряд, по одному ответу. Отмечайте:
        ответ из списка, «нет в списке» или «нет ответа». Не успел — переходите дальше.</li>
    <li>${k('Показать ответы игрока 1 ›')} — его ответы и очки открываются на табло.</li>
    <li>${k('Ход игрока 2 ›')}: зовите второго, ответы первого на табло скрываются. Таймер 25 с, те же 5 вопросов.
        Назвал ответ, который уже был у первого, — звучит «повтор», попросите другой.</li>
    <li>${k('Показать ответы игрока 2 ›')} — сумма двоих против цели, затем ${k('Завершить финал → итоги ›')}.</li>
  </ol>
  <p class="rl-note">В финале очки — из опроса, без множителя.</p>

  <h3 id="rl-fix">Если ошиблись</h3>
  <ul>
    <li>${k('↶')} в шапке отменяет последнее действие: лишний промах, не тот банк, случайный переход.</li>
    <li>Счёт и названия команд правятся в ${k('⋯')} → «Команды».</li>
    <li>Перезагрузили страницу или компьютер — игра восстановится с того же места.</li>
    <li>Новая игра с нуля — ${k('⋯')} → ${k('Новая игра…')}; уже сыгранные вопросы не повторятся.</li>
  </ul>
</div>`;

    let sheet = null;
    function open() {
        if (sheet) return;
        sheet = document.createElement('div');
        sheet.className = 'rl-sheet';
        sheet.innerHTML = HTML;
        sheet.addEventListener('click', (e) => {
            if (e.target === sheet || e.target.closest('[data-rl-close]')) return close();
            const a = e.target.closest('.rl-nav a');
            if (a) {
                e.preventDefault();
                sheet.querySelector(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
        document.body.appendChild(sheet);
        document.documentElement.style.overflow = 'hidden';
        requestAnimationFrame(() => sheet && sheet.classList.add('rl-on'));
    }
    function close() {
        if (!sheet) return;
        const s = sheet;
        sheet = null;
        document.documentElement.style.overflow = '';
        s.classList.remove('rl-on');
        setTimeout(() => s.remove(), 180);
    }
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

    // «📖 Правила и ход игры» is the first item of the «⋯» menu (the header has no room on a phone).
    // The app re-renders the menu, so the button is re-added whenever the menu is open without it.
    let btn = null;
    function mount() {
        const menu = [...document.querySelectorAll('.sheet')]
            .find((el) => [...el.querySelectorAll('h4')].some((h) => h.textContent.trim() === 'Раунд'));
        if (!menu) return;
        const handle = menu.firstElementChild;
        if (btn && btn.isConnected && btn.parentNode === menu && btn.previousElementSibling === handle) return;
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn rl-btn';
            btn.textContent = '📖 Правила и ход игры';
            btn.addEventListener('click', open);
        }
        menu.insertBefore(btn, handle ? handle.nextSibling : menu.firstChild);
    }
    function start() {
        mount();
        new MutationObserver(mount).observe(document.body, { childList: true, subtree: true });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
