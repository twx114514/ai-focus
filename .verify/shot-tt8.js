// 第 8 轮：跨度修好后的样子（第 12 周 / 不设学期起点两种视角）
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

// 用户真实课表。身边的材料学按 11-13 节（三节连上）填，
// 验的就是「三节不再被压成两节」
const CSV = `高等数学B1,1,1,2,2区5-113,贺振亚,3-4
高等数学B1,1,1,2,2区5-113,贺振亚,6-17
身边的材料学,1,11,13,2区5-409,肖文凯,3-4
身边的材料学,1,11,13,2区5-409,肖文凯,6-13
军事理论与技能,2,1,2,2区5-213,徐志凌,3-4
军事理论与技能,2,1,2,2区5-213,徐志凌,6-17
习近平新时代中国特色社会主义思想概论,2,3,4,2区A410,黄丹阳,3-4
习近平新时代中国特色社会主义思想概论,2,3,4,2区A410,黄丹阳,6-17
高等数学B1,3,3,5,2区5-113,贺振亚,3-4
高等数学B1,3,3,5,2区5-113,贺振亚,6-17
大学生心理健康,3,6,7,2区A409,章吉,3-4
大学生心理健康,3,6,7,2区A409,章吉,6-13
国际胜任力英语1,5,3,4,2区5-110,杨小艳,3
国际胜任力英语1,5,3,4,2区5-110,杨小艳,5-17
素质体育1,5,6,7,松园操场田径场,张葳,3
素质体育1,5,6,7,松园操场田径场,张葳,5-17
高等数学B1,6,3,5,2区5-113,贺振亚,5
大学生心理健康,6,6,7,2区A409,章吉,5
学术英语：科学传播1,1,3,4,2区A512,陈征,6-15
国际交际英语 1,2,6,7,2区A110,卢晓仙,6-11
学术英语：科学传播1,4,3,4,2区A604,陈征,6-15
国际交际英语 1,2,6,7,2区A110,田卓灵,12-17
素质体育1,6,2,3,,张葳,12-13`;

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shot8-' + Date.now());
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
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        Store.setTermStart('2026-09-07');
        document.getElementById('tt-paste').value = ${JSON.stringify(CSV)};
        previewTimetableText();
        confirmTtImport();
        renderTimetable();
        const blocks = [...document.querySelectorAll('#tt-grid .tt-course, #tt-grid .tt-stack')];
        return {
            nowWeek: Store.currentWeekNo(),
            n: blocks.length,
            mats: blocks.filter((b) => /材料学/.test(b.textContent)).map((b) => b.style.gridRow + ' h=' + Math.round(b.getBoundingClientRect().height)),
            stacks: document.querySelectorAll('#tt-grid .tt-stack').length,
        };
    })()`);
    console.log('WEEK12', JSON.stringify(st));

    await new Promise((r) => setTimeout(r, 400));
    await js(`document.getElementById('tt-grid').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 400));
    let img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '50-tt-week12-day.png'), img.toPNG());

    // 不设学期起点 = 所有课一起上屏，这时同格多段最容易叠在一起
    const all = await js(`(function(){
        Store.setTermStart(''); renderTimetable();
        return {
            stacks: document.querySelectorAll('#tt-grid .tt-stack').length,
            items: [...document.querySelectorAll('#tt-grid .tt-stack')].map((s) => s.querySelectorAll('.tt-stack-item').length),
        };
    })()`);
    console.log('ALL', JSON.stringify(all));
    await new Promise((r) => setTimeout(r, 400));
    await js(`document.getElementById('tt-grid').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 300));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '51-tt-all-day.png'), img.toPNG());

    console.log('shots done');

    // 抓取卡片：新增「选文件导进来」后，按钮和说明有没有挤坏
    await js(`(function(){
        Store.setTermStart('2026-09-07');
        const el = document.querySelector('#tt-fetch-tip');
        if (el) el.scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '52-tt-fetch-card-day.png'), img.toPNG());

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(0);
});
