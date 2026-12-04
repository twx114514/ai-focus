// 拍两张：自我管理页（等级 + 语录 + 最近两周柱图）；设置页的提示音量行
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-self.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotself-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1180, height: 1000, show: false,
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

        // 两周里挑十天有记录，做出高低起伏
        Store.data.sessions.length = 0;
        const mins = [0, 35, 50, 0, 25, 80, 45, 60, 0, 30, 75, 40, 55, 65];
        mins.forEach((m, i) => {
            if (!m) return;
            const d = new Date();
            d.setDate(d.getDate() - (13 - i));
            const p = (x) => String(x).padStart(2, '0');
            const key = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
            Store.data.sessions.push({
                id: 's' + i, taskId: null, task: '静心修习', plannedMin: m,
                startedAt: key + 'T09:00:00.000Z', endedAt: key + 'T10:00:00.000Z',
                day: key, minutes: m, distractions: 0, aborted: false,
            });
        });

        renderAll();
        const nav = [...document.querySelectorAll('.nav-btn')].find((b) =>
            (b.getAttribute('onclick') || '').includes('tab-module5'));
        if (nav) nav.click();
        return 1;
    })()`);
    await wait(900);
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'self-1-page.png'), img.toPNG());

    // 设置页：提醒那张卡（两条声音滑块）
    await js(`(function(){
        const nav = [...document.querySelectorAll('.nav-btn')].find((b) =>
            (b.getAttribute('onclick') || '').includes('tab-settings'));
        if (nav) nav.click();
        const el = document.getElementById('set-alert-vol');
        el.closest('.card').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(700);
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'self-2-volume.png'), img.toPNG());

    // 专注页：环境音那行（选上「听雨」，滑块才有对象可调）
    await js(`(function(){
        const nav = [...document.querySelectorAll('.nav-btn')].find((b) =>
            (b.getAttribute('onclick') || '').includes('tab-module1'));
        if (nav) nav.click();
        const sel = document.getElementById('sound-select');
        sel.value = 'rain';
        onSoundModeChange(sel);
        const row = document.getElementById('sound-row') || document.getElementById('row-env-vol');
        if (row) row.scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(800);
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'self-3-envvol.png'), img.toPNG());

    console.log('OK');
    app.exit(0);
});
