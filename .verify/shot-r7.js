const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

const CSV = `高等数学B1,1,1,2,2区5-113,贺振亚,3-4
高等数学B1,1,1,2,2区5-113,贺振亚,6-17
身边的材料学,1,11,12,2区5-409,肖文凯,3-4
身边的材料学,1,11,12,2区5-409,肖文凯,6-13
军事理论与技能,2,1,2,2区5-213,徐志凌,3-4
军事理论与技能,2,1,2,2区5-213,徐志凌,6-17
习近平新时代中国特色社会主义思想概论,2,3,4,2区A410,黄丹阳,3-4
习近平新时代中国特色社会主义思想概论,2,3,4,2区A410,黄丹阳,6-17
高等数学B1,3,3,4,2区5-113,贺振亚,3-4
高等数学B1,3,3,4,2区5-113,贺振亚,6-17
大学生心理健康,3,6,7,2区A409,章吉,3-4
大学生心理健康,3,6,7,2区A409,章吉,6-13
国际胜任力英语1,5,3,4,2区5-110,杨小艳,3
国际胜任力英语1,5,3,4,2区5-110,杨小艳,5-17
素质体育1,5,6,7,松园操场田径场,张葳,3
素质体育1,5,6,7,松园操场田径场,张葳,5-17
高等数学B1,6,3,4,2区5-113,贺振亚,5
大学生心理健康,6,6,7,2区A409,章吉,5
学术英语：科学传播1,1,3,4,2区A512,陈征,6-15
国际交际英语 1,2,6,7,2区A110,卢晓仙,6-11
学术英语：科学传播1,4,3,4,2区A604,陈征,6-15
国际交际英语 1,2,6,7,2区A110,田卓灵,12-17
素质体育1,6,2,3,,张葳,12-13`;

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shot7-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1100, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (c) => win.webContents.executeJavaScript(c);

    const st = await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'night'; Store.settings.nightMode = true;
        if (typeof applyTheme === 'function') applyTheme();
        Store.setTermStart('2026-09-07');
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        const ta = document.getElementById('tt-paste');
        ta.value = ${JSON.stringify(CSV)};
        previewTimetableText();
        const r = { courses: ttPending || [], failed: [] };
        confirmTtImport();
        renderTimetable();
        const g = document.getElementById('tt-grid');
        const kids = [...g.querySelectorAll('.tt-course')];
        return {
            imported: r.courses.length,
            failed: r.failed.length,
            nowWeek: Store.currentWeekNo(),
            active: kids.length,
            rects: kids.map((k) => {
                const b = k.getBoundingClientRect();
                return k.querySelector('b').textContent.slice(0, 8) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' @' + Math.round(b.left) + ',' + Math.round(b.top);
            }),
            gridW: Math.round(g.getBoundingClientRect().width),
        };
    })()`);
    console.log('STATE', JSON.stringify(st, null, 1));

    await new Promise((r) => setTimeout(r, 400));
    await js(`document.getElementById('tt-grid').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 400));
    let img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '40-tt-full-night.png'), img.toPNG());

    // 翻到第 6 周（课最全）
    await js(`(function(){ ttShiftWeek(0); ttViewWeek = 6; renderTimetable(); return 1; })()`);
    await new Promise((r) => setTimeout(r, 400));
    await js(`document.getElementById('tt-grid').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 300));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '41-tt-week6-night.png'), img.toPNG());

    // 窄窗（最小宽 960）+ 浅色，看折行会不会把教室和周次挤掉
    win.setSize(960, 900);
    await js(`(function(){
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        ttViewWeek = 6; renderTimetable();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    await js(`document.getElementById('tt-grid').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 300));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '42-tt-week6-narrow-day.png'), img.toPNG());

    console.log('shots done');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(0);
});
