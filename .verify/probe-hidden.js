// 验证一件事：窗口收进托盘（win.hide()）之后，渲染进程里的
// document.visibilityState 到底是不是 'hidden'。
// 久坐提醒切到系统通知，判据就是它——判据不成立，那条分支永远不跑。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-hid-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 900, height: 700, show: true,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            backgroundThrottling: true,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));

    const read = () => win.webContents.executeJavaScript(
        `({ v: document.visibilityState, h: document.hidden })`,
    );

    console.log('SHOWN ', JSON.stringify(await read()));

    win.hide();
    await new Promise((r) => setTimeout(r, 1200));
    console.log('HIDDEN', JSON.stringify(await read()));

    win.showInactive();
    await new Promise((r) => setTimeout(r, 900));
    console.log('BACK  ', JSON.stringify(await read()));

    app.exit(0);
}).catch((e) => { console.log('CRASH', e && e.stack); app.exit(2); });
