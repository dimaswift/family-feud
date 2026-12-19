// Opaque, mipmapped screen artwork. Reflections and the reveal light are
// applied by the glass material, so they can move without uploading textures.
export const CANVAS = {
    card: [1040, 248],
    question: [3072, 336],
    bank: [512, 270],
    info: [1024, 190],
    finalTile: [1040, 205],
    score: [768, 570]
};

const GOLD = '#ffdb78';
const WHITE = '#faffff';
const INK = '#051639';
const font = (size, weight = 800) => weight + ' ' + size + 'px Montserrat, Arial, sans-serif';

function gradient(ctx, x, y, colors) {
    const g = ctx.createLinearGradient(0, 0, x, y);
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
    return g;
}

function panel(ctx, w, h, colors = ['#103677', '#061d49', '#030f2d', '#092461']) {
    ctx.fillStyle = gradient(ctx, 0, h, colors);
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = gradient(ctx, w, 0, ['#02091f80', '#07328900', '#02091f80']);
    ctx.fillRect(0, 0, w, h);
}

function rule(ctx, w, y, color, thickness = 4) {
    ctx.fillStyle = gradient(ctx, w, 0, [color + '00', color, color, color + '00']);
    ctx.fillRect(0, y - thickness / 2, w, thickness);
}

function lettering(ctx, text, x, y, width, size, color = WHITE, weight = 800, align = 'center') {
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.font = font(size, weight);
    const m = ctx.measureText(text);
    ctx.fillText(text, x, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2, width);
}

// Keep alternatives together. Prefer a single line, then balance two short
// lines. Long unbroken names are width-constrained even at the minimum size.
function textBlock(ctx, text, x, y, w, h, maxSize, maxLines, align = 'center') {
    const words = text.trim().replace(/\s+\//g, '\u00a0/').split(/ +/);
    const minSize = Math.floor(maxSize * 0.39);
    let size = maxSize;
    for (; ; size -= 2) {
        ctx.font = font(size);
        const lines = [];
        let line = '';
        for (const word of words) {
            const next = line ? line + ' ' + word : word;
            if (line && ctx.measureText(next).width > w && lines.length < maxLines - 1) {
                lines.push(line);
                line = word;
            } else line = next;
        }
        lines.push(line);
        const spacing = size * 1.10;
        if (size > minSize && (spacing * lines.length > h ||
            lines.some(l => ctx.measureText(l).width > w * 1.05))) continue;
        if (lines.length === 2) {
            // Moving a word down can avoid an orphan on the last line.
            const first = lines[0].split(' ');
            while (first.length > 1) {
                const next = first.at(-1) + ' ' + lines[1];
                if (ctx.measureText(next).width >= ctx.measureText(lines[0]).width) break;
                first.pop();
                lines[0] = first.join(' ');
                lines[1] = next;
            }
        }
        lines.forEach((l, i) => lettering(ctx, l.replace(/\u00a0/g, ' '), x,
            y + (i - (lines.length - 1) / 2) * spacing, w, size, WHITE, 800, align));
        break;
    }
}

export function paintCardFront(ctx, w, h, { number }) {
    ctx.save();
    panel(ctx, w, h, ['#469dff', '#195bc9', '#0b3c9c', '#092b80', '#1562cc']);
    const x = w / 2, y = h / 2, radius = h * 0.386;
    rule(ctx, w, y, '#77cdfa', 5);
    const halo = ctx.createRadialGradient(x, y, radius, x, y, w * 0.41);
    halo.addColorStop(0, '#379bff');
    halo.addColorStop(1, '#126af900');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = gradient(ctx, 0, h, ['#123682', '#030f33', '#102f79']);
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = gradient(ctx, 0, h, [WHITE, '#89d2ff', '#3970c9', WHITE]);
    ctx.stroke();
    lettering(ctx, String(number), x, y, radius * 1.44, h * 0.615);
    ctx.restore();
}

export function paintBlank(ctx, w, h) {
    panel(ctx, w, h, ['#0b2454', '#081939', '#040d24']);
}

export function paintCardBack(ctx, w, h, { text, points, missed, showPoints = true }) {
    ctx.save();
    panel(ctx, w, h, ['#114890', '#073574', '#052668', '#083678']);
    const left = w - 225;
    if (showPoints) {
        const plate = missed ? ['#eef8ff', '#a8bbce', '#7c90af', '#d2e0f6']
            : ['#fff0ab', '#ffdb70', '#f7ac32', '#ffd773'];
        ctx.fillStyle = gradient(ctx, 0, h, plate);
        ctx.fillRect(left, 0, w - left, h);
        lettering(ctx, String(points ?? 0), (w + left) / 2, h / 2,
            w - left - 26, Math.min(points >= 100 ? 116 : 148, h * 0.66), INK, 850);
    } else {
        ctx.fillStyle = '#020b2966';
        ctx.fillRect(left, 0, w - left, h);
        lettering(ctx, '·', (w + left) / 2, h / 2, 100, 145, GOLD);
    }
    ctx.fillStyle = showPoints ? '#fff7c0' : '#5284ca';
    ctx.fillRect(left - 4, 0, 4, h);
    textBlock(ctx, String(text || '').toUpperCase(), 38, h / 2, left - 68, h - 23, 120, 2, 'left');
    ctx.restore();
}

export function paintFinalBlank(ctx, w, h, { slot }) {
    paintCardFront(ctx, w, h, { number: slot });
}

export function paintFinalTile(ctx, w, h, { text, points, showPoints, miss }) {
    paintCardBack(ctx, w, h, { text: miss ? '—' : text, points, showPoints, missed: miss || !points });
}

export function paintQuestion(ctx, w, h, { text }) {
    ctx.save();
    panel(ctx, w, h);
    textBlock(ctx, String(text || '').replace(/\s+/g, ' '), w / 2, h / 2, w - 120, h - 44, 164, 3);
    ctx.restore();
}

export function paintBanner(ctx, w, h, { title, name, sub, color }) {
    ctx.save();
    panel(ctx, w, h);
    if (color) {
        ctx.fillStyle = gradient(ctx, w, 0, [color, '#05163900', '#05163900', color]);
        ctx.globalAlpha = 0.58;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
    }
    lettering(ctx, [title, name].join(' ').trim().toUpperCase(), w / 2, h * 0.36, w - 180, 151);
    lettering(ctx, sub, w / 2, h * 0.79, w - 180, 84, GOLD);
    ctx.restore();
}

export function paintBank(ctx, w, h, { label, value, target }) {
    ctx.save();
    panel(ctx, w, h);
    ctx.letterSpacing = '5px';
    lettering(ctx, label || 'БАНК', w / 2, 45, w - 52, 48, GOLD);
    ctx.letterSpacing = '0px';
    if (target) {
        lettering(ctx, String(value), w * 0.32, 152, w * 0.53, 134, WHITE, 850);
        lettering(ctx, '/ ' + target, w * 0.772, 167, w * 0.34, 78, '#b8d5ff');
        ctx.fillStyle = '#284882';
        ctx.fillRect(30, h - 39, w - 60, 12);
        ctx.fillStyle = GOLD;
        ctx.fillRect(30, h - 39, (w - 60) * Math.min(1, value / target), 12);
    } else {
        lettering(ctx, String(value), w / 2, 164, w - 48, 182, WHITE, 850);
    }
    ctx.restore();
}

export function paintInfo(ctx, w, h, { label, value, bg, valueColor = WHITE, progress }) {
    ctx.save();
    panel(ctx, w, h);
    if (bg) {
        ctx.fillStyle = gradient(ctx, 0, h, [bg, '#030c2488']);
        ctx.fillRect(0, 0, w, h);
    }
    const y = progress == null ? h / 2 : h / 2 - 9;
    const caption = String(label || '').toUpperCase();
    const number = String(value ?? '');
    if (caption && number) {
        lettering(ctx, caption, 39, y, w * 0.56, 83, bg ? WHITE : GOLD, 800, 'left');
        lettering(ctx, number, w - 39, y, w * 0.34, number.length > 4 ? 88 : 128, valueColor, 850, 'right');
    } else {
        lettering(ctx, caption || number, w / 2, y, w - 80, 105, valueColor);
    }
    if (progress != null) {
        ctx.fillStyle = '#ffffff38';
        ctx.fillRect(0, h - 18, w, 18);
        ctx.fillStyle = valueColor === WHITE ? GOLD : valueColor;
        ctx.fillRect(0, h - 18, w * Math.max(0, Math.min(1, progress)), 18);
    }
    ctx.restore();
}

export function paintScore(ctx, w, h, { name, score, color, active, status }) {
    ctx.save();
    panel(ctx, w, h);
    const header = 148;
    ctx.fillStyle = color;
    ctx.globalAlpha = active ? 1 : 0.72;
    ctx.fillRect(0, 0, w, header);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient(ctx, 0, header, ['#01163d08', '#01082055']);
    ctx.fillRect(0, 0, w, header);
    rule(ctx, w, header, active ? GOLD : '#9ad9ff', active ? 9 : 5);
    textBlock(ctx, String(name || '').toUpperCase(), w / 2, header / 2, w - 52, header - 12, 81, 2);
    lettering(ctx, String(score ?? 0), w / 2, status ? 310 : 332, w - 74, 278, WHITE, 850);
    if (status) {
        rule(ctx, w, 456, '#5e8bc5');
        ctx.letterSpacing = '3px';
        lettering(ctx, status, w / 2, 509, w - 50, 64, active ? GOLD : '#bddbff');
    }
    ctx.restore();
}
