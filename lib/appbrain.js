'use strict';

// ===========================================================================
// appbrain.js —— 让大模型判断「这个软件是学习工具还是别的」
//
// 2026-11-25。上一轮的结论是「应用不该用 AI」，理由只有一个：能拿到的
// 只有进程名和窗口标题，信息量不够，模型会自信地瞎猜。拿到 exe 自带的
// ProductName / CompanyName 之后，这个理由不成立了——产品名是强标识，
// 接近域名的级别（'WPS Office' 和 'wps' 不是一回事，'Origin' 单独出现
// 分不清是 EA 的游戏平台还是 OriginLab 的科学绘图，带上厂商就分得清）。
//
// 2026-12-05 放开到三档：study / fun / neutral。
// 但有一条不能破：**AI 判出来的 fun 只用来标注，永远不进分心次数。**
// 扣分只能由确定的关键词表来扣（播放器、游戏平台，产品名一出现就定性）；
// 模型是猜的，猜错了不能扣用户的分。这条由 js/monitor.js 的 aiFun 保证，
// 不是靠这一层的返回值——这里只负责把「用途」说出来。
//
// 另外三道闸，和 siteai 同款：
//   1. 只问关键词表判不出的。能定性的不花钱再问一遍。
//   2. 同一款软件问一次，结论缓存 90 天（key = 产品名|厂商）。
//      软件不会天天改名，一个人电脑上的长尾软件一年也就几十个。
//   3. 失败进 10 分钟冷却，不会因为没网变成每秒一次的重试风暴。
//
// 隐私：只发产品名、厂商、文件描述。**不发窗口标题**——标题里有文件名、
// 聊天对象名，敏感度比产品名高一个量级。这也是这一层比「发标题」更该做的原因。
//
// 不 require electron，纯函数 + 闭包，check-appbrain.js 能直接跑单测。
// ===========================================================================

const STUDY = 'study';
const FUN = 'fun';
const NEUTRAL = 'neutral';

/** 归一化：小写、去商标符号、压缩空格。缓存键必须稳定，否则同一软件会问很多次 */
function clean(s) {
    return String(s || '')
        .toLowerCase()
        .replace(/[®™©]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** 缓存键。产品名为空就不问——没有标识的请求等于让模型盲猜 */
function appKey(product, company) {
    const p = clean(product);
    if (!p) return '';
    return p + '|' + clean(company);
}

// 系统组件、运行时、驱动、更新器。这些问了也只会得到一句废话，
// 还容易被判成 study，让记录里冒出「在 ApplicationFrameHost 里」
const SYS_RE = /operating system|windows|runtime|redistributable|driver|service|updater|update|installer|uninstall|crash|telemetry|\bhost\b|\bagent\b|helper|daemon/i;

/**
 * 该不该问。返回 true 表示「这是系统组件，别问」。
 *
 * 宁可多滤掉几个正常软件（漏判只是记录里少一行），也不要让系统窗口
 * 因为一句「Windows 系统组件」被模型判成学习工具。
 */
function looksLikeSystem(product, desc) {
    const s = (clean(product) + ' ' + clean(desc)).trim();
    if (!s) return true;
    return SYS_RE.test(s);
}

const HIT_FUN = /\bplay\b|\bgame\b|\bentertainment\b|\bfun\b|娱乐|游戏|视频|音乐|社交|直播/;
const HIT_STUDY = /\bstudy\b|\bwork\b|\bproductivity\b|\beducation\b|学习|办公|编程|写作|阅读|笔记|工程|设计|教育/;

/**
 * 解析模型回复。
 *
 * 只认明确的结论：先看第一个词是不是 study / fun（模型偶尔会带一句解释）。
 * 中文回答按关键词兜一层。两种词都沾（「可能是游戏也可能是办公工具」）
 * 就是「不知道」——不猜。
 *
 * @returns {'study'|'fun'|null}
 */
function parseReply(text) {
    const t = clean(text);
    if (!t) return null;

    const first = t.split(/[\s,.;:!?，。；：！？]/)[0];
    if (first === STUDY) return STUDY;
    if (first === FUN) return FUN;

    const f = HIT_FUN.test(t);
    const s = HIT_STUDY.test(t);
    if (f && !s) return FUN;
    if (s && !f) return STUDY;
    return null;
}

/**
 * @param {object} opts
 * @param {(product:string, company:string, desc:string)=>Promise<string>} opts.ask
 * @param {object} [opts.cache]  { "wps office|zhuhai kingsoft...": {c:'study', t:1700000000000} }
 * @param {()=>number} [opts.now]
 * @param {number} [opts.ttl]    结论有效期，默认 90 天
 * @param {number} [opts.retryMs] 失败后多久允许再试，默认 10 分钟
 * @param {number} [opts.max]    缓存上限
 */
function createAppBrain(opts) {
    const options = opts || {};
    const ask = options.ask;
    if (typeof ask !== 'function') throw new Error('createAppBrain 需要 ask 函数');

    const now = options.now || (() => Date.now());
    const ttl = Number(options.ttl) || 90 * 86400000;
    const retryMs = Number(options.retryMs) || 10 * 60000;
    const max = Number(options.max) || 400;

    const cache = {};
    if (options.cache && typeof options.cache === 'object') {
        Object.keys(options.cache).forEach((k) => {
            const v = options.cache[k];
            if (!v || typeof v !== 'object') return;
            // 只认 study / fun。历史缓存里可能混进别的值，一律作废
            const c = (v.c === STUDY || v.c === FUN) ? v.c : null;
            cache[k] = { c, t: Number(v.t) || 0 };
        });
    }

    const inflight = {};

    function shouldAsk(product, company) {
        const k = appKey(product, company);
        if (!k) return false;
        if (looksLikeSystem(product, '')) return false;
        const v = cache[k];
        if (!v) return true;
        if (v.c && now() - v.t < ttl) return false;
        if (!v.c && now() - v.t < retryMs) return false;
        return true;
    }

    function known(product, company) {
        const k = appKey(product, company);
        const v = cache[k];
        if (!v || !v.c) return null;
        return now() - v.t < ttl ? v.c : null;
    }

    function trim() {
        const keys = Object.keys(cache);
        if (keys.length <= max) return;
        keys.sort((a, b) => (cache[a].t || 0) - (cache[b].t || 0));
        keys.slice(0, keys.length - max).forEach((k) => { delete cache[k]; });
    }

    /**
     * 问一次。同一款软件并发调用只发一个请求。
     * @returns {Promise<'study'|null>}
     */
    async function classify(product, company, desc) {
        const k = appKey(product, company);
        if (!k) return null;

        const cached = known(product, company);
        if (cached) return cached;
        if (!shouldAsk(product, company)) return null;
        if (inflight[k]) return inflight[k];

        inflight[k] = (async () => {
            let cat = null;
            try {
                cat = parseReply(await ask(product, company, desc));
            } catch (e) {
                cat = null;   // 没 Key / 没网 / 额度用完，都当"没问出来"
            }
            cache[k] = { c: cat, t: now() };
            trim();
            delete inflight[k];
            return cat;
        })();

        return inflight[k];
    }

    return {
        classify,
        shouldAsk,
        known,
        cache,
        size: () => Object.keys(cache).length,
        snapshot: () => JSON.parse(JSON.stringify(cache)),
        _parseReply: parseReply,
    };
}

module.exports = {
    createAppBrain, parseReply, appKey, looksLikeSystem, clean,
    STUDY, FUN, NEUTRAL,
};
