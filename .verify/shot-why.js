// 拍「记一次分心」之后的两张：① 当场弹出的原因选择 ② 列表里那条带上原因的记录
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-why.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotwhy-' + Date.now());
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
        Store.data.distractions.length = 0;
        switchTab('tab-module2', [...document.querySelectorAll('.nav-btn')].find(b => (b.getAttribute('onclick')||'').includes('tab-module2')));
        reallyStart(25, '读《信号与系统》第 2 章', null);
        logDistractionManually();
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'why-1-ask.png'), img.toPNG());

    // 选「被勾走了」，看列表里那条的样子
    await js(`(function(){
        const b = [...document.querySelectorAll('#modal-body .btn-group button')]
            .find((x) => x.textContent === '被勾走了');
        if (b) b.click();
        document.getElementById('distraction-log').closest('.card').scrollIntoView({block:'center'});
    })()`);
    await new Promise((r) => setTimeout(r, 450));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'why-2-list.png'), img.toPNG());

    console.log('OK');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
    app.exit(0);
});
