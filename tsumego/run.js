// =============================================================================
// TRẠM AI DỰNG ĐÁP ÁN BÀI TẬP — chạy trên GitHub Actions (20 máy song song).
//   node tsumego/run.js --shard 3 --of 20 [--limit 50] [--minutes 330]
// Lấy danh sách bài từ web (cần BOT_SECRET), giải bằng KataGo, gửi kết quả về web.
// Log chỉ in số liệu tổng (repo public: không in nội dung đề).
// =============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureEngine, KataGo, MODELS, ENGINE, CFG_HUMAN, has, log } from '../lib/engine.js';
import { solveProblem, SOLVER_VERSION } from './solver.js';

const arg = (name, def) => { const k = process.argv.indexOf('--' + name); return k > 0 ? process.argv[k + 1] : def; };
const SHARD = +arg('shard', 0), OF = +arg('of', 1), LIMIT = +arg('limit', 0), MINUTES = +arg('minutes', 330);
// --net big: mạng lớn b18 (mạnh hơn, chậm hơn ~10 lần) chạy lại các bài mạng nhỏ chưa xác nhận được
const BIG = arg('net', 'fast') === 'big';
const VERSION = BIG ? 4 : SOLVER_VERSION;
const OPTS = BIG ? { rootVisits: 800, nodeVisits: 250, checkVisits: 200, maxQueries: 45 } : {};
const SERVER = (process.env.SERVER_URL || 'https://laobinh-go.laobinh79.workers.dev').replace(/\/+$/, '');
const SECRET = process.env.BOT_SECRET || '';
const CONCURRENCY = 2;
const startedAt = Date.now();

async function http(p, body) {
    for (let attempt = 1; ; attempt++) {
        try {
            const res = await fetch(SERVER + p, {
                method: body ? 'POST' : 'GET',
                headers: { 'x-bot-secret': SECRET, 'content-type': 'application/json', 'user-agent': 'laobinh-bot' },
                body: body ? JSON.stringify(body) : undefined
            });
            const data = await res.json().catch(() => ({}));
            if (res.status === 401) throw Object.assign(new Error('Sai BOT_SECRET'), { fatal: true });
            if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
            return data;
        } catch (e) {
            if (e.fatal || attempt >= 5) throw e;
            await new Promise(r => setTimeout(r, 3000 * attempt));
        }
    }
}

async function main() {
    if (!SECRET) { log('❌ Thiếu BOT_SECRET'); process.exit(1); }
    log(`Phần ${SHARD + 1}/${OF} · ${os.cpus().length} nhân CPU · mạng ${BIG ? 'lớn b18' : 'nhỏ lionffen'}`);
    const jobs = await http(`/api/tsumego/ai/jobs?v=${VERSION}${BIG ? '&net=big' : ''}&shard=${SHARD}&of=${OF}${LIMIT ? '&limit=' + LIMIT : ''}`);
    const problems = jobs.problems;
    log(`Nhận ${problems.length} bài (${problems.filter(p => p.mode === 'tree').length} bài dựng cây, còn lại chỉ ước độ khó)`);
    if (!problems.length) { log('✅ Không còn bài nào cần làm.'); return; }

    await ensureEngine(undefined, BIG ? ['fast', 'big', 'human'] : ['fast', 'human']);
    if (!has(MODELS.fast)) throw new Error('Thiếu mạng lionffen');
    if (BIG && !has(MODELS.big)) throw new Error('Thiếu mạng b18');
    const cpus = os.cpus().length;
    const cfg = path.join(ENGINE, 'tsumego.cfg');
    fs.writeFileSync(cfg, [
        'logAllRequests = false', 'logAllResponses = false', 'logSearchInfo = false', 'logErrorsAndWarnings = false',
        'reportAnalysisWinratesAs = BLACK', 'nnRandomize = true',
        `numAnalysisThreads = ${CONCURRENCY}`, `numSearchThreadsPerAnalysisThread = ${Math.max(1, cpus)}`,
        `nnMaxBatchSize = ${Math.max(8, cpus * 2)}`, 'nnCacheSizePowerOfTwo = 21', 'nnMutexPoolSizePowerOfTwo = 15'
    ].join('\n') + '\n');
    const solver = new KataGo('giải', ['-config', cfg, '-model', (BIG ? MODELS.big : MODELS.fast).file]);
    const human = new KataGo('người', ['-config', CFG_HUMAN, '-model', MODELS.fast.file, '-human-model', MODELS.human.file]);
    await Promise.all([solver.start(), human.start()]);
    log('✅ KataGo sẵn sàng');

    const analyze = (q) => solver.ask(q, 180000);
    const humanAnalyze = (q) => human.ask(q, 60000);
    const pending = [];
    const stat = { done: 0, ok: 0, fallback: 0, book: 0, skip: 0, sec: 0 };
    let lastFlush = Date.now();
    const flush = async (force = false) => {
        if (!pending.length || (!force && pending.length < 20 && Date.now() - lastFlush < 180000)) return;
        const batch = pending.splice(0, pending.length);
        lastFlush = Date.now();
        try { await http('/api/tsumego/ai/results', { v: VERSION, results: batch }); }
        catch (e) { log('⚠️ Gửi kết quả lỗi, giữ lại gửi sau: ' + e.message); pending.unshift(...batch); if (e.fatal) throw e; }
    };

    let next = 0;
    const deadline = startedAt + MINUTES * 60000;
    async function worker() {
        while (next < problems.length && Date.now() < deadline) {
            const p = problems[next++];
            const t0 = Date.now();
            let r;
            try { r = await solveProblem(p, { analyze, humanAnalyze, opts: OPTS }); }
            catch (e) { r = { pid: p.pid, status: 'skip', why: e.message }; }
            r.book = p.r;
            r.sec = Math.round((Date.now() - t0) / 100) / 10;
            pending.push(r);
            stat.done++; stat[r.status] = (stat[r.status] || 0) + 1; stat.sec += (Date.now() - t0) / 1000;
            if (stat.done % 25 === 0) {
                log(`… ${stat.done}/${problems.length} · có cây ${stat.ok} · giữ sách ${stat.fallback} · chỉ độ khó ${stat.book} · lỗi ${stat.skip} · ${(stat.sec / stat.done).toFixed(1)} giây/bài`);
            }
            await flush();
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    await flush(true);
    log(`✅ Xong phần ${SHARD + 1}/${OF}: ${stat.done} bài · có cây ${stat.ok} · giữ sách ${stat.fallback} · chỉ độ khó ${stat.book} · lỗi ${stat.skip}`);
    if (next < problems.length) log(`⏰ Hết giờ — còn ${problems.length - next} bài, lần chạy sau sẽ làm tiếp.`);
    process.exit(0);
}

main().catch((e) => { log('❌', e.message); process.exit(1); });
