// Kiểm thử khung tsumego và bộ dựng cây đáp án (KataGo giả theo kịch bản).
import assert from 'node:assert/strict';
import { tsumegoFrame } from '../tsumego/frame.js';
import { solveProblem, gtp, fromGtp, sgfToI, iToSgf, localZone } from '../tsumego/solver.js';
import { Board } from '../lib/go-rules.js';

let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('✓', name); };
const I = (x, y) => y * 19 + x;

// Bài góc trên trái: Đen (bên thủ) ở trong, Trắng bao ngoài, Đen đi
const B = [I(0, 2), I(1, 2), I(2, 2), I(2, 1), I(3, 1)];
const W = [I(0, 3), I(1, 3), I(2, 3), I(3, 2), I(4, 2), I(4, 1), I(4, 0), I(3, 3)];

await t('Khung: không đè quân đề, bên công đoán đúng, mọi nhóm khung có ≥ 2 mắt, komi nhỏ', () => {
    const fr = tsumegoFrame({ black: B, white: W });
    assert.ok(fr);
    assert.equal(fr.attacker, -1, 'Trắng bao ngoài là bên công');
    const prob = new Set([...B, ...W]);
    for (const i of [...fr.black, ...fr.white]) assert.ok(!prob.has(i));
    for (const i of [...B, ...W]) assert.ok(fr.region.includes(i), 'quân đề nằm trong vùng bài');
    assert.ok(Math.abs(fr.komi) <= 40);
    const bd = new Board(19);
    for (const i of B) bd.setStone(i, 1); for (const i of W) bd.setStone(i, -1);
    for (const i of fr.black) bd.setStone(i, 1); for (const i of fr.white) bd.setStone(i, -1);
    const reg = new Set(fr.region);
    for (const s of [...fr.black, ...fr.white]) {
        const g = bd.group(s);
        const libs = new Set();
        for (const q of g.stones) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const x = q % 19 + dx, y = Math.floor(q / 19) + dy;
            if (x >= 0 && y >= 0 && x < 19 && y < 19 && !bd.cells[y * 19 + x] && !reg.has(y * 19 + x)) libs.add(y * 19 + x);
        }
        assert.ok(libs.size >= 2, 'nhóm khung phải có ≥ 2 mắt');
    }
});

await t('Vùng được đi: quanh quân đề thêm 1 đường, không ra khoảng trống xa', () => {
    const fr = tsumegoFrame({ black: B, white: W });
    const z = new Set(localZone([...B, ...W], fr.region));
    assert.ok(z.has(I(0, 0)) && z.has(I(5, 4)), 'gồm góc và 1 đường quanh quân');
    assert.ok(!z.has(I(6, 6)) && !z.has(I(0, 6)), 'không gồm chỗ trống cách quân ≥ 2 đường');
    assert.ok([...z].every(i => fr.region.includes(i)));
});

await t('Toạ độ GTP/SGF hai chiều', () => {
    assert.equal(gtp(I(0, 0)), 'A19'); assert.equal(gtp(I(8, 18)), 'J1');
    assert.equal(fromGtp('A19'), 0); assert.equal(fromGtp('pass'), -1);
    assert.equal(sgfToI('cd'), I(2, 3)); assert.equal(iToSgf(I(2, 3)), 'cd');
});

// ---------------------------------------------------------------- KataGo giả
// Đúng: A=B19 (1,0) và B2=A19? -> dùng các điểm trống trong góc
const A = I(1, 1), Bm = I(0, 1), X = I(1, 0), Y = I(0, 0), P = I(3, 0), Q = I(2, 0), S = I(0, 0);
const sgf = (...pts) => pts.map(iToSgf).join('');
const problem = { pid: 7, b: sgf(...B), w: sgf(...W), pl: 1, t: [{ m: iToSgf(A), r: 1 }], r: 1500, mode: 'tree' };
const mi = (i, visits, winrate, prior, pv = []) => ({ move: gtp(i), visits, winrate, prior, pv: [gtp(i), ...pv.map(gtp)] });
function fakeAnalyze(q) {
    const seq = q.moves.map(([, m]) => m).join(' ');
    const P_ = gtp(P), Q_ = gtp(Q), A_ = gtp(A), B_ = gtp(Bm), S_ = gtp(S);
    const r = (wr, infos) => ({ rootInfo: { winrate: wr, visits: q.maxVisits }, moveInfos: infos });
    switch (seq) {
        case '': return r(0.9, [mi(A, 900, 0.92, 0.5), mi(Bm, 300, 0.85, 0.2), mi(X, 200, 0.1, 0.25, [Y])]);
        case 'pass': return r(0.2, []);
        case A_: return r(0.8, [mi(P, 200, 0.7, 0.4), mi(Q, 150, 0.75, 0.3), mi(I(5, 5), 40, 0.97, 0.01)]);
        case `${A_} ${P_} pass`: return r(0.3, []);
        case `${A_} ${P_}`: return r(0.9, [mi(S, 300, 0.95, 0.6)]);
        case `${A_} ${P_} ${S_}`: return r(0.99, [mi(Q, 300, 0.98, 0.5)]);
        case `${A_} ${P_} ${S_} ${Q_} pass`: return r(0.95, []);
        case `${B_} ${P_} pass`: return r(0.95, []);
        case `${B_} ${Q_} pass`: return r(0.95, []);
        case `${A_} ${Q_} pass`: return r(0.9, []);
        case B_: return r(0.95, [mi(P, 300, 0.96, 0.5), mi(Q, 200, 0.97, 0.3)]);
        default: return r(0.5, []);
    }
}
let humanCalls = 0;
function fakeHuman(q) {
    humanCalls++;
    const rank = q.overrideSettings.humanSLProfile;
    const massA = { rank_20k: 0.05, rank_15k: 0.1, rank_10k: 0.3, rank_6k: 0.5, rank_3k: 0.7 }[rank] ?? 0.9;
    const pol = new Array(362).fill(0);
    pol[A] = massA; pol[I(5, 4)] = 1 - massA;          // I(5,4) cũng nằm trong vùng bài
    return { humanPolicy: pol };
}

await t('Dựng cây: 2 nước đầu đúng, máy chống 2 cách, học viên đáp tiếp, nước sai có nước bẻ', async () => {
    const res = await solveProblem(problem, { analyze: fakeAnalyze, humanAnalyze: fakeHuman });
    assert.equal(res.status, 'ok', res.why);
    const tree = res.tree;
    const firsts = tree.filter(n => n.r !== 0).map(n => sgfToI(n.m));
    assert.deepEqual(firsts.sort(), [A, Bm].sort(), 'cả đáp án sách lẫn nước đúng khác của máy');
    const nA = tree.find(n => sgfToI(n.m) === A);
    assert.equal(nA.n.length, 1, 'chỉ P là đe doạ thật (Q vô hại bị bỏ)');
    const viaP = nA.n[0];
    assert.equal(sgfToI(viaP.m), P);
    assert.equal(sgfToI(viaP.n[0].m), S); assert.equal(viaP.n[0].r, 1, 'đáp S xong, máy hết nước đe doạ -> đúng');
    const nB = tree.find(n => sgfToI(n.m) === Bm);
    assert.equal(nB.r, 1, 'sau B máy không còn nước đe doạ nào -> xong ngay');
    const wrong = tree.find(n => n.r === 0);
    assert.equal(sgfToI(wrong.m), X); assert.equal(sgfToI(wrong.n[0].m), Y, 'nước bẻ lấy từ đường biến chính');
    // độ khó: tìm ra nước đúng ~6k -> trộn với sách (1500)
    assert.equal(humanCalls, 9);
    assert.equal(res.human, 2200, 'ngưỡng 40% nằm giữa 10k (30%) và 6k (50%)');
    assert.equal(res.rating, null, 'độ khó cuối do máy chủ tính lại');
    assert.equal(res.masses.length, 9); assert.equal(res.line, 1);
});

await t('Máy không đồng ý đáp án sách -> giữ đáp án sách (fallback)', async () => {
    const p2 = { ...problem, t: [{ m: iToSgf(X), r: 1 }] };
    const res = await solveProblem(p2, { analyze: (q) => { const r = fakeAnalyze(q); if (q.moves.length === 1 && q.moves[0][1] === gtp(X)) return { rootInfo: { winrate: 0.1, visits: 400 }, moveInfos: [] }; return r; }, humanAnalyze: fakeHuman });
    assert.equal(res.status, 'fallback'); assert.ok(!res.tree);
    assert.ok(res.masses && res.masses.length === 9, 'vẫn đo xác suất mạng người');
});

await t('Bỏ lượt vẫn thắng -> khung không bắt được bài -> fallback', async () => {
    const res = await solveProblem(problem, { analyze: (q) => q.moves.length === 1 && q.moves[0][1] === 'pass' ? { rootInfo: { winrate: 0.8, visits: 400 }, moveInfos: [] } : fakeAnalyze(q) });
    assert.equal(res.status, 'fallback');
});

await t('Bài sách nhiều nước / thu quan (mode diff): chỉ ước độ khó', async () => {
    let called = 0;
    const res = await solveProblem({ ...problem, mode: 'diff' }, { analyze: () => { called++; return {}; }, humanAnalyze: fakeHuman });
    assert.equal(res.status, 'book'); assert.equal(called, 0); assert.ok(res.masses);
});


console.log(`\n${passed} bài kiểm tra bộ giải đều đạt.`);
