// =============================================================================
// PHẦN CHẠY KATAGO DÙNG CHUNG (trạm AI đấu cờ bot.js + bộ giải bài tập tsumego/run.js):
// tải KataGo + mạng nơ-ron, ghi file cấu hình, chạy tiến trình analysis (JSON từng dòng).
// =============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const IS_WIN = process.platform === 'win32';
const KATAGO_TAG = process.env.KATAGO_TAG || 'v1.18.1';

export const ENGINE = path.join(HERE, 'engine');
export const BIN = path.join(ENGINE, IS_WIN ? 'katago.exe' : 'katago');
// 3 mạng nơ-ron:
//  - fast : lionffen b6c64 — siêu nhỏ, rất nhanh trên CPU, chỉ huấn luyện cho bàn 19
//           (dùng cho bàn 19: quân chết, phân tích, bỏ lượt/xin thua)
//  - big  : b18c384nbt-uec — mạng lớn, dùng cho bàn 9 và 13 (hoặc thay fast nếu không tải được)
//  - human: b18c384nbt-humanv0 — bắt chước người ở từng trình độ; mỗi nước chỉ tính 1 lần
export const MODELS = {
    fast: { file: path.join(ENGINE, 'lionffen_b6c64_3x3_v10.txt.gz'), min: 2e5, optional: true, urls: [
        'https://media.katagotraining.org/uploaded/networks/models_extra/lionffen_b6c64_3x3_v10.txt.gz'
    ] },
    big: { file: path.join(ENGINE, 'b18c384nbt-uec.bin.gz'), min: 2e7, urls: [
        'https://github.com/lightvector/KataGo/releases/download/v1.12.0/b18c384nbt-uec.bin.gz'
    ] },
    human: { file: path.join(ENGINE, 'b18c384nbt-humanv0.bin.gz'), min: 2e7, urls: [
        'https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz',
        'https://media.katagotraining.org/uploaded/networks/models_extra/b18c384nbt-humanv0.bin.gz'
    ] }
};
export const CFG_MAIN = path.join(ENGINE, 'main.cfg');
export const has = (m) => fs.existsSync(m.file) && fs.statSync(m.file).size > m.min;
export const CFG_HUMAN = path.join(ENGINE, 'human.cfg');

export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// =============================================================================
// 1. TẢI KATAGO + MẠNG NƠ-RON (chỉ lần đầu; GitHub Actions có cache)
// =============================================================================
export async function download(url, file, headers = {}) {
    const res = await fetch(url, { headers: { 'User-Agent': 'laobinh-bot', ...headers } });
    if (!res.ok) throw new Error(`Tải thất bại ${res.status}: ${url}`);
    const tmp = file + '.part';
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
    fs.renameSync(tmp, file);
}

export async function ensureEngine(tags = [KATAGO_TAG, 'v1.16.4', 'v1.15.3'], only = null) {
    fs.mkdirSync(ENGINE, { recursive: true });
    if (!fs.existsSync(BIN)) {
        const want = IS_WIN ? 'windows-x64' : 'linux-x64';
        const ghHeaders = { 'Accept': 'application/vnd.github+json', ...(process.env.GH_API_TOKEN ? { Authorization: 'Bearer ' + process.env.GH_API_TOKEN } : {}) };
        let asset = null;
        for (const tag of tags) {
            try {
                const r = await fetch(`https://api.github.com/repos/lightvector/KataGo/releases/tags/${tag}`, { headers: { 'User-Agent': 'laobinh-bot', ...ghHeaders } });
                if (!r.ok) continue;
                const rel = await r.json();
                const zips = (rel.assets || []).filter(a => a.name.endsWith('.zip') && a.name.includes(want));
                // Bỏ bản "+bs50" (cho bàn tới 50×50): nó tính trên lưới 50×50 nên chậm gấp nhiều lần
                const normal = zips.filter(a => !/bs\d+/i.test(a.name));
                asset = normal.find(a => a.name.includes('eigenavx2')) || normal.find(a => a.name.includes('eigen'))
                    || zips.find(a => a.name.includes('eigenavx2')) || zips.find(a => a.name.includes('eigen'));
                if (asset) { log(`KataGo ${tag}: ${asset.name}`); fs.writeFileSync(path.join(ENGINE, 'version.txt'), tag); break; }
            } catch { }
        }
        if (!asset) throw new Error('Không tìm thấy bản KataGo phù hợp trên GitHub.');
        const zip = path.join(ENGINE, 'katago.zip');
        log('⬇️  Đang tải KataGo…');
        await download(asset.browser_download_url, zip);
        const out = path.join(ENGINE, 'unz');
        fs.mkdirSync(out, { recursive: true });
        if (IS_WIN) execSync(`tar -xf "${zip}" -C "${out}"`);
        else execSync(`unzip -o -q "${zip}" -d "${out}"`);
        const found = findFile(out, IS_WIN ? 'katago.exe' : 'katago');
        if (!found) throw new Error('Không thấy file katago trong gói tải về.');
        // chép cả thư mục (bản Windows kèm DLL)
        for (const f of fs.readdirSync(path.dirname(found))) {
            const src = path.join(path.dirname(found), f);
            if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(ENGINE, f));
        }
        if (!IS_WIN) fs.chmodSync(BIN, 0o755);
        fs.rmSync(out, { recursive: true, force: true });
        fs.rmSync(zip, { force: true });
    }
    for (const [name, m] of Object.entries(MODELS)) {
        if (only && !only.includes(name)) continue;
        if (has(m)) continue;
        for (const url of m.urls) {
            try {
                log(`⬇️  Đang tải mạng nơ-ron ${name}: ${url.split('/').pop()}`);
                await download(url, m.file);
                if (has(m)) break;
            } catch (e) { log('   (không tải được, thử nguồn khác) ' + e.message); }
        }
        if (!has(m)) {
            if (m.optional) log(`⚠️ Không tải được mạng ${name} — dùng mạng lớn thay (chậm hơn).`);
            else throw new Error('Không tải được mạng nơ-ron ' + name);
        }
    }
    const cpus = os.cpus().length;
    const threads = Math.max(1, cpus);
    const common = ['logAllRequests = false', 'logAllResponses = false', 'logSearchInfo = false', 'logErrorsAndWarnings = true',
        'reportAnalysisWinratesAs = BLACK', 'nnRandomize = true', 'nnMutexPoolSizePowerOfTwo = 14'];
    // Mạng chính (fast / big) — quân chết, phân tích ván, bỏ lượt/xin thua.
    // Dùng hết số nhân CPU cho một việc (thường mỗi lúc chỉ có 1 việc).
    fs.writeFileSync(CFG_MAIN, [...common,
        'numAnalysisThreads = 2',                       // 2 bàn được xử lý song song
        `numSearchThreadsPerAnalysisThread = ${threads}`,
        `nnMaxBatchSize = ${Math.max(4, threads)}`,
        'nnCacheSizePowerOfTwo = 20'
    ].join('\n') + '\n');
    // KataGo 2: kèm mạng người — mỗi nước chỉ tính 1 lần để biết người ở trình đó hay đi đâu
    fs.writeFileSync(CFG_HUMAN, [...common,
        'numAnalysisThreads = 2',
        'numSearchThreadsPerAnalysisThread = 1',
        'nnMaxBatchSize = 4',
        'nnCacheSizePowerOfTwo = 18',
        'humanSLProfile = rank_10k'
    ].join('\n') + '\n');
    return { cpus, threads };
}

function findFile(dir, name) {
    for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) { const r = findFile(p, name); if (r) return r; }
        else if (f === name) return p;
    }
    return null;
}

// =============================================================================
// 2. CHẠY KATAGO (chế độ analysis, giao tiếp JSON từng dòng)
// =============================================================================
export class KataGo {
    constructor(name, args) { this.name = name; this.args = args; this.handlers = new Map(); this.seq = 0; this.ready = false; }

    start() {
        return new Promise((resolve, reject) => {
            const env = { ...process.env };
            if (!IS_WIN) env.LD_LIBRARY_PATH = ENGINE + (env.LD_LIBRARY_PATH ? ':' + env.LD_LIBRARY_PATH : '');
            this.p = spawn(BIN, ['analysis', ...this.args], { cwd: ENGINE, env });
            let buf = '', errBuf = '';
            this.p.stdout.on('data', (d) => {
                buf += d.toString();
                let k;
                while ((k = buf.indexOf('\n')) >= 0) {
                    const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
                    if (!line) continue;
                    let msg; try { msg = JSON.parse(line); } catch { continue; }
                    const h = this.handlers.get(msg.id);
                    if (h) h(msg);
                }
            });
            const startTimer = setTimeout(() => { if (!this.ready) { try { this.p.kill(); } catch { } reject(new Error('KataGo khởi động quá 5 phút.\n' + errBuf)); } }, 5 * 60000);
            this.p.stderr.on('data', (d) => {
                const s = d.toString();
                errBuf = (errBuf + s).slice(-4000);
                if (!this.ready) for (const line of s.split('\n')) if (line.trim()) console.log(`   [KataGo ${this.name}] ` + line.trim().slice(0, 200));
                if (this.ready) clearTimeout(startTimer);
                if (!this.ready && s.includes('Started, ready to begin handling requests')) { this.ready = true; resolve(); }
            });
            this.p.on('exit', (code) => {
                if (!this.ready) {
                    let ldd = '';
                    if (!IS_WIN) { try { ldd = execSync(`ldd "${BIN}" | grep "not found" || true`).toString(); } catch { } }
                    reject(new Error(`KataGo dừng (mã ${code}).\n${errBuf}\n${ldd ? 'Thiếu thư viện:\n' + ldd : ''}`));
                } else if (!this.stopping) {
                    log(`❌ KataGo ${this.name} bị dừng đột ngột (mã ${code}). Thoát để GitHub chạy lại khi được gọi.`);
                    process.exit(1);
                }
            });
        });
    }

    /** Gửi truy vấn; onMsg nhận từng phản hồi (analyzeTurns có nhiều phản hồi). */
    query(q, onMsg) {
        const id = 'q' + (++this.seq);
        this.handlers.set(id, onMsg);
        this.p.stdin.write(JSON.stringify({ ...q, id }) + '\n');
        return id;
    }
    done(id) { this.handlers.delete(id); }

    /** Truy vấn 1 vị trí, trả về Promise phản hồi cuối. */
    ask(q, timeoutMs = 60000) {
        return new Promise((resolve, reject) => {
            let id;
            const t = setTimeout(() => { this.done(id); reject(new Error(`KataGo ${this.name} trả lời quá lâu (> ${timeoutMs / 1000}s)`)); }, timeoutMs);
            id = this.query(q, (m) => {
                if (m.error) { clearTimeout(t); this.done(id); reject(new Error(m.error)); return; }
                if (m.isDuringSearch) return;
                if (m.warning && !m.rootInfo && !m.moveInfos) return;      // dòng cảnh báo, chưa phải kết quả
                clearTimeout(t); this.done(id); resolve(m);
            });
        });
    }
}
