// 拍两张：设置里「暂停超过多久提醒」的位置，以及暂停太久时那条横幅
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-pause.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotpause-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1180, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));

    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day';
        Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        return 1;
    })()`);

    // ---- 1. 设置页：专注节奏那张卡 ----
    await js(`(function(){
        const nav = [...document.querySelectorAll('.nav-btn')].find((b) =>
            (b.getAttribute('onclick') || '').includes('tab-settings'));
        if (nav) nav.click();
        document.getElementById('set-pause-alert').closest('.card').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(600);
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'pause-1-setting.png'), img.toPNG());

    // ---- 2. 暂停太久：回拨 23 分钟，等一轮检查把横幅挂出来 ----
    await js(`(function(){
        const nav = [...document.querySelectorAll('.nav-btn')].find((b) =>
            (b.getAttribute('onclick') || '').includes('tab-focus') || (b.getAttribute('onclick') || '').includes('tab-module1'));
        if (nav) nav.click();
        reallyStart(30, '写完物理实验报告', null);
        pausePomodoro();
        focusState.pausedAt = Date.now() - 23 * 60000;
        return 1;
    })()`);
    await wait(6000);
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'pause-2-banner.png'), img.toPNG());

    console.log('OK');
    app.exit(0);
});
