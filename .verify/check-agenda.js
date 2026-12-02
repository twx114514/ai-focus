// 第 29 轮：日程写进去之后，课表下面那行「事项」必须立刻变
//
// 报障原话：「加日程后课表下不会即时添加」。
// 原因不是渲染逻辑错，是 addEventFromForm 只刷了日程列表和今日简报，
// 压根没叫课表重画——必须切页/重启才看得见。
//
// 这份脚本对着界面操作，不走 Store 直调：
//   1. 填表单 → 点「加入」→ 今天那一列立刻出现标题
//   2. 勾掉 → 立刻变划线（is-done）
//   3. 删掉 → 立刻消失
//   4. 刷新的同时不能把「改节次」的输入框连根拔掉（只换 agenda 行）
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-agenda.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-agenda-' + Date.now());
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

    // 本周周一当作学期起点：这样「当前周」的周一就是本周一，今天必在表内
    const monday = new Date();
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const termStart = keyOf(monday);
    const today = keyOf(new Date());

    const boot = await js(`(function(){
        window.confirm = function(){ return true; };
        window.Notification = function(){ return { close(){}, set onclick(v){} }; };
        window.Notification.permission = 'granted';
        if (window.Sound) Sound.alert = function(){};
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();

        Store.data.events.length = 0;
        Store.setTermStart(${JSON.stringify(termStart)});
        // 留一门课，用来验「加日程不能把改节次的输入框冲掉」
        Store.replaceCourses([{ name: '高等数学', weekday: 1, from: 1, to: 2, place: '教1-201', weeks: '1-16' }]);

        const btn = [...document.querySelectorAll('.nav-btn')].find(b => (b.getAttribute('onclick')||'').includes('tab-timetable'));
        if (btn) switchTab('tab-timetable', btn);
        ttViewWeek = null;
        renderTimetable();
        return { wk: Store.currentWeekNo(), cells: document.querySelectorAll('#tt-grid .tt-agenda').length };
    })()`);

    ok('课表事项行画了七列', boot.cells === 7, JSON.stringify(boot));
    ok('当前周能算出来（不是 null）', boot.wk != null, boot.wk);

    const empty = await js(`(function(){
        const cells = [...document.querySelectorAll('#tt-grid .tt-agenda')];
        return { text: cells.map(c => c.textContent.trim()).join('|'), n: cells.length };
    })()`);
    ok('日程清空后七格都是空的', empty.text === '|'.repeat(6) || empty.text.replace(/\|/g, '') === '', JSON.stringify(empty.text));

    // ---- 1. 走界面表单加一条今天的日程 ----
    const added = await js(`(function(){
        switchTab('tab-timetable', [...document.querySelectorAll('.nav-btn')].find(b => (b.getAttribute('onclick')||'').includes('tab-timetable')));
        const t = document.getElementById('ev-title');
        const d = document.getElementById('ev-date');
        const tm = document.getElementById('ev-time');
        t.value = '交电路实验报告';
        d.value = ${JSON.stringify(today)};
        tm.value = '18:00';
        addEventFromForm();

        // 今天落在周几：周一=1 → 第 2 格
        const idx = (${JSON.stringify(today)} && new Date(${JSON.stringify(today)} + 'T00:00:00').getDay() + 6) % 7;
        const cell = document.querySelectorAll('#tt-grid .tt-agenda')[idx];
        return {
            idx,
            text: cell ? cell.textContent.trim() : '(没有这一格)',
            late: !!document.querySelector('#tt-grid .tt-agenda .tt-agenda-item.is-late'),
            n: Store.events().length,
            input: !!document.getElementById('ev-title') && document.getElementById('ev-title').value === '',
        };
    })()`);
    ok('加完立刻出现在当天那一列', String(added.text).includes('交电路实验报告'), added.text);
    ok('带上了时间', String(added.text).includes('18:00'), added.text);
    ok('加完把输入框清空', added.input === true, added.input);
    ok('确实写进了一条', added.n === 1, added.n);

    // ---- 2. 勾掉 → 立刻划线 ----
    const done = await js(`(function(){
        const id = Store.events()[0].id;
        toggleEventDone(id, { checked: true });
        const cell = document.querySelectorAll('#tt-grid .tt-agenda')[${added.idx}];
        return { cls: cell.querySelector('.tt-agenda-item').className, evDone: Store.events()[0].done };
    })()`);
    ok('勾掉后立刻显示划线', String(done.cls).includes('is-done'), done.cls);

    // ---- 3. 删掉 → 立刻消失 ----
    const removed = await js(`(function(){
        const id = Store.events()[0].id;
        if (typeof removeEventById === 'function') removeEventById(id);
        else { Store.removeEvent(id); renderEvents(); renderDailyBrief(); }
        const cell = document.querySelectorAll('#tt-grid .tt-agenda')[${added.idx}];
        return { text: cell.textContent.trim(), n: Store.events().length };
    })()`);
    ok('删掉后立刻从格子里消失', removed.text === '' && removed.n === 0, JSON.stringify(removed));

    // ---- 4. 刷新只换 agenda 行，不动别的 ----
    const keep = await js(`(function(){
        const list = document.getElementById('tt-list');
        const first = list.querySelector('.tt-fix') || list.querySelector('.mini-btn');
        if (!first) return { noBtn: true, html: list.innerHTML.slice(0, 120) };
        first.click();                       // 进入「改节次」
        const before = !!document.getElementById('tt-edit-from');
        document.getElementById('ev-title').value = '再记一条';
        document.getElementById('ev-date').value = ${JSON.stringify(today)};
        addEventFromForm();
        const after = !!document.getElementById('tt-edit-from');
        const val = (document.getElementById('tt-edit-from') || {}).value;
        return { before, after, val, n: Store.events().length };
    })()`);
    ok('改节次的输入框还在（整表没被重画）', keep.after === true, JSON.stringify(keep));
    ok('输入框里的值没丢', String(keep.val) === '1', keep.val);

    // ---- 5. 加到别的周：格子不该动，但话要说清楚 ----
    const off = await js(`(function(){
        // 先退出改节次，免得输入框挡着
        if (typeof cancelTtEdit === 'function') cancelTtEdit();
        const far = new Date();
        far.setDate(far.getDate() + 10);
        const p = (n) => String(n).padStart(2, '0');
        const dk = far.getFullYear() + '-' + p(far.getMonth() + 1) + '-' + p(far.getDate());
        document.getElementById('ev-title').value = '十天后的报告';
        document.getElementById('ev-date').value = dk;
        addEventFromForm();
        const cell = document.querySelectorAll('#tt-grid .tt-agenda')[0];
        return { tip: document.getElementById('ev-tip').textContent, inToday: cell.textContent.includes('十天后的报告') };
    })()`);
    ok('加到别的周不会跑进这周的格子', off.inToday === false, off.inToday);
    ok('加到别的周会提示翻周才看得见', String(off.tip).includes('翻到那一周'), String(off.tip).slice(0, 80));

    const fail = results.filter((r) => !r.pass);
    results.forEach((r) => console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  → ' + r.extra : ''}`));
    console.log(`\n${results.length - fail.length}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
    app.exit(fail.length ? 1 : 0);
});
