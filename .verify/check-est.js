// 第 32 轮：任务行上的「30′」必须能改
//
// 报障原话：「发现加入任务树时不能更改时长」。
// 原因：estMin 只在建任务那一刻写一次（默认取 settings.focusMin，
// 拆解出来的子任务一律 25），之后没有任何入口能改；而它又是点「专注」
// 时的默认时长。估错了只能去圆盘重挑，或者删了重加。
//
// 这份脚本对着界面操作，不走 Store 直调：
//   1. 点「30′」→ 变成输入框，初值就是当前预估值
//   2. 回车 45 → 数据变了，行上显示 45′，合计跟着变
//   3. 输 3（越界）→ 不写入，也不会被悄悄夹成 5
//   4. 失焦保存 / Esc 放弃
//   5. 点「专注」按新预估算 duration
//   6. 「预估时长」的回答里能认出分钟数，并给「记到这条」
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-est.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-est-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1000, show: false,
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

    const boot = await js(`(function(){
        window.confirm = function(){ return true; };
        window.Notification = function(){ return { close(){}, set onclick(v){} }; };
        window.Notification.permission = 'granted';
        if (window.Sound) Sound.alert = function(){};
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';

        (Store.data.tasks || []).slice().forEach(t => Store.removeTask(t.id));
        const btn = [...document.querySelectorAll('.nav-btn')].find(b => (b.getAttribute('onclick')||'').includes('tab-module1'));
        if (btn) switchTab('tab-module1', btn);

        const input = document.getElementById('task-input');
        input.value = '写高数第三章习题';
        addTaskFromInput();
        renderTaskTree();
        const est = document.querySelector('#task-tree .task-est');
        return {
            n: Store.data.tasks.length,
            text: est ? est.textContent.trim() : '(没有)',
            tag: est ? est.tagName : '',
            data: Store.data.tasks[0] ? Store.data.tasks[0].estMin : null,
        };
    })()`);
    ok('加完任务树里有一条', boot.n === 1, boot.n);
    ok('行上画出了可点的分钟数', boot.tag === 'BUTTON', boot.tag + ' ' + boot.text);
    ok('默认取设置里的单次时长', Number(boot.data) === 30, boot.data);

    // ---- 1. 点一下 → 变输入框 ----
    const open = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        return { has: !!inp, val: inp ? inp.value : null, type: inp ? inp.type : null };
    })()`);
    ok('点一下就变成输入框', open.has === true, JSON.stringify(open));
    ok('初值就是当前预估', String(open.val) === '30', open.val);

    // ---- 2. 输 45 → 回车 ----
    const set45 = await js(`(function(){
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '45';
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        const est = document.querySelector('#task-tree .task-est');
        return {
            data: Store.data.tasks[0].estMin,
            text: est ? est.textContent.trim() : '(没了)',
            summary: document.getElementById('task-summary').textContent,
        };
    })()`);
    ok('回车后写进数据', set45.data === 45, set45.data);
    ok('行上立刻显示 45′', set45.text === '45′', set45.text);
    ok('合计跟着重算', /45/.test(set45.summary) || /45/.test(set45.summary.replace(/\\s/g, '')), set45.summary);

    // ---- 3. 越界不写入 ----
    const set3 = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '3';
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return { data: Store.data.tasks[0].estMin, text: document.querySelector('#task-tree .task-est').textContent.trim() };
    })()`);
    ok('输 3 不写入（也不悄悄夹成 5）', set3.data === 45, set3.data);
    ok('越界后显示回原值', set3.text === '45′', set3.text);

    // ---- 4. 点别处保存 / Esc 放弃 ----
    // 用 pointerdown 而不是 blur()：真实用户是"点了别的地方"，focus 变化
    // 只是它的副产物；离屏窗口里程序化 blur 不一定派发事件，测它等于测环境
    const blurSave = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '200';
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        return { data: Store.data.tasks[0].estMin,
                 text: document.querySelector('#task-tree .task-est').textContent.trim(),
                 opened: !!inp };
    })()`);
    ok('点别处也保存', blurSave.data === 200, blurSave.data);
    ok('保存后 input 换回按钮，行上是 200′', blurSave.text === '200′', blurSave.text);
    ok('点别处之后没有留下输入框', await js(`!document.querySelector('#task-tree .task-est-input')`) === true);
    // 「合计」用的是 fmtMinutes，200 分钟会被写成「3 小时 20 分」，
    // 所以对着同一个函数的输出去比，别硬找 "200"
    const sum200 = await js(`(function(){
        return { sum: document.getElementById('task-summary').textContent, expect: fmtMinutes(200) };
    })()`);
    ok('合计按 200 重算', String(sum200.sum).includes(sum200.expect), sum200.sum + ' / ' + sum200.expect);

    const esc = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '7';
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return { data: Store.data.tasks[0].estMin, text: document.querySelector('#task-tree .task-est').textContent.trim() };
    })()`);
    ok('Esc 放弃，不写入', esc.data === 200, esc.data);
    ok('Esc 后恢复原值', esc.text === '200′', esc.text);

    // ---- 5. 点「专注」按新预估算 ----
    const focus200 = await js(`(function(){
        pickTask(Store.data.tasks[0].id);
        const p = typeof pendingMinutes !== 'undefined' ? pendingMinutes : null;
        closeModal();
        return { p };
    })()`);
    ok('预估 200′ 时单场封顶 120', focus200.p === 120, focus200.p);

    const focus45 = await js(`(function(){
        Store.updateTask(Store.data.tasks[0].id, { estMin: 45 });
        renderTaskTree();
        pickTask(Store.data.tasks[0].id);
        const p = typeof pendingMinutes !== 'undefined' ? pendingMinutes : null;
        closeModal();
        return { p };
    })()`);
    ok('改成 45′ 后专注就按 45 起', focus45.p === 45, focus45.p);

    // ---- 6. 「预估时长」的回答能用 ----
    const parse = await js(`(function(){
        return {
            a: parseEstimatedMinutes('大概需要 90 分钟，可以分两次。'),
            b: parseEstimatedMinutes('45min'),
            c: parseEstimatedMinutes('这活不好估，看状态。'),
            d: parseEstimatedMinutes('约 3 分钟'),
        };
    })()`);
    ok('认得「90 分钟」', parse.a === 90, parse.a);
    ok('认得「45min」', parse.b === 45, parse.b);
    ok('没有数字就返回 null', parse.c === null, parse.c);
    ok('小于 5 分钟不认', parse.d === null, parse.d);

    const match = await js(`(function(){
        const single = findTaskByTitle('写高数第三章习题');
        Store.addTask({ title: '写高数第三章习题', estMin: 30 });
        const dup = findTaskByTitle('写高数第三章习题');
        return { single: single ? single.id : null, dup: dup ? dup.id : null };
    })()`);
    ok('标题唯一时能对上任务', !!match.single, match.single);
    ok('两条同名就不猜是哪条', match.dup === null, match.dup);

    const applied = await js(`(function(){
        // 去掉刚才那条重名的，恢复唯一
        const dup = Store.data.tasks.filter(t => t.title === '写高数第三章习题');
        dup.slice(1).forEach(t => Store.removeTask(t.id));
        const target = findTaskByTitle('写高数第三章习题');
        applyEstimate(target.id, 90);
        return {
            data: Store.data.tasks.find(t => t.id === target.id).estMin,
            tip: document.getElementById('ai-result-box').textContent,
            text: document.querySelector('#task-tree .task-est').textContent.trim(),
        };
    })()`);
    ok('「记到这条」把数写进去了', applied.data === 90, applied.data);
    ok('结果框说明了改成了多少', /90/.test(applied.tip), applied.tip.slice(0, 60));
    ok('任务行同步更新', applied.text === '90′', applied.text);

    const fail = results.filter((r) => !r.pass);
    results.forEach((r) => console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  → ' + r.extra : ''}`));
    console.log(`\n${results.length - fail.length}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
    app.exit(fail.length ? 1 : 0);
});
