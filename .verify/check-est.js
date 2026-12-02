// 第 33 轮：没有预估就不要自动填一个数
//
// 前一轮把「30′」做成可点改，但默认值仍然是自动填的（先 30，后来某人看到
// 的是 5）。用户的话：「加入后自动定为 5 分钟很不严谨，如果没有预估时长
// 就不要这样搞。」
//
// 这一轮把 estMin 改成可空：null = 没估过，界面写「未估」，合计不算它，
// 点「专注」时交给确认框的默认值，而不是先编一个数写进任务。
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-est.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
const txt = (sel) => `(document.querySelector('${sel}') || {}).textContent || ''`;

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
        switchTab('tab-module1', [...document.querySelectorAll('.nav-btn')].find(b => (b.getAttribute('onclick')||'').includes('tab-module1')));

        document.getElementById('task-input').value = '写高数第三章习题';
        addTaskFromInput();
        renderTaskTree();
        const est = document.querySelector('#task-tree .task-est');
        return {
            n: Store.data.tasks.length,
            data: Store.data.tasks[0] ? Store.data.tasks[0].estMin : 'no-task',
            text: est ? est.textContent.trim() : '(没有)',
            tag: est ? est.tagName : '',
            unknown: est ? est.classList.contains('is-unknown') : false,
            summary: document.getElementById('task-summary').textContent,
        };
    })()`);
    ok('加完任务树里有一条', boot.n === 1, boot.n);
    ok('新任务没有预估（不自动填数字）', boot.data === null, JSON.stringify(boot.data));
    ok('行上写「未估」而不是一个数', boot.text === '未估', boot.text);
    ok('未估的行有专门的样式', boot.unknown === true);
    ok('合计不写「0 分」，写「时长未估」', /时长未估/.test(boot.summary) && !/合计/.test(boot.summary), boot.summary);

    // ---- 1. 点一下 → 变输入框，且是空的 ----
    const open = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        return { has: !!inp, val: inp ? inp.value : null, ph: inp ? inp.placeholder : null };
    })()`);
    ok('点一下就变成输入框', open.has === true, JSON.stringify(open));
    ok('未估时输入框是空的（不是 0，也不是 25）', open.val === '', JSON.stringify(open.val));
    ok('空着的输入框有占位符', open.ph === '—', open.ph);

    // ---- 2. 输 45 → 回车 ----
    const set45 = await js(`(function(){
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '45';
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return { data: Store.data.tasks[0].estMin, text: ${txt('#task-tree .task-est')}.trim(),
                 summary: ${txt('#task-summary')} };
    })()`);
    ok('回车后写进数据', set45.data === 45, set45.data);
    ok('行上立刻显示 45′', set45.text === '45′', set45.text);
    ok('合计开始算了', /45/.test(set45.summary) && /合计/.test(set45.summary), set45.summary);

    // ---- 3. 越界不写入 ----
    const set3 = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        document.querySelector('#task-tree .task-est-input').value = '3';
        document.querySelector('#task-tree .task-est-input')
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return { data: Store.data.tasks[0].estMin, text: ${txt('#task-tree .task-est')}.trim() };
    })()`);
    ok('输 3 不写入（也不悄悄夹成 5）', set3.data === 45, set3.data);
    ok('越界后显示回原值', set3.text === '45′', set3.text);

    // ---- 4. 点别处保存 ----
    // 用 pointerdown 而不是 blur()：真实用户是"点了别的地方"，focus 变化
    // 只是它的副产物；离屏窗口里程序化 blur 不一定派发事件
    const away = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '200';
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        return { data: Store.data.tasks[0].estMin, text: ${txt('#task-tree .task-est')}.trim(),
                 leftover: !!document.querySelector('#task-tree .task-est-input'),
                 expect: fmtMinutes(200), summary: ${txt('#task-summary')} };
    })()`);
    ok('点别处也保存', away.data === 200, away.data);
    ok('保存后 input 换回按钮，行上是 200′', away.text === '200′', away.text);
    ok('点别处之后没有留下输入框', away.leftover === false);
    ok('合计按 200 重算（走 fmtMinutes）', String(away.summary).includes(away.expect), away.summary + ' / ' + away.expect);

    // ---- 5. Esc 放弃 ----
    const esc = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '7';
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return { data: Store.data.tasks[0].estMin, text: ${txt('#task-tree .task-est')}.trim() };
    })()`);
    ok('Esc 放弃，不写入', esc.data === 200, esc.data);
    ok('Esc 后恢复原值', esc.text === '200′', esc.text);

    // ---- 6. 清空 = 回到「未估」 ----
    const clear = await js(`(function(){
        document.querySelector('#task-tree .task-est').click();
        const inp = document.querySelector('#task-tree .task-est-input');
        inp.value = '';
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return { data: Store.data.tasks[0].estMin, text: ${txt('#task-tree .task-est')}.trim(),
                 summary: ${txt('#task-summary')} };
    })()`);
    ok('清空后数据回到 null', clear.data === null, JSON.stringify(clear.data));
    ok('清空后行上是「未估」', clear.text === '未估', clear.text);
    ok('清空后合计变回「时长未估」', /时长未估/.test(clear.summary), clear.summary);

    // ---- 7. 点「专注」时的时长 ----
    const focusUnknown = await js(`(function(){
        pickTask(Store.data.tasks[0].id);
        const p = typeof pendingMinutes !== 'undefined' ? pendingMinutes : null;
        closeModal();
        const after = Store.data.tasks[0].estMin;
        return { p, after };
    })()`);
    ok('未估时专注用默认时长（不猜 5 也不猜 25）', focusUnknown.p === 30, focusUnknown.p);
    ok('点一次专注不会把猜测写回任务', focusUnknown.after === null, JSON.stringify(focusUnknown.after));

    const focus200 = await js(`(function(){
        Store.updateTask(Store.data.tasks[0].id, { estMin: 200 });
        renderTaskTree();
        pickTask(Store.data.tasks[0].id);
        const p = typeof pendingMinutes !== 'undefined' ? pendingMinutes : null;
        closeModal();
        return { p };
    })()`);
    ok('预估 200′ 时单场封顶 120', focus200.p === 120, focus200.p);

    // ---- 8. 数据层：没有就是没有 ----
    const layer = await js(`(function(){
        const a = Store.addTask({ title: '不传预估' });
        const b = Store.addTask({ title: '传 0', estMin: 0 });
        const c = Store.addTask({ title: '传一段话', estMin: 'abc' });
        return { a: a.estMin, b: b.estMin, c: c.estMin };
    })()`);
    ok('数据层：不传预估就是 null', layer.a === null, JSON.stringify(layer.a));
    ok('数据层：0 分钟不算有效预估', layer.b === null, JSON.stringify(layer.b));
    ok('数据层：非数字也存 null，不回落 25', layer.c === null, JSON.stringify(layer.c));

    // ---- 9. 「预估时长」的回答能用 ----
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
        const same = Store.addTask({ title: '写高数第三章习题' });
        const dup = findTaskByTitle('写高数第三章习题');
        Store.removeTask(same.id);
        return { single: single ? single.id : null, dup: dup ? dup.id : null };
    })()`);
    ok('标题唯一时能对上任务', !!match.single, match.single);
    ok('两条同名就不猜是哪条', match.dup === null, match.dup);

    const applied = await js(`(function(){
        const target = findTaskByTitle('写高数第三章习题');
        Store.updateTask(target.id, { estMin: null });
        renderTaskTree();
        applyEstimate(target.id, 90);
        return { data: Store.data.tasks.find(t => t.id === target.id).estMin,
                 tip: ${txt('#ai-result-box')}, text: ${txt('#task-tree .task-est')}.trim() };
    })()`);
    ok('「记到这条」把数写进去了', applied.data === 90, applied.data);
    ok('结果框说明了改成了多少', /90/.test(applied.tip), applied.tip.slice(0, 60));
    ok('任务行同步更新', applied.text === '90′', applied.text);

    // ---- 10. 混合：有的估了、有的没估 ----
    const mixed = await js(`(function(){
        Store.addTask({ title: '未估的甲' });
        Store.addTask({ title: '未估的乙' });
        renderTaskTree();
        const s1 = ${txt('#task-summary')};
        // 先数一次「几条没估」，再去把估过的那条也清掉
        const unknown = Store.data.tasks.filter(t => !t.estMin).length;
        (Store.data.tasks || []).forEach(t => Store.updateTask(t.id, { estMin: null }));
        renderTaskTree();
        return { mixed: s1, allUnknown: ${txt('#task-summary')}, expect: fmtMinutes(90), unknown };
    })()`);
    ok('混合时合计只算估过的那几条', String(mixed.mixed).includes(mixed.expect), mixed.mixed + ' / ' + mixed.expect);
    // 前面几步为了验数据层，已经留下几条未估的任务，所以数字要现算，不能写死
    ok('混合时单独说明还有几件没估',
        String(mixed.mixed).includes(mixed.unknown + ' 件还没估时长'), mixed.unknown + ' / ' + mixed.mixed);
    ok('全都未估时只说一遍', /时长未估/.test(mixed.allUnknown) && !/还没估/.test(mixed.allUnknown), mixed.allUnknown);

    const fail = results.filter((r) => !r.pass);
    results.forEach((r) => console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  → ' + r.extra : ''}`));
    console.log(`\n${results.length - fail.length}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
    app.exit(fail.length ? 1 : 0);
});
