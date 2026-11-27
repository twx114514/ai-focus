// 截图：长文速读面板（空态 + 挂了 docx + 挂了图片），用来看排版
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/shot-digest.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const docread = require(path.join(__dirname, '..', 'lib', 'docread'));
const { ipcMain } = require('electron');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures');
const SHOTS = path.join(__dirname, 'shots');
const UD = path.join(__dirname, '.udata-shot-' + Date.now());
app.setPath('userData', UD);

ipcMain.handle('doc:read', (_e, p) => docread.readFile(p, { vendorDir: path.join(ROOT, 'vendor', 'pdfjs') }));
ipcMain.handle('doc:pick', () => ({ canceled: true }));
ipcMain.handle('web:recent', () => []);
ipcMain.handle('web:status', () => ({ ok: true, port: 0 }));
ipcMain.handle('ai:status', () => ({ mode: 'byok', hasKey: false, providerId: 'zhipu', model: 'glm-4-flash' }));
ipcMain.handle('ai:providers', () => []);
ipcMain.handle('system:idle', () => 0);
ipcMain.handle('host:open-url', () => ({ ok: true }));
ipcMain.handle('host:shortcut-status', () => ({ ok: false }));
ipcMain.handle('host:system-theme', () => 'light');
ipcMain.handle('host:autostart-status', () => ({ ok: false }));
ipcMain.handle('web:ai', () => ({ ok: false }));
ipcMain.handle('web:ai-status', () => ({ on: false }));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false, offscreen: true,
            preload: path.join(ROOT, 'preload.js'),
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await wait(1600);

    const js = (c) => win.webContents.executeJavaScript(c, true);
    const grab = async (name) => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(SHOTS, name), img.toPNG());
        console.log('已存 ' + name);
    };

    // 打开 details
    await js(`document.getElementById('digest-panel').open = true; document.getElementById('digest-panel').scrollIntoView({block:'center'});`);
    await wait(500);
    await grab('digest-empty.png');

    await js(`loadDigestFile(${JSON.stringify(path.join(FIX, 'lecture.pdf'))})`);
    await wait(900);
    await grab('digest-pdf.png');

    await js(`loadDigestFile(${JSON.stringify(path.join(SHOTS, 'plan-card-light.png'))})`);
    await wait(900);
    await grab('digest-image.png');

    app.exit(0);
}).catch((e) => { console.error(e); app.exit(3); });
