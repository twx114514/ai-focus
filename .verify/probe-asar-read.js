// 用 asar 里的 main.js 启动，走真实 IPC 读一个文件（验打包版，不是源码版）
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
app.setPath('userData', path.join(__dirname, '.udata-repro5-' + Date.now()));
const ASAR = path.join(__dirname, '..', 'dist', 'AI-Focus-win32-x64', 'resources', 'app.asar');
// 默认读夹具，别默认去碰某个用户目录里的具体文件；要复现别的文件就把路径当第一个参数传
const target = process.argv[2] || path.join(__dirname, 'fixtures', 'lecture.pdf');

const orig = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (ch, fn) => orig(ch, async (ev, ...args) => {
    try { return await fn(ev, ...args); }
    catch (e) { console.error('[' + ch + '] 抛出：' + (e && e.stack || e)); throw e; }
});

require(path.join(ASAR, 'main.js'));

app.whenReady().then(async () => {
    await new Promise((r) => setTimeout(r, 4000));
    const wins = BrowserWindow.getAllWindows();
    console.log('窗口数：' + wins.length);
    if (!wins.length) { app.exit(1); return; }
    const r = await wins[0].webContents.executeJavaScript(`
        window.doc.read(${JSON.stringify(target)}).then(
            (r) => ({ ok: r.ok, pages: r.pages, chars: (r.text||'').length, message: r.message || '' }),
            (e) => ({ threw: String(e && e.message || e) })
        )
    `, true);
    console.log('渲染进程拿到：' + JSON.stringify(r));
    app.exit(0);
});
