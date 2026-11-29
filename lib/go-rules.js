// (Chép từ repo laobinh-go: public/js/shared/go-rules.js — giữ giống hệt để luật cờ trùng với web.)
// =============================================================================
// LUẬT CỜ VÂY — dùng chung cho Trình duyệt, Server (Cloudflare) và Trạm Bot.
// Bàn cờ lưu trong Int8Array: 0 = trống, 1 = Đen, -1 = Trắng.
// Chỉ số ô: i = y * size + x   (x: cột từ trái, y: hàng từ trên xuống)
// =============================================================================

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = -1;

const NEIGHBOR_CACHE = new Map();

/** Bảng láng giềng tính sẵn cho mỗi kích thước bàn (nhanh hơn tính lại mỗi lần). */
export function neighborsTable(size) {
    let t = NEIGHBOR_CACHE.get(size);
    if (t) return t;
    t = new Array(size * size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const n = [];
            if (x > 0) n.push(y * size + x - 1);
            if (x < size - 1) n.push(y * size + x + 1);
            if (y > 0) n.push((y - 1) * size + x);
            if (y < size - 1) n.push((y + 1) * size + x);
            t[y * size + x] = n;
        }
    }
    NEIGHBOR_CACHE.set(size, t);
    return t;
}

export class Board {
    constructor(size = 19, cells = null) {
        this.size = size;
        this.cells = cells ? cells : new Int8Array(size * size);
        this.ko = -1;        // ô bị cấm vì cướp (ko), -1 nếu không có
        this.capBlack = 0;   // số tù binh Đen đã bắt
        this.capWhite = 0;   // số tù binh Trắng đã bắt
    }

    clone() {
        const b = new Board(this.size, new Int8Array(this.cells));
        b.ko = this.ko;
        b.capBlack = this.capBlack;
        b.capWhite = this.capWhite;
        return b;
    }

    idx(x, y) { return y * this.size + x; }
    inside(x, y) { return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.size && y < this.size; }
    get(x, y) { return this.cells[y * this.size + x]; }

    /** Trả về { stones: number[], libs: number } của đám quân chứa ô i. */
    group(i) {
        const color = this.cells[i];
        const nb = neighborsTable(this.size);
        const stones = [i];
        const seen = new Uint8Array(this.cells.length);
        const libSeen = new Uint8Array(this.cells.length);
        seen[i] = 1;
        let libs = 0;
        for (let k = 0; k < stones.length; k++) {
            const list = nb[stones[k]];
            for (let j = 0; j < list.length; j++) {
                const n = list[j];
                const c = this.cells[n];
                if (c === EMPTY) {
                    if (!libSeen[n]) { libSeen[n] = 1; libs++; }
                } else if (c === color && !seen[n]) {
                    seen[n] = 1;
                    stones.push(n);
                }
            }
        }
        return { stones, libs };
    }

    /**
     * Đặt quân theo luật (bắt quân, cấm tự sát, cấm cướp đơn).
     * Thay đổi chính bàn cờ này. Trả về { ok, captured, reason }.
     */
    play(x, y, color) {
        if (!this.inside(x, y)) return { ok: false, reason: 'outside' };
        if (color !== BLACK && color !== WHITE) return { ok: false, reason: 'color' };
        const i = y * this.size + x;
        if (this.cells[i] !== EMPTY) return { ok: false, reason: 'occupied' };
        if (i === this.ko) return { ok: false, reason: 'ko' };

        const nb = neighborsTable(this.size)[i];
        this.cells[i] = color;
        const captured = [];
        for (let j = 0; j < nb.length; j++) {
            const n = nb[j];
            if (this.cells[n] === -color) {
                const g = this.group(n);
                if (g.libs === 0) {
                    for (const s of g.stones) { this.cells[s] = EMPTY; captured.push(s); }
                }
            }
        }
        const own = this.group(i);
        if (own.libs === 0) {
            // Tự sát: hoàn tác
            this.cells[i] = EMPTY;
            return { ok: false, reason: 'suicide' };
        }
        // Cướp đơn: bắt đúng 1 quân, quân vừa đặt đứng một mình và còn đúng 1 khí
        this.ko = (captured.length === 1 && own.stones.length === 1 && own.libs === 1) ? captured[0] : -1;
        if (color === BLACK) this.capBlack += captured.length; else this.capWhite += captured.length;
        return { ok: true, captured };
    }

    /** Bỏ lượt: chỉ xoá trạng thái cướp. */
    pass() { this.ko = -1; }

    /** Kiểm tra nước đi hợp lệ mà không thay đổi bàn. */
    isLegal(x, y, color) {
        if (!this.inside(x, y)) return false;
        const i = y * this.size + x;
        if (this.cells[i] !== EMPTY || i === this.ko) return false;
        return this.clone().play(x, y, color).ok;
    }

    /** Bày quân trực tiếp (không bắt quân) — dùng cho AB/AW/AE trong SGF. */
    setStone(i, color) {
        this.cells[i] = color;
        this.ko = -1;
    }
}

// --- Vị trí quân chấp chuẩn ---------------------------------------------------
export function handicapPoints(size, count) {
    if (count < 2) return [];
    const e = size >= 13 ? 3 : 2;          // dòng sao góc
    const m = (size - 1) / 2;              // điểm giữa
    const f = size - 1 - e;
    const pts = {
        TR: [f, e], BL: [e, f], BR: [f, f], TL: [e, e],
        C: [m, m], L: [e, m], R: [f, m], T: [m, e], B: [m, f]
    };
    const order = {
        2: ['BL', 'TR'], 3: ['BL', 'TR', 'BR'], 4: ['BL', 'TR', 'BR', 'TL'],
        5: ['BL', 'TR', 'BR', 'TL', 'C'], 6: ['BL', 'TR', 'BR', 'TL', 'L', 'R'],
        7: ['BL', 'TR', 'BR', 'TL', 'L', 'R', 'C'], 8: ['BL', 'TR', 'BR', 'TL', 'L', 'R', 'T', 'B'],
        9: ['BL', 'TR', 'BR', 'TL', 'L', 'R', 'T', 'B', 'C']
    };
    const list = order[Math.min(9, count)] || [];
    if (size % 2 === 0) return list.filter(k => !['C', 'L', 'R', 'T', 'B'].includes(k)).map(k => ({ x: pts[k][0], y: pts[k][1] }));
    return list.map(k => ({ x: pts[k][0], y: pts[k][1] }));
}

export function starPoints(size) {
    if (size === 19) return [3, 9, 15].flatMap(a => [3, 9, 15].map(b => [a, b]));
    if (size === 13) return [[3, 3], [3, 9], [9, 3], [9, 9], [6, 6]];
    if (size === 9) return [[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]];
    return [];
}

// --- Toạ độ hiển thị (A..T bỏ chữ I) --------------------------------------------
const COLS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';
export function colLabel(x) { return COLS[x] || '?'; }
export function pointLabel(x, y, size) { return colLabel(x) + (size - y); }
