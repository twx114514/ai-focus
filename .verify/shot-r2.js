// 第二轮改动的视觉确认：播放列表 / 纸面模式 / 网页哨兵的 AI 开关。
// 亮色 + 深色各一张，产物在 .verify/shots/r2-*.png
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
const WAV_B64 = 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));

    // 灌三首歌 + 开纸面模式，让三块新界面同时露出来
    await win.webContents.executeJavaScript(`(function(){
        document.getElementById('stayup-modal').style.display = 'none';
        Store.settings.soundMode = 'local';
        Store.settings.soundPlayMode = 'single';
        Store.settings.paperMode = true;
        const bin = atob('${WAV_B64}');
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const mk = (n) => new File([bytes], n, { type: 'audio/wav' });
        Sound.attachFiles([mk('雨落屋檐.wav'), mk('松风入弦.wav'), mk('夜航.wav')]);
        Sound.setPlayMode('single');
        Sound.jumpTo(1);
        applyPaperMode(true);
        syncSoundControls();
        isFocusing = true;
        syncPaperModeUI();
        const card = document.querySelector('.focus-card');
        if (card) card.scrollIntoView({ block: 'center' });
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 900));

    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r2-focus-light.png'), img.toPNG());

    // 深色
    await win.webContents.executeJavaScript(`(function(){
        Store.settings.dayNight = 'night';
        Store.settings.nightMode = true;
        applyTheme();
        return document.body.className;
    })()`);
    await new Promise((r) => setTimeout(r, 1200));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r2-focus-dark.png'), img.toPNG());

    // 回亮色，看网页哨兵卡
    await win.webContents.executeJavaScript(`(function(){
        Store.settings.dayNight = 'day';
        Store.settings.nightMode = false;
        applyTheme();
        switchTab('tab-module2', document.querySelectorAll('.nav-btn')[0]);
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 1000));
    await win.webContents.executeJavaScript(`(function(){
        const card = document.querySelectorAll('.card');
        for (const c of card) {
            if (c.textContent.indexOf('网页哨兵') >= 0) { c.scrollIntoView({ block: 'center' }); break; }
        }
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r2-sentinel.png'), img.toPNG());

    console.log('shots done');
    app.exit(0);
});
