// =============================================================================
// CHỌN NƯỚC CHO AI KỲ BINH — theo hướng dẫn Human SL của KataGo:
// đặt humanSLProfile + ignorePreRootHistory=false, đọc humanPolicy và bốc nước
// ngẫu nhiên theo đúng xác suất người thật ở trình đó sẽ đi.
// (KataGo chạy với reportAnalysisWinratesAs = BLACK: mọi số liệu theo góc nhìn Đen.)
// =============================================================================

export const RANKS = {
    '15k': { profile: 'rank_15k', temp: 1.0 },
    '12k': { profile: 'rank_12k', temp: 1.0 },
    '10k': { profile: 'rank_10k', temp: 1.0 },
    '8k': { profile: 'rank_8k', temp: 1.0 },
    '5k': { profile: 'rank_5k', temp: 0.95 },
    '3k': { profile: 'rank_3k', temp: 0.9 },
    '1k': { profile: 'rank_1k', temp: 0.85 },
    '1d': { profile: 'rank_1d', temp: 0.8, dan: true },
    '3d': { profile: 'rank_3d', temp: 0.65, dan: true },
    '5d': { profile: 'rank_5d', temp: 0.5, dan: true }
};

const COLS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';
export function toGtp(x, y, size) { return COLS[x] + (size - y); }
export function fromGtp(s, size) {
    if (!s || /^pass$/i.test(s)) return null;
    const x = COLS.indexOf(s[0].toUpperCase());
    const y = size - parseInt(s.slice(1), 10);
    if (x < 0 || x >= size || !(y >= 0 && y < size)) return null;
    return { x, y };
}

/** Phần chung của truy vấn KataGo từ một "việc" server gửi. */
export function baseQuery(job) {
    const size = job.size;
    return {
        moves: job.moves.map(m => [m.c === 1 ? 'B' : 'W', m.pass ? 'pass' : toGtp(m.x, m.y, size)]),
        initialStones: (job.stones || []).map(([x, y]) => ['B', toGtp(x, y, size)]),
        initialPlayer: job.firstPlayer === -1 ? 'W' : 'B',
        rules: 'japanese',
        komi: job.komi,
        boardXSize: size,
        boardYSize: size
    };
}

function isLate(job) {
    return job.moves.length >= job.size * job.size * 0.3 || job.passCount > 0;
}

/**
 * Truy vấn cho một nước đi của bot. Trả về { human, main }:
 *  - human: gửi cho KataGo có mạng người — 1 lượt tìm, chỉ lấy humanPolicy để bốc nước.
 *  - main : (chỉ cuối ván) gửi cho KataGo mạng chính — 64 lượt tìm để quyết định bỏ lượt / xin thua.
 */
export function genmoveQuery(job) {
    const cfg = RANKS[job.rank] || RANKS['10k'];
    const human = {
        ...baseQuery(job),
        maxVisits: 1,
        includePolicy: true,
        priority: 10,
        // 1 phép đối xứng: mạng người 18 khối nặng trên CPU, tính 1 lần là đủ
        overrideSettings: { humanSLProfile: cfg.profile, ignorePreRootHistory: false, rootNumSymmetriesToSample: 1 }
    };
    const main = isLate(job) ? { ...baseQuery(job), maxVisits: 64, priority: 10 } : null;
    return { human, main };
}

/** Gộp kết quả 2 truy vấn thành 1 để chooseMove dùng. */
export function mergeGenmove(humanRes, mainRes) {
    if (!mainRes) return humanRes;
    return { ...mainRes, humanPolicy: humanRes.humanPolicy, policy: humanRes.policy };
}

export function ownershipQuery(job) {
    return { ...baseQuery(job), maxVisits: job.size >= 19 ? 300 : 200, includeOwnership: true, priority: 5 };
}

export function analyzeQuery(job) {
    const n = job.moves.length;
    return {
        ...baseQuery(job),
        analyzeTurns: Array.from({ length: n + 1 }, (_, k) => k),
        maxVisits: job.size >= 19 ? (n > 200 ? 24 : 32) : 48,
        priority: 0
    };
}

function resignLead(size) { return size >= 19 ? 25 : size >= 13 ? 15 : 10; }

/**
 * Quyết định nước đi từ kết quả KataGo.
 * Trả về { x, y } | { pass: true } | { resign: true }
 */
export function chooseMove(job, res, rng = Math.random) {
    const size = job.size, c = job.color, n = job.moves.length, area = size * size;
    const cfg = RANKS[job.rank] || RANKS['10k'];
    const ri = res.rootInfo || {};
    const visits = ri.visits || 0;

    // Xin thua khi thua chắc (chỉ khi đã tìm đủ sâu và ván đã đi được 30%)
    if (visits >= 30 && n >= area * 0.3 && typeof ri.winrate === 'number') {
        const botWin = c === 1 ? ri.winrate : 1 - ri.winrate;
        const botLead = c * (ri.scoreLead || 0);
        if (botWin < 0.03 && botLead < -resignLead(size)) return { resign: true };
    }

    // Bỏ lượt: chỉ khi nước tốt nhất là pass (sau >= 50 lượt tìm) và đối thủ đã pass hoặc ván đã muộn
    const infos = res.moveInfos || [];
    const top = infos.find(m => m.order === 0) || infos[0];
    if (top && /^pass$/i.test(top.move) && visits >= 50 && (job.passCount > 0 || n >= area * 0.45)) return { pass: true };

    // Bốc nước theo xác suất của người chơi ở trình độ này (không bao giờ bốc "pass")
    const pol = Array.isArray(res.humanPolicy) ? res.humanPolicy : Array.isArray(res.policy) ? res.policy : null;
    if (pol) {
        let maxP = 0;
        for (let i = 0; i < area; i++) if (pol[i] > maxP) maxP = pol[i];
        const floor = maxP * 0.004;               // bỏ các nước gần như không ai đi
        const w = new Float64Array(area);
        let sum = 0;
        for (let i = 0; i < area; i++) {
            const p = pol[i];
            if (!(p > 0) || p < floor) continue;
            w[i] = Math.pow(p, 1 / cfg.temp);
            sum += w[i];
        }
        if (sum > 0) {
            let r = rng() * sum;
            for (let i = 0; i < area; i++) {
                if (!w[i]) continue;
                r -= w[i];
                if (r <= 0) return { x: i % size, y: Math.floor(i / size) };
            }
        }
    }
    // Dự phòng: nước tốt nhất không phải pass
    const alt = infos.filter(m => !/^pass$/i.test(m.move)).sort((a, b) => a.order - b.order)[0];
    if (alt) { const p = fromGtp(alt.move, size); if (p) return p; }
    return { pass: true };
}
