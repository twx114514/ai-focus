// 探针：长文速读的文件链路，从界面一路走到模型
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/probe-digest.js
//
// 用真实 index.html + 真实 preload，主进程侧只补 doc:read 的桥
// （main.js 里那两行是同一个 docread 调用，另有静态断言核对）
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs0 = require('fs');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures');
// 窗口只能用临时 userData（否则会写坏用户的真实设置和任务）。
// 但 Key 在真实目录里，复制过来就行 —— safeStorage 走 DPAPI，跟路径无关。
// 只复制密钥文件，任务/打卡这些真实数据一条都不搬
const TMP_UD = path.join(__dirname, '.udata-digest-' + Date.now());
app.setPath('userData', TMP_UD);
(() => {
    const REAL = path.join(process.env.APPDATA || '', 'ai-focus');
    fs0.mkdirSync(TMP_UD, { recursive: true });
    for (const f of ['ai-keys.bin', 'ai-key.bin', 'ai-settings.json']) {
        try { fs0.copyFileSync(path.join(REAL, f), path.join(TMP_UD, f)); } catch (e) { /* 没有就算了 */ }
    }
})();

const docread = require(path.join(ROOT, 'lib/docread'));
ipcMain.handle('doc:read', (_e, p) => docread.readFile(p, { vendorDir: path.join(ROOT, 'vendor', 'pdfjs') }));
ipcMain.handle('doc:pick', () => ({ canceled: true }));
ipcMain.handle('web:recent', () => []);
ipcMain.handle('web:status', () => ({ ok: true, port: 0 }));
ipcMain.handle('ai:status', () => ({ mode: 'byok', hasKey: true, providerId: 'zhipu', model: 'glm-4-flash' }));
ipcMain.handle('ai:providers', () => []);
ipcMain.handle('system:idle', () => 0);
ipcMain.handle('host:open-url', () => ({ ok: true }));
ipcMain.handle('host:shortcut-status', () => ({ ok: false }));
ipcMain.handle('host:system-theme', () => 'light');
ipcMain.handle('host:autostart-status', () => ({ ok: false }));
ipcMain.handle('web:ai', () => ({ ok: false }));
ipcMain.handle('web:ai-status', () => ({ on: false }));

// ai:chat 用桩：不发请求，只把「页面到底送了什么」记下来。
// 为什么要桩：真跑要碰真实 userData（safeStorage 的密文跟路径绑定，复制过来解不开），
// 而真正要验的是「图片有没有以 image_url 的形式送进去」——这件事看报文就知道。
// 视觉模型本身能不能读图，已由 .verify/probe-vision.js 对真实接口验证过。
const seen = [];
ipcMain.handle('ai:chat', async (_e, messages) => {
    const user = messages.find((m) => m.role === 'user') || {};
    const parts = Array.isArray(user.content) ? user.content : [{ type: 'text', text: String(user.content) }];
    seen.push({
        parts: parts.map((p) => p.type),
        textLen: (parts.filter((p) => p.type === 'text')[0] || {}).text?.length || 0,
        imageHead: (parts.find((p) => p.type === 'image_url') || {}).image_url?.url?.slice(0, 22) || '',
        systemLen: (messages.find((m) => m.role === 'system') || {}).content?.length || 0,
    });
    return '[桩] 收到 ' + parts.length + ' 段，第一段类型 ' + parts[0].type;
});

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false, offscreen: true,
            preload: path.join(ROOT, 'preload.js'),
        },
    });
    win.webContents.on('console-message', (_e, lvl, msg) => {
        if (lvl >= 2) console.log('[renderer] ' + msg);
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));

    const js = (code) => win.webContents.executeJavaScript(code, true);

    const tipText = async () => js(`(function(){
        const t = document.getElementById('digest-file-tip');
        return { shown: t.style.display !== 'none', text: t.textContent };
    })()`);

    // ---- 1. docx ----
    await js(`loadDigestFile(${JSON.stringify(path.join(FIX, 'word-like.docx'))})`);
    console.log('docx chip：' + JSON.stringify(await tipText()));
    console.log('docx 状态：' + JSON.stringify(await js(`({
        kind: digestFile && digestFile.kind,
        chars: digestFile && (digestFile.text || '').length,
        hasHead: digestFile && /第四章/.test(digestFile.text)
    })`)));

    // ---- 2. pdf ----
    await js(`loadDigestFile(${JSON.stringify(path.join(FIX, 'lecture.pdf'))})`);
    console.log('pdf chip：' + JSON.stringify(await tipText()));

    // ---- 3. 图片 ----
    await js(`loadDigestFile(${JSON.stringify(path.join(__dirname, 'shots', 'plan-card-light.png'))})`);
    console.log('图片 chip：' + JSON.stringify(await tipText()));

    // ---- 4. 读不了的文件 ----
    await js(`loadDigestFile(${JSON.stringify(path.join(FIX, 'scan.pdf'))})`);
    console.log('扫描件提示：' + JSON.stringify(await tipText()));
    console.log('扫描件后 digestFile 应为 null：' + await js(`digestFile === null`));

    // ---- 5. 真实调用：文字模型读文档 ----
    await js(`loadDigestFile(${JSON.stringify(path.join(FIX, 'lecture.pdf'))})`);
    await js(`aiDigest('summary')`);
    for (let i = 0; i < 40; i++) {
        const done = await js(`(function(){
            const b = document.getElementById('digest-result');
            return b && b.style.display === 'block' && b.textContent.indexOf('处理中') < 0 ? b.textContent : '';
        })()`);
        if (done) { console.log('\n【PDF 摘要】界面显示：' + done.slice(0, 120)); break; }
        await new Promise((r) => setTimeout(r, 1000));
    }

    // ---- 6. 真实调用：图片（当前模型 glm-4-flash 不支持，看提示翻得对不对）----
    await js(`loadDigestFile(${JSON.stringify(path.join(__dirname, 'shots', 'plan-card-light.png'))})`);
    await js(`aiDigest('summary')`);
    for (let i = 0; i < 40; i++) {
        const done = await js(`(function(){
            const b = document.getElementById('digest-result');
            return b && b.style.display === 'block' && b.textContent.indexOf('处理中') < 0 ? b.textContent : '';
        })()`);
        if (done) { console.log('\n【图片】界面显示：' + done.slice(0, 120)); break; }
        await new Promise((r) => setTimeout(r, 1000));
    }

    // ---- 7. 拖拽：合成一个没有真实路径的 File，应给出「拿不到路径」而不是崩 ----
    const dnd = await js(`(function(){
        const panel = document.getElementById('digest-panel');
        const dt = new DataTransfer();
        dt.items.add(new File(['abc'], 'x.txt', { type: 'text/plain' }));
        panel.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        return 'dropped';
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    console.log('\n拖拽（无路径）：' + JSON.stringify(await tipText()));

    console.log('\n【页面实际发出的报文】');
    seen.forEach((x, i) => console.log('  #' + (i + 1) + ' ' + JSON.stringify(x)));

    win.destroy();
    app.exit(0);
});
