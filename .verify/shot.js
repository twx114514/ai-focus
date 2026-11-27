// 截图确认加按钮后布局没崩。仅开发期用，产物在 .verify/shots/
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');

const seed = {
    version: 2,
    sessions: [
        { id: 'a', task: '复习高数第三章：多元函数微分与偏导数', plannedMin: 25, minutes: 25, startedAt: new Date(Date.now() - 3600e3).toISOString(), endedAt: new Date().toISOString(), day: new Date().toISOString().slice(0, 10), distractions: 1, aborted: false },
        { id: 'b', task: '英语阅读', plannedMin: 25, minutes: 40, startedAt: new Date(Date.now() - 7200e3).toISOString(), endedAt: new Date().toISOString(), day: new Date().toISOString().slice(0, 10), distractions: 3, aborted: false },
    ],
    tasks: [], distractions: [], commitments: [], reviews: [], notes: [],
    settings: {}, streak: { lastDay: null, days: 4, cards: 1 }, badges: ['first'],
};

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 860, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,          // 隐藏窗口默认不重绘，capturePage 会拿到旧帧
            backgroundThrottling: false,
        },
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await win.webContents.executeJavaScript(
        `localStorage.setItem('luojiaStoreV2', ${JSON.stringify(JSON.stringify(seed))}); 'ok'`
    );
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1800));
    await win.webContents.executeJavaScript(`
        document.getElementById('stayup-modal').style.display = 'none';
        switchTab('tab-module4', document.querySelectorAll('.nav-btn')[2]);
        const cards = [...document.querySelectorAll('.card')];
        const bill = cards.find(c => c.textContent.indexOf('修习账单') >= 0);
        if (bill) bill.scrollIntoView({ block: 'center' });
    `);
    await new Promise((r) => setTimeout(r, 1200));

    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'dashboard.png'), img.toPNG());

    // 网页哨兵卡片（含端口红条）
    await win.webContents.executeJavaScript(`switchTab('tab-module2', document.querySelectorAll('.nav-btn')[1])`);
    win.webContents.send('web:status', { ok: false, port: 47823, code: 'EADDRINUSE', message: '端口 47823 被别的程序占用，网页哨兵收不到数据' });
    await new Promise((r) => setTimeout(r, 700));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'sentinel.png'), img.toPNG());

    // 海报弹窗
    await win.webContents.executeJavaScript(`switchTab('tab-module4', document.querySelectorAll('.nav-btn')[2]); generatePoster();`);
    await new Promise((r) => setTimeout(r, 3200));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'poster-modal.png'), img.toPNG());

    console.log('shots done');
    app.exit(0);
});
