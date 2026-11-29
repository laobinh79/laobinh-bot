// Kiểm thử phần chọn nước (không cần KataGo): node test/select.test.mjs
import assert from 'node:assert/strict';
import { RANKS, genmoveQuery, mergeGenmove, analyzeQuery, chooseMove, toGtp, fromGtp, baseQuery } from '../lib/select.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const job = (o = {}) => ({ kind: 'genmove', size: 19, komi: 6.5, stones: [], moves: [], firstPlayer: 1, color: 1, passCount: 0, rank: '10k', ...o });
const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

t('Toạ độ GTP (bỏ chữ I)', () => {
    assert.equal(toGtp(0, 0, 19), 'A19');
    assert.equal(toGtp(8, 18, 19), 'J1');
    assert.deepEqual(fromGtp('Q16', 19), { x: 15, y: 3 });
    assert.equal(fromGtp('pass', 19), null);
});

t('Truy vấn: chấp quân, người đi đầu, Human SL trong overrideSettings', () => {
    const { human: q, main } = genmoveQuery(job({ stones: [[3, 15], [15, 3]], firstPlayer: -1, moves: [{ x: 16, y: 3, c: -1 }] }));
    assert.equal(main, null, 'đầu ván không cần mạng chính');
    assert.deepEqual(q.initialStones, [['B', 'D4'], ['B', 'Q16']]);
    assert.equal(q.initialPlayer, 'W');
    assert.deepEqual(q.moves, [['W', 'R16']]);
    assert.equal(q.overrideSettings.rootNumSymmetriesToSample, 1);
    assert.equal(q.overrideSettings.humanSLProfile, RANKS['10k'].profile);
    assert.equal(q.overrideSettings.ignorePreRootHistory, false);
    assert.equal(q.includePolicy, true);
    assert.equal(q.maxVisits, 1);
    assert.equal(q.humanSLProfile, undefined, 'không đặt ở ngoài (KataGo sẽ bỏ qua)');
});

t('Cuối ván / đối thủ đã pass: mạng chính tìm 64 lượt, mạng người vẫn 1 lượt', () => {
    const a = genmoveQuery(job({ passCount: 1 }));
    assert.equal(a.main.maxVisits, 64);
    assert.equal(a.main.overrideSettings, undefined);
    assert.equal(a.human.maxVisits, 1);
    assert.equal(genmoveQuery(job({ moves: new Array(120).fill({ pass: true, c: 1 }) })).main.maxVisits, 64);
    const m = mergeGenmove({ humanPolicy: [1], rootInfo: { visits: 1 } }, { rootInfo: { visits: 64 }, moveInfos: [] });
    assert.deepEqual(m.humanPolicy, [1]);
    assert.equal(m.rootInfo.visits, 64);
});

t('Bốc nước theo humanPolicy, không bao giờ bốc pass', () => {
    const pol = new Array(362).fill(-1);
    pol[72] = 0.6; pol[300] = 0.3; pol[361] = 0.1;   // 72 = D16 (x=15? không: x=72%19=15,y=3)
    const counts = { 72: 0, 300: 0 };
    const rng = seeded(7);
    for (let k = 0; k < 2000; k++) {
        const d = chooseMove(job(), { humanPolicy: pol, rootInfo: { visits: 1, winrate: 0.5 } }, rng);
        assert.ok(!d.pass);
        counts[d.y * 19 + d.x]++;
    }
    const ratio = counts[72] / 2000;
    assert.ok(ratio > 0.6 && ratio < 0.73, 'tỉ lệ ~2/3: ' + ratio);
});

t('Trình 5d (nhiệt độ thấp) chọn nước phổ biến nhiều hơn 15k', () => {
    const pol = new Array(362).fill(-1); pol[72] = 0.6; pol[300] = 0.4;
    const share = (rank) => { const rng = seeded(11); let a = 0; for (let k = 0; k < 2000; k++) { const d = chooseMove(job({ rank }), { humanPolicy: pol, rootInfo: {} }, rng); if (d.y * 19 + d.x === 72) a++; } return a / 2000; };
    assert.ok(share('5d') > share('15k') + 0.05);
});

t('Bỏ lượt chỉ khi nước tốt nhất là pass, đủ lượt tìm và đối thủ đã pass', () => {
    const res = { rootInfo: { visits: 64, winrate: 0.6, scoreLead: 3 }, moveInfos: [{ move: 'pass', order: 0, visits: 50 }], humanPolicy: (() => { const p = new Array(362).fill(-1); p[10] = 1; return p; })() };
    assert.deepEqual(chooseMove(job({ passCount: 1 }), res), { pass: true });
    assert.ok(!chooseMove(job({ passCount: 0, moves: [] }), res).pass, 'đầu ván không pass');
    assert.ok(!chooseMove(job({ passCount: 1 }), { ...res, rootInfo: { visits: 5 } }).pass, 'chưa đủ lượt tìm');
});

t('Xin thua khi thua chắc (góc nhìn Đen, AI cầm Trắng)', () => {
    const moves = new Array(150).fill(0).map((_, k) => ({ pass: true, c: k % 2 ? -1 : 1 }));
    const lost = { rootInfo: { visits: 64, winrate: 0.99, scoreLead: 40 }, moveInfos: [] };
    assert.deepEqual(chooseMove(job({ color: -1, moves }), lost), { resign: true });
    assert.ok(!chooseMove(job({ color: 1, moves }), lost).resign, 'Đen đang thắng thì không xin thua');
});

t('Phân tích: mọi lượt từ 0 đến hết', () => {
    const q = analyzeQuery(job({ kind: 'analyze', moves: [{ x: 1, y: 1, c: 1 }, { x: 2, y: 2, c: -1 }] }));
    assert.deepEqual(q.analyzeTurns, [0, 1, 2]);
    assert.equal(baseQuery(job()).rules, 'japanese');
});

console.log(`\n${n} bài kiểm tra đều đạt.`);
