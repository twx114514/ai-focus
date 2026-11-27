// 截图：拆解卡片上并排的两个下拉 + 结果区两段渲染（浅色 / 夜间各一张）
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.setPath('userData', path.join(__dirname, '.udata-shotplan-' + Date.now()));

ipcMain.handle('web:recent', () => []);
ipcMain.handle('web:status', () => ({ ok: true }));
ipcMain.handle('ai:status', () => ({ mode: 'byok', hasKey: false, providerId: 'zhipu', model: 'glm-4-flash' }));
ipcMain.handle('ai:providers', () => []);
ipcMain.handle('system:idle', () => 0);

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'), offscreen: true,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 2000));

    const js = (code) => win.webContents.executeJavaScript(code);

    // 塞一段真实的拆解结果，看两段渲染
    await js(`(function(){
        const m = document.getElementById('stayup-modal');
        if (m) m.style.display = 'none';
        document.body.classList.remove('night-mode');   // 先看日间
        const sel = document.getElementById('plan-style-select');
        sel.value = 'builtin:drill'; onPromptStyleChange(sel);
        const box = document.getElementById('ai-result-box');
        box.innerHTML = breakdownHTML({
            judge: '这一章真正的难点不在公式本身，而在相位关系的正负号：电压和电流谁超前，取决于你把谁当参考。最容易走错的一步是直接背公式套数值，符号错了整题全错。做完前三题且能自己讲清每步的相位来源，才算过关。',
            steps: ['抄下三个相位条件', '做课后前五题', '核对错题的符号'],
            usedMarker: true,
        }) + breakdownCommitHTML(3);
        const card = sel.closest('.card');
        card.scrollIntoView({ block: 'start' });
        return 'ok';
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    fs.writeFileSync(path.join(OUT, 'plan-card-light.png'), (await win.capturePage()).toPNG());

    // 夜间
    await js(`(function(){
        document.body.classList.add('night-mode');
        const sel = document.getElementById('plan-style-select');
        sel.closest('.card').scrollIntoView({ block: 'start' });
        return 'ok';
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    fs.writeFileSync(path.join(OUT, 'plan-card-night.png'), (await win.capturePage()).toPNG());

    // 设置页那张指路卡
    await js(`(function(){
        document.body.classList.remove('night-mode');
        const btns = document.querySelectorAll('.nav-btn');
        switchTab('tab-module5', btns[3]);
        setTimeout(() => {
            document.querySelectorAll('.card').forEach((c) => {
                if (c.textContent.indexOf('AI 回答风格') >= 0) c.scrollIntoView({ block: 'center' });
            });
        }, 80);
        return 'ok';
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    fs.writeFileSync(path.join(OUT, 'plan-pointer-card.png'), (await win.capturePage()).toPNG());

    console.log('shots done');
    app.exit(0);
});
