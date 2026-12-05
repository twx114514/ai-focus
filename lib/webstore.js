// ===========================================================================
// 网页记录的落盘
//
// 从 main.js 抽出来的原因：这段逻辑原来只能靠"真启动一次应用、往端口 POST"
// 来验证，慢、要占端口、还会往用户自己的记录文件里写测试数据。
// 抽出来之后可以在临时目录里跑真实的读写，边界（跨天、上限、清理）都能测。
//
// 约定：
//   - 一天一个文件：web-reports/YYYY-MM-DD.json
//   - 用本地日期，不用 UTC。UTC 比北京时间慢 8 小时，用 UTC 会让早上 8 点前的
//     记录算到前一天，"今日报告"直接从上午 9 点才开始算
//   - 只留最近 N 天，超期文件删掉
// ===========================================================================
const fs = require('fs');
const path = require('path');

const DEFAULT_MAX = 2000;    // 单日上限。一条几十字节，2000 条也就 200KB
const DEFAULT_KEEP = 14;     // 超过 14 天的文件自动删掉，不无限膨胀

function dayKey(d) {
    const t = d || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}

/** @param {string} root userData 目录 */
function dir(root) {
    return path.join(root, 'web-reports');
}

function file(root, day) {
    return path.join(dir(root), (day || dayKey()) + '.json');
}

/**
 * 「同一条记录」的判定键：同一个站、同一段时长、同一秒内。
 *
 * 不用 at 的毫秒：三个事件并发结算时，三次 POST 的时间戳会差 1 毫秒
 * （实测 .808 / .808 / .807），按毫秒比会漏掉其中一条，合并后时长仍然翻倍。
 * 同一站、同样的秒数、落在同一秒里——这不可能是两次不同的观看
 */
function dupKey(it) {
    const ts = Date.parse(it.at || '') || 0;
    return String(it.host || '') + '|' + String(Number(it.seconds) || 0)
        + '|' + String(Math.floor(ts / 1000));
}

/**
 * 读某一天。文件不存在、内容坏了都当作"还没有记录"——
 * 这两种都是正常情况（第一次用、上次写盘被打断），不该拦着启动。
 *
 * 读的时候顺手去掉完全重复的条目：扩展在 2026-12-05 之前会把同一段观看
 * POST 三遍（三个事件同时结算），文件里就躺着三条一模一样的记录，
 * 界面合并后显示 126 秒。现在写入端已经挡住，但旧文件还在，
 * 不清理的话用户看到的时长永远偏大
 */
function load(root, day) {
    const d = day || dayKey();
    try {
        const arr = JSON.parse(fs.readFileSync(file(root, d), 'utf8'));
        if (Array.isArray(arr)) {
            const seen = new Set();
            const items = [];
            for (const it of arr) {
                if (!it) continue;
                const k = dupKey(it);
                if (seen.has(k)) continue;
                seen.add(k);
                items.push(it);
                if (items.length >= DEFAULT_MAX) break;
            }
            return { day: d, items };
        }
    } catch (e) { /* 当作空 */ }
    return { day: d, items: [] };
}

function save(root, day, items) {
    try {
        fs.mkdirSync(dir(root), { recursive: true });
        fs.writeFileSync(file(root, day), JSON.stringify(items));
        return true;
    } catch (e) {
        console.warn('[web] 记录写盘失败：', e.message);
        return false;
    }
}

/**
 * 把一条新记录放进列表头部。
 * 原地改传进来的数组，返回同一个引用——调用方（main.js）持有它当"今天这份"。
 *
 * 同一条重发只收一次。扩展那边三个事件（切标签、切窗口、标题变）可能同时
 * 触发结算，读到同一份状态，于是同一个「at + host + 秒数」被 POST 三遍。
 * 实测一次 42 秒的观看在文件里躺了三条，合并后显示 126 秒——用户看到的是
 * 「时长怎么翻了三倍」。扩展侧已经加了锁，这里再挡一道：不依赖对面守规矩
 */
function append(items, item, max) {
    const head = items[0];
    if (head && dupKey(head) === dupKey(item)) return items;
    items.unshift(item);
    const cap = Number(max) > 0 ? Number(max) : DEFAULT_MAX;
    if (items.length > cap) items.length = cap;
    return items;
}

/** 删掉超过 keepDays 的日文件。按文件修改时间判断，不看文件名里的日期 */
function purge(root, keepDays, nowMs) {
    const keep = Number(keepDays) > 0 ? Number(keepDays) : DEFAULT_KEEP;
    const now = Number(nowMs) || Date.now();
    const removed = [];
    try {
        const d = dir(root);
        if (!fs.existsSync(d)) return removed;
        const cutoff = now - keep * 86400000;
        for (const f of fs.readdirSync(d)) {
            if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) continue;
            const p = path.join(d, f);
            try {
                if (fs.statSync(p).mtimeMs < cutoff) { fs.unlinkSync(p); removed.push(f); }
            } catch (e) { /* 单个文件失败不影响其它 */ }
        }
    } catch (e) { /* 清理失败不影响使用 */ }
    return removed;
}

module.exports = { dayKey, dir, file, load, save, append, purge, DEFAULT_MAX, DEFAULT_KEEP };
