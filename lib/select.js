// =============================================================================
// CHỌN NƯỚC CHO AI KỲ BINH — theo hướng dẫn Human SL của KataGo:
// đặt humanSLProfile + ignorePreRootHistory=false, đọc humanPolicy và bốc nước
// ngẫu nhiên theo đúng xác suất người thật ở trình đó sẽ đi.
// (KataGo chạy với reportAnalysisWinratesAs = BLACK: mọi số liệu theo góc nhìn Đen.)
// =============================================================================

// Mỗi trình dùng hồ sơ người chơi MẠNH HƠN 1–2 bậc và độ ngẫu nhiên thấp hơn (temp < 1),
// để AI không bao giờ yếu hơn trình độ ghi trên bảng — nếu có lệch thì lệch về phía mạnh hơn.
export const RANKS = {
    '15k': { profile: 'rank_13k', temp: 0.85 },
    '12k': { profile: 'rank_10k', temp: 0.85 },
    '10k': { profile: 'rank_8k', temp: 0.8 },
    '8k': { profile: 'rank_6k', temp: 0.8 },
    '5k': { profile: 'rank_3k', temp: 0.75 },
    '3k': { profile: 'rank_1k', temp: 0.7 },
    '1k': { profile: 'rank_1d', temp: 0.7 },
    '1d': { profile: 'rank_2d', temp: 0.65, dan: true },
    '3d': { profile: 'rank_4d', temp: 0.55, dan: true },
    '5d': { profile: 'rank_6d', temp: 0.45, dan: true }
};
// Các trình còn lại (dùng cho thi cửa ải: mỗi cửa một trình 15k → 7d) — cùng quy tắc:
// cấp kyu dùng hồ sơ mạnh hơn 2 bậc, cấp dan mạnh hơn 1 bậc; độ ngẫu nhiên giảm dần theo trình.
(() => {
    const val = (r) => /k$/i.test(r) ? 30 - parseInt(r, 10) : 29 + parseInt(r, 10);     // 15k=15 … 1k=29, 1d=30 … 9d=38
    const name = (v) => v <= 29 ? `${30 - v}k` : `${v - 29}d`;
    for (let v = 15; v <= 36; v++) {
        const r = name(v);
        if (RANKS[r]) continue;
        const dan = v >= 30;
        const prof = Math.min(38, v + (dan ? 1 : 2));
        const temp = dan ? Math.max(0.3, 0.65 - (v - 30) * 0.05) : +(0.85 - (v - 15) * 0.011).toFixed(3);
        RANKS[r] = { profile: 'rank_' + name(prof), temp, dan };
    }
})();
/** Trình thật cần đánh: máy chủ gửi job.exact (mọi trình 15k–7d); job.rank là trình gần nhất (mạnh hơn) cho bản bot cũ. */
export const jobRank = (job) => (job.exact && RANKS[job.exact]) ? job.exact : job.rank;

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

/**
 * Số lượt tìm cho mạng chính, tùy máy đang dùng mạng nào:
 *  - fast: mạng siêu nhỏ lionffen b6c64 (chỉ dùng cho bàn 19) — tính rất nhanh trên CPU
 *  - slow: mạng b18 lớn (bàn 9, 13, hoặc khi không có mạng nhỏ) — ~0,2–0,8 giây mỗi lần tính
 */
export function budget(size, fast) {
    if (fast) return { late: 64, own: 300, an: 32 };
    if (size <= 9) return { late: 12, own: 60, an: 8 };
    if (size <= 13) return { late: 12, own: 48, an: 6 };
    return { late: 12, own: 40, an: 4 };
}

function isLate(job) {
    return job.moves.length >= job.size * job.size * 0.3 || job.passCount > 0;
}

/**
 * Truy vấn cho một nước đi của bot. Trả về { human, main }:
 *  - human: gửi cho KataGo có mạng người — 1 lượt tìm, chỉ lấy humanPolicy để bốc nước.
 *  - main : (chỉ cuối ván) gửi cho KataGo mạng chính — 64 lượt tìm để quyết định bỏ lượt / xin thua.
 */
export function genmoveQuery(job, fast = true) {
    const cfg = RANKS[jobRank(job)] || RANKS['10k'];
    const human = {
        ...baseQuery(job),
        maxVisits: 1,
        includePolicy: true,
        priority: 10,
        // 1 phép đối xứng: mạng người 18 khối nặng trên CPU, tính 1 lần là đủ
        overrideSettings: { humanSLProfile: cfg.profile, ignorePreRootHistory: false, rootNumSymmetriesToSample: 1 }
    };
    const main = isLate(job) ? { ...baseQuery(job), maxVisits: budget(job.size, fast).late, priority: 10 } : null;
    return { human, main };
}

/** Gộp kết quả 2 truy vấn thành 1 để chooseMove dùng. */
export function mergeGenmove(humanRes, mainRes) {
    if (!mainRes) return humanRes;
    return { ...mainRes, humanPolicy: humanRes.humanPolicy, policy: humanRes.policy };
}

export function ownershipQuery(job, fast = true) {
    return { ...baseQuery(job), maxVisits: budget(job.size, fast).own, includeOwnership: true, priority: 5 };
}

export function analyzeQuery(job, fast = true) {
    const n = job.moves.length;
    return {
        ...baseQuery(job),
        analyzeTurns: Array.from({ length: n + 1 }, (_, k) => k),
        maxVisits: budget(job.size, fast).an,
        priority: 0
    };
}

const MIN_VISITS = 10;   // cần tìm ít nhất ngần này lượt mới dám bỏ lượt / xin thua

function resignLead(size) { return size >= 19 ? 25 : size >= 13 ? 15 : 10; }

/**
 * Quyết định nước đi từ kết quả KataGo.
 * Trả về { x, y } | { pass: true } | { resign: true }
 */
export function chooseMove(job, res, rng = Math.random) {
    const size = job.size, c = job.color, n = job.moves.length, area = size * size;
    const cfg = RANKS[jobRank(job)] || RANKS['10k'];
    const ri = res.rootInfo || {};
    const visits = ri.visits || 0;

    // Xin thua khi thua chắc (chỉ khi đã tìm đủ sâu và ván đã đi được 30%)
    if (visits >= MIN_VISITS && n >= area * 0.3 && typeof ri.winrate === 'number') {
        const botWin = c === 1 ? ri.winrate : 1 - ri.winrate;
        const botLead = c * (ri.scoreLead || 0);
        if (botWin < 0.03 && botLead < -resignLead(size)) return { resign: true };
    }

    // Bỏ lượt: chỉ khi nước tốt nhất là pass (đã tìm đủ sâu) và đối thủ đã pass hoặc ván đã muộn
    const infos = res.moveInfos || [];
    const top = infos.find(m => m.order === 0) || infos[0];
    if (top && /^pass$/i.test(top.move) && visits >= MIN_VISITS && (job.passCount > 0 || n >= area * 0.45)) return { pass: true };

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
