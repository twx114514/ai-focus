// 2026-12-02 改动验收图：课表当日事项、八档时长、自定提醒天数、英文圆环与报告页。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-v2-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1440, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    const js = (c) => win.webContents.executeJavaScript(c, true);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const shot = async (name) => {
        fs.writeFileSync(path.join(__dirname, name), (await win.capturePage()).toPNG());
        console.log('shot', name);
    };

    await win.loadFile(path.join(ROOT, 'index.html'));
    await wait(1200);

    // 造一份像样的数据：本学期第 1 周从本周一开始，三门课，几个日程
    await js(`(function(){
        const key = (d) => {
            const p = (n) => String(n).padStart(2, '0');
            return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
        };
        const mon = new Date(); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
        Store.setTermStart(key(mon));

        const courses = [
            { name: '高等数学B1', weekday: 1, from: 1, to: 2, place: '2区5-113', weeks: '1-16' },
            { name: '学术英语：科学传播1', weekday: 1, from: 3, to: 4, place: '2区A512', weeks: '1-16' },
            { name: '大学物理', weekday: 3, from: 3, to: 4, place: '2区A409', weeks: '1-16' },
            { name: '程序设计基础', weekday: 3, from: 6, to: 7, place: '机房302', weeks: '1-16' },
            { name: '思想道德与法治', weekday: 5, from: 1, to: 2, place: '2区A110', weeks: '1-16' },
        ];
        Store.replaceCourses(courses);

        const t = (n) => { const d = new Date(mon); d.setDate(d.getDate() + n); return key(d); };
        Store.addEvent({ title: '交电路实验报告', date: t(0), time: '23:59', remindDays: 0 });
        Store.addEvent({ title: '线代小测', date: t(2), time: '14:05', remindDays: 0 });
        Store.addEvent({ title: '社团例会', date: t(4), time: '19:00', remindDays: 1 });
        Store.addEvent({ title: '报名截止：大创', date: t(5), time: '', remindDays: 3 });
        Store.data.events[0].done = true;

        const sessions = [];
        for (let i = 0; i < 16; i++) {
            const d = new Date();
            d.setDate(d.getDate() - (i % 10));
            d.setHours(9 + (i % 9), 0, 0, 0);
            const aborted = i % 6 === 0;
            sessions.push({
                id: 's' + i, taskId: null, task: '高等数学', plannedMin: 30,
                minutes: aborted ? 9 : 30, startedAt: d.toISOString(), endedAt: d.toISOString(),
                day: key(d), distractions: i % 3, aborted: aborted,
                reason: aborted ? ['计划有变', '困了', '被打断'][i % 3] : '',
            });
        }
        Store.data.sessions = sessions;
        ['交实验报告', '复习线代', '背单词'].forEach((x, i) =>
            Store.addTask({ title: x, estMin: 30, subject: i ? 'science' : 'general' }));
        Store.save();
        // 直接改数据不会自动重画，得手动跑一遍全量渲染
        renderAll();
        return 1;
    })()`);
    await wait(600);

    // 中文：课表页（每天下方要有当日事项）
    await js(`(function(){ switchTab('tab-timetable', document.querySelectorAll('.nav-btn')[4]); return 1; })()`);
    await wait(600);
    await js(`(function(){
        const g = document.getElementById('tt-grid');
        if (g) g.scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(300);
    await shot('150-tt-agenda.png');

    // 中文：入定确认（八档胶囊）
    // 中断弹窗：先真开一场，再立刻中断，弹窗里那段文案只在中断时出现
    await js(`(function(){
        switchTab('tab-module1', document.querySelectorAll('.nav-btn')[0]);
        startPomodoro();
        var c = document.getElementById('commit-check-tmp');
        if (c) c.checked = true;
        // 底部那个 btn-red 就是「确认入定」，直接点它，走真实路径
        var btns = document.querySelectorAll('#global-modal .btn-red');
        var btn = btns[btns.length - 1];
        if (btn) btn.click();
        return 1;
    })()`);
    await wait(1500);
    await js(`(function(){ try { finishPomodoro(true); } catch(e) { return 'E:' + e.message; } return 1; })()`);
    await wait(500);
    await shot('156-abort-modal.png');
    await js(`(function(){ closeModal(); return 1; })()`);

    await js(`(function(){ switchTab('tab-module1', document.querySelectorAll('.nav-btn')[0]); startPomodoro(); return 1; })()`);
    await wait(500);
    await shot('151-dur-chips.png');
    await js(`(function(){ closeModal(); return 1; })()`);

    // 中文：日程表单选「自定天数」
    await js(`(function(){
        switchTab('tab-timetable', document.querySelectorAll('.nav-btn')[4]);
        const sel = document.getElementById('ev-remind');
        sel.value = String(Store.REMIND_CUSTOM);
        onEventRemindModeChange();
        const days = document.getElementById('ev-remind-days');
        if (days) days.value = '5';
        onEventRemindTimeChange();
        const row = document.querySelector('.event-remind-row');
        if (row) row.scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(400);
    await shot('152-remind-custom.png');

    // 切英文
    await js(`(function(){ Store.settings.lang = 'en-US'; Store.save(); return 1; })()`);
    await win.loadFile(path.join(ROOT, 'index.html'));
    await wait(1500);

    await js(`(function(){ switchTab('tab-module1', document.querySelectorAll('.nav-btn')[0]); return 1; })()`);
    await wait(600);
    await shot('153-en-focus.png');

    await js(`(function(){ switchTab('tab-module4', document.querySelectorAll('.nav-btn')[2]); return 1; })()`);
    await wait(900);
    await shot('154-en-dashboard.png');

    await js(`(function(){ switchTab('tab-timetable', document.querySelectorAll('.nav-btn')[4]); return 1; })()`);
    await wait(700);
    // 滚到底：底部事项行在 13 节课下面，不滚就看不见
    await js(`(function(){
        var el = document.querySelector('.tt-agenda');
        if (el) el.scrollIntoView({ block: 'end' });
        else document.scrollingElement.scrollTop = 999999;
        return el ? 'agenda' : 'none';
    })()`);
    await wait(500);
    await shot('155-en-timetable.png');

    // 英文中断弹窗：中文版能看排版，英文版才能看出有没有漏翻和溢出
    await js(`(function(){
        switchTab('tab-module1', document.querySelectorAll('.nav-btn')[0]);
        startPomodoro();
        var c = document.getElementById('commit-check-tmp');
        if (c) c.checked = true;
        var btns = document.querySelectorAll('#global-modal .btn-red');
        if (btns.length) btns[btns.length - 1].click();
        return 1;
    })()`);
    await wait(1500);
    await js(`(function(){ try { finishPomodoro(true); } catch(e) { return 'E:' + e.message; } return 1; })()`);
    await wait(500);
    await shot('157-en-abort.png');

    app.exit(0);
});
