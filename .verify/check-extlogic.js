// 扩展的计时模型（2026-12-04 重写后）
//
// 用户报：网页卡片里同一个 B 站视频记成 5 条（5/6/15/3/13 秒）。
// 根因是扩展「浏览器一失焦就 flush」，一次连续观看被切成好几段。
//
// 这个脚本不启动浏览器：把 background.js 塞进一个 mock 的 chrome 环境里跑，
// 直接触发它注册的那些监听器，看状态和上报对不对。
//
// 验五件事：
//   ① 打开一个站 → 建立计时，acc=0
//   ② 连续看到 60 秒 → 主动上报一条，累计清零，计时不断
//   ③ 浏览器失焦 → 只暂停（since=0），**不结算**
//   ④ 回到浏览器 → 继续走表
//   ⑤ 站内换视频（host 不变）→ 不结算；换到别的站 → 结算一次再重开
//
// 用法：node .verify/check-extlogic.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'extension', 'background.js'), 'utf8');

const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

// ---- mock chrome ----
const sent = [];
const sess = { cur: undefined, binge: undefined };
const handlers = {};
const alarms = {};

const chrome = {
    storage: {
        session: {
            // 要认 key：cur 是停留计时，binge 是「连续刷」计时，两个都得能读写
            get: async (k) => {
                if (typeof k === 'string') { const o = {}; o[k] = sess[k]; return o; }
                return { cur: sess.cur, binge: sess.binge };
            },
            set: async (o) => {
                if ('cur' in o) sess.cur = o.cur;
                if ('binge' in o) sess.binge = o.binge;
            },
            remove: async (k) => {
                if (k === 'cur') delete sess.cur;
                if (k === 'binge') delete sess.binge;
            },
        },
        local: {
            get: async (d) => Object.assign({}, d),
            set: async () => { },
        },
    },
    tabs: {
        onActivated: { addListener: (f) => { handlers.activated = f; } },
        onUpdated: { addListener: (f) => { handlers.updated = f; } },
        onRemoved: { addListener: (f) => { handlers.removed = f; } },
        query: async () => [{ id: 1, url: 'https://www.bilibili.com/video/BV1', title: '视频一' }],
        get: async (id) => ({ id: id, url: 'https://www.bilibili.com/video/BV1', title: '视频一' }),
        update: async () => { },
    },
    windows: {
        onFocusChanged: { addListener: (f) => { handlers.focus = f; } },
        WINDOW_ID_NONE: -1,
    },
    alarms: {
        onAlarm: { addListener: (f) => { handlers.alarm = f; } },
        get: async (n) => alarms[n] || null,
        create: async (n, o) => { alarms[n] = o; },
    },
    runtime: {
        getURL: (p) => 'chrome-extension://fake/' + p,
        getManifest: () => ({ version: '1.1.0' }),
        onMessage: { addListener: () => { } },
        onInstalled: { addListener: () => { } },
    },
};

const ctx = {
    chrome,
    console,
    Date,
    URL,
    setTimeout,
    clearTimeout,
    AbortController,
    fetch: async (url, opts) => {
        try { sent.push(JSON.parse(opts.body)); } catch (e) { }
        return { ok: true };
    },
};
vm.createContext(ctx);
vm.runInContext(src, ctx);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// presence 和 binge 也走同一个 send，只看「停留记录」
const stays = () => sent.filter((x) => !x.kind);
const binges = () => sent.filter((x) => x.kind === 'binge');

function tabOf(url, title) {
    return { id: 1, url: url, title: title || '', active: true };
}

(async () => {
    // 等顶层的 ensureAlarm 跑完
    await wait(50);

    // ---------- A. 打开 B 站 ----------
    await handlers.updated(1, { url: 'https://www.bilibili.com/video/BV1' },
        tabOf('https://www.bilibili.com/video/BV1', '视频一_哔哩哔哩'));
    ok('打开一个站就建立计时', sess.cur && sess.cur.host === 'bilibili.com', JSON.stringify(sess.cur));
    ok('计时从 0 开始（acc=0）', sess.cur && sess.cur.acc === 0, String(sess.cur && sess.cur.acc));
    ok('开始计时（since 有值）', sess.cur && sess.cur.since > 0, String(sess.cur && sess.cur.since));

    // ---------- B. 连续满 60 秒 → 主动上报 ----------
    sent.length = 0;
    sess.cur.since = Date.now() - 60000;   // 假装已经看了 60 秒
    handlers.alarm({ name: 'guard' });
    await wait(80);

    const first = stays();
    ok('连续满 60 秒主动上报一条', first.length === 1, JSON.stringify(first));
    ok('上报的时长约 60 秒', first[0] && Math.abs(first[0].seconds - 60) <= 2,
        first[0] ? String(first[0].seconds) : '—');
    ok('上报后累计清零、计时不断',
        sess.cur && sess.cur.acc === 0 && sess.cur.since > 0,
        JSON.stringify({ acc: sess.cur && sess.cur.acc, since: sess.cur && sess.cur.since }));

    // ---------- C. 浏览器失焦 → 只暂停，不结算 ----------
    sent.length = 0;
    // 又看了 30 秒再失焦（acc 存的是毫秒，靠拨 since 模拟）
    sess.cur.since = Date.now() - 30000;
    const beforePause = sess.cur.acc;
    await handlers.focus(-1);
    ok('失焦只暂停，不结算', stays().length === 0, JSON.stringify(stays()));
    ok('暂停时把这一段记进 acc', Boolean(sess.cur) && sess.cur.acc > beforePause,
        sess.cur ? String(sess.cur.acc) : '状态被清空了');
    ok('暂停后 since 归零', Boolean(sess.cur) && sess.cur.since === 0,
        sess.cur ? String(sess.cur.since) : '状态被清空了');

    // ---------- D. 回到浏览器 → 继续走表 ----------
    await handlers.focus(1);
    ok('回到浏览器继续计时', Boolean(sess.cur) && sess.cur.since > 0,
        sess.cur ? String(sess.cur.since) : '状态被清空了');
    ok('回到浏览器不新起一条', stays().length === 0, JSON.stringify(stays()));

    // ---------- E. 站内换视频（host 不变）→ 不结算 ----------
    sent.length = 0;
    const accBefore = sess.cur.acc;
    await handlers.updated(1, { url: 'https://www.bilibili.com/video/BV2' },
        tabOf('https://www.bilibili.com/video/BV2', '视频二_哔哩哔哩'));
    ok('站内换视频不结算', stays().length === 0, JSON.stringify(stays()));
    ok('站内换视频保留累计',
        Boolean(sess.cur) && sess.cur.acc === accBefore && sess.cur.host === 'bilibili.com',
        JSON.stringify(sess.cur || null));
    ok('标题跟着换', Boolean(sess.cur) && /视频二/.test(sess.cur.title),
        sess.cur ? sess.cur.title : '状态被清空了');

    // ---------- F. 换到别的站 → 结算一次 ----------
    // 站内又看了 90 秒，然后切去知乎
    sess.cur.since = Date.now() - 90000;
    sent.length = 0;
    await handlers.updated(1, { url: 'https://www.zhihu.com/question/1' },
        tabOf('https://www.zhihu.com/question/1', '某个问题 - 知乎'));
    const afterSwitch = stays();
    ok('换站时把上一段结算掉', afterSwitch.length === 1, JSON.stringify(afterSwitch));
    ok('结算的是 B 站那段', afterSwitch[0] && afterSwitch[0].host === 'bilibili.com',
        afterSwitch[0] ? afterSwitch[0].host : '—');
    ok('结算后开始记新站', sess.cur && sess.cur.host === 'zhihu.com', JSON.stringify(sess.cur));

    // ---------- G. 关标签页 → 结算 ----------
    sess.cur.since = Date.now() - 10000;
    sent.length = 0;
    await handlers.removed(1);
    ok('关掉自己那条标签就结算', stays().length === 1, JSON.stringify(stays()));
    ok('结算后状态清空', !sess.cur, JSON.stringify(sess.cur));

    // ---------- H. 同一毫秒多个事件 → 只结算一次 ----------
    //
    // 切标签、切窗口、标题变可能在同一毫秒都决定「该结算了」，而 getState()
    // 是异步的：三个回调各自读到同一份状态，各自清空，于是同一段观看被
    // POST 三遍。实测 42 秒的视频在记录文件里躺了三条，合并后显示 126 秒
    await handlers.updated(1, { url: 'https://www.bilibili.com/video/BV3' },
        tabOf('https://www.bilibili.com/video/BV3', '视频三_哔哩哔哩'));
    if (sess.cur) sess.cur.since = Date.now() - 20000;
    sent.length = 0;
    await Promise.all([
        handlers.removed(1),
        handlers.updated(1, { url: 'https://www.zhihu.com/question/2' },
            tabOf('https://www.zhihu.com/question/2', '问题二 - 知乎')),
        handlers.activated({ tabId: 1 }),
    ]);
    ok('同一毫秒多个事件只结算一次', stays().length === 1, JSON.stringify(stays()));

    // ---------- I. 连续刷计时跟着浏览器暂停 ----------
    //
    // 用户报：B 站挂在后台去干活，15 分钟后收到一条「连续刷 15 分钟」。
    // 原来「连续刷」按墙上时间走，失焦只停了停留计时，没停它
    await handlers.updated(1, { url: 'https://www.bilibili.com/video/BV4' },
        tabOf('https://www.bilibili.com/video/BV4', '视频四_哔哩哔哩'));
    sess.binge.since = Date.now() - 10 * 60000;   // 已经看了 10 分钟
    await handlers.focus(-1);                     // 切到别的应用
    ok('失焦时连续刷计时也停',
        Boolean(sess.binge) && sess.binge.since === 0 && sess.binge.acc >= 10 * 60000 - 100,
        JSON.stringify(sess.binge || null));

    sent.length = 0;
    await handlers.alarm({ name: 'guard' });
    await wait(80);
    ok('挂在后台不算连续刷', binges().length === 0, JSON.stringify(binges()));

    await handlers.focus(1);
    sess.binge.acc = 5 * 60000;                   // 前台已经看了 5 分钟
    sess.binge.since = Date.now() - 11 * 60000;   // 又看了 11 分钟
    sent.length = 0;
    await handlers.alarm({ name: 'guard' });
    await wait(80);
    ok('回到前台继续累计，满 15 分钟才报', binges().length === 1, JSON.stringify(binges()));
    ok('报的分钟数按累计算', binges()[0] && binges()[0].minutes >= 15,
        binges()[0] ? String(binges()[0].minutes) : '—');

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-extlogic.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    process.exit(fail === 0 ? 0 : 1);
})();
