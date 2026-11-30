// =============================================================================
// TRẠM AI KỲ BINH — chạy KataGo, nối vào web Lão Binh và làm việc server giao:
//   genmove   : chọn nước đi theo trình độ (15k → 5d)
//   ownership : đánh dấu quân chết khi đếm đất
//   analyze   : phân tích cả ván (biểu đồ thắng thua, tìm nước hỏng)
//
// Chạy trên GitHub Actions (miễn phí, repo public) hoặc trên máy tính của thầy.
//   node bot.js              — chạy thật, nối vào server
//   node bot.js --selftest   — chỉ kiểm tra KataGo chạy được trên máy này
// Biến môi trường: SERVER_URL, BOT_SECRET, (tuỳ chọn) KATAGO_TAG, GH_API_TOKEN
// Cần Node 22 trở lên (có sẵn WebSocket). Không cần cài thư viện nào.
// =============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE, MODELS, CFG_MAIN, CFG_HUMAN, has, log, ensureEngine, KataGo } from './lib/engine.js';
import { genmoveQuery, mergeGenmove, ownershipQuery, analyzeQuery, chooseMove } from './lib/select.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ARGS = new Set(process.argv.slice(2));
const SELFTEST = ARGS.has('--selftest');
const IS_CLOUD = process.env.GITHUB_ACTIONS === 'true' || ARGS.has('--cloud');
const SERVER_URL = (process.env.SERVER_URL || 'https://laobinh-go.laobinh79.workers.dev').replace(/\/+$/, '');
const BOT_SECRET = process.env.BOT_SECRET || '';
const IDLE_EXIT_MIN = 20;                     // trên đám mây: 20 phút không ai dùng thì tự nghỉ
const MAX_RUN_MIN = 5 * 60 + 40;              // GitHub cho tối đa 6 giờ mỗi lần chạy
const VERSION = 'laobinh-bot 3.0';


// =============================================================================
// 3. CÁC VIỆC SERVER GIAO
// =============================================================================
/** Bàn 19 dùng mạng siêu nhỏ (nếu có), bàn 9/13 dùng mạng lớn. */
function mainFor(kg, job) {
    return (job.size === 19 && kg.fast) ? { eng: kg.fast, fast: true } : { eng: kg.big, fast: false };
}

async function runJob(kg, job, report) {
    const { eng, fast } = mainFor(kg, job);
    if (job.kind === 'genmove') {
        const t0 = Date.now();
        const q = genmoveQuery(job, fast);
        const [hRes, mRes] = await Promise.all([kg.human.ask(q.human, 60000), q.main ? eng.ask(q.main, 60000) : null]);
        const res = mergeGenmove(hRes, mRes);
        const decision = chooseMove(job, res);
        const ri = res.rootInfo || {};
        log(`🤖 ${job.roomId} [${job.exact || job.rank}] nước ${job.moves.length + 1}: ${decision.resign ? 'xin thua' : decision.pass ? 'bỏ lượt' : `(${decision.x},${decision.y})`} · ${Date.now() - t0}ms · Đen ${(ri.winrate * 100 || 0).toFixed(0)}%`);
        return { decision };
    }
    if (job.kind === 'ownership') {
        const res = await eng.ask(ownershipQuery(job, fast), 90000);
        return { ownership: (res.ownership || []).map(v => Math.round(v * 100) / 100) };
    }
    if (job.kind === 'analyze') {
        const q = analyzeQuery(job, fast);
        const total = q.analyzeTurns.length;
        const winrate = new Array(total).fill(null), score = new Array(total).fill(null);
        const t0 = Date.now();
        return await new Promise((resolve, reject) => {
            let got = 0, lastReport = 0;
            const id = eng.query(q, (m) => {
                if (m.error) { eng.done(id); reject(new Error(m.error)); return; }
                if (m.isDuringSearch || typeof m.turnNumber !== 'number') return;
                const ri = m.rootInfo || {};
                if (winrate[m.turnNumber] === null) got++;
                winrate[m.turnNumber] = ri.winrate ?? 0.5;
                score[m.turnNumber] = ri.scoreLead ?? 0;
                if (got === total) {
                    eng.done(id);
                    log(`📈 ${job.roomId}: phân tích ${total} thế cờ trong ${((Date.now() - t0) / 1000).toFixed(0)} giây`);
                    resolve({ winrate, score, visits: q.maxVisits });
                } else if (Date.now() - lastReport > 3000) {
                    lastReport = Date.now();
                    report({ t: 'progress', done: got, total });
                }
            });
        });
    }
    throw new Error('Không rõ loại việc: ' + job.kind);
}

// =============================================================================
// 4. NỐI VÀO SERVER (tự nối lại), tự nghỉ khi rảnh
// =============================================================================
function connect(kg, info) {
    let lastWork = Date.now();
    const startedAt = Date.now();
    let retry = 0;
    const url = SERVER_URL.replace(/^http/, 'ws') + '/ws/bot?secret=' + encodeURIComponent(BOT_SECRET);

    const open = () => {
        const ws = new WebSocket(url);
        let ping;
        ws.onopen = () => {
            retry = 0;
            log('🟢 Đã nối vào', SERVER_URL);
            ws.send(JSON.stringify({ t: 'hello', version: VERSION, mode: IS_CLOUD ? 'cloud' : 'local', threads: info.cpus }));
            ping = setInterval(() => { try { ws.send('ping'); } catch { } }, 25000);
        };
        ws.onmessage = async (e) => {
            if (e.data === 'pong') return;
            let job; try { job = JSON.parse(e.data); } catch { return; }
            if (job.t !== 'job') return;
            lastWork = Date.now();
            const base = { reqId: job.reqId, roomId: job.roomId, kind: job.kind };
            const send = (o) => { try { ws.send(JSON.stringify({ ...base, ...o })); } catch { } };
            try { const r = await runJob(kg, job, send); send({ t: 'result', ...r }); }
            catch (err) { log('⚠️', err.message); send({ t: 'error', error: err.message }); }
            lastWork = Date.now();
        };
        ws.onclose = (e) => {
            clearInterval(ping);
            if (e.code === 1008 || e.code === 4401) { log('❌ Server từ chối (sai BOT_SECRET?)'); process.exit(1); }
            retry++;
            const wait = Math.min(15000, 1000 * 2 ** Math.min(retry, 4));
            log(`🔴 Mất kết nối (mã ${e.code}), thử lại sau ${wait / 1000}s…`);
            if (retry > 3 && retry % 4 === 0) probeAuth();
            setTimeout(open, wait);
        };
        ws.onerror = () => { };
    };

    async function probeAuth() {
        try {
            const r = await fetch(SERVER_URL + '/ws/bot?secret=' + encodeURIComponent(BOT_SECRET));
            if (r.status === 401) { log('❌ Sai BOT_SECRET — kiểm tra lại GitHub Secrets và Cloudflare.'); process.exit(1); }
        } catch { }
    }

    open();
    if (IS_CLOUD) {
        setInterval(() => {
            const idle = (Date.now() - lastWork) / 60000, up = (Date.now() - startedAt) / 60000;
            if (idle >= IDLE_EXIT_MIN) { log(`💤 ${IDLE_EXIT_MIN} phút không có ai dùng — AI nghỉ.`); process.exit(0); }
            if (up >= MAX_RUN_MIN) { log('⏰ Sắp hết 6 giờ của GitHub — AI nghỉ, lần sau gọi lại.'); process.exit(0); }
        }, 30000);
    }
}

// =============================================================================
// 5. TỰ KIỂM TRA
// =============================================================================
async function selftest(kg) {
    const empty19 = { size: 19, komi: 6.5, stones: [], moves: [], firstPlayer: 1, color: 1, passCount: 0 };
    for (const rank of ['15k', '5k', '5d']) {
        const t0 = Date.now();
        const r = await runJob(kg, { ...empty19, kind: 'genmove', roomId: 'test', rank }, () => { });
        log(`✓ genmove ${rank}: ${JSON.stringify(r.decision)} trong ${Date.now() - t0}ms`);
    }
    const moves = [];
    const pts = [[15, 3], [3, 15], [3, 3], [15, 15], [16, 5], [2, 13], [5, 2], [13, 16], [9, 9], [9, 3]];
    pts.forEach(([x, y], k) => moves.push({ x, y, c: k % 2 ? -1 : 1 }));
    let t0 = Date.now();
    const late = await runJob(kg, { ...empty19, moves, passCount: 1, kind: 'genmove', roomId: 'test', rank: '3k' }, () => { });
    log(`✓ genmove cuối ván (có tìm thêm bằng mạng chính): ${JSON.stringify(late.decision)} trong ${Date.now() - t0}ms`);
    t0 = Date.now();
    const own = await runJob(kg, { ...empty19, moves, kind: 'ownership', roomId: 'test' }, () => { });
    log(`✓ ownership: ${own.ownership.length} giá trị trong ${Date.now() - t0}ms`);
    t0 = Date.now();
    const an = await runJob(kg, { ...empty19, moves, kind: 'analyze', roomId: 'test' }, () => { });
    log(`✓ analyze: winrate Đen = ${an.winrate.map(v => (v * 100).toFixed(0) + '%').join(' ')} trong ${Date.now() - t0}ms`);
    for (const size of [9, 13]) {
        const mv = [[2, 2], [size - 3, size - 3], [size - 3, 2], [2, size - 3], [4, 4], [size - 5, size - 3]].map(([x, y], k) => ({ x, y, c: k % 2 ? -1 : 1 }));
        const base = { ...empty19, size, komi: 6.5, moves: mv, roomId: 'test' };
        t0 = Date.now();
        const g = await runJob(kg, { ...base, kind: 'genmove', rank: '5k', passCount: 1 }, () => { });
        const o = await runJob(kg, { ...base, kind: 'ownership' }, () => { });
        log(`✓ bàn ${size}: nước cuối ván ${JSON.stringify(g.decision)} + quân chết (${o.ownership.length} điểm) trong ${Date.now() - t0}ms`);
    }
    log('✅ TỰ KIỂM TRA THÀNH CÔNG — KataGo chạy tốt trên máy này.');
}

// =============================================================================
const RUNNING = [];
async function startEngines() {
    for (const k of RUNNING.splice(0)) { k.stopping = true; try { k.p.kill(); } catch { } }
    const mk = (name, args) => { const k = new KataGo(name, args); RUNNING.push(k); return k; };
    const big = mk('lớn', ['-config', CFG_MAIN, '-model', MODELS.big.file]);
    let fast = has(MODELS.fast) ? mk('nhanh', ['-config', CFG_MAIN, '-model', MODELS.fast.file]) : null;
    const [rBig, rFast] = await Promise.allSettled([big.start(), fast ? fast.start() : null]);
    if (rBig.status === 'rejected') throw rBig.reason;
    if (rFast.status === 'rejected') { log('⚠️ Mạng siêu nhỏ không chạy được, bàn 19 sẽ dùng mạng lớn: ' + rFast.reason.message.split('\n')[0]); fast = null; }
    // Tiến trình mạng người cần 1 mạng chính đi kèm: lấy mạng nhẹ nhất có được
    const human = mk('người', ['-config', CFG_HUMAN, '-model', (fast ? MODELS.fast : MODELS.big).file, '-human-model', MODELS.human.file]);
    await human.start();
    return { fast, big, human };
}

async function main() {
    log(`${VERSION} · ${IS_CLOUD ? 'GitHub Actions' : 'máy cá nhân'} · ${os.cpus().length} nhân CPU`);
    if (!SELFTEST && !BOT_SECRET) { log('❌ Thiếu BOT_SECRET (đặt trong GitHub → Settings → Secrets → Actions).'); process.exit(1); }
    let info = await ensureEngine();
    log('🚀 Đang nạp mạng nơ-ron vào bộ nhớ…');
    let kg;
    try { kg = await startEngines(); }
    catch (e) {
        // Bản KataGo mới không chạy được trên máy này => thử bản cũ ổn định
        log('⚠️ ' + e.message);
        log('↩️  Thử lại với KataGo v1.15.3…');
        for (const f of fs.readdirSync(ENGINE)) if (!/\.(bin|txt)\.gz$/.test(f)) fs.rmSync(path.join(ENGINE, f), { force: true, recursive: true });
        info = await ensureEngine(['v1.15.3']);
        kg = await startEngines();
    }
    log(`✅ KataGo sẵn sàng · bàn 19: ${kg.fast ? 'mạng siêu nhỏ lionffen' : 'mạng lớn b18'} · bàn 9/13: mạng lớn b18 · ${info.threads} luồng`);
    if (SELFTEST) { await selftest(kg); process.exit(0); }
    connect(kg, info);
}

main().catch((e) => { log('❌', e.message); process.exit(1); });
