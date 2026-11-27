// AI 判站（站点用途判定）的验收（2026-11-21 第二次实测第 2 条）
//
// 用户原话：「能否采用 AI 对站点进行判断」。
//
// 这件事真正难的不是"能不能调通模型"，而是别把它做成花钱机器：
//   同一域名问几次？失败会不会重试风暴？判不出来会不会瞎猜？
// 所以这个脚本把判定逻辑当纯函数测，一张 Key 都不用配：
//   lib/siteai.js 不 require electron，这里直接 require 它。
//
// 用法：node .verify/check-siteai.js
// （唯一不需要起窗口的验收脚本，因为被测代码本来就不碰 DOM）
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const out = [];
const log = (s) => { out.push(s); };
let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
    if (cond) { pass += 1; log(`PASS  ${name}${extra ? '  ' + extra : ''}`); }
    else { fail += 1; log(`FAIL  ${name}${extra ? '  ' + extra : ''}`); }
};

const siteai = require(path.join(ROOT, 'lib', 'siteai.js'));
const { createSiteBrain, parseReply, normalizeHost } = siteai;

(async function main() {
    log('---- 一、回复解析：宁可留 neutral，不要瞎猜 ----');

    ok('只回 work', parseReply('work') === 'work');
    ok('只回 play', parseReply('play') === 'play');
    ok('回 neutral → 判不出来', parseReply('neutral') === null);
    ok('空回复 → 判不出来', parseReply('') === null);
    ok('中文「娱乐网站」→ play', parseReply('这是娱乐网站') === 'play');
    ok('中文「学习资料」→ work', parseReply('学习资料') === 'work');
    // 两个词都出现 = 模型没给出结论，猜任何一边都会污染统计
    ok('work 和 play 同时出现 → 判不出来', parseReply('work or play') === null);
    ok('大写也认', parseReply('PLAY') === 'play');
    ok('带标点也认', parseReply('play。') === 'play');

    log('');
    log('---- 二、域名归一：缓存键必须稳定 ----');

    ok('去掉 www.', normalizeHost('www.bilibili.com') === 'bilibili.com');
    ok('去掉端口', normalizeHost('Bilibili.com:443') === 'bilibili.com', normalizeHost('Bilibili.com:443'));
    ok('空值不炸', normalizeHost(null) === '');

    log('');
    log('---- 三、缓存与冷却：同一站只问一次 ----');

    let calls = 0;
    let clock = 1000;
    const brain = createSiteBrain({
        ask: async () => { calls += 1; return 'play'; },
        now: () => clock,
    });

    ok('没见过的域名要问', brain.shouldAsk('douyin.com') === true);
    const c1 = await brain.classify('douyin.com', '抖音');
    ok('第一次问出结论', c1 === 'play', String(c1));
    ok('问了一次', calls === 1, String(calls));

    const c2 = await brain.classify('douyin.com', '抖音');
    ok('第二次走缓存，不再发请求', c2 === 'play' && calls === 1, `calls=${calls}`);
    ok('known() 能读到结论', brain.known('douyin.com') === 'play');

    clock += 31 * 86400000;   // 过了 31 天
    ok('结论 30 天过期，过期后重新问', brain.shouldAsk('douyin.com') === true);
    await brain.classify('douyin.com', '抖音');
    ok('过期后确实又发了一次', calls === 2, `calls=${calls}`);

    log('');
    log('---- 四、失败处理：不重试风暴，也不留假结论 ----');

    let failCalls = 0;
    let t2 = 1000;
    const bad = createSiteBrain({
        ask: async () => { failCalls += 1; throw new Error('NETWORK'); },
        now: () => t2,
    });

    const r1 = await bad.classify('unknown.edu.cn', '某某学院');
    ok('请求失败 → 返回 null，不抛异常', r1 === null);
    ok('失败也算一次尝试', failCalls === 1, String(failCalls));
    ok('失败后 10 分钟内不再问', bad.shouldAsk('unknown.edu.cn') === false);
    t2 += 11 * 60000;
    ok('10 分钟后允许重试', bad.shouldAsk('unknown.edu.cn') === true);
    ok('失败不会被记成"已判定"', bad.known('unknown.edu.cn') === null);

    log('');
    log('---- 五、并发与容量 ----');

    let slowCalls = 0;
    const slow = createSiteBrain({
        ask: async () => {
            slowCalls += 1;
            await new Promise((r) => setTimeout(r, 60));
            return 'work';
        },
    });
    // 一次开十个标签页落在同一个域名上，应该只发一个请求
    const both = await Promise.all([
        slow.classify('github.com', 'a'),
        slow.classify('github.com', 'b'),
        slow.classify('github.com', 'c'),
    ]);
    ok('同域名并发只发一个请求', slowCalls === 1, String(slowCalls));
    ok('三个调用都拿到同一个结论', both.every((x) => x === 'work'), JSON.stringify(both));

    let n = 0;
    const capped = createSiteBrain({
        ask: async () => { n += 1; return 'work'; },
        now: () => 1000 + n,
        max: 2,
    });
    await capped.classify('a.com', '');
    await capped.classify('b.com', '');
    await capped.classify('c.com', '');
    ok('缓存有上限（max=2 时留在 2 条）', capped.size() === 2, String(capped.size()));

    const snap = capped.snapshot();
    const reloaded = createSiteBrain({ ask: async () => 'play', cache: snap, now: () => 1000 + n });
    ok('缓存能落盘再读回（重启不用重新烧额度）',
        reloaded.known('c.com') === 'work', String(reloaded.known('c.com')));
    ok('坏数据不会被当成结论', createSiteBrain({
        ask: async () => 'work',
        cache: { 'x.com': { c: 'maybe', t: 1 } },
    }).known('x.com') === null);

    log('');
    log('---- 六、接线：只在"判不出来"时才问 ----');

    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    ok('主进程加载了 siteai', /require\('\.\/lib\/siteai'\)/.test(mainSrc));
    ok('只对 neutral 入队（规则已定的不再问）', /category !== 'neutral'/.test(mainSrc));
    ok('有缓存就不发请求', /const known = brain\.known\(h\);/.test(mainSrc));
    ok('串行 + 间隔（不是几十个并发）', /setTimeout\(drainSiteQueue, 1200\)/.test(mainSrc));
    ok('开关走 IPC', /ipcMain\.handle\('web:ai'/.test(mainSrc));
    ok('重启后把缓存结论贴回当天记录', /reapplyCachedVerdicts/.test(mainSrc));
    ok('判定结果回填到记录并标 ai', /it\.ai = true/.test(mainSrc));

    const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    ok('preload 暴露开关', /setAiClassify:/.test(preloadSrc));
    ok('preload 暴露判定结果订阅', /onClassified:/.test(preloadSrc));

    const webSrc = fs.readFileSync(path.join(ROOT, 'js', 'webreport.js'), 'utf8');
    ok('界面订阅了判定结果', /onClassified\(/.test(webSrc));
    ok('被 AI 判过的行有标记', /web-ai/.test(webSrc));

    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    ok('界面上有开关', /id="web-ai-toggle"/.test(html));
    // 第 21 轮改过文案：原来的「只把域名和标题」写成了「只收域名、标题、停留秒数，
    // 不收正文和输入框内容」——意思一样，多写清了不收什么
    ok('写清了发出去的是什么', /只收域名、标题/.test(html) && /不收正文/.test(html));

    const storeSrc = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
    ok('设置项默认开', /aiSiteClassify:\s*true/.test(storeSrc));

    log('');
    log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-siteai.log'), out.join('\n'), 'utf8');
    console.log(out.join('\n'));
    process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
    console.error('脚本自身出错：', e);
    process.exit(1);
});
