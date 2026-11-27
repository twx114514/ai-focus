// 验证：前台窗口采样桥 + 分心带应用名 + 高效时段卡片
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { createForegroundWatcher } = require('../lib/foreground');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};

const tmp = path.join(__dirname, '.udata-fg-' + Date.now());
fs.mkdirSync(tmp, { recursive: true });
app.setPath('userData', tmp);

const foreground = createForegroundWatcher({
    intervalMs: 800,
    onSample: (s) => { if (global.win && !global.win.isDestroyed()) global.win.webContents.send('fg:sample', s); },
});

ipcMain.handle('fg:start', () => ({ ok: foreground.start(), running: foreground.running }));
ipcMain.handle('fg:stop', () => { foreground.stop(); return { ok: true }; });
ipcMain.handle('fg:status', () => {
    const l = foreground.last;
    return { running: foreground.running, lastApp: l.app || '', lastTitle: l.title || '', lastAt: l.at || 0 };
});

ipcMain.handle('prompt:list', () => []);
ipcMain.handle('prompt:read', () => '');
ipcMain.handle('web:recent', () => []);
ipcMain.handle('web:status', () => ({ ok: true, port: 47823, message: '已监听' }));
ipcMain.handle('ai:status', () => ({ mode: 'byok', providerId: 'zhipu', model: 'glm-4-flash', hasKey: false, source: 'none' }));
ipcMain.handle('ai:providers', () => []);
ipcMain.handle('system:idle', () => 0);

const logs = [];

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });
    global.win = win;

    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) logs.push(message);
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1600));

    const js = (code) => win.webContents.executeJavaScript(code);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    // ---- 1. 桥接存在 ----
    ok('页面能拿到 foreground 桥', await js(`!!(window.foreground && window.foreground.start)`) === true);

    // ---- 2. 采样能起来 ----
    await js(`window.foreground.start()`);
    await wait(6000);
    const st = await js(`window.foreground.status()`);
    ok('采样进程在跑', st.running === true, JSON.stringify(st));
    ok('采到了前台进程名', !!st.lastApp, st.lastApp + ' / ' + (st.lastTitle || '(无标题)'));

    // ---- 3. 页面侧能收到样本 ----
    const sawSample = await js(`(function(){
        return new Promise((resolve) => {
            let done = false;
            const off = window.foreground.onSample((s) => {
                if (done) return;
                done = true;
                off();
                resolve(!!s && typeof s.app === 'string');
            });
            setTimeout(() => { if (!done) { off(); resolve(false); } }, 5000);
        });
    })()`);
    ok('onSample 能收到推送', sawSample === true);

    await js(`window.foreground.stop()`);
    await wait(600);
    const st2 = await js(`window.foreground.status()`);
    ok('stop 之后进程真的没了', st2.running === false, JSON.stringify(st2));

    // ---- 4. 分心记录带应用名 ----
    // detail 用真实形态（带秒数的整句）。早先这里写的是「切到 B站」这种干净字符串，
    // 结果 Top3 按 detail 分组也能通过——真实记录里每句都带不同的秒数，那条断言等于没测
    const logText = await js(`(function(){
        Store.addDistraction({ kind: 'switch', detail: '切到 B站 42 秒', seconds: 42, app: 'bilibili', appTitle: '哔哩哔哩', category: 'fun' });
        renderDistractionLog();
        return document.getElementById('distraction-log').textContent;
    })()`);
    ok('分心记录里出现来源应用', logText.includes('B站'), logText.slice(0, 60));
    ok('分心记录保留秒数', logText.includes('42 秒'), logText.slice(0, 60));

    // ---- 5. Top3 按站点/应用聚合（detail 各不相同也要并成一条）----
    const top3 = await js(`(function(){
        Store.addDistraction({ kind: 'switch', detail: '切到 B站 2 分钟', seconds: 120, app: 'bilibili', category: 'fun' });
        Store.addDistraction({ kind: 'switch', detail: '在 Edge 看 bilibili.com 5 分钟', seconds: 300, app: 'msedge', site: 'bilibili.com', category: 'fun' });
        Store.addDistraction({ kind: 'switch', detail: '在 Edge 看 bilibili.com 1 分钟', seconds: 60, app: 'msedge', site: 'bilibili.com', category: 'fun' });
        renderTop3();
        return document.getElementById('top3-list').textContent;
    })()`);
    ok('Top3 把同一应用合成一条', /B站[\s\S]{0,10}2 次/.test(top3.replace(/\s+/g, ' ')), top3.replace(/\s+/g, ' ').slice(0, 80));
    ok('Top3 有域名时按域名合并（不按进程名）', /bilibili\.com[\s\S]{0,12}2 次/.test(top3.replace(/\s+/g, ' ')), top3.replace(/\s+/g, ' ').slice(0, 80));

    // ---- 6. 高效时段：样本不足时不说胡话 ----
    const empty = await js(`(function(){
        Store.data.sessions.length = 0;
        renderBestHours();
        return document.getElementById('best-hours').textContent + '||' + document.getElementById('best-hours-tip').textContent;
    })()`);
    ok('没有数据时提示攒样本', empty.includes('样本还不够'), empty.slice(0, 60));

    // ---- 7. 高效时段：有数据时给结论 ----
    const withData = await js(`(function(){
        const mk = (hour, min, aborted) => {
            const d = new Date(); d.setHours(hour, 10, 0, 0);
            Store.data.sessions.push({ id: 's' + hour + '-' + min + '-' + Math.random(), task: 't', startedAt: d.toISOString(), endedAt: d.toISOString(), minutes: min, aborted: !!aborted, distractions: 0, day: Store.todayKey() });
        };
        mk(10, 25); mk(10, 25); mk(10, 20);
        mk(15, 10, true); mk(15, 10, true);
        renderBestHours();
        return document.getElementById('best-hours').textContent + '||' + document.getElementById('best-hours-tip').textContent;
    })()`);
    ok('高效时段算出 10 点', withData.includes('10:00'), withData.replace(/\s+/g, ' ').slice(0, 80));
    ok('高效时段给了建议', /把最难的那件事排在 10:00/.test(withData), withData.split('||')[1]);

    // ---- 8. 演示：分心去向能汇总 ----
    const breakdown = await js(`(function(){
        const b = Store.distractionBreakdown(7);
        const places = Store.topPlaces(7, 3);
        return { total: b.total, fun: b.byCategory.fun || 0, places: places.map(p => p.key) };
    })()`);
    ok('按分类统计分心去向', breakdown.fun >= 2, JSON.stringify(breakdown));
    ok('按站点/应用排行能出结果', breakdown.places.length > 0, breakdown.places.join(','));

    // ---- 9. 无异常 ----
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-fg.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);

    foreground.stop();
    app.exit(fail === 0 ? 0 : 1);
});
