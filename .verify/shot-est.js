// 拍两张：任务行的「30′」常态 / 点开后的输入框
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-est.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotest-' + Date.now());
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

    const js = (c) => win.webContents.executeJavaScript(c);
    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        (Store.data.tasks || []).slice().forEach(t => Store.removeTask(t.id));
        switchTab('tab-module1', [...document.querySelectorAll('.nav-btn')].find(b=>(b.getAttribute('onclick')||'').includes('tab-module1')));
        const add = (title, est) => Store.addTask({ title, estMin: est });
        add('做第三章 1–5 题', 45);
        const p = add('写完物理实验报告', 90);
        add('整理电路实验数据', 30);
        add('读《信号与系统》第 2 章', 20);   // 子任务占位，让层级看得出
        renderTaskTree();
        return document.querySelectorAll('#task-tree .task-est').length;
    })()`);

    await js(`document.getElementById('task-tree').closest('.card').scrollIntoView({block:'center'})`);
    await new Promise((r) => setTimeout(r, 400));
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'est-1-normal.png'), img.toPNG());

    await js(`document.querySelector('#task-tree .task-est').click()`);
    await new Promise((r) => setTimeout(r, 250));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'est-2-editing.png'), img.toPNG());

    console.log('OK', path.join(OUT, 'est-1-normal.png'), path.join(OUT, 'est-2-editing.png'));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
    app.exit(0);
});
