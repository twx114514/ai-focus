// 验证：多模型兼容 / 提示音 / 页面图标
// 关键：先把 userData 指到隔离目录，否则会覆盖真实的 localStorage 存档
const { app, BrowserWindow, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const UDATA = path.join(__dirname, '.udata-models-' + Date.now());
const LOGFILE = path.join(__dirname, 'models-check.log');
fs.writeFileSync(LOGFILE, '');
function say(s) { fs.appendFileSync(LOGFILE, s + '\n'); }

process.on('uncaughtException', (e) => { say('UNCAUGHT: ' + (e && e.stack || e)); });
process.on('unhandledRejection', (e) => { say('REJECTED: ' + (e && e.stack || e)); });

const results = [];
function ok(name, pass, extra) {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
    say(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra === undefined ? '' : '  →  ' + extra}`);
}

// 跑不了的用例单独记一笔，不算失败。
// 以前把「本机安全存储不可用」写成 ok(name,false,'跳过')，结果这台机器上
// 永远显示 20/21——真失败混在这 1 条噪声里，看不到
function skip(name, why) {
    results.push({ name, pass: true, skipped: true, extra: why });
    say(`SKIP  ${name}  →  ${why}`);
}

app.whenReady().then(async () => {
    try {
        // 隔离测试数据。必须在 ready 之后调用，提前调用会让 Electron 起不来
        fs.mkdirSync(UDATA, { recursive: true });
        app.setPath('userData', UDATA);
        say('userData 已隔离到 ' + UDATA);
    } catch (e) {
        say('设置隔离目录失败：' + e.message);
    }

    const providers = require(path.join(ROOT, 'lib/providers.js'));
    const { KeyStore } = require(path.join(ROOT, 'lib', 'keyStore.js'));

    // ---------------- 主进程侧 ----------------
    ok('厂商表完整（7 家）', providers.list().length === 7,
        providers.list().map((p) => p.id).join(','));

    ok('每家都有 baseUrl 和默认模型',
        providers.list().every((p) => p.id === 'custom' || (p.baseUrl && p.defaultModel)));

    // 旧版单 Key 迁移（必须在任何新写入之前测，否则 ai-keys.bin 会抢先存在）
    if (safeStorage.isEncryptionAvailable()) {
        fs.writeFileSync(path.join(UDATA, 'ai-key.bin'), safeStorage.encryptString('11111111.22222222'));
        const migrated = new KeyStore({});
        const k = migrated.getUserKey('zhipu');
        ok('旧版单 Key 自动迁移到智谱名下', k === '11111111.22222222', k);
        ok('迁移后写入了新格式文件', fs.existsSync(path.join(UDATA, 'ai-keys.bin')));
    } else {
        skip('旧版单 Key 自动迁移到智谱名下', '本机安全存储不可用');
    }

    // 从干净状态开始
    for (const f of ['ai-keys.bin', 'ai-settings.json', 'ai-key.bin']) {
        const p = path.join(UDATA, f);
        if (fs.existsSync(p)) fs.unlinkSync(p);
    }

    const ks = new KeyStore({ builtinKey: '', proxyUrl: '', model: 'glm-4-flash' });

    ok('默认落到智谱', ks.status().providerId === 'zhipu', ks.status().providerId);

    // 无 Key 时应报 NO_KEY
    let noKey = '';
    try { ks.getChatTarget(); } catch (e) { noKey = e.message; }
    ok('无 Key 时报 NO_KEY', /NO_KEY/.test(noKey) && /智谱/.test(noKey), noKey);

    // 本地模型不需要 Key，也不该抛错
    ks.setProvider('ollama', 'qwen2.5:3b', '');
    let ollama = null, ollamaErr = '';
    try { ollama = ks.getChatTarget(); } catch (e) { ollamaErr = e.message; }
    ok('Ollama 无需 Key 即可用', ollama && ollama.key === '' && ollamaErr === '',
        ollama ? ollama.url : ollamaErr);

    // 切换到 DeepSeek，URL 应拼对
    ks.setProvider('deepseek', 'deepseek-chat', '');
    let dsErr = '';
    try { ks.getChatTarget(); } catch (e) { dsErr = e.message; }
    ok('DeepSeek 无 Key 时报 NO_KEY', /NO_KEY/.test(dsErr) && /DeepSeek/.test(dsErr), dsErr);

    if (safeStorage.isEncryptionAvailable()) {
        ks.saveUserKey('sk-abcdef1234567890', 'deepseek');
        const t = ks.getChatTarget();
        ok('DeepSeek URL 与 Key 都对',
            t.url === 'https://api.deepseek.com/v1/chat/completions'
            && t.key === 'sk-abcdef1234567890'
            && t.model === 'deepseek-chat', t.url);

        // 各家 Key 互不覆盖
        ks.saveUserKey('99999999.88888888', 'zhipu');
        const dsKey = ks.getUserKey('deepseek');
        const zpKey = ks.getUserKey('zhipu');
        ok('两家 Key 并存不互相覆盖',
            dsKey === 'sk-abcdef1234567890' && zpKey === '99999999.88888888',
            'deepseek=' + dsKey + ' zhipu=' + zpKey);

        // 智谱格式校验仍然生效
        let fmt = '';
        try { ks.saveUserKey('not-a-zhipu-key', 'zhipu'); } catch (e) { fmt = e.message; }
        ok('智谱 Key 格式校验仍在', /FORMAT/.test(fmt), fmt);
    }

    // 自定义厂商必须填地址
    const bad = ks.setProvider('custom', 'my-model', '');
    ok('自定义厂商缺地址被拒', bad.ok === false && bad.code === 'BAD_URL', bad.code);

    // 自定义厂商要能取到 Key 才算真的可用，先存一个
    if (safeStorage.isEncryptionAvailable()) ks.saveUserKey('sk-custom-000000', 'custom');
    const good = ks.setProvider('custom', 'my-model', 'https://example.com/v1/');
    let t2 = null, t2err = '';
    try { t2 = ks.getChatTarget(); } catch (e) { t2err = e.message; }
    ok('自定义地址末尾斜杠被正确处理',
        t2 && t2.url === 'https://example.com/v1/chat/completions',
        t2 ? t2.url : t2err);

    // 未知厂商
    const unknown = ks.setProvider('nope', '', '');
    ok('未知厂商被拒', unknown.ok === false && unknown.code === 'BAD_PROVIDER', unknown.code);

    // ---------------- 渲染进程侧 ----------------
    // 页面里的 window.ai.* 走 IPC，这里补上 handler，
    // 否则 AI 面板拿不到厂商列表，测不到 UI 切换逻辑
    const { ipcMain } = require('electron');
    ipcMain.handle('ai:providers', () => providers.list());
    ipcMain.handle('ai:status', () => ({
        mode: 'byok', providerId: 'zhipu', providerName: '智谱 GLM',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash',
        hasKey: false, source: 'none', canEncrypt: true,
    }));
    ipcMain.handle('ai:set-provider', () => ({ ok: true }));
    ipcMain.handle('ai:save-key', () => ({ ok: true }));
    ipcMain.handle('ai:clear-key', () => ({ ok: true }));
    ipcMain.handle('web:recent', () => []);
    ipcMain.handle('web:status', () => ({ ok: true, port: 47823 }));
    ipcMain.handle('system:idle', () => 0);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });

    const logs = [];
    win.webContents.on('console-message', (e, level, message) => {
        const msg = typeof message === 'string' ? message : (e && e.message);
        if (msg) logs.push(msg);
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1800));
    const js = (code) => win.webContents.executeJavaScript(code);

    // 导航序号
    // 第 21 轮：侧栏多了一个齿轮「设置」入口。它不是模块，取文本时要把 ⚙ 归一掉，
    // 顺序和文字照样逐字比对
    // 2026-12-01：侧栏常驻的「退出应用」撤掉了（改由点 × 时询问），
    // 这里只剩五个模块 + 设置
    const nav = await js(`[...document.querySelectorAll('.nav-btn')]
        .map(b=>b.textContent.replace(/[ \\t\\r\\n]+/g,'').replace(/^⚙/,''))`);
    ok('导航序号连续', JSON.stringify(nav) === JSON.stringify(['一·AI辅助', '二·防沉迷', '三·数据看板', '四·自我管理', '五·课程表', '设置']),
        nav.join(' / '));

    // 退出入口从侧栏挪进了设置页（不在导航里参与编号）
    const quitEntry = await js(`(function(){
        const b = document.querySelector('.btn-quit-app');
        return b ? b.textContent.replace(/\\s+/g,'') : '';
    })()`);
    ok('退出入口收进设置页，不再占导航位置', /退出应用/.test(quitEntry), quitEntry);

    // favicon
    const fav = await js(`(function(){
        const l = document.querySelector('link[rel="icon"]');
        if (!l) return { has:false };
        return { has:true, href:l.getAttribute('href'), type:l.type };
    })()`);
    ok('页面 favicon 已声明', fav.has && fav.href === 'build/icon.png', JSON.stringify(fav));

    // AI 面板控件
    await js(`document.getElementById('ai-fab').click(); 'ok'`);
    await new Promise((r) => setTimeout(r, 400));
    const panelUI = await js(`(function(){
        const sel = document.getElementById('ai-provider');
        return {
            open: document.getElementById('ai-panel').classList.contains('show'),
            options: sel ? sel.options.length : 0,
            firstOption: sel && sel.options[0] ? sel.options[0].textContent : '',
            hasModel: !!document.getElementById('ai-model'),
            hasUrl: !!document.getElementById('ai-baseurl'),
            hasKey: !!document.getElementById('ai-key-input'),
        };
    })()`);
    ok('AI 面板能打开且有厂商下拉', panelUI.open && panelUI.options === 7,
        JSON.stringify(panelUI));

    const selCount = panelUI.options;

    // 切到本地模型：Key 输入框应隐藏
    await js(`(function(){
        const s=document.getElementById('ai-provider');
        s.value='ollama'; s.dispatchEvent(new Event('change'));
    })()`);
    const ollamaUI = await js(`(function(){
        return {
            keyHidden: document.getElementById('ai-key-wrap').style.display === 'none',
            urlHidden: document.getElementById('ai-url-wrap').style.display === 'none',
            model: document.getElementById('ai-model').value,
        };
    })()`);
    ok('选本地模型时隐藏 Key 输入框', ollamaUI.keyHidden && ollamaUI.urlHidden, JSON.stringify(ollamaUI));

    // 切到自定义：地址框应出现
    await js(`(function(){
        const s=document.getElementById('ai-provider');
        s.value='custom'; s.dispatchEvent(new Event('change'));
    })()`);
    const customUI = await js(`(function(){
        return { urlShown: document.getElementById('ai-url-wrap').style.display !== 'none',
                 keyShown: document.getElementById('ai-key-wrap').style.display !== 'none' };
    })()`);
    ok('选自定义时出现地址框', customUI.urlShown && customUI.keyShown, JSON.stringify(customUI));

    // 提示音：AudioContext 能否创建，chime 是否不抛错
    const sound = await js(`(function(){
        if (!window.Sound) return { ok:false, why:'no Sound' };
        const ctx = window.Sound._ctx();
        let threw = '';
        try { window.Sound.chime('in'); window.Sound.chime('out'); } catch (e) { threw = e.message; }
        return {
            hasCtx: !!ctx,
            state: ctx ? ctx.state : '',
            threw,
            partials: (window.Sound._partials||[]).length,
            hasReverb: typeof window.Sound._reverb === 'function',
            hasStrike: typeof window.Sound._strike === 'function',
        };
    })()`);
    ok('提示音引擎可初始化且不报错',
        sound.hasCtx && !sound.threw && sound.partials === 5 && sound.hasReverb && sound.hasStrike,
        JSON.stringify(sound));

    // 截图面板（失败不影响结论）
    try {
        await new Promise((r) => setTimeout(r, 600));
        const img = await win.capturePage();
        fs.writeFileSync(path.join(__dirname, 'ai-panel.png'), img.toPNG());
        say('面板截图已保存');
    } catch (e) {
        say('截图失败（不影响功能）：' + e.message);
    }

    // 未捕获异常
    const errs = logs.filter((l) => /未捕获|Uncaught|TypeError|ReferenceError/.test(l));
    ok('页面无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    // ---------------- 输出 ----------------
    let fail = 0;
    for (const r of results) if (!r.pass) fail++;
    const summary = `\n===== ${results.length - fail}/${results.length} 通过 =====\n`;
    say(summary);
    console.log(summary);

    app.exit(fail === 0 ? 0 : 1);
});
