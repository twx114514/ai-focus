// 摸清「自我管理」这一页长什么样：成长卡、补签卡那一行、统计口径在哪
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-nav-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);
    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

    const win = new BrowserWindow({
        width: 1280, height: 1040, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));
    const js = (c) => win.webContents.executeJavaScript(c);

    await js(`(function(){
        document.getElementById('stayup-modal').style.display = 'none';
        Store.settings.dayNight = 'day';
        if (typeof applyTheme === 'function') applyTheme();
        // 造一点数据，别让成长卡是空的
        Store.data.streak = { lastDay: Store.todayKey(), days: 4, cards: 1 };
        Store.save();
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /自我管理/.test(b.textContent));
        switchTab('tab-module5', btn);
        renderAll();
        window.scrollTo(0, 0);
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 900));

    const info = await js(`(function(){
        const pick = (el) => { if (!el) return null; const r = el.getBoundingClientRect();
            return { top: Math.round(r.top), h: Math.round(r.height), text: (el.innerText || '').trim().slice(0, 60) }; };
        const heads = [...document.querySelectorAll('#tab-module5 .card > h3')].map((h) => h.textContent.trim());
        return {
            heads,
            streakRow: pick(document.getElementById('streak-card-row')),
            streakDays: pick(document.getElementById('streak-days')),
            mode: pick(document.getElementById('set-mode')),
            modeCard: pick(document.getElementById('set-mode') ? document.getElementById('set-mode').closest('.card') : null),
            docH: document.documentElement.scrollHeight,
            viewH: window.innerHeight,
            theme: document.body.className,
        };
    })()`);
    console.log(JSON.stringify(info, null, 2));

    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'selfmanage-top.png'), img.toPNG());

    // 滚到统计口径
    await js(`(function(){
        const t = document.getElementById('set-mode');
        if (t) { const c = t.closest('.card'); if (c) c.scrollIntoView({ block: 'center' }); }
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'selfmanage-settings.png'), img.toPNG());

    app.exit(0);
});
