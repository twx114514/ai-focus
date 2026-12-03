// 拍两张：复习卡在任务树下面的样子；科目分布图按课程分的样子
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/shot-review.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shotrev-' + Date.now());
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

    // ---- 1. 复习卡 ----
    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day';
        Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();

        Store.data.tasks.length = 0;
        Store.data.reviews.length = 0;

        const mk = (title, subj) => Store.addTask({ title: title, subject: subj || 'general' });
        const t1 = mk('做完高数第三章 1–5 题');
        const t2 = mk('背线性代数第二章定理');
        const t3 = mk('写完物理实验报告');
        const t4 = mk('整理电路实验数据');

        Store.data.reviews.push(
            { id: 'r1', taskId: t1.id, dueAt: new Date(Date.now() - 2 * 86400000).toISOString(), done: false },
            { id: 'r2', taskId: t2.id, dueAt: new Date(Date.now() - 86400000 * 0.2).toISOString(), done: false },
            { id: 'r3', taskId: t3.id, dueAt: new Date(Date.now() + 2 * 86400000).toISOString(), done: false },
            { id: 'r4', taskId: t4.id, dueAt: new Date(Date.now() + 5 * 86400000).toISOString(), done: false }
        );
        renderAll();
        document.getElementById('today-plan-card').scrollIntoView({ block: 'start' });
        return 1;
    })()`);
    await wait(700);
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'review-1-card.png'), img.toPNG());

    // 复习卡本身
    await js(`document.getElementById('review-card').scrollIntoView({ block: 'center' })`);
    await wait(500);
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'review-3-list.png'), img.toPNG());

    // ---- 2. 科目分布 ----
    await js(`(function(){
        Store.data.timetable.courses.length = 0;
        [['高等数学', 1, 1, 2], ['大学物理', 2, 3, 4], ['线性代数', 3, 5, 6], ['大学英语', 4, 7, 8]]
            .forEach(([name, wd, f, t]) => Store.addCourse({ name: name, weekday: wd, from: f, to: t }));

        Store.data.tasks.length = 0;
        Store.data.sessions.length = 0;
        const mk = (title, subj) => Store.addTask({ title: title, subject: subj || 'general' });
        const list = [
            [mk('做完高数第三章 1–5 题'), 95],
            [mk('复习高等数学第七章'), 45],
            [mk('写完物理实验报告'), 70],
            [mk('大学物理 习题 3-1'), 30],
            [mk('背线性代数第二章定理'), 40],
            [mk('线代 矩阵练习'), 25],
            [mk('大学英语 阅读两篇'), 35],
            [mk('整理一下桌面'), 20],
        ];
        const base = Date.now();
        list.forEach(([t, min], i) => {
            Store.data.sessions.push({
                id: 's' + i, taskId: t.id, task: t.title, plannedMin: min,
                startedAt: new Date(base - (i + 1) * 3600e3).toISOString(),
                endedAt: new Date(base - (i + 1) * 3600e3 + min * 60000).toISOString(),
                day: Store.todayKey(), minutes: min, distractions: 0, aborted: false,
            });
        });
        renderAll();
        const nav = [...document.querySelectorAll('.nav-btn')].find((b) =>
            (b.getAttribute('onclick') || '').includes('tab-module4'));
        if (nav) nav.click();
        document.getElementById('chart-pie').scrollIntoView({ block: 'center' });
        return 1;
    })()`);
    await wait(1200);
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'review-2-subject.png'), img.toPNG());

    console.log('OK');
    app.exit(0);
});
