// 第 11 轮：任务树「堆积感」的三处改动
//
//   1. 顶部那行数：未完成几件 + 合计多少小时（口径：父子不重复计）
//   2. 挑了今日三件事之后收起，只留那几件 + 一行「其余 N 件已收起」
//   3. 写任务时的粒度提示：「复习高数」这种没有起手动作的任务，出现一行提醒
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-taskload.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-taskload-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1040, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1100));
    const js = (code) => win.webContents.executeJavaScript(code)
        .catch((e) => ({ __err: String((e && e.message) || e) }));

    await js(`(function(){
        window.confirm = function(){ return true; };
        window.alert = function(){ return; };
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /任务|专注/.test(b.textContent));
        if (btn) switchTab(btn.dataset.tab || 'tab-focus', btn);
        return 1;
    })()`);

    // ---- 1. 件数与合计工时 ----
    const sum = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.todayPlan = { day: '', ids: [] };
        taskTreeExpanded = false;
        Store.addTask({ title: 'A', estMin: 30 });
        Store.addTask({ title: 'B', estMin: 90 });
        Store.addTask({ title: 'C', estMin: 20 });
        Store.save(); renderTaskTree(); renderTodayPlan();
        const el = document.getElementById('task-summary');
        return { text: el.innerText.replace(/\\s+/g, ' ').trim(), shown: getComputedStyle(el).display !== 'none' };
    })()`);
    ok('顶部显示未完成件数', /未完成\s*3\s*件/.test(sum.text || ''), sum.text);
    ok('合计工时按分钟折算成小时', /合计\s*2\s*小时\s*20\s*分/.test(sum.text || ''), sum.text);
    ok('没挑今日三件事时不出现收起按钮', !/收起/.test(sum.text || ''), sum.text);

    // ---- 2. 父子不重复计工时 ----
    // 拆解出来的父任务 estMin = 子任务数 × 25，父子相加会把同一条工时算两遍
    const nest = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.todayPlan = { day: '', ids: [] };
        const p = Store.addTask({ title: '写完实验报告', estMin: 75 });
        for (let i = 1; i <= 3; i++) Store.addTask({ title: '步骤 ' + i, parentId: p.id, estMin: 25 });
        Store.save(); renderTaskTree();
        return document.getElementById('task-summary').innerText.replace(/\\s+/g, ' ').trim();
    })()`);
    ok('父子任务不重复计工时（4 件 75 分，不是 150 分）',
        /未完成\s*4\s*件/.test(nest) && /合计\s*1\s*小时\s*15\s*分/.test(nest), nest);

    // ---- 3. 挑了今日三件事：收起 ----
    const folded = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.todayPlan = { day: '', ids: [] };
        taskTreeExpanded = false;
        const ids = [];
        ['高数第三章', '英语听力', '电路实验', '物理作业', '化学预习'].forEach((t, i) =>
            ids.push(Store.addTask({ title: t, estMin: 30 }).id));
        ids.slice(0, 3).forEach((id) => Store.addToPlan(id));
        Store.save(); renderTaskTree(); renderTodayPlan();
        const summary = document.getElementById('task-summary');
        return {
            nodes: document.querySelectorAll('#task-tree .task-node').length,
            tip: (document.querySelector('#task-tree .task-folded-tip') || {}).textContent || '',
            btn: (summary.querySelector('button') || {}).textContent || '',
            titles: [...document.querySelectorAll('#task-tree .task-check span')].map((s) => s.textContent),
        };
    })()`);
    ok('挑了今日三件事后只画那几件', folded.nodes === 3, 'nodes=' + folded.nodes);
    ok('收起的不是删掉：底部说清还有几件', /其余\s*2\s*件已收起/.test(folded.tip || ''), folded.tip);
    ok('收起态顶部有「展开全部」', /展开全部/.test(folded.btn || ''), folded.btn);
    ok('画出来的正是今日挑的三件',
        JSON.stringify(folded.titles) === JSON.stringify(['高数第三章', '英语听力', '电路实验']),
        JSON.stringify(folded.titles));

    await js(`document.getElementById('task-summary').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 350));
    let img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '92-task-folded-day.png'), img.toPNG());

    // 夜间也留一张：这行数是 12-13px 的小字，深底上最容易糊成一团
    await js(`(function(){
        Store.settings.dayNight = 'night'; Store.settings.nightMode = true;
        if (typeof applyTheme === 'function') applyTheme();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 350));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '93-task-folded-night.png'), img.toPNG());
    await js(`(function(){
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 200));

    // ---- 4. 展开 ----
    const expanded = await js(`(function(){
        toggleTaskTree();
        return {
            nodes: document.querySelectorAll('#task-tree .task-node').length,
            tip: !!document.querySelector('#task-tree .task-folded-tip'),
            btn: (document.querySelector('#task-summary button') || {}).textContent || '',
        };
    })()`);
    ok('展开后全部可见', expanded.nodes === 5, 'nodes=' + expanded.nodes);
    ok('展开后收起提示消失', expanded.tip === false);
    ok('展开态按钮变成「收起来」', /收起来/.test(expanded.btn || ''), expanded.btn);

    // ---- 4.5 收起态下加任务，得自动摊开 ----
    // 否则新任务落在收起区里，用户看不见，会以为没加上，然后再加一遍
    const autoExpand = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.todayPlan = { day: '', ids: [] };
        taskTreeExpanded = false;
        const ids = ['甲', '乙', '丙'].map((t) => Store.addTask({ title: t, estMin: 25 }).id);
        ids.forEach((id) => Store.addToPlan(id));
        Store.save(); renderTaskTree();
        const before = document.querySelectorAll('#task-tree .task-node').length;
        document.getElementById('task-input').value = '丁';
        addTaskFromInput();
        return {
            before: before,
            after: document.querySelectorAll('#task-tree .task-node').length,
            tip: !!document.querySelector('#task-tree .task-folded-tip'),
        };
    })()`);
    ok('收起态下加任务会自动摊开',
        autoExpand.before === 3 && autoExpand.after === 4 && autoExpand.tip === false,
        JSON.stringify(autoExpand));

    // ---- 5. 粒度提示 ----
    const vague = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.todayPlan = { day: '', ids: [] };
        taskTreeExpanded = false;
        renderTaskTree();
        const box = document.getElementById('ai-result-box');
        box.innerHTML = '';
        document.getElementById('task-input').value = '复习高数';
        addTaskFromInput();
        const one = box.innerText.replace(/\\s+/g, ' ').trim();

        // 明确到能开始的动作：不该被念
        Store.data.tasks.length = 0;
        box.innerHTML = '';
        document.getElementById('task-input').value = '做第三章 1-5 题';
        addTaskFromInput();
        const two = box.innerText.replace(/\\s+/g, ' ').trim();
        return { one, two };
    })()`);
    ok('「复习高数」被提示成不可开始', /不是一件能开始的事/.test(vague.one || ''), vague.one);
    ok('提示里给了可执行的样子', /第三章\s*1-5\s*题|能做完/.test(vague.one || ''), vague.one);
    ok('「做第三章 1-5 题」不被念', (vague.two || '').indexOf('不是一件能开始的事') < 0, vague.two);

    // ---- 6. 全部做完时的收尾 ----
    const cleared = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.todayPlan = { day: '', ids: [] };
        const a = Store.addTask({ title: 'A', estMin: 25 });
        const b = Store.addTask({ title: 'B', estMin: 25 });
        Store.updateTask(a.id, { status: 'done' });
        Store.updateTask(b.id, { status: 'done' });
        Store.save(); renderTaskTree();
        return document.getElementById('task-summary').innerText.replace(/\\s+/g, ' ').trim();
    })()`);
    ok('全做完时说完成了，不说「未完成 0 件」',
        /今天完成\s*2\s*件/.test(cleared || '') && (cleared || '').indexOf('未完成') < 0, cleared);

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.extra ? '\n      ' + r.extra : '')));
    console.log('');
    console.log(`${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
