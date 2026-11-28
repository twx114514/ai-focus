// 第 10 轮：旧版「改」按钮在什么窗口宽度下会被顶出列表可视区
// 目的不是复现新问题，是把「没看到按钮」量化成一个宽度阈值。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

const CSV = `高等数学B1,1,1,2,2区5-113,贺振亚,3-17
习近平新时代中国特色社会主义思想概论,2,3,4,2区A410,黄丹阳,3-17
身边的材料学,1,11,13,2区5-409,肖文凯,6-13`;

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shot10-' + Date.now());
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
    const js = (c) => win.webContents.executeJavaScript(c);

    await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        Store.setTermStart('2026-09-07');
        document.getElementById('tt-paste').value = ${JSON.stringify(CSV)};
        previewTimetableText(); confirmTtImport(); renderTimetable();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 400));

    const first = await js(`(function(){
        const c = Store.ttCourses()[0];
        return { wd: ['周一','周二','周三','周四','周五','周六','周日'][c.weekday-1],
                 from: c.from, to: c.to, name: c.name, place: c.place || '', weeks: c.weeks || '' };
    })()`);
    console.log('用例：' + first.wd + ' 第' + first.from + '-' + first.to + '节 ' + first.name);

    const rows = [];
    for (const w of [1280, 1180, 1100, 1040, 980, 900]) {
        win.setSize(w, 900);
        await new Promise((r) => setTimeout(r, 350));
        const m = await js(`(function(){
            const list = document.getElementById('tt-list');
            renderTimetable();
            const lb = list.getBoundingClientRect();
            const listRight = Math.round(lb.right);
            const nb = list.querySelector('.tt-ops button');
            const newRight = nb ? Math.round(nb.getBoundingClientRect().right) : null;

            // 换回旧结构：四个平级 flex 子项，没有 .tt-ops
            const c = ${JSON.stringify(first)};
            list.innerHTML = '<div class="log-row">'
              + '<span>' + c.wd + ' 第' + c.from + '-' + c.to + '节</span>'
              + '<span>' + c.name + ' · ' + c.place + ' · ' + c.weeks + '周</span>'
              + '<button type="button" class="mini-btn">改</button>'
              + '<button type="button" class="mini-btn">删除</button></div>';
            const btns = [].slice.call(list.querySelectorAll('.log-row button'));
            const oldRight = Math.round(btns[0].getBoundingClientRect().right);
            return {
                listW: Math.round(lb.width), listRight: listRight,
                newRight: newRight, oldRight: oldRight,
                newOut: newRight === null ? null : newRight > listRight + 1,
                oldOut: oldRight > listRight + 1,
            };
        })()`);
        rows.push({ w: w, ...m });
        console.log(JSON.stringify(m));
    }
    console.log('done');
    console.log('SUMMARY ' + JSON.stringify(rows));

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(0);
});
