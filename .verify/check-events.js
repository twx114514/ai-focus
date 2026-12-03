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
        const a = Store.addEvent({ title: '  交电路实验报告  ', date: '2026-12-03', time: '18:00', remindDays: 1, remindClock: '20:00' });
        const b = Store.addEvent({ title: '', date: '2026-12-03' });
        const c = Store.addEvent({ title: '坏日期', date: '2026/12/03' });
        const d = Store.addEvent({ title: 'x'.repeat(100), date: '2026-12-03', time: '9:0' });
        const e = Store.addEvent({ title: '没写提醒字段', date: '2026-12-04' });
        return {
            n: Store.events().length,
            title: a && a.title,
            empty: b, badDate: c,
            longLen: d && d.title.length,
            badTime: d && d.time,
            done: a && a.done,
            fired: a && a.firedAt,
            days: a && a.remindDays,
            clock: a && a.remindClock,
            dDays: e && e.remindDays,
            dClock: e && e.remindClock,
            dClockBad: d && !/^\\d{2}:\\d{2}$/.test(String(d.remindClock)),
        };
    })()`);
    ok('标题去掉首尾空格', add.title === '交电路实验报告', add.title);
    ok('空标题拒绝写入', add.empty === null);
    ok('日期格式不对拒绝写入', add.badDate === null);
    ok('标题截到 60 字', add.longLen === 60, add.longLen);
    ok('时间格式不对存空串（按全天算）', add.badTime === '', JSON.stringify(add.badTime));
    ok('新事件默认未完成、没提醒过', add.done === false && add.fired === null);
    ok('只写进三条合法记录', add.n === 3, add.n);
    ok('提前天数与提醒时刻原样存下', add.days === 1 && add.clock === '20:00', `${add.days}/${add.clock}`);
    ok('不写提醒设置时默认「当天 08:00」', add.dDays === 0 && add.dClock === '08:00', `${add.dDays}/${add.dClock}`);
    ok('提醒时刻格式不对退回 08:00', add.dClockBad === false);

    // ---- 2. 截止时刻 / 提醒时刻 ----
    const times = await js(`(function(){
        const f = (d) => d ? d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0')
            + ' ' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0') : null;
        // 提前一天、晚上 8 点：跨到前一天，钟点不受截止时间影响
        const e1 = { date: '2026-12-03', time: '18:00', remindDays: 1, remindClock: '20:00' };
        const e2 = { date: '2026-12-03', time: '', remindDays: 0, remindClock: '08:00' };
        const e3 = { date: '2026-12-03', time: '18:00', remindDays: -1, remindClock: '08:00' };
        // 跨月/跨年：12-01 提前 1 天 = 11-30，1-1 提前 1 天 = 12-31
        const e4 = { date: '2027-01-01', time: '09:00', remindDays: 1, remindClock: '21:30' };
        const e5 = { date: '2026-12-01', time: '', remindDays: 3, remindClock: '07:15' };
        return {
            due1: f(Store.eventDue(e1)), rem1: f(Store.eventRemindAt(e1)),
            due2: f(Store.eventDue(e2)), rem2: f(Store.eventRemindAt(e2)),
            rem3: Store.eventRemindAt(e3),
            rem4: f(Store.eventRemindAt(e4)),
            rem5: f(Store.eventRemindAt(e5)),
        };
    })()`);
    ok('填了时间：截止就是那一刻', times.due1 === '2026-12-03 18:00', times.due1);
    ok('提前 1 天 20:00 → 前一天 20:00', times.rem1 === '2026-12-02 20:00', times.rem1);
    ok('只填日期：截止算到 23:59', times.due2 === '2026-12-03 23:59', times.due2);
    ok('全天事件按选的 08:00 提醒', times.rem2 === '2026-12-03 08:00', times.rem2);
    ok('选「不提醒」就没有提醒时刻', times.rem3 === null);
    ok('跨年也对：1-1 提前 1 天 = 12-31 21:30', times.rem4 === '2026-12-31 21:30', times.rem4);
    ok('提前 3 天跨月：12-1 → 11-28 07:15', times.rem5 === '2026-11-28 07:15', times.rem5);

    // ---- 2b. 提醒时刻晚于截止：设了等于没设，要能查出来 ----
    const chk = await js(`(function(){
        return {
            late: Store.checkRemind({ date: '2026-12-03', time: '18:00', remindDays: 0, remindClock: '18:00' }),
            after: Store.checkRemind({ date: '2026-12-03', time: '18:00', remindDays: 0, remindClock: '20:00' }),
            before: Store.checkRemind({ date: '2026-12-03', time: '18:00', remindDays: 0, remindClock: '07:00' }),
            prevDay: Store.checkRemind({ date: '2026-12-03', time: '18:00', remindDays: 1, remindClock: '23:00' }),
            off: Store.checkRemind({ date: '2026-12-03', time: '18:00', remindDays: -1, remindClock: '20:00' }),
        };
    })()`);
    ok('提醒时刻等于截止时刻：算作无效', typeof chk.late === 'string' && /不早于/.test(chk.late), chk.late);
    ok('提醒时刻晚于截止：算作无效', typeof chk.after === 'string', chk.after);
    ok('提前提醒：不判（怎么设都到得了）', chk.before === null && chk.prevDay === null);
    ok('关掉提醒：不报错', chk.off === null);

    // ---- 2c. 旧数据迁移：remind 分钟 → 天 + 钟点 ----
    const mig = await js(`(function(){
        Store.data.events.length = 0;
        Store.data.events.push(
            { id: 'm1', title: '提前一小时', date: '2026-12-03', time: '18:00', remind: 60, done: false },
            { id: 'm2', title: '提前一天', date: '2026-12-03', time: '18:00', remind: 1440, done: false },
            { id: 'm3', title: '全天事件', date: '2026-12-03', time: '', remind: 0, done: false },
            { id: 'm4', title: '不提醒', date: '2026-12-03', time: '18:00', remind: -1, done: false }
        );
        const list = Store.events().map(e => ({ id: e.id, days: e.remindDays, clock: e.remindClock, hasOld: 'remind' in e }));
        const at1 = Store.eventRemindAt(list && Store.events().find(x => x.id === 'm1'));
        const p = (n) => String(n).padStart(2,'0');
        return {
            list,
            at1: at1 ? p(at1.getHours()) + ':' + p(at1.getMinutes()) : null,
            at1date: at1 ? at1.getDate() : null,
        };
    })()`);
    const mg = (mig.list || []).reduce((a, x) => { a[x.id] = x; return a; }, {});
    ok('旧「提前 1 小时」→ 当天 17:00',
        mg.m1 && mg.m1.days === 0 && mg.m1.clock === '17:00', JSON.stringify(mg.m1));
    ok('旧「提前 1 天」→ 提前 1 天 18:00',
        mg.m2 && mg.m2.days === 1 && mg.m2.clock === '18:00', JSON.stringify(mg.m2));
    ok('旧全天事件 → 当天 08:00',
        mg.m3 && mg.m3.days === 0 && mg.m3.clock === '08:00', JSON.stringify(mg.m3));
    ok('旧「不提醒」→ -1',
        mg.m4 && mg.m4.days === -1, JSON.stringify(mg.m4));
    ok('迁移后旧字段被删掉（不会两套并存）',
        mig.list.every(x => x.hasOld === false), JSON.stringify(mig.list.map(x => x.hasOld)));
    ok('迁移后的提醒时刻与旧算法一致（仍是 17:00 那天）',
        mig.at1 === '17:00' && mig.at1date === 3, `${mig.at1} / 日 ${mig.at1date}`);

    // ---- 3. 分组与标题计数 ----
    const groups = await js(`(function(){
        Store.data.events.length = 0;
        const k = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return Store.dayKey(d); };
        // 「今天」那条用全天：写死一个具体时刻的话，晚上跑这个脚本时
        // 那个时刻早就过去了，会落到「已过期」组——测试就变成看运气
        Store.addEvent({ title: '昨天该还的书', date: k(-1), time: '18:00', remindDays: 0 });
        Store.addEvent({ title: '今天要交的报告', date: k(0), time: '', remindDays: 0 });
        Store.addEvent({ title: '明天开会', date: k(1), time: '10:00', remindDays: 0 });
        Store.addEvent({ title: '下周的事', date: k(7), time: '', remindDays: 0 });
        Store.addEvent({ title: '早就做完的事', date: k(0), time: '08:00', remindDays: 0 });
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
    // 「刚到点」用当前时分构造：提醒时刻就是现在，恒在 10 分钟窗口内。
    // 不用"现在减 2 分钟"——凌晨 0 点前跑，那样算出来是昨天 23:5x，
    // 存到今天的日期上就变成晚上 11 点，永远不触发，测试结果看跑的时间
    const fire = await js(`(function(){
        Store.data.events.length = 0;
        const d = new Date();
        const nowHM = String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
        const y = new Date(); y.setDate(y.getDate() - 1);

        const inWindow = Store.addEvent({
            title: '刚好到点', date: Store.todayKey(), time: '', remindDays: 0, remindClock: nowHM,
        });
        const tooOld = Store.addEvent({
            title: '昨天的事了', date: Store.dayKey(y), time: '', remindDays: 0, remindClock: '08:00',
        });

        let toastBefore = document.querySelectorAll('.event-toast').length;
        checkEventReminders();
        const after1 = document.querySelectorAll('.event-toast').length;
        checkEventReminders();
        const after2 = document.querySelectorAll('.event-toast').length;

        const a = Store.events().find(e => e.id === inWindow.id);
        const b = Store.events().find(e => e.id === tooOld.id);
        return { toastBefore, after1, after2, aFired: !!a.firedAt, bFired: !!b.firedAt, nowHM };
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
        Store.addEvent({ title: '关掉开关也不该响', date: Store.todayKey(), time: hm, remindDays: 0 });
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
        const e = Store.addEvent({ title: '改期的事', date: Store.todayKey(), time: '10:00', remindDays: 0, remindClock: '08:00' });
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
    // 2026-12-02：档位改成 5/10/15/20/30/45/60/90 八档，断言跟着数字走
    ok('八个胶囊在同一行', new Set(modal.chips).size === 1 && modal.chips.length === 8, JSON.stringify(modal.chips));
    ok('自定义框和胶囊同一行（不再掉到第二行）',
        modal.customTop !== null && modal.customTop === modal.chips[0], `${modal.customTop} vs ${modal.chips[0]}`);
    ok('确认入定与我知道了并排（两个按钮）', modal.n === 2, modal.n);
    ok('两个按钮顶端对齐', modal.tops.length === 2 && modal.tops[0] === modal.tops[1], JSON.stringify(modal.tops));

    // ---- 8.5 自定义时长的边界 ----
    // 用户 2026-12-03 报：「自定义时长最少为5，但未说明且可以填小于5的值
    // 但仍然按照5分钟运行」。min="5" 只是表单校验属性，用户填 2 照样收，
    // 代码里 Math.max(5,...) 悄悄改成 5——框里留着 2，实际跑 5。
    const dur = await js(`(function(){
        startPomodoro();
        const el = document.getElementById('dur-custom');
        const tip = document.getElementById('dur-tip');
        const pv = () => Number(document.getElementById('dur-preview').textContent);
        const r = {};
        r.placeholder = el.placeholder;
        r.tipIdle = tip ? tip.textContent.trim() : null;

        el.value = '2'; onDurationCustom(el);
        r.lowPreview = pv(); r.lowBad = el.classList.contains('is-bad');
        r.lowTip = tip.textContent.trim();

        el.value = '999'; onDurationCustom(el);
        r.highPreview = pv(); r.highBad = el.classList.contains('is-bad');
        r.highTip = tip.textContent.trim();

        el.value = '45'; onDurationCustom(el);
        r.okPreview = pv(); r.okBad = el.classList.contains('is-bad');
        r.okTip = tip.textContent.trim();

        // 失焦：把越界的数字改成实际会用的值，框里和预览不再打架
        el.value = '2'; onDurationCustom(el); settleDurationCustom(el);
        r.settled = el.value; r.settledPreview = pv(); r.settledBad = el.classList.contains('is-bad');

        // 清空：待定值保持上一个，不回到默认
        el.value = ''; onDurationCustom(el);
        r.emptyPreview = pv();

        closeModal();
        return r;
    })()`);
    ok('自定义框写明取值范围',
        /5/.test(dur.placeholder || '') && /120/.test(dur.tipIdle || ''),
        dur.placeholder + ' | ' + dur.tipIdle);
    ok('填 2 时预览按 5 分钟算', dur.lowPreview === 5, String(dur.lowPreview));
    ok('填 2 时输入框标红，并说清「按 5 分钟算」',
        dur.lowBad === true && /按 5 分钟算/.test(dur.lowTip || ''), dur.lowTip);
    ok('填 999 时按 120 分钟算，并说清',
        dur.highPreview === 120 && /按 120 分钟算/.test(dur.highTip || ''), dur.highTip);
    ok('填 45 时不标红、提示回到常态',
        dur.okPreview === 45 && dur.okBad === false && !/按/.test(dur.okTip || ''),
        dur.okPreview + ' | ' + dur.okTip);
    ok('失焦后框里的 2 变成 5，不再和预览打架',
        dur.settled === '5' && dur.settledPreview === 5 && dur.settledBad === false,
        JSON.stringify(dur));
    ok('清空输入框不改变待定值', dur.emptyPreview === 5, String(dur.emptyPreview));

    // 建议行是开窗那一刻算的，用户把时长改短后它得自己收回——
    // 否则「我选了 5 分钟，它还在劝我用 17」
    const sugVis = await js(`(function(){
        const oldLast = Store.settings.lastFocusMin;
        const oldSess = Store.data.sessions.slice();
        Store.data.sessions.length = 0;
        const base = new Date().toISOString();
        for (let i = 0; i < 20; i++) {
            Store.data.sessions.push({
                id: 'v' + i, task: 't', plannedMin: i % 2 ? 24 : 20,
                startedAt: base, endedAt: base, day: Store.todayKey(),
                minutes: i < 12 ? 0 : 22, distractions: 0, aborted: i < 12,
            });
        }
        Store.settings.lastFocusMin = 30;
        startPomodoro();
        const p = document.getElementById('dur-suggest');
        const shown = () => !!p && p.style.display !== 'none';
        const r = { has: !!p, before: shown() };

        const el = document.getElementById('dur-custom');
        el.value = '5'; onDurationCustom(el);
        r.after = shown();

        el.value = '30'; onDurationCustom(el);
        r.back = shown();

        closeModal();
        Store.settings.lastFocusMin = oldLast;
        Store.data.sessions.length = 0;
        oldSess.forEach((s) => Store.data.sessions.push(s));
        return r;
    })()`);
    ok('选 30 分钟时建议出现', sugVis.has && sugVis.before === true, JSON.stringify(sugVis));
    ok('把时长改成 5 之后建议自己收回', sugVis.after === false, JSON.stringify(sugVis));
    ok('又把时长改回 30，建议回来', sugVis.back === true, JSON.stringify(sugVis));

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
