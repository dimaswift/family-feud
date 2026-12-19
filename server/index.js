const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const { exec } = require('child_process');
const { getLocalIps } = require('./ipUtils');
const questionStore = require('./questionStore');
const FeudGame = require('./FeudGame');
const Buzzers = require('./buzzers');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// The built client (cd client && npm run build)
const clientBuildPath = path.join(__dirname, '../client/dist');
// index: false: every page goes through sendPage() below, which adds the host rules
app.use(express.static(clientBuildPath, { redirect: false, index: false }));   // /sounds is a page, not the folder
// Rules for the host menu
app.use('/buzzers', express.static(path.join(__dirname, 'overlay')));

// Sounds: the library shipped with the game (client/dist/sounds/lib, catalog.json) plus
// the host's own files from the "sounds" folder next to the exe. A file whose name starts
// with a slot name (ding.mp3, music-theme-anthem.mp3) becomes one more choice for that slot.
const USER_SOUNDS = path.join(__dirname, '..', 'sounds');
app.use('/user-sounds', express.static(USER_SOUNDS));

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: '*', // phones on the local network + the Vite dev server
        methods: ['GET', 'POST']
    }
});

const game = new FeudGame(io);
// The two big buttons, through the tap-race app on the Fractonica hub (BUZZERS=off to leave them out)
const buzzers = new Buzzers(game);

function readSoundCatalog() {
    for (const dir of [path.join(clientBuildPath, 'sounds', 'lib'), path.join(__dirname, '../client/public/sounds/lib')]) {
        try {
            const cat = JSON.parse(fs.readFileSync(path.join(dir, 'catalog.json'), 'utf8'));
            for (const slot of Object.values(cat.slots || {})) {
                for (const c of slot.candidates) c.url = '/sounds/lib/' + c.file;
            }
            return cat;
        } catch (e) { /* try the next place */ }
    }
    return { slots: {} };
}

app.get('/api/sounds', (req, res) => {
    const cat = readSoundCatalog();
    const slots = Object.keys(cat.slots || {}).sort((a, b) => b.length - a.length);
    let files = [];
    try { files = fs.readdirSync(USER_SOUNDS); } catch (e) { /* no folder: no own sounds */ }
    for (const name of files) {
        if (!/\.(mp3|ogg|wav|m4a|webm|flac)$/i.test(name)) continue;
        const base = name.toLowerCase();
        const slot = slots.find(k => base === k || base.startsWith(k + '.') || base.startsWith(k + '-') || base.startsWith(k + '_') || base.startsWith(k + ' '));
        if (!slot) continue;
        cat.slots[slot].candidates.push({ id: 'user:' + name, title: 'Свой файл: ' + name, url: '/user-sounds/' + encodeURIComponent(name), user: true });
    }
    res.json(cat);
});

// ---- Question editor: packs of questions ----------------------------------
app.get('/api/feud/questions', (req, res) => {
    res.json({ version: 2, packs: game.packs });
});

app.put('/api/feud/questions', (req, res) => {
    const { packs, error } = questionStore.sanitizePacks(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    try {
        questionStore.save(packs);
    } catch (e) {
        return res.status(500).json({ success: false, message: 'Не удалось сохранить файл: ' + e.message });
    }
    // the running game picks the new questions up immediately
    game.replaceQuestions(packs);
    res.json({ success: true, packs: packs.length, count: packs.reduce((n, p) => n + p.questions.length, 0) });
});

// ---- Sockets: the board screen and the host's phone remote ---------------
const allIps = getLocalIps();
const PRIMARY_IP = allIps.length > 0 ? allIps[0].address : 'localhost';

// Live, one-shot commands have no place in game state, history or a reconnect.
// The audience and the musicians can play together, one clip per channel.
const padChannels = new Map([
    ['applause', 'audience'], ['laugh', 'audience'], ['cheer', 'audience'],
    ['rimshot', 'band'], ['drumroll', 'band'], ['trombone', 'band']
]);

io.on('connection', (socket) => {
    socket.on('feud_board', active => active ? socket.join('boards') : socket.leave('boards'));
    socket.on('feud_pad', slot => {
        const channel = padChannels.get(slot);
        if (!channel && slot !== 'stop') return;
        // Only a board knows the decoded length (including the host's own files).
        io.to('boards').timeout(1500).emit('feud_pad', { slot, channel }, (err, replies) => {
            const played = replies.find(r => Number.isFinite(r?.seconds));
            if (played) {
                io.emit('feud_pad_played', { slot, channel, seconds: played.seconds });
            } else {
                const message = err ? 'Табло не отвечает' : 'Откройте табло игры на компьютере';
                socket.emit('feud_pad_error', replies[0]?.error || message);
            }
        });
    });

    // The board needs the LAN address to build the QR code for the remote;
    // the other addresses let the host pick another adapter if this one is wrong
    const sendInfo = () => socket.emit('system_info', { ip: PRIMARY_IP, allIps, port: server.address()?.port || 3030 });
    sendInfo();
    socket.on('request_system_info', sendInfo); // the client may subscribe after the first emit

    socket.on('request_state', () => game.sendStateTo(socket));
    socket.on('feud_action', (data) => {
        if (data && data.type) game.handleInput(socket, data);
    });

    game.sendStateTo(socket);
});

// Client-side routing: every other URL gets the React app
// The page of the built client, with the host rules added (re-read when the build changes)
const OVERLAY_TAGS = '<script src="/buzzers/rules.js" defer></script>';
let pageCache = { mtimeMs: 0, html: '' };
function sendPage(res) {
    const file = path.join(clientBuildPath, 'index.html');
    fs.stat(file, (err, st) => {
        if (err) return res.status(404).send("Client build not found. Please run 'npm run build' in the client directory.");
        if (st.mtimeMs !== pageCache.mtimeMs) {
            const html = fs.readFileSync(file, 'utf8');
            pageCache = { mtimeMs: st.mtimeMs, html: html.includes('</body>') ? html.replace('</body>', OVERLAY_TAGS + '</body>') : html + OVERLAY_TAGS };
        }
        res.set('Cache-Control', 'no-cache').type('html').send(pageCache.html);
    });
}

app.get(/.*/, (req, res) => sendPage(res));

function startServer(preferredPort) {
    return new Promise((resolve, reject) => {
        let port = preferredPort || parseInt(process.env.PORT, 10) || 3030;

        function tryBind(p) {
            if (p > 3100) {
                return reject(new Error('No available ports between ' + port + ' and 3100'));
            }

            const errorHandler = (err) => {
                if (err.code === 'EADDRINUSE') {
                    console.log(`[PORT] Порт ${p} занят, пробуем ${p + 1}...`);
                    server.removeListener('listening', listeningHandler);
                    tryBind(p + 1);
                } else {
                    reject(err);
                }
            };

            const listeningHandler = () => {
                server.removeListener('error', errorHandler);
                // the launcher (Launcher.cs) reads these to find the port and to clean up
                try {
                    fs.writeFileSync(path.join(__dirname, '..', '.port'), String(p));
                    fs.writeFileSync(path.join(__dirname, '..', '.pid'), String(process.pid));
                } catch (e) {}

                console.log(`
  ################################################
  #                                              #
  #   100 к Одному — сервер игры                 #
  #                                              #
  #   Board:  http://localhost:${p}              #
  #   Remote: http://<ip>:${p}/control           #
  #   Possible Network IPs:                      #
  ${allIps.map(ip => `#   -> http://${ip.address}:${p}  (${ip.name}${ip.virtual ? ', virtual' : ''})`).join('\n  ')}
  #                                              #
  ################################################
  `);

                if (process.env.AUTO_OPEN !== 'false') {
                    exec(`start http://localhost:${p}`);
                }

                buzzers.start().catch(e => console.log('[buzzers] Could not start: ' + e.message));
                resolve({ server, io, port: p, allIps, PRIMARY_IP });
            };

            server.once('error', errorHandler);
            server.once('listening', listeningHandler);
            server.listen(p, '0.0.0.0');
        }

        tryBind(port);
    });
}

if (require.main === module) {
    startServer();
}

module.exports = { startServer, server, io, app };
