// 用 mock 的 chrome API 跑 background.js 的事件序列，验证扩展逻辑。
// 不需要真的 Chrome——background.js 是纯事件驱动，只要把 chrome.* 替身给足。
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');

// ---- 可控时钟：所有"过了多少秒"的判断都靠它 ----
let NOW = 1_700_000_000_000;
class FakeDate extends Date {
    constructor(...a) {
        if (a.length === 0) super(NOW);
        else super(...a);
    }
    static now() { return NOW; }
}
const advance = (sec) => { NOW += sec * 1000; };

// ---- chrome 替身 ----
const session = new Map();
const local = new Map([['enabled', true], ['block', false]]);
const reports = [];
// presence 是「此刻这个标签页是什么」的心跳，不是一段停留记录。
// 单独收：否则每条按"上报几条"断言的用例都会被心跳带偏
const presences = [];
const updates = [];
const alarmCreated = [];

const hooks = { activated: null, updated: null, removed: null, focus: null, alarm: null };

const tabs = {
    1: { id: 1, url: 'https://www.bilibili.com/video/BV1', title: '哔哩哔哩', active: true },
    2: { id: 2, url: 'https://github.com/a/b', title: 'GitHub', active: true },
    3: { id: 3, url: 'https://www.douyin.com/', title: '抖音', active: true },
    4: { id: 4, url: 'https://example.com/x', title: 'Example', active: true },
};

const chrome = {
    storage: {
        session: {
            get: async (k) => ({ [k]: session.get(k) }),
            set: async (o) => { Object.keys(o).forEach((k) => session.set(k, o[k])); },
            remove: async (k) => { session.delete(k); },
        },
        local: {
            get: async (defs) => {
                if (typeof defs === 'string') return { [defs]: local.get(defs) };
                const out = {};
                Object.keys(defs || {}).forEach((k) => {
                    out[k] = local.has(k) ? local.get(k) : defs[k];
                });
                return out;
            },
            set: async (o) => { Object.keys(o).forEach((k) => local.set(k, o[k])); },
        },
    },
    tabs: {
        onActivated: { addListener: (fn) => { hooks.activated = fn; } },
        onUpdated: { addListener: (fn) => { hooks.updated = fn; } },
        onRemoved: { addListener: (fn) => { hooks.removed = fn; } },
        get: async (id) => tabs[id],
        query: async () => [tabs[1]],
        update: async (id, opts) => { updates.push({ id, url: opts.url }); },
        goBack: async () => { },
        getCurrent: (cb) => cb({ id: 1 }),
    },
    windows: {
        WINDOW_ID_NONE: -1,
        onFocusChanged: { addListener: (fn) => { hooks.focus = fn; } },
    },
    alarms: {
        onAlarm: { addListener: (fn) => { hooks.alarm = fn; } },
        get: async () => ({ name: 'guard' }),      // 假装已存在，防止反复 create
        create: async (name, opts) => { alarmCreated.push({ name, opts }); },
    },
    runtime: {
        getURL: (p) => 'chrome-extension://abc/' + p,
        onMessage: { addListener: () => { } },
        onInstalled: { addListener: () => { } },
    },
};

const sandbox = {
    chrome,
    fetch: async (url, opts) => {
        const body = JSON.parse(opts.body);
        if (body.kind === 'presence') presences.push(body);
        else reports.push(body);
        return { ok: true };
    },
    URL, Date: FakeDate, Math, JSON, console,
    setTimeout, clearTimeout, AbortController, Promise,
};
vm.createContext(sandbox);
vm.runInContext(CODE, sandbox, { filename: 'background.js' });

// ---- 断言 ----
const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};
const spin = () => new Promise((r) => setTimeout(r, 30));   // 让 await 链跑完

(async () => {
    // 1. 激活 B 站，开始计时
    await hooks.activated({ tabId: 1 });
    await spin();
    const st1 = session.get('cur');
    ok('激活标签页后开始计时', st1 && st1.host === 'bilibili.com', st1 ? st1.host : '无 state');
    ok('B 站被判为娱乐', st1 && st1.category === 'play', st1 ? st1.category : '-');

    // 2. 10 秒后标题变了（换视频）—— 不该重置计时
    const since0 = st1.since;
    advance(10);
    tabs[1].title = '新视频标题 - 哔哩哔哩';
    await hooks.updated(1, { title: tabs[1].title }, tabs[1]);
    await spin();
    const st2 = session.get('cur');
    ok('标题变化不重置计时起点', st2 && st2.since === since0, st2 ? 'since ' + (st2.since === since0 ? '未变' : '被重置') : '无 state');
    ok('标题变化后标题已更新', st2 && /新视频标题/.test(st2.title), st2 ? st2.title : '-');
    ok('标题变化没有产生上报', reports.length === 0, '上报 ' + reports.length + ' 条');

    // 3. 又过 50 秒切到 GitHub —— 应上报一整段 60 秒
    advance(50);
    await hooks.activated({ tabId: 2 });
    await spin();
    ok('切换标签页时结算上报', reports.length === 1, '上报 ' + reports.length + ' 条');
    ok('切页同时报一条 presence（此刻在哪），不走停留记录',
        presences.length >= 1 && presences.some((p) => p.host === 'github.com'),
        JSON.stringify(presences.map((p) => p.host)));
    ok('presence 不带秒数（它不是一段停留）',
        presences.every((p) => p.seconds === undefined));
    ok('presence 带分类，应用据此判娱乐/学习',
        presences.some((p) => p.category === 'work'), JSON.stringify(presences.map((p) => p.category)));
    const r1 = reports[0];
    ok('上报秒数跨过标题变化累计（60 秒）', r1 && r1.seconds === 60, r1 ? r1.seconds + ' 秒' : '-');
    ok('上报内容只含域名和标题', r1 && r1.host === 'bilibili.com' && !('url' in r1), r1 ? Object.keys(r1).join(',') : '-');
    ok('GitHub 被判为学习', session.get('cur').category === 'work', session.get('cur').category);

    // 4. 关闭一个无关标签页 —— 不该结算 GitHub 那段
    advance(10);
    await hooks.removed(99);
    await spin();
    ok('关闭无关标签页不结算', reports.length === 1, '上报 ' + reports.length + ' 条');
    ok('关闭无关标签页后仍在计时', session.get('cur') && session.get('cur').tabId === 2,
        session.get('cur') ? 'tabId ' + session.get('cur').tabId : 'state 被清空');

    // 5. 关闭自己的标签页 —— 应结算
    advance(10);
    await hooks.removed(2);
    await spin();
    ok('关闭自己所在标签页要结算', reports.length === 2, '上报 ' + reports.length + ' 条');
    ok('结算秒数正确（20 秒）', reports[1] && reports[1].seconds === 20, reports[1] ? reports[1].seconds + ' 秒' : '-');

    // 6. 拦截：开启开关，看抖音 95 秒后 alarm 应跳转
    local.set('block', true);
    await hooks.activated({ tabId: 3 });
    await spin();
    advance(60);
    await hooks.alarm({ name: 'guard' });
    await spin();
    ok('未到 90 秒不跳转', updates.length === 0, '跳转 ' + updates.length + ' 次');

    advance(35);   // 累计 95 秒
    await hooks.alarm({ name: 'guard' });
    await spin();
    ok('超过 90 秒触发跳转', updates.length === 1, '跳转 ' + updates.length + ' 次');
    ok('跳到的是提示页', updates[0] && /blocked\.html$/.test(updates[0].url), updates[0] ? updates[0].url : '-');
    ok('跳转后清空状态，不会反复跳', session.get('cur') === undefined, session.get('cur') ? '仍有 state' : '已清空');

    // 7. 停留不足 3 秒不记录
    const before = reports.length;
    await hooks.activated({ tabId: 4 });
    await spin();
    advance(2);
    await hooks.activated({ tabId: 1 });
    await spin();
    ok('不足 3 秒的切换不上报', reports.length === before, '新增 ' + (reports.length - before) + ' 条');

    // 8. 关掉总开关后不上报
    local.set('enabled', false);
    await hooks.activated({ tabId: 2 });
    await spin();
    advance(30);
    const before2 = reports.length;
    await hooks.activated({ tabId: 1 });
    await spin();
    ok('总开关关闭后不上报', reports.length === before2, '新增 ' + (reports.length - before2) + ' 条');

    // 9. alarm 只创建一次（不该在每次唤醒时重置倒计时）
    ok('alarm 没有被反复创建', alarmCreated.length === 0, '创建 ' + alarmCreated.length + ' 次（已存在应跳过）');

    // ---- 输出 ----
    console.log('\n===== 扩展逻辑验证 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    process.exit(fail === 0 ? 0 : 1);
})();
