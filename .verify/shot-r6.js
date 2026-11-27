const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shot6-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (c) => win.webContents.executeJavaScript(c);

    const st = await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        Store.setTermStart('2026-09-07');
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 500));

    // 滚到新卡片
    await js(`document.querySelector('.tt-tag').closest('.card').scrollIntoView({ block: 'start' }); 1`);
    await new Promise((r) => setTimeout(r, 400));
    let img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '30-tt-fetch-day.png'), img.toPNG());

    // 展开脚本预览
    await js(`(function(){ toggleTtFetchScript(); return 1; })()`);
    await new Promise((r) => setTimeout(r, 400));
    await js(`document.getElementById('tt-fetch-script').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 300));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '31-tt-fetch-script.png'), img.toPNG());

    // 深色
    await js(`(function(){
        Store.settings.dayNight = 'night'; Store.settings.nightMode = true;
        if (typeof applyTheme === 'function') applyTheme();
        document.querySelector('.tt-tag').closest('.card').scrollIntoView({ block: 'start' });
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '32-tt-fetch-night.png'), img.toPNG());

    console.log('shots done');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(0);
});
