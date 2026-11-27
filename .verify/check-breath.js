// 验证：首页「今日一句」按钮已移除 + 呼吸引导可退出、可重入、4-4-6 节奏正确
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};

const tmp = path.join(__dirname, '.udata-breath-' + Date.now());
fs.mkdirSync(tmp, { recursive: true });
app.setPath('userData', tmp);

ipcMain.handle('web:recent', () => []);
ipcMain.handle('web:status', () => ({ ok: true, port: 47823, message: '已监听' }));
ipcMain.handle('ai:status', () => ({ mode: 'byok', providerId: 'zhipu', model: 'glm-4-flash', hasKey: false, source: 'none' }));
ipcMain.handle('ai:providers', () => []);
ipcMain.handle('system:idle', () => 0);

const logs = [];

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });

    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) logs.push(message);
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1600));

    const js = (code) => win.webContents.executeJavaScript(code);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    // ---- 1. 首页不再有「今日一句」按钮 ----
    const hasBtn = await js(`(function(){
        return Array.from(document.querySelectorAll('button')).some(b => (b.textContent || '').trim() === '今日一句');
    })()`);
    ok('首页无「今日一句」按钮', hasBtn === false);

    // ---- 2. 模块五的今日一句卡片仍在（句子功能本身没删）----
    const quoteKept = await js(`(function(){
        const el = document.getElementById('quote-box');
        return !!(el && el.innerText.trim().length > 0);
    })()`);
    ok('数据看板里的今日一句卡片仍正常', quoteKept === true);

    // ---- 3. 点开始：进入吸气 ----
    await js(`startBreathing()`);
    await wait(300);
    const s1 = await js(`(function(){
        const b = document.getElementById('breath-box');
        const c = document.getElementById('breath-circle');
        return { visible: b.style.display !== 'none', text: c.innerText, scale: c.style.transform };
    })()`);
    ok('开始后引导可见且处于吸气', s1.visible && s1.text === '吸气', JSON.stringify(s1));
    ok('吸气时圆圈放大', /scale\(1\.8\)/.test(s1.scale), s1.scale);

    // ---- 4. 4 秒后转憋气 ----
    await wait(4100);
    const s2 = await js(`document.getElementById('breath-circle').innerText`);
    ok('约 4 秒后进入憋气', s2 === '憋气', s2);

    // ---- 5. 再 4 秒后转呼气，且动画时长改成 6 秒 ----
    await wait(4100);
    const s3 = await js(`(function(){
        const c = document.getElementById('breath-circle');
        return { text: c.innerText, trans: c.style.transition };
    })()`);
    ok('再 4 秒后进入呼气', s3.text === '呼气', s3.text);
    ok('呼气的缩放动画是 6 秒（与原文字一致）', /transform 6s/.test(s3.trans), s3.trans);

    // ---- 6. 呼气 6 秒后才回到下一轮吸气（原来错给 4 秒）----
    await wait(5200);   // 距转呼气已 5.2s，若按 4s 早就切了
    const s4 = await js(`document.getElementById('breath-circle').innerText`);
    ok('呼气未在 5 秒时被提前打断', s4 === '呼气', s4);
    await wait(1400);
    const s5 = await js(`document.getElementById('breath-circle').innerText`);
    ok('满 6 秒后进入第二轮吸气', s5 === '吸气', s5);

    // ---- 7. 退出：隐藏 + 复位 ----
    await js(`stopBreathing()`);
    await wait(200);
    const s6 = await js(`(function(){
        const b = document.getElementById('breath-box');
        const c = document.getElementById('breath-circle');
        const t = document.getElementById('breath-text');
        return { hidden: b.style.display === 'none', text: c.innerText, scale: c.style.transform, tip: t.innerText };
    })()`);
    ok('退出后引导隐藏', s6.hidden === true);
    ok('退出后圆圈复位', s6.text === '吸气' && /scale\(1\)/.test(s6.scale), JSON.stringify(s6));
    ok('退出后提示文案复位', s6.tip === '跟随圆圈，慢慢放松...', s6.tip);

    // ---- 8. 退出后计时链确实停了（等 5 秒文字不再变化）----
    await wait(5000);
    const s7 = await js(`(function(){
        const c = document.getElementById('breath-circle');
        return c.innerText + '|' + c.style.transform;
    })()`);
    ok('退出 5 秒后没有任何后续动画', s7 === '吸气|scale(1)', s7);

    // ---- 9. 可以再次进入 ----
    await js(`startBreathing()`);
    await wait(300);
    const s8 = await js(`(function(){
        const b = document.getElementById('breath-box');
        return { visible: b.style.display === 'block', text: document.getElementById('breath-circle').innerText };
    })()`);
    ok('退出后能再次开始', s8.visible && s8.text === '吸气', JSON.stringify(s8));

    // ---- 10. 连点两次不会叠出两条计时链 ----
    await js(`startBreathing(); startBreathing();`);
    await wait(300);
    const s9 = await js(`document.getElementById('breath-circle').innerText`);
    ok('重复点击仍在吸气（计时链被重置而非叠加）', s9 === '吸气', s9);
    await js(`stopBreathing()`);

    // ---- 11. 无脚本错误 ----
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-breath.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
