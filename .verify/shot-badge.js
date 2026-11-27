// 截图：自我管理页的等级 + 成就（收起 / 展开两种）
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/shot-badge.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
const day = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString().slice(0, 10);
};
const at = (n, h, m) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
};

// 12 次完成、共 110 分钟，故意留几个徽章没拿到，好看进度条
const sessions = [
    { id: 's1', task: '高等数学 第三章', plannedMin: 25, minutes: 25, distractions: 0, aborted: false, day: day(0), startedAt: at(0, 9, 5), endedAt: at(0, 9, 30) },
    { id: 's2', task: '电路分析', plannedMin: 25, minutes: 25, distractions: 1, aborted: false, day: day(0), startedAt: at(0, 14, 0), endedAt: at(0, 14, 25) },
    { id: 's3', task: '英语阅读', plannedMin: 20, minutes: 20, distractions: 2, aborted: false, day: day(1), startedAt: at(1, 20, 10), endedAt: at(1, 20, 30) },
    { id: 's4', task: '实验报告', plannedMin: 20, minutes: 20, distractions: 0, aborted: false, day: day(1), startedAt: at(1, 21, 0), endedAt: at(1, 21, 20) },
    { id: 's5', task: '线性代数', plannedMin: 10, minutes: 10, distractions: 0, aborted: false, day: day(2), startedAt: at(2, 10, 0), endedAt: at(2, 10, 10) },
    { id: 's6', task: '大学物理', plannedMin: 10, minutes: 10, distractions: 1, aborted: false, day: day(2), startedAt: at(2, 19, 0), endedAt: at(2, 19, 10) },
    { id: 's7', task: '静心修习', plannedMin: 5, minutes: 5, distractions: 0, aborted: false, day: day(3), startedAt: at(3, 21, 0), endedAt: at(3, 21, 5) },
    { id: 's8', task: '静心修习', plannedMin: 5, minutes: 5, distractions: 0, aborted: false, day: day(3), startedAt: at(3, 22, 0), endedAt: at(3, 22, 5) },
    { id: 's9', task: '静心修习', plannedMin: 5, minutes: 5, distractions: 0, aborted: false, day: day(4), startedAt: at(4, 6, 30), endedAt: at(4, 6, 35) },
    { id: 's10', task: '静心修习', plannedMin: 5, minutes: 5, distractions: 0, aborted: false, day: day(4), startedAt: at(4, 23, 0), endedAt: at(4, 23, 5) },
];

const seed = {
    version: 2,
    sessions,
    tasks: [], distractions: [], commitments: [], reviews: [], notes: [],
    settings: {},
    streak: { lastDay: day(1), days: 1, cards: 1 },
    badges: ['first', 'ten', 'streak3', 'early'],
};

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1180, height: 1040, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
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
        const m = document.getElementById('stayup-modal');
        if (m) m.style.display = 'none';
        switchTab('tab-module5', document.querySelectorAll('.nav-btn')[3]);
        const card = [...document.querySelectorAll('.card')].find(c => c.textContent.indexOf('修习等级') >= 0);
        if (card) card.scrollIntoView({ block: 'start' });
    `);
    await new Promise((r) => setTimeout(r, 900));

    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'badge-closed.png'), img.toPNG());

    await win.webContents.executeJavaScript(`
        const b = document.querySelector('.badge-book-entry');
        if (b) b.click();
    `);
    await new Promise((r) => setTimeout(r, 500));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'badge-open.png'), img.toPNG());

    console.log('shots done');
    app.exit(0);
});
