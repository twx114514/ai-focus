// 拍「今日分心记录」这一块：看它写的是网站还是浏览器
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-distract.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotdist-' + Date.now());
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
    await new Promise((r) => setTimeout(r, 1200));

    const js = (c) => win.webContents.executeJavaScript(c);
    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();

        // 四条不同来源的记录，正是用户会同时看到的样子
        Store.data.distractions.length = 0;
        const add = (o, minutesAgo) => {
            const ev = Store.addDistraction(o);
            const t = new Date(Date.now() - minutesAgo * 60000).toISOString();
            const row = Store.data.distractions.find(d => d.id === ev.id);
            if (row) { row.at = t; }
            return ev;
        };
        // ① 扩展报了域名 → 站名
        add({ kind: 'switch', detail: '在 Chrome 看 B站', seconds: 42,
              app: 'chrome', category: 'fun', site: 'B站' }, 26);
        // ② 没装扩展，靠窗口标题认出站
        add({ kind: 'switch', detail: '在 Edge 看 知乎', seconds: 15,
              app: 'msedge', category: 'fun', site: '知乎' }, 18);
        // ③ 认不出站，写页面标题
        add({ kind: 'switch', detail: '在 Chrome：第三章 拉普拉斯变换（第 4 页）', seconds: 8,
              app: 'chrome', category: 'browser', site: '' }, 12);
        // ④ 学习记录，不计入分心
        add({ kind: 'study', detail: '在 Word 里', seconds: 320,
              app: 'winword', category: 'study', site: '' }, 6);

        renderDistractionLog();
        switchTab('tab-module2', [...document.querySelectorAll('.nav-btn')].find(b => (b.getAttribute('onclick')||'').includes('tab-module2')));
    })()`);
    await new Promise((r) => setTimeout(r, 500));

    await js(`document.getElementById('distraction-log').closest('.card').scrollIntoView({block:'center'})`);
    await new Promise((r) => setTimeout(r, 400));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'dist-1-list.png'), img.toPNG());

    console.log('OK', path.join(OUT, 'dist-1-list.png'));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
    app.exit(0);
});
