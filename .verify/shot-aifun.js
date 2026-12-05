// 拍 AI 三档的两处界面：设置里的下拉框、ask 档的底部问句 + 日志里的「等你决定」
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-aifun.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotaifun-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1180, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));

    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const shot = async (name) => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(OUT, name), img.toPNG());
    };

    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        ['stayup-modal','restore-modal'].forEach(function(id){
            var el = document.getElementById(id); if (el) el.style.display = 'none';
        });
        Store.settings.dayNight = 'day';
        Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        Store.settings.aiFunMode = 'ask';
        Store.save();
        return 1;
    })()`);

    // 1. 设置页：下拉框那一块
    await js(`(function(){
        var nav = [].slice.call(document.querySelectorAll('.nav-btn')).find(function(b){
            return (b.getAttribute('onclick') || '').indexOf('tab-module2') >= 0;
        });
        if (nav) nav.click();
        if (typeof syncSettingsUI === 'function') syncSettingsUI();
        var el = document.getElementById('set-ai-fun-mode');
        if (el) el.closest('.card').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(700);
    await shot('aifun-1-setting.png');

    // 2. 数据页：日志「等你决定」+ 底部问句
    await js(`(function(){
        Store.data.distractions = Store.data.distractions.filter(function(d){
            return String(d.detail || '').indexOf('AI 判为娱乐') < 0;
        });
        var now = new Date();
        // 一条已计入的，做背景
        Store.data.distractions.push({
            id: '__shot_a1', sessionId: null, at: new Date(now - 600000).toISOString(),
            day: Store.todayKey(), kind: 'switch', counted: true, level: 'light',
            detail: '在 Edge 看 B站', seconds: 742, app: 'msedge', appLabel: 'Edge',
            category: 'fun', site: 'B站',
        });
        // 一条待确认的
        Store.data.distractions.push({
            id: '__shot_a2', sessionId: null, at: new Date(now - 120000).toISOString(),
            day: Store.todayKey(), kind: 'app', counted: false, aiPending: true, level: 'light',
            detail: '在 星河影音 里（AI 判为娱乐）', seconds: 126,
            app: 'xinghe', appLabel: '星河影音', category: 'other',
        });
        // 一条普通的未计入
        Store.data.distractions.push({
            id: '__shot_a3', sessionId: null, at: new Date(now - 900000).toISOString(),
            day: Store.todayKey(), kind: 'study', counted: false, level: 'light',
            detail: '在 Word 里（学习）', seconds: 1800, app: 'winword', appLabel: 'Word',
            category: 'study',
        });
        Store.save();
        var nav = [].slice.call(document.querySelectorAll('.nav-btn')).find(function(b){
            return (b.getAttribute('onclick') || '').indexOf('tab-module2') >= 0;
        });
        if (nav) nav.click();
        renderDistractionLog();
        refreshAiFunBar();
        var el = document.getElementById('distraction-log');
        if (el) el.closest('.card').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(700);
    await shot('aifun-2-ask.png');

    // 3. 首页（专注页）：弹窗会不会压住正在走的计时
    await js(`(function(){
        var nav = [].slice.call(document.querySelectorAll('.nav-btn')).find(function(b){
            return (b.getAttribute('onclick') || '').indexOf('tab-module1') >= 0;
        });
        if (nav) nav.click();
        if (typeof refreshAiFunBar === 'function') refreshAiFunBar();
        return 1;
    })()`);
    await wait(600);
    await shot('aifun-3-focus.png');

    console.log('OK');
    app.exit(0);
}).catch((e) => { console.error('THREW', e && (e.stack || e)); app.exit(2); });
