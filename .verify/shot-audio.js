// 截两张：入定前（播放按钮应为灰）与入定后（可用）
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotaud-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);
    fs.mkdirSync(OUT, { recursive: true });

    const win = new BrowserWindow({
        width: 1280, height: 980, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'), offscreen: true,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (c) => win.webContents.executeJavaScript(c).catch((e) => ({ __err: String(e.message || e) }));

    await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        Store.settings.soundMode = 'rain';
        Sound.setMode('rain');
        document.getElementById('sound-select').value = 'rain';
        syncSoundControls();
        document.querySelector('.sound-row').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(path.join(OUT, 'aud-1-before.png'), (await win.webContents.capturePage()).toPNG());

    await js(`(function(){
        Sound._startNoise = function(){ this.noiseNode = { fake: 1 }; };
        Sound._stopNoise = function(){ this.noiseNode = null; };
        reallyStart(30, '静心修习', null);
        document.getElementById('focus-time-text').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(path.join(OUT, 'aud-2-focusing.png'), (await win.webContents.capturePage()).toPNG());

    console.log('done');
    app.exit(0);
});
