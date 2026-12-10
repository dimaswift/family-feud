const fs = require('fs');
const path = require('path');

// Question packs live in server/data/feud_questions.json:
//   { "version": 2, "packs": [ { "id", "name", "questions": [ { "id", "text", "answers": [ { "text", "points" } ] } ] } ] }
// The old format (a bare array of questions) is still read and becomes one pack.
const FILE = path.join(__dirname, 'data', 'feud_questions.json');
const MAX_ANSWERS = 8;

const FALLBACK_PACK = {
    id: 'main',
    name: 'Основной набор',
    questions: [{
        id: 'fallback-1',
        text: 'Что чаще всего забывают дома?',
        answers: [
            { text: 'Ключи', points: 35 },
            { text: 'Телефон', points: 28 },
            { text: 'Кошелек', points: 16 },
            { text: 'Зонт', points: 9 },
            { text: 'Наушники', points: 7 },
            { text: 'Документы', points: 5 }
        ]
    }]
};

const makeId = (prefix, i) => `${prefix}-${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`;

// Normalises what the editor (or an imported file) sends; returns { packs } or { error }
function sanitizePacks(input) {
    let packs = input;
    if (Array.isArray(input)) packs = [{ id: 'main', name: 'Основной набор', questions: input }];
    else if (input && Array.isArray(input.packs)) packs = input.packs;
    if (!Array.isArray(packs) || packs.length === 0) return { error: 'Нужен хотя бы один набор вопросов' };

    const out = [];
    const packIds = new Set();
    for (let p = 0; p < packs.length; p++) {
        const pack = packs[p] || {};
        const name = String(pack.name || '').trim() || `Набор ${p + 1}`;
        let id = String(pack.id || '').trim() || makeId('pack', p);
        if (packIds.has(id)) id = makeId('pack', p);
        packIds.add(id);

        const questions = [];
        const qIds = new Set();
        const list = Array.isArray(pack.questions) ? pack.questions : [];
        for (let i = 0; i < list.length; i++) {
            const q = list[i] || {};
            const text = String(q.text || '').trim();
            if (!text) return { error: `«${name}», вопрос ${i + 1}: пустой текст` };
            const answers = (Array.isArray(q.answers) ? q.answers : [])
                .map(a => ({ text: String(a?.text || '').trim(), points: Math.max(0, Math.round(Number(a?.points) || 0)) }))
                .filter(a => a.text);
            if (answers.length === 0) return { error: `«${name}», вопрос ${i + 1}: нет ни одного ответа` };
            if (answers.length > MAX_ANSWERS) return { error: `«${name}», вопрос ${i + 1}: больше ${MAX_ANSWERS} ответов` };
            let qid = String(q.id || '').trim() || makeId('q', i);
            if (qIds.has(qid)) qid = makeId('q', i);
            qIds.add(qid);
            questions.push({ id: qid, text, answers });
        }
        if (questions.length === 0) return { error: `В наборе «${name}» нет вопросов` };
        out.push({ id, name, questions });
    }
    return { packs: out };
}

function load() {
    try {
        const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        const { packs, error } = sanitizePacks(raw);
        if (!error) return packs;
        console.error('[questions] ' + error);
    } catch (e) {
        if (e.code !== 'ENOENT') console.error('[questions] Failed to read ' + FILE + ': ' + e.message);
    }
    return [JSON.parse(JSON.stringify(FALLBACK_PACK))];
}

function save(packs) {
    fs.writeFileSync(FILE, JSON.stringify({ version: 2, packs }, null, 2));
}

module.exports = { load, save, sanitizePacks, MAX_ANSWERS };
