// 拍「入定前确认」弹窗里的时长建议，看 22 这个数字有没有说清出处
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-suggest.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotsug-' + Date.now());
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
    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();

        // 20 场：平均计划 22 分钟，8 场完成（40%）——正是用户截图里那组数
        const base = new Date().toISOString();
        Store.data.sessions.length = 0;
        for (let i = 0; i < 20; i++) {
            Store.data.sessions.push({
                id: 'a' + i, task: '静心修习', plannedMin: i % 2 ? 24 : 20,
                startedAt: base, endedAt: base, day: Store.todayKey(),
                minutes: i < 12 ? 0 : 22, distractions: 0, aborted: i < 12,
            });
        }
        Store.settings.lastFocusMin = 15;
        startPomodoro();
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'sug-1-modal.png'), img.toPNG());   // 已选 15：不该出现建议

    await js(`(function(){ closeModal(); Store.settings.lastFocusMin = 30; startPomodoro(); })()`);
    await new Promise((r) => setTimeout(r, 600));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'sug-2-modal.png'), img.toPNG());   // 已选 30：该出现建议

    // 自定义框填 2：红框 + 说清「按 5 分钟算」
    await js(`(function(){
        const el = document.getElementById('dur-custom');
        el.value = '2'; onDurationCustom(el); el.focus();
    })()`);
    await new Promise((r) => setTimeout(r, 350));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'sug-3-low.png'), img.toPNG());

    // 失焦：框里改回 5，提示复位
    await js(`(function(){
        const el = document.getElementById('dur-custom');
        settleDurationCustom(el); el.blur();
    })()`);
    await new Promise((r) => setTimeout(r, 350));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'sug-4-settled.png'), img.toPNG());

    console.log('OK');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
    app.exit(0);
});
