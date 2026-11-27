// 探针：第 21 轮的三件事
//   1. 设置搬成独立一栏之后，页面能不能正常打开（抓渲染进程报错）
//   2. 五维说明有没有真的写出来、数字和图一致
//   3. 新场景（雪/星/萤）会不会崩，截图看效果
//
// 用法：env -u ELECTRON_RUN_AS_NODE npx electron .verify/probe-settings.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
const day = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString().slice(0, 10);
};
const at = (n, h, m) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
};

const seed = {
    version: 2,
    sessions: [
        { id: 's1', task: '高等数学', plannedMin: 25, minutes: 25, distractions: 2, aborted: false, day: day(0), startedAt: at(0, 9, 5), endedAt: at(0, 9, 30) },
        { id: 's2', task: '电路分析', plannedMin: 25, minutes: 25, distractions: 3, aborted: false, day: day(0), startedAt: at(0, 14, 0), endedAt: at(0, 14, 25) },
        { id: 's3', task: '英语阅读', plannedMin: 20, minutes: 20, distractions: 1, aborted: false, day: day(1), startedAt: at(1, 20, 10), endedAt: at(1, 20, 30) },
        { id: 's4', task: '实验报告', plannedMin: 20, minutes: 20, distractions: 0, aborted: false, day: day(2), startedAt: at(2, 21, 0), endedAt: at(2, 21, 20) },
    ],
    tasks: [
        { id: 't1', title: '复习电路', parentId: null, estMin: 25, subject: 'science', status: 'done', createdAt: at(1, 9, 0), doneAt: at(1, 10, 0) },
        { id: 't2', title: '写实验报告', parentId: null, estMin: 30, subject: 'science', status: 'done', createdAt: at(1, 9, 0), doneAt: at(1, 11, 0) },
        { id: 't3', title: '背单词', parentId: null, estMin: 15, subject: 'liberal', status: 'todo', createdAt: at(1, 9, 0), doneAt: null },
    ],
    distractions: [
        { id: 'd1', sessionId: 's1', at: at(0, 9, 10), kind: 'browser', app: 'Edge', title: 'bilibili.com' },
        { id: 'd2', sessionId: 's1', at: at(0, 9, 18), kind: 'browser', app: 'Edge', title: 'bilibili.com' },
        { id: 'd3', sessionId: 's2', at: at(0, 14, 6), kind: 'app', app: 'QQ', title: '聊天' },
        { id: 'd4', sessionId: 's2', at: at(0, 14, 12), kind: 'app', app: 'QQ', title: '聊天' },
        { id: 'd5', sessionId: 's2', at: at(0, 14, 20), kind: 'app', app: 'QQ', title: '聊天' },
        { id: 'd6', sessionId: 's3', at: at(1, 20, 20), kind: 'browser', app: 'Edge', title: 'zhihu.com' },
    ],
    commitments: [], notes: [],
    reviews: [{ id: 'r1', taskId: 't1', dueAt: at(0, 9, 0), done: true }],
    todayPlan: { day: '', ids: [] },
    timetable: { slots: [], courses: [] },
    settings: {
        focusMin: 25, breakMin: 5, dailyGoalMin: 120, weeklyGoalMin: 750,
        lightDistractSec: 15, heavyDistractSec: 60, mode: 'normal', ttsWarn: false,
        nightMode: false, highContrast: false, blueLightAfter: 23,
        sceneKind: 'ink', particles: true, autoPhase: true, glass: true, fullMotion: false,
        quality: 'lite', promptStyle: 'builtin:coach', dayNight: 'day', photoDim: 55,
    },
    streak: { lastDay: day(0), days: 2, cards: 1 },
    badges: [],
};

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-probe-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            // offscreen 是必须的：show:false 的窗口不重绘，capturePage 会拿到旧帧
            offscreen: true, backgroundThrottling: false,
        },
    });

    const errors = [];
    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) errors.push(message);
    });
    win.webContents.on('render-process-gone', (_e, d) => errors.push('render-gone ' + JSON.stringify(d)));

    await win.loadFile(path.join(ROOT, 'index.html'));
    await win.webContents.executeJavaScript(
        `localStorage.setItem('luojiaStoreV2', ${JSON.stringify(JSON.stringify(seed))}); 'ok'`,
    );
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1500));

    const js = (code) => win.webContents.executeJavaScript(code);
    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

    // ---- 1. 五维说明 ----
    const radar = await js(`(function(){
        const rows = [...document.querySelectorAll('#radar-explain .radar-row')];
        const chart = (window.Charts && Charts.inst && Charts.inst['chart-radar'])
            ? (Charts.inst['chart-radar'].getOption().series[0].data[0].value || []) : null;
        const detail = (window.Charts && Charts.radarDetail) ? Charts.radarDetail() : [];
        return {
            rows: rows.length,
            scoresOnPage: rows.map((r) => r.querySelector('.radar-row-score').textContent.trim()),
            scoresModel: detail.map((d) => String(d.v)),
            chart,
            firstCalc: rows[0] ? rows[0].querySelector('.radar-row-calc').textContent.trim() : '',
            text: document.getElementById('radar-explain').innerText.slice(0, 400),
        };
    })()`);
    console.log('RADAR', JSON.stringify(radar, null, 1));

    // ---- 2. 设置页 ----
    const set = await js(`(function(){
        const tab = document.getElementById('tab-settings');
        switchTab('tab-settings', document.querySelector('.nav-btn-gear'));
        const ids = ['set-goal','set-break','set-sedentary','set-daynight','set-quality','set-particle','set-photo-dim'];
        return {
            exists: !!tab,
            active: tab ? tab.classList.contains('active') : false,
            hasSaveBtn: !!document.querySelector('[onclick*="saveSettings"]'),
            missing: ids.filter((id) => !document.getElementById(id)),
            barText: document.getElementById('settings-saved') ? document.getElementById('settings-saved').textContent : '',
            chips: document.querySelectorAll('#scene-picker .scene-chip').length,
            inOldPane: !!document.querySelector('#tab-module5 #set-goal'),
        };
    })()`);
    console.log('SETTINGS', JSON.stringify(set, null, 1));
    // 离屏窗口不重绘，capturePage 会拿到切 tab 之前的旧帧。
    // showInactive 让窗口真画一遍，又不抢当前的焦点
    win.showInactive();
    await new Promise((r) => setTimeout(r, 700));
    const shot1 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'settings-top.png'), shot1.toPNG());

    // ---- 3. 自动保存：改一个数字，dispatch change ----
    const auto = await js(`(function(){
        const el = document.getElementById('set-goal');
        el.value = '150';
        el.dispatchEvent(new Event('change', { bubbles: true }));
        const after = Store.settings.dailyGoalMin;
        el.value = '9999';
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return {
            stored: after,
            badText: document.getElementById('settings-saved').textContent,
            reverted: el.value,
            stillStored: Store.settings.dailyGoalMin,
            barBad: document.querySelector('.settings-bar').classList.contains('is-bad'),
        };
    })()`);
    console.log('AUTOSAVE', JSON.stringify(auto, null, 1));

    // 复原，别让 150 影响后面的截图
    await js(`(function(){
        const el = document.getElementById('set-goal');
        el.value = '120';
        el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 300));

    // ---- 4. 新场景 ----
    const kinds = ['snow', 'star', 'firefly'];
    for (const k of kinds) {
        const info = await js(`(function(){
            pickScene('${k}', document.querySelector('#scene-picker [data-kind="${k}"]'));
            return { kind: Atmosphere.kind, n: Atmosphere._particles.length, enabled: Atmosphere.enabled };
        })()`);
        console.log('SCENE', k, JSON.stringify(info));
        await new Promise((r) => setTimeout(r, 700));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(OUT, 'scene-' + k + '.png'), img.toPNG());
    }

    // 夜间下的星星对比度
    await js(`(function(){
        pickScene('star', document.querySelector('#scene-picker [data-kind="star"]'));
        const sel = document.getElementById('set-daynight');
        sel.value = 'night'; onDayNightChange(sel);
    })()`);
    await new Promise((r) => setTimeout(r, 900));
    const shot2 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'scene-star-night.png'), shot2.toPNG());

    // 五维说明：滚到图下面看五行排版
    await js(`(function(){
        const sel = document.getElementById('set-daynight');
        sel.value = 'day'; onDayNightChange(sel);
        switchTab('tab-module4', document.querySelectorAll('.nav-btn')[2]);
        const box = document.getElementById('radar-explain');
        if (box) box.scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 900));
    const shot3 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'radar-explain.png'), shot3.toPNG());

    console.log('ERRORS', JSON.stringify(errors.slice(0, 12), null, 1));
    app.exit(0);
});
