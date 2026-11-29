// =============================================================================
// BỘ GIẢI BÀI TẬP — dùng KataGo (đã đặt khung tsumego) để dựng CÂY ĐÁP ÁN cho một bài:
//   • mọi nước đầu mà máy xác nhận là đúng (không chỉ đáp án trong sách),
//   • mỗi nước đúng: máy chống cự bằng 1–2 cách mạnh nhất, học viên phải đáp tiếp
//     cho tới khi bài ngã ngũ (tối đa MAX_DEPTH nước của học viên),
//   • các nước sai hay gặp: kèm nước bẻ của máy để học viên thấy vì sao sai,
//   • độ khó: mạng người (Human SL) ở nhiều trình — trình nào bắt đầu tìm ra nước đúng.
// Hàm analyze/humanAnalyze được truyền vào (KataGo thật hoặc giả lập khi kiểm thử).
// Toạ độ: ô i = y*19 + x; cây xuất ra dùng toạ độ SGF 2 chữ ('dp').
// =============================================================================
import { tsumegoFrame } from './frame.js';
import { Board } from '../lib/go-rules.js';

const N = 19;
const COLS = 'ABCDEFGHJKLMNOPQRST';
export const gtp = (i) => i < 0 ? 'pass' : COLS[i % N] + (N - Math.floor(i / N));
export const fromGtp = (s) => {
    if (!s || /^pass$/i.test(s)) return -1;
    const x = COLS.indexOf(s[0].toUpperCase()), y = N - parseInt(s.slice(1), 10);
    return x >= 0 && y >= 0 && y < N ? y * N + x : -1;
};
export const sgfToI = (s) => (s.charCodeAt(1) - 97) * N + (s.charCodeAt(0) - 97);
export const iToSgf = (i) => String.fromCharCode(97 + (i % N), 97 + Math.floor(i / N));
const points = (s) => { const o = []; for (let k = 0; k + 1 < s.length; k += 2) o.push(sgfToI(s.slice(k, k + 2))); return o; };

export const SOLVER_VERSION = 3;
export const DEFAULTS = {
    rootVisits: 3000, nodeVisits: 800, checkVisits: 500,
    maxDepth: 6,            // số nước tối đa của học viên trong một đường
    maxQueries: 80,         // giới hạn số lần hỏi KataGo cho một bài
    winOk: 0.6,             // sau nước của học viên, tỉ lệ thắng ≥ ngần này = nước đúng
    winSolved: 0.93,        // máy chống cự cách nào cũng không xuống dưới ngần này = bài đã ngã ngũ
    rootMustWin: 0.7        // nước tốt nhất phải thắng chắc, không thì bài không hợp với máy -> giữ đáp án sách
};

const PROFILES = [['rank_20k', 1000], ['rank_15k', 1500], ['rank_10k', 2000], ['rank_6k', 2400], ['rank_3k', 2700],
    ['rank_1d', 3000], ['rank_3d', 3200], ['rank_6d', 3500], ['rank_9d', 3800]];

/** Các nước đầu đúng theo sách (nút con của gốc dẫn tới một kết thúc đúng). */
const leadsCorrect = (n) => n.r === 1 || (n.r !== 0 && (!n.n || !n.n.length || n.n.some(leadsCorrect)));
function bookFirstMoves(t) { return t.filter(leadsCorrect).map(n => sgfToI(n.m)); }
function bookLineLength(t) {
    let best = 99;
    const dfs = (nodes, depth) => { for (const n of nodes) { if (n.r === 1) best = Math.min(best, depth); else if (n.r !== 0 && n.n) for (const k of n.n) { if (k.r === 1) best = Math.min(best, depth); else if (k.n) dfs(k.n, depth + 1); } } };
    dfs(t, 1);
    return best === 99 ? 1 : best;
}

/**
 * Giải một bài. problem: { pid, b, w, pl, t, r, mode: 'tree'|'diff' }
 * Trả về { pid, status: 'ok'|'fallback'|'book'|'skip', tree?, human, rating, nodes, why? }
 */
export async function solveProblem(problem, { analyze, humanAnalyze, opts = {} }) {
    const O = { ...DEFAULTS, ...opts };
    const pl = problem.pl, B = points(problem.b), W = points(problem.w);
    const book = bookFirstMoves(problem.t || []);
    const frame = tsumegoFrame({ black: B, white: W });
    const out = { pid: problem.pid, status: 'skip', human: null, rating: null, nodes: 0 };

    // ---------------------------------------------------------------- cây đáp án
    let tree = null, firstMoves = book, lineLen = bookLineLength(problem.t || []);
    if (problem.mode === 'tree' && frame && analyze) {
        try {
            const r = await buildTree({ pl, B, W, frame, book, analyze, O });
            out.nodes = r.queries;
            if (r.tree) { tree = r.tree; firstMoves = r.firstMoves; lineLen = r.lineLen; out.status = 'ok'; }
            else { out.status = 'fallback'; out.why = r.why; }
        } catch (e) { out.status = 'fallback'; out.why = 'error'; }
    } else out.status = problem.mode === 'tree' ? 'fallback' : 'book';
    if (tree) out.tree = tree;

    // ---------------------------------------------------------------- độ khó (mạng người)
    if (humanAnalyze && firstMoves.length) {
        try {
            const hd = await humanDifficulty({ pl, B, W, frame, firstMoves, humanAnalyze });
            if (hd) {
                out.masses = hd.masses.map(v => Math.round(v * 1000) / 1000);
                out.line = lineLen;
                out.human = Math.round(hd.rating + Math.min(240, 60 * Math.max(0, lineLen - 1)));
                // KHÔNG gửi độ khó cuối: máy chủ tự tính lại một lần cho cả kho từ số liệu thô (masses, line)
                // bằng cách khớp thứ tự dễ/khó của mạng người lên thang độ khó theo sách (tránh lệch có hệ thống).
            }
        } catch { /* bỏ qua: giữ độ khó cũ */ }
    }
    return out;
}

// =============================================================================
async function buildTree({ pl, B, W, frame, book, analyze, O }) {
    const initialStones = [
        ...B.map(i => ['B', gtp(i)]), ...W.map(i => ['W', gtp(i)]),
        ...frame.black.map(i => ['B', gtp(i)]), ...frame.white.map(i => ['W', gtp(i)])
    ];
    // Vùng ĐƯỢC ĐI: quanh các quân đề (và đáp án sách) thêm 1 đường, sát mép thì kéo ra mép.
    // Hẹp hơn vùng khung => máy không chạy ra chỗ trống xa quân cờ (chỉ có ý nghĩa với khung, không phải với bài).
    const zone = localZone([...B, ...W, ...book], frame.region);
    const allowed = [...zone.map(gtp), 'pass'];
    const inRegion = new Set(zone);
    let queries = 0;
    const cache = new Map();
    const toP = (w) => pl === 1 ? w : 1 - w;          // tỉ lệ thắng theo góc nhìn học viên

    async function ask(moves, visits) {
        const key = moves.map(([c, i]) => c + ':' + i).join(',') + '/' + visits;
        if (cache.has(key)) return cache.get(key);
        if (++queries > O.maxQueries) throw new Error('quá giới hạn truy vấn');
        const res = await analyze({
            initialStones, initialPlayer: pl === 1 ? 'B' : 'W', rules: 'chinese', komi: frame.komi,
            boardXSize: N, boardYSize: N, maxVisits: visits,
            moves: moves.map(([c, i]) => [c === 1 ? 'B' : 'W', gtp(i)]),
            allowMoves: [{ player: 'B', moves: allowed, untilDepth: 60 }, { player: 'W', moves: allowed, untilDepth: 60 }]
        });
        const infos = (res.moveInfos || []).map(m => ({ i: fromGtp(m.move), pass: /^pass$/i.test(m.move), visits: m.visits || 0, wp: toP(m.winrate), prior: m.prior || 0, pv: (m.pv || []).map(fromGtp) }));
        const r = { infos, total: (res.rootInfo && res.rootInfo.visits) || infos.reduce((s, m) => s + m.visits, 0), wp: res.rootInfo ? toP(res.rootInfo.winrate) : 0.5 };
        cache.set(key, r);
        return r;
    }
    const tryAsk = async (moves, visits) => { try { return await ask(moves, visits); } catch { return null; } };

    // bàn kiểm tra: đường đi phải ăn quân giống hệt khi KHÔNG có khung (bàn học viên thấy)
    const plain = new Board(N), framed = new Board(N);
    for (const i of B) { plain.setStone(i, 1); framed.setStone(i, 1); }
    for (const i of W) { plain.setStone(i, -1); framed.setStone(i, -1); }
    for (const i of frame.black) framed.setStone(i, 1);
    for (const i of frame.white) framed.setStone(i, -1);
    function consistent(moves) {
        const a = plain.clone(), b = framed.clone();
        for (const [c, i] of moves) {
            if (i < 0) continue;
            const x = i % N, y = Math.floor(i / N);
            const ra = a.play(x, y, c), rb = b.play(x, y, c);
            if (!ra.ok || !rb.ok) return false;
        }
        for (const i of frame.region) if (a.cells[i] !== b.cells[i]) return false;
        return true;
    }
    const legalPlain = (moves, i, c) => {
        const a = plain.clone();
        for (const [cc, ii] of moves) if (ii >= 0) a.play(ii % N, Math.floor(ii / N), cc);
        return a.isLegal(i % N, Math.floor(i / N), c);
    };

    // ------------------------------------------------------------ 1. gốc
    const root = await ask([], O.rootVisits);
    const cand = root.infos.filter(m => !m.pass && inRegion.has(m.i));
    const minV = Math.max(10, 0.015 * root.total);
    const best = Math.max(0, ...cand.filter(m => m.visits >= minV).map(m => m.wp));
    if (best < O.rootMustWin) return { why: 'notwin', queries };

    // ------------------------------------------------------------ 2. bài có "nhạy" không: nếu bỏ lượt vẫn thắng thì khung không bắt được bài
    const passed = await ask([[pl, -1]], O.checkVisits);
    if (passed.wp > 0.45) return { why: 'insensitive', queries };

    // ------------------------------------------------------------ 3. các nước đầu đúng
    const good = (wp) => wp >= O.winOk && wp >= best - 0.3;
    const correct = new Map();
    for (const m of cand) if (m.visits >= minV && good(m.wp)) correct.set(m.i, m);
    // kiểm tra kỹ: đáp án sách + các nước "trông hợp lý" (policy cao) nhưng ít lượt tìm
    const toCheck = [...new Set([...book, ...cand.filter(m => m.visits < minV && m.prior >= 0.03).sort((a, b) => b.prior - a.prior).slice(0, 3).map(m => m.i)])]
        .filter(i => !correct.has(i) && inRegion.has(i));
    for (const i of toCheck) {
        const r = await tryAsk([[pl, i]], O.checkVisits);
        if (r && good(r.wp)) correct.set(i, { i, wp: r.wp, visits: r.total, prior: 0, pv: [i, ...(r.infos[0] ? r.infos[0].pv : [])] });
    }
    if (book.length && !book.some(i => correct.has(i))) return { why: 'disagree', queries };
    const firsts = [...correct.values()].filter(m => legalPlain([], m.i, pl) && consistent([[pl, m.i]]))
        .sort((a, b) => b.wp - a.wp || b.visits - a.visits).slice(0, 5);
    if (!firsts.length) return { why: 'nolegal', queries };

    // ------------------------------------------------------------ 4. nước học viên + máy chống cự (đệ quy)
    // Sau nước đúng của học viên: máy chống cự bằng các nước ĐE DOẠ THẬT (học viên bỏ lượt thì thua).
    // Máy không còn nước đe doạ nào => bài đã ngã ngũ, kết thúc đúng ngay ở nước của học viên.
    async function playerNode(moves, m, depth, replyCap) {
        const seq = [...moves, [pl, m.i]];
        const node = { m: iToSgf(m.i) };
        if (depth >= O.maxDepth || queries >= O.maxQueries - 3) { node.r = 1; return node; }
        const q = await tryAsk(seq, O.nodeVisits);
        if (!q) { node.r = 1; return node; }
        // các cách chống của máy, mạnh nhất trước (nhiều lượt tìm nhất = KataGo coi là nước tốt nhất cho máy)
        const opp = q.infos.filter(o => !o.pass && inRegion.has(o.i) && o.visits >= Math.max(8, 0.06 * q.total))
            .sort((a, b) => b.visits - a.visits)
            .filter(o => legalPlain(seq, o.i, -pl) && consistent([...seq, [-pl, o.i]]));
        const kids = [];
        for (const rep of opp.slice(0, replyCap + 1)) {            // xét thêm 1 cách dự phòng nếu cách đầu vô hại
            if (kids.length >= replyCap) break;
            const k = await replyNode(seq, rep, depth);
            if (k && !k.harmless) kids.push(k.node);
        }
        if (!kids.length) node.r = 1; else node.n = kids;
        return node;
    }
    // Trả về { node } hoặc { harmless: true } nếu nước của máy không đe doạ gì (học viên bỏ lượt vẫn thắng chắc).
    async function replyNode(moves, rep, depth) {
        const seq = [...moves, [-pl, rep.i]];
        const node = { m: iToSgf(rep.i) };
        if (queries >= O.maxQueries - 2) return { harmless: true };
        const pq = await tryAsk([...seq, [pl, -1]], O.checkVisits);
        if (pq && pq.wp >= 0.85) return { harmless: true };
        const q = await tryAsk(seq, O.nodeVisits);
        if (!q) return { harmless: true };
        const mine = q.infos.filter(v => !v.pass && inRegion.has(v.i));
        const bestHere = Math.max(0, ...mine.filter(v => v.visits >= 8).map(v => v.wp));
        if (bestHere < 0.5) return null;               // mâu thuẫn với lần tìm trước: bỏ nhánh này
        const nexts = mine.filter(v => v.visits >= Math.max(8, 0.05 * q.total) && v.wp >= O.winOk && v.wp >= bestHere - 0.25)
            .sort((a, b) => b.wp - a.wp).slice(0, 3)
            .filter(v => legalPlain(seq, v.i, pl) && consistent([...seq, [pl, v.i]]));
        if (!nexts.length) return { harmless: true };
        const kids = [];
        for (const v of nexts) kids.push(await playerNode(seq, v, depth + 1, 1));
        // một nước sai hay gặp ở bước này (nếu có), kèm nước bẻ lấy từ đường biến chính
        const wrong = mine.filter(v => !nexts.some(n => n.i === v.i) && v.wp < 0.4 && v.prior >= 0.05 && v.pv.length > 1).sort((a, b) => b.prior - a.prior)[0];
        if (wrong && legalPlain(seq, wrong.i, pl) && consistent([...seq, [pl, wrong.i], [-pl, wrong.pv[1]]])) {
            kids.push({ m: iToSgf(wrong.i), r: 0, n: [{ m: iToSgf(wrong.pv[1]), r: 0 }] });
        }
        node.n = kids;
        return { node };
    }

    const tree = [];
    for (let k = 0; k < firsts.length; k++) tree.push(await playerNode([], firsts[k], 1, k === 0 ? 2 : 1));
    // ------------------------------------------------------------ 5. nước sai hay gặp ở gốc + nước bẻ
    const wrongs = cand.filter(m => !correct.has(m.i) && m.wp < 0.4 && (m.prior >= 0.02 || m.visits >= 5) && m.pv.length > 1 && m.pv[1] >= 0)
        .sort((a, b) => b.prior - a.prior).slice(0, 4);
    for (const w of wrongs) {
        if (!legalPlain([], w.i, pl) || !consistent([[pl, w.i], [-pl, w.pv[1]]])) continue;
        tree.push({ m: iToSgf(w.i), r: 0, n: [{ m: iToSgf(w.pv[1]), r: 0 }] });
    }
    // độ dài đường đúng ngắn nhất (số nước học viên)
    let lineLen = 99;
    const dfs = (nodes, d) => { for (const n of nodes) { if (n.r === 1) lineLen = Math.min(lineLen, d); else if (n.r !== 0 && n.n) for (const k of n.n) { if (k.r === 1) lineLen = Math.min(lineLen, d); else if (k.n) dfs(k.n, d + 1); } } };
    dfs(tree, 1);
    return { tree, firstMoves: firsts.map(m => m.i), lineLen: lineLen === 99 ? 1 : lineLen, queries };
}

/** Vùng quanh các điểm cho trước thêm `pad` đường (cách mép ≤ 2 đường thì kéo ra mép), giao với vùng khung. */
export function localZone(points, region, pad = 1) {
    let x0 = N, y0 = N, x1 = -1, y1 = -1;
    for (const i of points) { const x = i % N, y = Math.floor(i / N); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    if (x0 <= 2) x0 = 0; if (y0 <= 2) y0 = 0; if (x1 >= N - 3) x1 = N - 1; if (y1 >= N - 3) y1 = N - 1;
    const inZ = (i) => { const x = i % N, y = Math.floor(i / N); return x >= x0 && x <= x1 && y >= y0 && y <= y1; };
    return region.filter(inZ);
}

// =============================================================================
async function humanDifficulty({ pl, B, W, frame, firstMoves, humanAnalyze }) {
    const extraB = frame ? frame.black : [], extraW = frame ? frame.white : [];
    const initialStones = [...B.map(i => ['B', gtp(i)]), ...W.map(i => ['W', gtp(i)]), ...extraB.map(i => ['B', gtp(i)]), ...extraW.map(i => ['W', gtp(i)])];
    // chuẩn hoá xác suất trong vùng bài (bỏ phần nước "lớn" ở chỗ khác nếu không có khung)
    let region = frame ? frame.region : null;
    if (!region) {
        const all = [...B, ...W];
        let x0 = 19, y0 = 19, x1 = -1, y1 = -1;
        for (const i of all) { const x = i % N, y = Math.floor(i / N); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        region = [];
        for (let y = Math.max(0, y0 - 2); y <= Math.min(N - 1, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(N - 1, x1 + 2); x++) region.push(y * N + x);
    }
    const masses = [];
    for (const [profile] of PROFILES) {
        const res = await humanAnalyze({
            initialStones, initialPlayer: pl === 1 ? 'B' : 'W', rules: 'chinese', komi: frame ? frame.komi : 6.5,
            boardXSize: N, boardYSize: N, maxVisits: 1, moves: [], includePolicy: true,
            overrideSettings: { humanSLProfile: profile, ignorePreRootHistory: false, rootNumSymmetriesToSample: 2 }
        });
        const pol = res.humanPolicy || res.policy;
        if (!Array.isArray(pol)) return null;
        let inR = 0, ok = 0;
        for (const i of region) if (pol[i] > 0) inR += pol[i];
        for (const i of firstMoves) if (pol[i] > 0) ok += pol[i];
        masses.push(inR > 0 ? ok / inR : 0);
    }
    return { masses, rating: ratingFromMasses(masses) };
}

/** Từ xác suất tìm ra nước đúng ở từng trình -> độ khó (trình mà xác suất vượt ngưỡng T). */
export function ratingFromMasses(masses, T = 0.4) {
    let run = 0;
    const m = masses.map(v => (run = Math.max(run, v)));
    if (m[0] >= T) return Math.max(500, 1000 - 400 * (m[0] - T) / (1 - T));
    for (let k = 1; k < m.length; k++) {
        if (m[k] >= T) {
            const [, r0] = PROFILES[k - 1], [, r1] = PROFILES[k];
            return r0 + (T - m[k - 1]) / Math.max(1e-6, m[k] - m[k - 1]) * (r1 - r0);
        }
    }
    return 3800;
}
