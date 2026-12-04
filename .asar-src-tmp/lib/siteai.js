'use strict';

// ===========================================================================
// siteai.js —— 让大模型判断「这个网站是学习还是娱乐」
//
// 为什么需要它：扩展里的规则表只能覆盖已知域名（B 站、知网、GitHub…）。
// 世界上的站点是无限的，规则判不出来的一律落到 neutral，而 neutral 在报告里
// 等于「今天有一段不知道在干嘛」。模型恰好擅长这件事：给域名 + 标题，
// 判断用途，不需要读页面内容。
//
// 三条边界（都跟钱和信任有关）：
//   1. 只问判不出来的。规则能定的不花钱再问一遍。
//   2. 一个域名只问一次，结论缓存 30 天。同一个人一天开 20 次同一站，
//      只有第一次会发请求。
//   3. 问失败（没网、没 Key、模型胡说）就当没问过，10 分钟后再试；
//      连续失败不会变成每秒一次的重试风暴。
//
// 隐私：发出去的只有「域名 + 标题」，且只发给用户自己在设置里配的那家
// 服务商。不发 URL 路径、不发页面内容、不发 Cookie。
//
// 这个文件不 require electron，纯函数 + 一个闭包状态机，
// 所以 .verify/check-site.js 能直接 require 它跑单测，不用起窗口。
// ===========================================================================

const WORK = 'work';
const PLAY = 'play';
const NEUTRAL = 'neutral';

/** 域名归一：小写、去 www.、去端口。缓存键必须稳定，否则 www 和裸域会各问一次 */
function normalizeHost(host) {
    return String(host || '')
        .trim()
        .toLowerCase()
        .replace(/:\d+$/, '')
        .replace(/^www\./, '');
}

/**
 * 解析模型回复。
 *
 * 提示词要求只回一个词，但模型不一定听话：「这是娱乐网站」「play」都出现过。
 * 规则：work / play 两个词都出现或都不出现 → 判不出来，返回 null。
 * 宁可留 neutral，也不要把「work and play」猜成其中一边。
 *
 * @returns {'work'|'play'|null}
 */
function parseReply(text) {
    const t = String(text || '').toLowerCase();
    if (!t) return null;

    const hitWork = /\bwork\b|学习|工作|文档|教程|论文|编程|代码|课程|资料/.test(t);
    const hitPlay = /\bplay\b|娱乐|游戏|视频|影视|短视频|社交|直播|购物|小说/.test(t);

    if (hitWork && !hitPlay) return WORK;
    if (hitPlay && !hitWork) return PLAY;
    return null;
}

/**
 * @param {object} opts
 * @param {(host:string, title:string)=>Promise<string>} opts.ask  真正发请求的函数
 * @param {object} [opts.cache]  上次落盘的缓存 {host: {c, t}}
 * @param {()=>number} [opts.now] 取当前时间，测试用
 * @param {number} [opts.ttl]     结论有效期，默认 30 天
 * @param {number} [opts.retryMs] 失败后多久允许再试，默认 10 分钟
 * @param {number} [opts.max]     缓存上限
 */
function createSiteBrain(opts) {
    const options = opts || {};
    const ask = options.ask;
    if (typeof ask !== 'function') throw new Error('createSiteBrain 需要 ask 函数');

    const now = options.now || (() => Date.now());
    const ttl = Number(options.ttl) || 30 * 86400000;
    const retryMs = Number(options.retryMs) || 10 * 60000;
    const max = Number(options.max) || 600;

    const cache = {};
    if (options.cache && typeof options.cache === 'object') {
        Object.keys(options.cache).forEach((h) => {
            const v = options.cache[h];
            if (!v || typeof v !== 'object') return;
            const c = v.c === WORK || v.c === PLAY ? v.c : null;
            cache[normalizeHost(h)] = { c, t: Number(v.t) || 0 };
        });
    }

    const inflight = {};

    /** 这个域名还要不要问 */
    function shouldAsk(host) {
        const h = normalizeHost(host);
        if (!h) return false;
        const v = cache[h];
        if (!v) return true;
        if (v.c && now() - v.t < ttl) return false;   // 有结论且没过期
        if (!v.c && now() - v.t < retryMs) return false; // 刚失败过
        return true;
    }

    /** 已知结论（没过期）才返回，否则 null */
    function known(host) {
        const h = normalizeHost(host);
        const v = cache[h];
        if (!v || !v.c) return null;
        return now() - v.t < ttl ? v.c : null;
    }

    function trim() {
        const keys = Object.keys(cache);
        if (keys.length <= max) return;
        // 按时间从旧到新排队，丢最旧的。缓存只是省钱用的，丢了最多再问一次
        keys.sort((a, b) => (cache[a].t || 0) - (cache[b].t || 0));
        keys.slice(0, keys.length - max).forEach((k) => { delete cache[k]; });
    }

    /**
     * 问一次。同一域名并发调用只发一个请求。
     * @returns {Promise<'work'|'play'|null>}
     */
    async function classify(host, title) {
        const h = normalizeHost(host);
        if (!h) return null;

        const cached = known(h);
        if (cached) return cached;
        if (!shouldAsk(h)) return null;
        if (inflight[h]) return inflight[h];

        inflight[h] = (async () => {
            let cat = null;
            try {
                cat = parseReply(await ask(h, title));
            } catch (e) {
                cat = null;   // 网络/额度/Key 出错，都当"没问出来"
            }
            // 成功失败都记时间戳：失败也要进入冷却，否则每来一条上报就重试一次
            cache[h] = { c: cat, t: now() };
            trim();
            delete inflight[h];
            return cat;
        })();

        return inflight[h];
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

module.exports = { createSiteBrain, parseReply, normalizeHost, WORK, PLAY, NEUTRAL };
