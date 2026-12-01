// 第 29 轮：点 × 时问「后台运行还是退出」（2026-12-01）
//
// 报障的逻辑起点：用户点叉是下意识的，原来直接收进托盘——他以为关掉了，
// 下次双击图标又冒出来，像关不掉的流氓软件；直接退出又会掐断正在计时的专注。
//
// 这里测三件事：
//   1. 选择框出现时摆的是哪几条路、文案对不对
//   2. 三条路各自真的走到位（hide / quit / 关掉框）
//   3. 源码层面：close 处理器不再是「直接 hide」，而是发消息给页面
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-close.js
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

// 让页面里的 host.hide / host.quit 打在这两个桩上，不真的收窗口、不真的退
const calls = [];
ipcMain.handle('host:hide', () => { calls.push('hide'); return { ok: true }; });
ipcMain.handle('host:quit', () => { calls.push('quit'); return { ok: true }; });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-clschk-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1100));
    const js = (code) => win.webContents.executeJavaScript(code)
        .catch((e) => ({ __err: String((e && e.message) || e) }));

    await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        if (typeof speak === 'function') window.speak = function(){};
        return 1;
    })()`);

    // ---- 1. 没在专注：三条路摆清楚 ----
    const idle = await js(`(function(){
        askCloseChoice();
        const title = document.getElementById('modal-title').textContent;
        const btns = [...document.querySelectorAll('.modal-actions button')].map(b => b.textContent.trim());
        const shown = document.getElementById('global-modal').style.display;
        const body = document.getElementById('modal-body').innerText;
        return { title, btns, shown, hasTiming: /分钟/.test(body) };
    })()`);
    ok('选择框真的弹出来了', idle.shown === 'flex', idle.shown);
    ok('标题问的是「退出还是留后台」', /退出/.test(idle.title) && /后台/.test(idle.title), idle.title);
    ok('三个按钮：后台运行 / 退出应用 / 取消',
        JSON.stringify(idle.btns) === JSON.stringify(['后台运行', '退出应用', '取消']), JSON.stringify(idle.btns));
    ok('没在专注时不提「已坐多少分钟」', idle.hasTiming === false);

    // ---- 2. 取消：框关掉，什么都不发 ----
    const cancel = await js(`(function(){
        const before = 0;
        const btns = [...document.querySelectorAll('.modal-actions button')];
        const b = btns.find(x => x.textContent.trim() === '取消');
        b.click();
        return { shown: document.getElementById('global-modal').style.display };
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    ok('点「取消」把框收起来', cancel.shown === 'none', cancel.shown);
    ok('点「取消」不发任何指令（窗口还在）', calls.length === 0, calls.join(','));

    // ---- 3. 后台运行：只收窗口 ----
    await js(`(function(){ askCloseChoice(); return 1; })()`);
    await js(`(function(){
        [...document.querySelectorAll('.modal-actions button')]
            .find(x => x.textContent.trim() === '后台运行').click();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    ok('点「后台运行」走 host.hide', calls[calls.length - 1] === 'hide', calls.join(','));
    ok('点「后台运行」不退出', calls.indexOf('quit') === -1);

    // ---- 4. 退出应用：走 host:quit ----
    await js(`(function(){ askCloseChoice(); return 1; })()`);
    await js(`(function(){
        [...document.querySelectorAll('.modal-actions button')]
            .find(x => x.textContent.trim() === '退出应用').click();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    ok('点「退出应用」走 host.quit', calls[calls.length - 1] === 'quit', calls.join(','));

    // ---- 5. 专注中：多一句「会记成中断」，按钮变「结束并退出」 ----
    const running = await js(`(function(){
        const btn = [...document.querySelectorAll('.nav-btn')][0];
        switchTab('tab-module1', btn);
        reallyStart(1, '测试那一场', null);
        const focusing = isFocusing;

        askCloseChoice();
        const btns = [...document.querySelectorAll('.modal-actions button')].map(b => b.textContent.trim());
        const body = document.getElementById('modal-body').innerText;
        return { focusing, btns, body: body.slice(0, 120) };
    })()`);
    ok('先确实进了一场专注', running.focusing === true);
    ok('专注中按钮是「结束并退出」', running.btns.indexOf('结束并退出') !== -1, JSON.stringify(running.btns));
    ok('专注中说明会记成中断', /中断/.test(running.body), running.body);

    // 点它：应该先把这一场按中断入账，再退出
    // 注意记录是"开始时就已经写进去、结束时补字段"，所以不是数量 +1，
    // 而是同一条记录被标成 aborted。按 id 找回来验
    const quitMid = await js(`(function(){
        const id = focusState.sessionId;
        const before = Store.data.sessions.length;
        [...document.querySelectorAll('.modal-actions button')]
            .find(x => x.textContent.trim() === '结束并退出').click();
        const rec = Store.data.sessions.find(x => x.id === id);
        return {
            before, after: Store.data.sessions.length,
            rec: rec ? { aborted: !!rec.aborted, reason: rec.reason, ended: !!rec.endedAt } : null,
            stillFocusing: isFocusing,
        };
    })()`);
    await new Promise((r) => setTimeout(r, 250));
    ok('这一场的记录还在（不是被删掉）', quitMid.rec !== null, JSON.stringify(quitMid.rec));
    ok('记的是中断，不是正常完成', quitMid.rec && quitMid.rec.aborted === true, JSON.stringify(quitMid.rec));
    ok('中断原因写清是「退出应用」', quitMid.rec && /退出应用/.test(String(quitMid.rec.reason)), quitMid.rec && quitMid.rec.reason);
    ok('退出时补上了结束时间', quitMid.rec && quitMid.rec.ended === true);
    ok('退出后不再显示在计时', quitMid.stillFocusing === false);
    ok('最后还是走 host.quit', calls[calls.length - 1] === 'quit', calls.join(','));

    // ---- 6. 源码层面：close 处理器改了，不是「直接 hide」 ----
    const src = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    const closeBlock = (src.match(/win\.on\('close'[\s\S]{0,1200}?\n    \}\);/) || [''])[0];
    ok('close 处理器里给页面发 host:ask-close',
        /host:ask-close/.test(closeBlock), closeBlock.slice(0, 80));
    ok('close 处理器先 preventDefault（不然拦不住这次的关闭）',
        /e\.preventDefault\(\)/.test(closeBlock));
    ok('主进程提供了 host:hide（「后台运行」要走它）',
        /ipcMain\.handle\('host:hide'/.test(src));

    const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    ok('preload 暴露了 onAskClose 与 hide',
        /onAskClose:/.test(preload) && /hide:\s*\(\)\s*=>/.test(preload));

    const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    ok('侧栏那个常驻「退出应用」已经撤掉', !/nav-btn-quit/.test(page));

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.extra ? '\n      ' + r.extra : '')));
    console.log('');
    console.log(`${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
