// AI 判断软件用途的单元测试：纯 Node，不起窗口、不发请求
//
// 2026-12-05 起模型可以答 fun，但 fun 只当标签：monitor 里它不改 category，
// 记录仍走 app 类型（counted=false）。所以这里既测「能判娱乐」，
// 也测「判成娱乐不会变成 fun 分类」。
const B = require('../lib/appbrain');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};

// --- 接线：这条链要真的通，不然单测全绿也没用 ---
const preloadSrc = read('preload.js');
const mainSrc = read('main.js');
const monSrc = read('js/monitor.js');
const htmlSrc = read('index.html');

ok('preload 暴露了 classifyApp', /classifyApp:\s*\(p\)/.test(preloadSrc));
ok('preload 走的是 app:ai-classify 通道', /app:ai-classify/.test(preloadSrc));
ok('主进程注册了 app:ai-classify', /ipcMain\.handle\('app:ai-classify'/.test(mainSrc));
ok('主进程这条通道受 AI 总开关管着',
    /ipcMain\.handle\('app:ai-classify'[\s\S]{0,400}siteAiEnabled/.test(mainSrc));
ok('主进程会用 appbrain 模块', /require\('\.\/lib\/appbrain'\)/.test(mainSrc));
ok('monitor 真的会问', /window\.host\.classifyApp\(/.test(monSrc));
ok('只在 other 且拿到产品名时才问',
    /category0 === 'other' && meta && meta\.product/.test(monSrc));
ok('monitor 暴露 resetAppUse（切开关要用）', /resetAppUse/.test(monSrc));
ok('设置页文案说明软件也走这条路', /站点和软件/.test(htmlSrc));

// --- 缓存键 ---
ok('缓存键 = 产品名|厂商',
    B.appKey('WPS Office', 'Zhuhai Kingsoft') === 'wps office|zhuhai kingsoft',
    B.appKey('WPS Office', 'Zhuhai Kingsoft'));
ok('大小写和商标符号不影响键',
    B.appKey('Microsoft® Windows®', 'MS') === B.appKey('microsoft windows', 'ms'));
ok('产品名为空就没有键（不发盲猜请求）', B.appKey('', 'Some Co') === '');

// --- 解析回复：三档，但含糊不猜 ---
ok('回复 study → 采纳', B.parseReply('study') === 'study');
ok('回复 Study. → 采纳', B.parseReply('Study.') === 'study');
ok('回复中文「学习软件」→ 采纳', B.parseReply('这是一个学习软件') === 'study');
ok('回复 fun → 采纳（只作标签）', B.parseReply('fun') === 'fun');
ok('回复 game → 采纳为 fun', B.parseReply('this is a game') === 'fun');
ok('回复 neutral → 不采纳', B.parseReply('neutral') === null);
ok('含糊（既说游戏又说学习）→ 不采纳',
    B.parseReply('could be a game or a study tool') === null);
ok('空回复 → 不采纳', B.parseReply('') === null);

// --- 关键约束：判成 fun 也不能变成 fun 分类（那会扣分）---
ok('monitor 不把 AI 的 fun 写进 category',
    /ai === 'fun'\)\s*aiFun = true/.test(monSrc) && !/category0 = ai;/.test(monSrc));
ok('AI 判娱乐的记录写成标注',
    /AI 判为娱乐/.test(monSrc) && /type === 'app'/.test(monSrc));
ok('缓存里 fun 能存下来（下次不用再问）', (() => {
    const b = B.createAppBrain({ ask: async () => 'fun' });
    return b._parseReply('fun') === 'fun';
})());

// --- 系统组件：问了也是浪费，还可能被答成 study ---
ok('Windows 系统描述算系统组件',
    B.looksLikeSystem('Microsoft® Windows® Operating System', 'Application Frame Host') === true);
ok('驱动/更新器算系统组件',
    B.looksLikeSystem('Intel Driver Updater', '') === true);
ok('WPS 不算系统组件', B.looksLikeSystem('WPS Office', 'WPS Office') === false);
ok('产品名为空算系统组件（不发请求）', B.looksLikeSystem('', '') === true);

// --- 状态机 ---
(async () => {
    let calls = 0;
    const brain = B.createAppBrain({
        ask: async (product) => {
            calls += 1;
            return product === 'WPS Office' ? 'study' : 'this is a video player';
        },
        cache: {},
        now: () => 1000,
    });

    const c1 = await brain.classify('WPS Office', 'Kingsoft', 'WPS Office');
    ok('第一次问 → 得到 study', c1 === 'study', c1);
    ok('确实发了请求', calls === 1, calls);

    const c2 = await brain.classify('WPS Office', 'Kingsoft', 'WPS Office');
    ok('第二次走缓存，不再发请求', c2 === 'study' && calls === 1, `calls=${calls}`);

    const c3 = await brain.classify('PotPlayer', 'Daum', 'PotPlayer');
    ok('模型说「播放器」→ 不采纳', c3 === null, c3);
    ok('这次发了请求', calls === 2, calls);

    const c4 = await brain.classify('PotPlayer', 'Daum', 'PotPlayer');
    ok('判不出来也有缓存，10 分钟内不再问', c4 === null && calls === 2, `calls=${calls}`);

    // 并发去重：同一款软件同时来五次，只发一个请求
    let burst = 0;
    const b2 = B.createAppBrain({
        ask: async () => { burst += 1; return 'study'; },
        cache: {}, now: () => 1000,
    });
    await Promise.all([
        b2.classify('Typora', 'Typora', ''),
        b2.classify('Typora', 'Typora', ''),
        b2.classify('Typora', 'Typora', ''),
    ]);
    ok('并发只发一个请求', burst === 1, burst);

    // 系统组件不该被问
    let sys = 0;
    const b3 = B.createAppBrain({
        ask: async () => { sys += 1; return 'study'; },
        cache: {}, now: () => 1000,
    });
    const s = await b3.classify('Microsoft® Windows® Operating System', 'Microsoft Corporation', '');
    ok('系统组件直接不问', s === null && sys === 0, `calls=${sys}`);

    // 落盘缓存里混进 play 的历史值要作废
    const b4 = B.createAppBrain({
        ask: async () => 'study',
        cache: { 'old app|co': { c: 'play', t: 999 } },
        now: () => 1000,
    });
    ok('历史缓存里的 play 一律作废', b4.known('old app', 'co') === null);

    console.log('\n===== 结果 =====');
    let fail = 0;
    results.forEach((r) => {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    });
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    process.exit(fail === 0 ? 0 : 1);
})();
