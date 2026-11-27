// 第 12 轮：网页卡片（只在入定期间记录）+ 设置页提示音开关
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shot12-' + Date.now());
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
    await new Promise((r) => setTimeout(r, 1400));
    const js = (c) => win.webContents.executeJavaScript(c);

    await js(`(function(){
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        const gm = document.getElementById('global-modal'); if (gm) gm.style.display = 'none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /防沉迷/.test(b.textContent));
        switchTab('tab-module2', btn);
        const card = [...document.querySelectorAll('h3')].find((h) => /网页哨兵/.test(h.textContent));
        if (card) card.scrollIntoView({ block: 'start' });
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 700));

    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(__dirname, '70-web-card.png'), img.toPNG());
    console.log('shot 70-web-card');

    await js(`(function(){
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /自我管理/.test(b.textContent));
        switchTab('tab-module5', btn);
        const el = document.getElementById('set-notify-sound');
        if (el) el.closest('label').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 700));

    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(__dirname, '71-sound-setting.png'), img.toPNG());
    console.log('shot 71-sound-setting');

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
    app.exit(0);
});
