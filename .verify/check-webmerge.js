// 网页哨兵的「连续观看」合并（2026-12-04）
//
// 用户报：网页卡片里同一个 B 站视频被记成 5 条（5 秒 / 6 秒 / 15 秒 / 3 秒 / 13 秒），
// 「娱乐 42 秒」看着像坏了。
//
// 根因在扩展侧：浏览器窗口一失焦就结算一条（切到应用看一眼、点一下别的窗口），
// 回来重新 begin。一次连续观看因此被切成好几段。
// 桌面侧能做的是把「同一个站、时间挨着」的记录合并——扩展要用户重装才能改，
// 合并规则放在这边立刻生效。
//
// 这里验三件事：
//   ① 同站、间隔 2 分钟内的碎片合并成一条，时长相加
//   ② 超过 2 分钟不合并（真走了就是两段）
//   ③ 不同站不合并
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-webmerge.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-webmerge-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));

    const js = (code) => win.webContents.executeJavaScript(code).catch((e) => {
        console.error('FAILED SCRIPT → ' + String(code).replace(/\s+/g, ' ').slice(0, 140));
        console.error('原因 → ' + ((e && e.message) || e));
        throw e;
    });

    // ---------- A. 合并规则本身 ----------
    const merged = await js(`(function(){
        const t = Date.now();
        // 时间倒序：最新的在前。五条都是同一个视频，间隔几秒到几十秒
        const list = [
            { host: 'bilibili.com', title: '《原神》7.3版本PV', category: 'play', seconds: 13, at: new Date(t).toISOString() },
            { host: 'bilibili.com', title: '《原神》7.3版本PV', category: 'play', seconds: 3,  at: new Date(t - 20000).toISOString() },
            { host: 'bilibili.com', title: '《原神》7.3版本PV', category: 'play', seconds: 15, at: new Date(t - 40000).toISOString() },
            { host: 'bilibili.com', title: '《原神》7.3版本PV', category: 'play', seconds: 6,  at: new Date(t - 60000).toISOString() },
            { host: 'bilibili.com', title: '《原神》7.3版本PV', category: 'play', seconds: 5,  at: new Date(t - 80000).toISOString() },
        ];
        const out = WebSentinel._compact(list);
        return {
            n: out.length,
            seconds: out[0] ? out[0].seconds : -1,
            title: out[0] ? out[0].title : '',
        };
    })()`);
    ok('五条碎片压成一条', merged.n === 1, String(merged.n));
    ok('时长相加：13+3+15+6+5 = 42 秒', merged.seconds === 42, String(merged.seconds));
    ok('标题取最新的那条', merged.title === '《原神》7.3版本PV', merged.title);

    // ---------- B. 超过两分钟不合并 ----------
    const apart = await js(`(function(){
        const t = Date.now();
        const list = [
            { host: 'bilibili.com', title: 'B', category: 'play', seconds: 30, at: new Date(t).toISOString() },
            { host: 'bilibili.com', title: 'A', category: 'play', seconds: 20, at: new Date(t - 300000).toISOString() },
        ];
        const out = WebSentinel._compact(list);
        return { n: out.length, seconds: out.map(function(x){ return x.seconds; }) };
    })()`);
    ok('隔了五分钟算两段，不合并', apart.n === 2, JSON.stringify(apart));

    // ---------- C. 不同站不合并 ----------
    const other = await js(`(function(){
        const t = Date.now();
        const list = [
            { host: 'bilibili.com', title: 'B', category: 'play', seconds: 30, at: new Date(t).toISOString() },
            { host: 'douyin.com', title: 'D', category: 'play', seconds: 20, at: new Date(t - 10000).toISOString() },
        ];
        const out = WebSentinel._compact(list);
        return { n: out.length };
    })()`);
    ok('不同站不合并', other.n === 2, String(other.n));

    // ---------- D. neutral 被明确的分类覆盖 ----------
    const cat = await js(`(function(){
        const t = Date.now();
        const list = [
            { host: 'bilibili.com', title: 'B', category: 'neutral', seconds: 10, at: new Date(t).toISOString() },
            { host: 'bilibili.com', title: 'B', category: 'play', seconds: 10, at: new Date(t - 5000).toISOString() },
        ];
        const out = WebSentinel._compact(list);
        return { n: out.length, category: out[0] ? out[0].category : '' };
    })()`);
    ok('合并时 neutral 被 play 覆盖（不把娱乐记成中性）',
        cat.n === 1 && cat.category === 'play', JSON.stringify(cat));

    // ---------- E. 站名显示 ----------
    const names = await js(`(function(){
        return {
            bili: WebSentinel._hostName('bilibili.com'),
            sub: WebSentinel._hostName('space.bilibili.com'),
            long: WebSentinel._hostName('example.org'),
        };
    })()`);
    ok('域名显示成「B站」', names.bili === 'B站', names.bili);
    ok('子域名也归到「B站」', names.sub === 'B站', names.sub);
    ok('认不出的站保留域名', names.long === 'example.org', names.long);

    // ---------- F. 无脚本错误 ----------
    const errs = await js(`(function(){ return window.__errs || []; })()`).catch(() => []);
    ok('无未捕获异常', !errs || errs.length === 0, JSON.stringify(errs || []));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-webmerge.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
