// =============================================================================
// KHUNG TSUMEGO (tsumego frame) — theo ý tưởng của Lizgoban/KaTrain.
// Đề bài chỉ có vài quân ở góc; nếu để trống phần còn lại, KataGo sẽ đánh chỗ khác
// (nước lớn) chứ không giải bài. Ta lấp kín phần bàn ngoài vùng bài:
//   - một đường viền quân BÊN TẤN CÔNG bao quanh vùng bài (bên thủ không chạy ra được),
//   - phần còn lại chia đất cho hai bên (đều sống chắc, có mắt),
//   - tính komi sao cho: bên thủ sống => bên thủ thắng; bị giết => bên công thắng.
// Khi đó "tỉ lệ thắng" của KataGo cho biết thẳng bài đã giải được hay chưa.
// Toạ độ: chỉ số ô i = y*19 + x. Màu: 1 = Đen, -1 = Trắng.
// =============================================================================

const N = 19;
const nb = (i) => {
    const x = i % N, y = (i / N) | 0, out = [];
    if (x > 0) out.push(i - 1); if (x < N - 1) out.push(i + 1);
    if (y > 0) out.push(i - N); if (y < N - 1) out.push(i + N);
    return out;
};

/**
 * @param {{black:number[], white:number[], margin?:number, nearEdge?:number}} p
 * @returns {null | { black:number[], white:number[], region:number[], attacker:1|-1, komi:number, rect:{x0,y0,x1,y1} }}
 *   black/white: quân khung THÊM VÀO; region: các ô trong vùng bài (được phép đi).
 */
export function tsumegoFrame({ black, white, margin = 2, nearEdge = 2 }) {
    const stones = [...black.map(i => [i, 1]), ...white.map(i => [i, -1])];
    if (!stones.length) return null;
    let x0 = N, y0 = N, x1 = -1, y1 = -1;
    for (const [i] of stones) {
        const x = i % N, y = (i / N) | 0;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    // sát mép (≤ nearEdge đường) thì coi như chạm mép
    if (x0 <= nearEdge) x0 = 0; if (y0 <= nearEdge) y0 = 0;
    if (x1 >= N - 1 - nearEdge) x1 = N - 1; if (y1 >= N - 1 - nearEdge) y1 = N - 1;
    // khung chữ nhật (đường viền nằm trên cạnh khung; phía chạm mép bàn thì không có viền)
    const fx0 = x0 === 0 ? -1 : x0 - margin, fy0 = y0 === 0 ? -1 : y0 - margin;
    const fx1 = x1 === N - 1 ? N : x1 + margin, fy1 = y1 === N - 1 ? N : y1 + margin;
    if (fx0 < -1 || fy0 < -1 || fx1 > N || fy1 > N) return null;                 // không đủ chỗ cho viền
    const inside = (x, y) => x > fx0 && x < fx1 && y > fy0 && y < fy1;
    const onBorder = (x, y) => !inside(x, y) && x >= fx0 && x <= fx1 && y >= fy0 && y <= fy1;

    const region = [];
    for (let i = 0; i < N * N; i++) if (inside(i % N, (i / N) | 0)) region.push(i);
    if (region.length > N * N * 0.55) return null;                                // bài chiếm gần hết bàn: không lấp khung được

    // ---- đoán bên tấn công: quân ở xa mép (gần trung tâm) hơn thường là bên bao vây
    const height = (k) => N - Math.abs(k - (N - 1) / 2);
    let sum = 0;
    for (const [i, c] of stones) sum += c * (height(i % N) + height((i / N) | 0));
    const attacker = sum > 0 ? 1 : sum < 0 ? -1 : (black.length >= white.length ? 1 : -1);
    const defender = -attacker;

    const color = new Int8Array(N * N);       // màu quân khung (0 = không phải khung)
    const zone = new Int8Array(N * N);        // vùng: 0 trong bài, ±1 màu chủ đất ngoài
    // viền
    for (let i = 0; i < N * N; i++) if (onBorder(i % N, (i / N) | 0)) { zone[i] = attacker; }
    // phần ngoài: khoảng cách Chebyshev tới khung
    const dist = (i) => {
        const x = i % N, y = (i / N) | 0;
        const dx = x < fx0 ? fx0 - x : x > fx1 ? x - fx1 : 0;
        const dy = y < fy0 ? fy0 - y : y > fy1 ? y - fy1 : 0;
        return Math.max(dx, dy);
    };
    const outside = [];
    for (let i = 0; i < N * N; i++) if (!inside(i % N, (i / N) | 0) && !zone[i]) outside.push(i);
    // Chia đất ngoài sao cho komi ≈ 0 (mạng nơ-ron quen komi nhỏ):
    // bên thủ cần ≈ (đất ngoài + vùng bài − 5,5) / 2 điểm, lấy từ chỗ xa khung nhất (cách viền ≥ 3 đường,
    // để dải đất bên công sát viền đủ dày, có mắt).
    const O = outside.length + region.length === 0 ? 0 : (N * N - region.length);
    const defenseArea = Math.max(0, Math.round((O + region.length - 5.5) / 2));
    const far = outside.filter(i => dist(i) >= 3).sort((a, b) => dist(b) - dist(a) || a - b);
    const defSet = new Set(far.slice(0, defenseArea));
    for (const i of outside) zone[i] = defSet.has(i) ? defender : attacker;
    // dọn mảnh vụn: mỗi bên chỉ giữ các mảng lớn; mảnh nhỏ (< 12 ô) bị bao trong đất bên kia thì đổi chủ
    for (let pass = 0; pass < 3; pass++) {
        for (const c of [defender, attacker]) {
            const comps = components(outside.filter(i => zone[i] === c), i => zone[i] === c && !onBorder(i % N, (i / N) | 0));
            for (const comp of comps) {
                const touchesBorder = comp.some(i => nb(i).some(j => onBorder(j % N, (j / N) | 0)));
                if (comp.length < 12 && !(c === attacker && touchesBorder && comp.length >= 4)) for (const i of comp) zone[i] = -c;
            }
        }
    }

    // ---- đặt quân: ô "chẵn" có cả 4 láng giềng cùng chủ đất thì để trống làm mắt
    for (let i = 0; i < N * N; i++) {
        if (!zone[i]) continue;
        const x = i % N, y = (i / N) | 0;
        const isEye = (x + y) % 2 === 0 && !onBorder(x, y) && nb(i).every(j => zone[j] === zone[i]);
        if (!isEye) color[i] = zone[i];
    }
    // bảo đảm mắt thật: mắt không được kề ô trong vùng bài, mọi láng giềng phải là quân cùng màu
    for (let i = 0; i < N * N; i++) {
        if (!zone[i] || color[i]) continue;
        if (!nb(i).every(j => color[j] === zone[i])) color[i] = zone[i];
    }

    // ---- kiểm tra cuối: mọi nhóm quân khung phải có ≥ 2 mắt (khí nằm ngoài vùng bài)
    const inRegion = new Uint8Array(N * N);
    for (const i of region) inRegion[i] = 1;
    const probColor = new Int8Array(N * N);
    for (const [i, c] of stones) probColor[i] = c;
    const at = (i) => color[i] || probColor[i];
    for (let round = 0; round < 6; round++) {
        let changed = false;
        const seen = new Uint8Array(N * N);
        for (let s0 = 0; s0 < N * N; s0++) {
            if (!color[s0] || seen[s0]) continue;
            const c = color[s0], grp = [s0], libs = new Set();
            seen[s0] = 1;
            for (let k = 0; k < grp.length; k++) for (const j of nb(grp[k])) {
                if (at(j) === c && !seen[j]) { seen[j] = 1; grp.push(j); }
                else if (!at(j)) libs.add(j);
            }
            const eyes = [...libs].filter(l => !inRegion[l]);
            if (eyes.length >= 2) continue;
            changed = true;
            if (round < 4 && eyes.length) for (const e of eyes) color[e] = c;      // lấp mắt để nối vào nhóm bên cạnh
            else for (const g of grp) color[g] = -c;                              // vẫn yếu: đổi màu
        }
        if (!changed) break;
    }
    for (let i = 0; i < N * N; i++) if (color[i]) zone[i] = color[i];
    for (let i = 0; i < N * N; i++) if (zone[i] && !color[i]) zone[i] = nb(i).map(j => color[j]).find(Boolean) || zone[i];

    // ---- komi (luật Trung Quốc, tính quân + đất): nếu bên công chiếm TRỌN vùng bài thì bên công hơn 5,5 điểm.
    // Bên thủ giữ được Rd điểm trong vùng => bên công chỉ còn hơn 5,5 − 2·Rd: thủ sống (Rd ≥ 3) là thủ thắng.
    let outB = 0, outW = 0;
    for (let i = 0; i < N * N; i++) if (zone[i] === 1) outB++; else if (zone[i] === -1) outW++;
    const R = region.length;
    const komi = attacker === 1 ? outB + R - outW - 5.5 : 5.5 - outW - R + outB;
    if (Math.abs(komi) > 40) return null;          // không chia đất cân được -> không dùng khung (giữ đáp án sách)

    const addB = [], addW = [];
    for (let i = 0; i < N * N; i++) if (color[i] === 1) addB.push(i); else if (color[i] === -1) addW.push(i);
    return { black: addB, white: addW, region, attacker, komi, rect: { x0: fx0, y0: fy0, x1: fx1, y1: fy1 } };
}

function components(list, same) {
    const seen = new Set(), out = [];
    for (const s of list) {
        if (seen.has(s)) continue;
        const comp = [], st = [s];
        seen.add(s);
        while (st.length) {
            const i = st.pop();
            comp.push(i);
            for (const j of nb(i)) if (!seen.has(j) && same(j)) { seen.add(j); st.push(j); }
        }
        out.push(comp);
    }
    return out;
}
