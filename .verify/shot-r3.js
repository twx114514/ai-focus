// 第三轮改动的视觉确认：三通道提醒设置 / .ics 导入卡 / 武大 13 节网格。
// 产物在 .verify/shots/r3-*.png
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 1040, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));
    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

    // ---- 1. 设置卡：三条提醒通道 ----
    await win.webContents.executeJavaScript(`(function(){
        document.getElementById('stayup-modal').style.display = 'none';
        // 设置卡在「四 · 自我管理」这一页，不先切页 scrollIntoView 会扑空
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /自我管理/.test(b.textContent));
        switchTab('tab-module5', btn);
        const t = document.getElementById('row-alert-vol');
        const card = t.closest('.card');
        if (card) card.scrollIntoView({ block: 'center' });
        window.scrollBy(0, -30);
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 800));
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r3-settings.png'), img.toPNG());

    // ---- 2. 课程表页：ICS 卡 + 13 节网格 ----
    await win.webContents.executeJavaScript(`(function(){
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);

        Store.setTermStart('2026-09-07');
        Store.replaceCourses([
            { name:'高等数学A(上)', weekday:1, from:1, to:2, place:'教三201', teacher:'张明', weeks:'1-19' },
            { name:'大学物理', weekday:1, from:3, to:4, place:'教二105', teacher:'李强', weeks:'1-19' },
            { name:'电路分析基础', weekday:2, from:3, to:4, place:'教一302', teacher:'王雷', weeks:'2-20双' },
            { name:'线性代数', weekday:3, from:6, to:7, place:'教三108', teacher:'赵敏', weeks:'1-16' },
            { name:'大学英语', weekday:4, from:6, to:7, place:'外语楼201', teacher:'', weeks:'1-19' },
            { name:'形势与政策', weekday:5, from:11, to:13, place:'教五202', teacher:'', weeks:'3-14' },
        ]);
        renderTimetable();
        return document.querySelectorAll('#tt-grid .tt-course').length;
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    // 页面主体是 .main-content 自己在滚（overflow:auto），window.scrollTo 对它没用
    await win.webContents.executeJavaScript(
        "document.querySelector('.main-content').scrollTop = 0; true");
    await new Promise((r) => setTimeout(r, 700));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r3-timetable.png'), img.toPNG());

    // ---- 3. 深色下的课表 ----
    await win.webContents.executeJavaScript(`(function(){
        Store.settings.dayNight = 'night';
        Store.settings.nightMode = true;
        applyTheme();
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 1200));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r3-timetable-dark.png'), img.toPNG());

    console.log('shots done');
    app.exit(0);
}).catch((e) => {
    console.error(e);
    app.exit(1);
});
