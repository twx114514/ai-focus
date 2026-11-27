// 验证「日夜外观」三选一：状态、属性、持久化、旧数据迁移。
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};

const tmp = path.join(__dirname, '.udata-daynight-' + Date.now());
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

    // ---- 1. 控件存在且三选一 ----
    const ctrl = await js(`(function(){
        const sel = document.getElementById('set-daynight');
        return {
            exists: !!sel,
            opts: sel ? [...sel.options].map(o => o.value) : [],
            value: sel ? sel.value : null,
            oldNight: !!document.getElementById('set-night'),
            oldAuto: !!document.getElementById('set-autophase'),
            oldBtn: [...document.querySelectorAll('button')].some(b => b.textContent.trim() === '切换日夜'),
        };
    })()`);
    ok('日夜下拉存在', ctrl.exists);
    ok('五个选项齐全', ctrl.opts.join(',') === 'auto,system,day,night,custom', ctrl.opts.join(','));
    ok('旧的三处入口已移除', !ctrl.oldNight && !ctrl.oldAuto && !ctrl.oldBtn,
        `夜间开关:${ctrl.oldNight} 自动切换:${ctrl.oldAuto} 按钮:${ctrl.oldBtn}`);

    // 跟随时段时，深夜应当真正熄灯。夜里跑和白天跑期望值不同，按真实时段算
    const realPhaseKey = await js(`phaseOf(new Date().getHours()).key`);
    const shouldBeNight = realPhaseKey === 'night';

    // ---- 2. 空白数据默认跟随时段 ----
    const first = await js(`(function(){
        return { value: document.getElementById('set-daynight').value,
                 night: document.body.classList.contains('night-mode'),
                 phase: document.body.getAttribute('data-phase'),
                 hint: (document.getElementById('daynight-hint')||{}).textContent || '' };
    })()`);
    ok('默认是跟随当前时段', first.value === 'auto', first.value);
    ok('跟随时段：深夜真的熄灯', first.night === shouldBeNight,
        `当前 ${realPhaseKey}，night=${first.night}`);
    ok('跟随模式下说明文字非空', first.hint.length > 8, first.hint.slice(0, 16));

    // ---- 3. 选「始终夜间」立即生效 ----
    const night = await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'night';
        onDayNightChange(sel);
        return { night: document.body.classList.contains('night-mode'),
                 phase: document.body.getAttribute('data-phase'),
                 saved: Store.settings.dayNight,
                 oldNight: Store.settings.nightMode,
                 autoPhase: window.Atmosphere ? Atmosphere.autoPhase : null };
    })()`);
    ok('夜间：加上 night-mode', night.night === true);
    ok('夜间：时段锁定为 night', night.phase === 'night', night.phase);
    ok('夜间：设置已落盘字段', night.saved === 'night', night.saved);
    ok('夜间：同步旧字段 nightMode', night.oldNight === true, String(night.oldNight));
    ok('夜间：关闭时段自动跟随', night.autoPhase === false, String(night.autoPhase));

    // ---- 4. 选「始终日间」立即生效 ----
    const day = await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'day';
        onDayNightChange(sel);
        const mask = document.getElementById('blue-light');
        return { night: document.body.classList.contains('night-mode'),
                 phase: document.body.getAttribute('data-phase'),
                 mask: mask ? mask.style.opacity : 'no-el',
                 hint: (document.getElementById('daynight-hint')||{}).textContent || '' };
    })()`);
    ok('日间：移除 night-mode', day.night === false);
    ok('日间：时段锁定为 noon', day.phase === 'noon', day.phase);
    ok('日间：不叠蓝光遮罩', day.mask === '0' || day.mask === '', String(day.mask));
    ok('日间：说明文字跟着换', /日间|白天/.test(day.hint), day.hint.slice(0, 20));

    // ---- 5. 刷新后保持 ----
    win.webContents.reload();
    await wait(1800);
    const afterReload = await js(`(function(){
        return { value: document.getElementById('set-daynight').value,
                 phase: document.body.getAttribute('data-phase'),
                 night: document.body.classList.contains('night-mode') };
    })()`);
    ok('刷新后仍为日间', afterReload.value === 'day' && afterReload.phase === 'noon' && !afterReload.night,
        JSON.stringify(afterReload));

    // ---- 6. 旧数据迁移：只有 nightMode=true，没有 dayNight ----
    await js(`(function(){
        Store.settings.dayNight = undefined;
        Store.settings.nightMode = true;
        Store.save();
    })()`);
    win.webContents.reload();
    await wait(1800);
    const legacy = await js(`(function(){
        return { value: document.getElementById('set-daynight').value,
                 night: document.body.classList.contains('night-mode') };
    })()`);
    ok('旧数据（夜间开着）推导为「始终夜间」', legacy.value === 'night' && legacy.night === true,
        JSON.stringify(legacy));

    // ---- 7. 切回跟随时段 ----
    const back = await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'auto';
        onDayNightChange(sel);
        return { value: sel.value,
                 night: document.body.classList.contains('night-mode'),
                 phase: document.body.getAttribute('data-phase'),
                 autoPhase: window.Atmosphere ? Atmosphere.autoPhase : null };
    })()`);
    ok('跟随：时段跟回真实时间', back.phase === realPhaseKey, `${back.phase} / 实际 ${realPhaseKey}`);
    ok('跟随：恢复时段自动', back.autoPhase === true, String(back.autoPhase));
    ok('跟随：夜间色按真实时段', back.night === shouldBeNight, `night=${back.night}`);

    // ---- 8. 锁定后翻时段应被拦下 ----
    const guard = await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'night';
        onDayNightChange(sel);
        const before = document.body.getAttribute('data-phase');
        previewPhase();
        const modal = document.getElementById('global-modal');
        return { before, after: document.body.getAttribute('data-phase'),
                 modalOpen: modal ? modal.style.display : 'no-el' };
    })()`);
    ok('锁定时翻时段不生效', guard.before === guard.after, `${guard.before}→${guard.after}`);
    ok('锁定时给出说明弹窗', guard.modalOpen === 'flex', String(guard.modalOpen));

    // ---- 9. 自定义色调 ----
    const cust = await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'custom';
        onDayNightChange(sel);
        const row = document.getElementById('custom-theme-row');
        const p = document.getElementById('set-paper');
        return {
            opts: [...sel.options].map(o => o.value),
            visible: row ? row.style.display : 'none',
            paper: p ? p.value : '',
            inlinePaper: document.body.style.getPropertyValue('--paper-1').trim(),
        };
    })()`);
    ok('下拉有「自定义」档',
        cust.opts.join(',') === 'auto,system,day,night,custom', cust.opts.join(','));
    ok('自定义：取色器行显露', cust.visible === 'flex', cust.visible);
    ok('自定义：纸色写成 inline 变量',
        cust.inlinePaper.toLowerCase() === cust.paper.toLowerCase(),
        `${cust.inlinePaper} vs ${cust.paper}`);

    // 深纸色：应自动套上 night-mode，且文字转浅
    const darkPaper = await js(`(function(){
        const p = document.getElementById('set-paper');
        p.value = '#181a1f';
        onCustomColorChange();
        const cs = getComputedStyle(document.body);
        const c = hexToRgb(cs.getPropertyValue('--ink-1').trim());
        return { night: document.body.classList.contains('night-mode'),
                 inkLum: Math.round(0.299 * c.r + 0.587 * c.g + 0.114 * c.b),
                 accent: cs.getPropertyValue('--accent').trim() };
    })()`);
    ok('深纸色：自动套夜间样式', darkPaper.night === true, String(darkPaper.night));
    ok('深纸色：文字自动转浅', darkPaper.inkLum > 150, '墨色亮度 ' + darkPaper.inkLum);

    // 浅纸色：应去掉 night-mode，文字转深
    const lightPaper = await js(`(function(){
        const p = document.getElementById('set-paper');
        p.value = '#f7f3e8';
        onCustomColorChange();
        const cs = getComputedStyle(document.body);
        const c = hexToRgb(cs.getPropertyValue('--ink-1').trim());
        return { night: document.body.classList.contains('night-mode'),
                 inkLum: Math.round(0.299 * c.r + 0.587 * c.g + 0.114 * c.b) };
    })()`);
    ok('浅纸色：不套夜间样式', lightPaper.night === false, String(lightPaper.night));
    ok('浅纸色：文字转深', lightPaper.inkLum < 110, '墨色亮度 ' + lightPaper.inkLum);

    // 强调色
    const accent = await js(`(function(){
        const a = document.getElementById('set-accent');
        a.value = '#2f7d6d';
        onCustomColorChange();
        const cs = getComputedStyle(document.body);
        return { accent: cs.getPropertyValue('--accent').trim().toLowerCase(),
                 rgb: cs.getPropertyValue('--accent-rgb').trim() };
    })()`);
    ok('强调色写入变量', accent.accent === '#2f7d6d', accent.accent);
    ok('强调色同步 rgb 分量', /47,\s*125,\s*109/.test(accent.rgb), accent.rgb);

    // 切回跟随时段：inline 变量必须全部清掉，否则会盖住 theme.css
    const cleaned = await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'auto'; onDayNightChange(sel);
        return { paper: document.body.style.getPropertyValue('--paper-1'),
                 accent: document.body.style.getPropertyValue('--accent'),
                 ink: document.body.style.getPropertyValue('--ink-1') };
    })()`);
    ok('切回跟随：inline 纸色已清除', cleaned.paper === '', JSON.stringify(cleaned.paper));
    ok('切回跟随：inline 强调色已清除', cleaned.accent === '', JSON.stringify(cleaned.accent));
    ok('切回跟随：inline 墨色已清除', cleaned.ink === '', JSON.stringify(cleaned.ink));

    // ---- 10. 自定义设置能存活重启 ----
    await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'custom'; onDayNightChange(sel);
        const p = document.getElementById('set-paper'); p.value = '#20262e'; onCustomColorChange();
        const a = document.getElementById('set-accent'); a.value = '#d98a5f'; onCustomColorChange();
    })()`);
    win.webContents.reload();
    await wait(1800);
    const reloaded = await js(`(function(){
        const cs = getComputedStyle(document.body);
        return { value: document.getElementById('set-daynight').value,
                 row: (document.getElementById('custom-theme-row')||{}).style.display,
                 paper: cs.getPropertyValue('--paper-1').trim().toLowerCase(),
                 accent: cs.getPropertyValue('--accent').trim().toLowerCase(),
                 night: document.body.classList.contains('night-mode') };
    })()`);
    ok('重启后仍是自定义', reloaded.value === 'custom', reloaded.value);
    ok('重启后纸色保留', reloaded.paper === '#20262e', reloaded.paper);
    ok('重启后强调色保留', reloaded.accent === '#d98a5f', reloaded.accent);
    ok('重启后深色仍在夜间样式', reloaded.night === true, String(reloaded.night));
    ok('重启后取色器行仍显露', reloaded.row === 'flex', String(reloaded.row));

    // ---- 11. 恢复默认 ----
    const reset = await js(`(function(){
        resetCustomTheme();
        const cs = getComputedStyle(document.body);
        return { paper: cs.getPropertyValue('--paper-1').trim().toLowerCase(),
                 accent: cs.getPropertyValue('--accent').trim().toLowerCase(),
                 picker: document.getElementById('set-paper').value.toLowerCase() };
    })()`);
    ok('恢复默认：纸色回到 #f5f1e6', reset.paper === '#f5f1e6', reset.paper);
    ok('恢复默认：强调色回到 #c84b31', reset.accent === '#c84b31', reset.accent);
    ok('恢复默认：取色器同步', reset.picker === '#f5f1e6', reset.picker);

    // ---- 12. 截图（设置区 + 深色效果） ----
    await js(`(function(){
        const m = document.getElementById('global-modal'); if (m) m.style.display = 'none';
        const s = document.getElementById('stayup-modal'); if (s) s.style.display = 'none';
        // 第 21 轮：设置从「四 · 自我管理」搬到了侧栏最下面独立一栏
        switchTab('tab-settings', document.querySelector('.nav-btn-gear'));
        const sel = document.getElementById('set-daynight');
        sel.value = 'auto'; onDayNightChange(sel);
        const card = sel.closest('.card');
        if (card) card.scrollIntoView({ block: 'center' });
        window.scrollBy(0, -60);
    })()`);
    await wait(900);

    // 下拉框和输入框要长得一样：左边缘对齐、高度一致
    const geom = await js(`(function(){
        // 原来拿 set-focus 比，2026-11-22 那个输入框被删了（单次时长只留确认框一个入口），
        // 换成同一张卡片里的 set-goal，比较的东西没变
        const a = document.getElementById('set-goal').getBoundingClientRect();
        const b = document.getElementById('set-daynight').getBoundingClientRect();
        return { dl: Math.round(b.left - a.left), dh: Math.round(a.height - b.height) };
    })()`);
    ok('下拉与输入框左对齐', Math.abs(geom.dl) <= 1, '偏移 ' + geom.dl + 'px');
    ok('下拉与输入框等高', Math.abs(geom.dh) <= 2, '高差 ' + geom.dh + 'px');

    // 展示自定义行：切到自定义并滚回这张卡片
    await js(`(function(){
        const sel = document.getElementById('set-daynight');
        const p = document.getElementById('set-paper'); p.value = '#f7f3e8';
        const a = document.getElementById('set-accent'); a.value = '#2f7d6d';
        sel.value = 'custom'; onDayNightChange(sel);
        document.querySelectorAll('.card').forEach((c) => {
            if (c.contains(sel)) c.scrollIntoView({ block: 'center' });
        });
    })()`);
    await wait(700);
    const img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, 'daynight.png'), img.toPNG());

    // 深色纸色 + 主界面
    await js(`(function(){
        const p = document.getElementById('set-paper'); p.value = '#1c2026'; onCustomColorChange();
        switchTab('tab-module1', document.querySelectorAll('.nav-btn')[0]);
        window.scrollTo(0, 0);
    })()`);
    await wait(1200);
    const img2 = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, 'daynight-dark.png'), img2.toPNG());

    // ---- 13. 无脚本错误 ----
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    // ---- 输出 ----
    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    app.exit(fail === 0 ? 0 : 1);
});
