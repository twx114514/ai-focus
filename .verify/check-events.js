// 第 28 轮：日程与截止 + 弹窗按钮对齐
//
//   1. Store 层：写入校验、截止时刻、提醒时刻（含全天事件的口径）
//   2. 列表：分组（逾期/今天/明天/之后/已完成）、标题计数、勾掉后归位
//   3. 提醒：到点触发一次、10 分钟窗口外不补发、总开关能关
//   4. 弹窗：时长胶囊不换行、两个按钮同一行（这次的报障点）
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-events.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-evchk-' + Date.now());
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

    await js(`(function(){
        window.confirm = function(){ return true; };
        // 测试里不碰真通知和真声音：这两条通道在离屏窗口里没有意义，
        // 而且会往系统通知中心塞垃圾
        window.Notification = function(){ return { close(){}, set onclick(v){} }; };
        window.Notification.permission = 'granted';
        if (window.Sound) Sound.alert = function(){};
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        Store.data.events.length = 0;
        const btn = [...document.querySelectorAll('.nav-btn')].find(b => (b.getAttribute('onclick')||'').includes('tab-timetable'));
        if (btn) switchTab('tab-timetable', btn);
        return 1;
    })()`);

    // ---- 1. 写入与校验 ----
    const add = await js(`(function(){
        Store.data.events.length = 0;
        const a = Store.addEvent({ title: '  交电路实验报告  ', date: '2026-12-03', time: '18:00', remind: 60 });
        const b = Store.addEvent({ title: '', date: '2026-12-03' });
        const c = Store.addEvent({ title: '坏日期', date: '2026/12/03' });
        const d = Store.addEvent({ title: 'x'.repeat(100), date: '2026-12-03', time: '9:0' });
        return {
            n: Store.events().length,
            title: a && a.title,
            empty: b, badDate: c,
            longLen: d && d.title.length,
            badTime: d && d.time,
            done: a && a.done,
            fired: a && a.firedAt,
        };
    })()`);
    ok('标题去掉首尾空格', add.title === '交电路实验报告', add.title);
    ok('空标题拒绝写入', add.empty === null);
    ok('日期格式不对拒绝写入', add.badDate === null);
    ok('标题截到 60 字', add.longLen === 60, add.longLen);
    ok('时间格式不对存空串（按全天算）', add.badTime === '', JSON.stringify(add.badTime));
    ok('新事件默认未完成、没提醒过', add.done === false && add.fired === null);
    ok('只写进两条合法记录', add.n === 2, add.n);

    // ---- 2. 截止时刻 / 提醒时刻 ----
    const times = await js(`(function(){
        const e1 = { date: '2026-12-03', time: '18:00', remind: 60 };
        const e2 = { date: '2026-12-03', time: '', remind: 1440 };
        const e3 = { date: '2026-12-03', time: '18:00', remind: -1 };
        const f = (d) => d ? d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0')
            + ' ' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0') : null;
        return {
            due1: f(Store.eventDue(e1)), rem1: f(Store.eventRemindAt(e1)),
            due2: f(Store.eventDue(e2)), rem2: f(Store.eventRemindAt(e2)),
            rem3: Store.eventRemindAt(e3),
        };
    })()`);
    ok('填了时间：截止就是那一刻', times.due1 === '2026-12-03 18:00', times.due1);
    ok('提前 1 小时提醒 = 17:00', times.rem1 === '2026-12-03 17:00', times.rem1);
    ok('只填日期：截止算到 23:59', times.due2 === '2026-12-03 23:59', times.due2);
    ok('全天事件固定在当天 08:00，不吃提前量', times.rem2 === '2026-12-03 08:00', times.rem2);
    ok('选「不提醒」就没有提醒时刻', times.rem3 === null);

    // ---- 3. 分组与标题计数 ----
    const groups = await js(`(function(){
        Store.data.events.length = 0;
        const k = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return Store.dayKey(d); };
        // 「今天」那条用全天：写死一个具体时刻的话，晚上跑这个脚本时
        // 那个时刻早就过去了，会落到「已过期」组——测试就变成看运气
        Store.addEvent({ title: '昨天该还的书', date: k(-1), time: '18:00', remind: 0 });
        Store.addEvent({ title: '今天要交的报告', date: k(0), time: '', remind: 0 });
        Store.addEvent({ title: '明天开会', date: k(1), time: '10:00', remind: 0 });
        Store.addEvent({ title: '下周的事', date: k(7), time: '', remind: 0 });
        Store.addEvent({ title: '早就做完的事', date: k(0), time: '08:00', remind: 0 });
        const doneOne = Store.events().find(e => e.title === '早就做完的事');
        Store.updateEvent(doneOne.id, { done: true });

        renderEvents();
        const box = document.getElementById('event-list');
        const heads = [...box.querySelectorAll('.ev-group')].map(e => e.textContent.trim());
        const rows = [...box.querySelectorAll('.ev-row')];
        const lateRows = rows.filter(r => r.classList.contains('is-late')).map(r => r.querySelector('.ev-title').textContent);
        const countText = document.getElementById('event-count').textContent;

        return {
            heads, lateRows, countText,
            nRows: rows.length,
            doneRowHasClass: rows.some(r => r.classList.contains('is-done')),
            metaOfLate: (rows.find(r => r.querySelector('.ev-title').textContent === '昨天该还的书') || {}).innerText || '',
        };
    })()`);
    ok('分组顺序：已过期 → 今天 → 明天 → 之后 → 已完成',
        JSON.stringify(groups.heads) === JSON.stringify(['已过期', '今天', '明天', '之后', '已完成']),
        JSON.stringify(groups.heads));
    ok('逾期的行带 is-late（左边一条红线）',
        groups.lateRows.length === 1 && groups.lateRows[0] === '昨天该还的书',
        JSON.stringify(groups.lateRows));
    ok('标题只数今天没过点的 + 逾期', /今天\s*1\s*件/.test(groups.countText) && /逾期\s*1\s*件/.test(groups.countText), groups.countText);
    ok('已完成的行有 is-done（划掉 + 淡化）', groups.doneRowHasClass);
    ok('逾期行显示「已过」而不是「还剩」', /已过/.test(groups.metaOfLate), groups.metaOfLate.slice(0, 80));

    // ---- 4. 勾掉之后从逾期里消失 ----
    const afterDone = await js(`(function(){
        const late = Store.events().find(e => e.title === '昨天该还的书');
        toggleEventDone(late.id, { checked: true });
        const box = document.getElementById('event-list');
        const rows = [...box.querySelectorAll('.ev-row')];
        const row = rows.find(r => r.querySelector('.ev-title').textContent === '昨天该还的书');
        return {
            cls: row ? row.className : '',
            lateLeft: Store.eventsOverdue().length,
        };
    })()`);
    ok('勾掉后不再算逾期', afterDone.lateLeft === 0, afterDone.lateLeft);
    ok('勾掉后那行变成完成态', /is-done/.test(afterDone.cls) && !/is-late/.test(afterDone.cls), afterDone.cls);

    // ---- 5. 到点提醒：触发一次，窗口外不补发 ----
    const fire = await js(`(function(){
        Store.data.events.length = 0;
        const hm = (msAgo) => {
            const d = new Date(Date.now() - msAgo);
            return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
        };
        const inWindow = Store.addEvent({ title: '刚过点 2 分钟', date: Store.todayKey(), time: hm(2*60000), remind: 0 });
        const tooOld = Store.addEvent({ title: '过点 40 分钟', date: Store.todayKey(), time: hm(40*60000), remind: 0 });

        let toastBefore = document.querySelectorAll('.event-toast').length;
        checkEventReminders();
        const after1 = document.querySelectorAll('.event-toast').length;
        checkEventReminders();
        const after2 = document.querySelectorAll('.event-toast').length;

        const a = Store.events().find(e => e.id === inWindow.id);
        const b = Store.events().find(e => e.id === tooOld.id);
        return { toastBefore, after1, after2, aFired: !!a.firedAt, bFired: !!b.firedAt };
    })()`);
    ok('到点（10 分钟内）会提醒一次', fire.after1 === fire.toastBefore + 1, `${fire.toastBefore}→${fire.after1}`);
    ok('同一条不会重复提醒（30 秒心跳反复调也安全）', fire.after2 === fire.after1, `${fire.after1}→${fire.after2}`);
    ok('提醒过的时间写进记录，重启也不重发', fire.aFired === true);
    ok('超过 10 分钟窗口不补发（不然开机一堆罚单）', fire.bFired === false);

    // ---- 6. 总开关 ----
    const switchedOff = await js(`(function(){
        Store.settings.eventRemind = false;
        Store.data.events.length = 0;
        const d = new Date(Date.now() - 60000);
        const hm = String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
        Store.addEvent({ title: '关掉开关也不该响', date: Store.todayKey(), time: hm, remind: 0 });
        const before = document.querySelectorAll('.event-toast').length;
        checkEventReminders();
        const after = document.querySelectorAll('.event-toast').length;
        Store.settings.eventRemind = true;
        return { before, after };
    })()`);
    ok('关掉「到点提醒我」之后一条都不发', switchedOff.after === switchedOff.before);

    // ---- 7. 改时间后重新计算提醒 ----
    const refire = await js(`(function(){
        Store.data.events.length = 0;
        const e = Store.addEvent({ title: '改期的事', date: Store.todayKey(), time: '10:00', remind: 60 });
        Store.updateEvent(e.id, { firedAt: '2026-1-1' });
        Store.updateEvent(e.id, { time: '11:00' });
        const now = Store.events().find(x => x.id === e.id);
        return { fired: now.firedAt };
    })()`);
    ok('改了时间，之前那条「已提醒」作废，会重新提醒', refire.fired === null, JSON.stringify(refire.fired));

    // ---- 8. 弹窗：胶囊不换行、按钮同一行 ----
    const modal = await js(`(function(){
        switchTab('tab-module1', document.querySelectorAll('.nav-btn')[0]);
        startPomodoro();
        const chips = [...document.querySelectorAll('.dur-chip')].map(c => Math.round(c.getBoundingClientRect().top));
        const custom = document.getElementById('dur-custom');
        const row = document.querySelector('.modal-actions');
        const bs = row ? [...row.querySelectorAll('button')] : [];
        const tops = bs.map(b => Math.round(b.getBoundingClientRect().top));
        const g = { chips, customTop: custom ? Math.round(custom.getBoundingClientRect().top) : null,
                    n: bs.length, tops, rowW: row ? Math.round(row.getBoundingClientRect().width) : 0 };
        closeModal();
        return g;
    })()`);
    ok('五个胶囊在同一行', new Set(modal.chips).size === 1 && modal.chips.length === 5, JSON.stringify(modal.chips));
    ok('自定义框和胶囊同一行（不再掉到第二行）',
        modal.customTop !== null && modal.customTop === modal.chips[0], `${modal.customTop} vs ${modal.chips[0]}`);
    ok('确认入定与我知道了并排（两个按钮）', modal.n === 2, modal.n);
    ok('两个按钮顶端对齐', modal.tops.length === 2 && modal.tops[0] === modal.tops[1], JSON.stringify(modal.tops));

    // ---- 9. 连续打开两次，关闭按钮不能丢 ----
    // 报障现场就是"第二次打开弹窗，底下只剩一个按钮"
    const twice = await js(`(function(){
        startPomodoro();
        const n1 = document.querySelectorAll('.modal-actions button').length;
        closeModal();
        startPomodoro();
        const n2 = document.querySelectorAll('.modal-actions button').length;
        const txt = [...document.querySelectorAll('.modal-actions button')].map(b => b.textContent).join('/');
        closeModal();
        return { n1, n2, txt };
    })()`);
    ok('第一次打开有两个按钮', twice.n1 === 2, twice.n1);
    ok('关掉再开，仍然两个按钮（关闭按钮不会随重绘消失）', twice.n2 === 2, twice.txt);

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.extra ? '\n      ' + r.extra : '')));
    console.log('');
    console.log(`${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
