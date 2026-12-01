// 验收截图：弹窗按钮对齐 + 日程卡片
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-events.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-ev-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (code) => win.webContents.executeJavaScript(code)
        .catch((e) => ({ __err: String((e && e.message) || e) }));

    const shot = async (name) => {
        const img = await win.capturePage();
        fs.writeFileSync(path.join(__dirname, name), img.toPNG());
        console.log('shot', name);
    };

    // 日间，先做数据
    await js(`(function(){
        Store.settings.dayNight='day'; Store.settings.nightMode=false;
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        Store.data.events.length = 0;
        const today = Store.todayKey();
        const d1 = new Date(); d1.setDate(d1.getDate()+2);
        Store.addEvent({title:'交电路实验报告', date: today, time:'23:59', remindDays:0, remindClock:'20:00'});
        Store.addEvent({title:'高数第三章习题', date: Store.dayKey(d1), time:'', remindDays:1, remindClock:'21:00'});
        Store.addEvent({title:'报名六级', date: today, time:'09:00', remindDays:-1, remindClock:'08:00'});
        const past = new Date(); past.setDate(past.getDate()-1);
        Store.addEvent({title:'还图书馆的书', date: Store.dayKey(past), time:'18:00', remindDays:0, remindClock:'08:00'});
        Store.save();
        applyTheme();
        const btn = [...document.querySelectorAll('.nav-btn')].find(b => /课程表/.test(b.textContent));
        if (btn) switchTab('tab-timetable', btn);
        renderEvents();
        const card = document.getElementById('event-card');
        card.scrollIntoView({block:'start'});
        return document.getElementById('event-list').innerText.slice(0,200);
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    await shot('110-event-card-day.png');

    // 入定确认弹窗（日间）
    await js(`(function(){
        const btn = [...document.querySelectorAll('.nav-btn')][0];
        switchTab('tab-module1', btn);
        startPomodoro();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    await shot('111-dur-modal-day.png');

    // 夜间再看一遍
    await js(`(function(){
        closeModal();
        Store.settings.dayNight='night'; applyTheme();
        startPomodoro();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    await shot('112-dur-modal-night.png');

    // 量一下对齐：两个按钮的 top 是否相同、胶囊是否同一行
    const geom = await js(`(function(){
        const row = document.querySelector('.modal-actions');
        const bs = row ? [...row.querySelectorAll('button')] : [];
        const rects = bs.map(b => { const r = b.getBoundingClientRect(); return {t: Math.round(r.top), l: Math.round(r.left), w: Math.round(r.width)}; });
        const chips = [...document.querySelectorAll('.dur-chip')].map(c => Math.round(c.getBoundingClientRect().top));
        const custom = document.getElementById('dur-custom');
        return { rowTop: rects.map(r=>r.t), chipsTop: chips, customTop: custom ? Math.round(custom.getBoundingClientRect().top) : null,
                 rowW: row ? Math.round(row.getBoundingClientRect().width) : 0,
                 contentW: Math.round(document.querySelector('#global-modal .modal-content').getBoundingClientRect().width) };
    })()`);
    console.log(JSON.stringify(geom, null, 1));

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(0);
});
