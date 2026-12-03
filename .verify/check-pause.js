// 暂停超时提醒（2026-12-04）
//
// 用户的要求只有一句：「暂停时不计也不提醒，但暂停时间超过一定时间会提醒
// 暂停时间过长（可以允许自行设定）」。
//
// 前半句是既有行为（暂停即 Monitor.stop()），这里顺手锁住；后半句是新加的。
// 验的是四件事：
//   ① 暂停中不产生分心记录（锁住「不计」这条，别以后被改坏）
//   ② 超过阈值才提醒，而且只提醒一次
//   ③ 继续 / 结束这一场两条路都能把提醒收掉
//   ④ 阈值 0 是真的不提醒，不是「0 当 10 分钟用」
//
// 时间不靠真等：把 focusState.pausedAt 往回拨，让下一轮（5 秒一次）判定到期。
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-pause.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-pause-' + Date.now());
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

    const logs = [];
    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) logs.push(message);
    });

    const js = (code) => win.webContents.executeJavaScript(code).catch((e) => {
        console.error('FAILED SCRIPT → ' + String(code).replace(/\s+/g, ' ').slice(0, 160));
        console.error('原因 → ' + ((e && e.message) || e));
        throw e;
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    await win.loadFile(path.join(ROOT, 'index.html'));
    await wait(1200);

    // 把系统通知换成桩：离屏窗口里真发通知看不到，也没法断言
    await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        window.__notes = [];
        window.Notification = function (title, opt) {
            window.__notes.push({ title: title, body: (opt && opt.body) || '' });
            this.close = function () { };
        };
        window.Notification.permission = 'granted';
        return 1;
    })()`);

    // ---------- A. 默认值与设置页回填 ----------
    const def = await js(`(function(){
        const s = Store.settings;
        const el = document.getElementById('set-pause-alert');
        return { val: s.pauseAlertMin, input: el ? el.value : null };
    })()`);
    ok('默认暂停 10 分钟开始提醒', Number(def.val) === 10, def.val);
    ok('设置页回填了这个值', String(def.input) === '10', def.input);

    // ---------- B. 暂停：不计分心、挂上计时、刚暂停不弹 ----------
    await js(`(function(){ reallyStart(30, '静心修习', null); })()`);
    await wait(400);
    const p1 = await js(`(function(){
        const before = Store.data.distractions.length;
        pausePomodoro();
        return {
            paused: focusState.paused,
            armed: !!pauseAlertTimer,
            fired: pauseAlertFired,
            bar: !!document.getElementById('pause-alert-bar'),
            added: Store.data.distractions.length - before,
            monitor: Monitor.isRunning,
        };
    })()`);
    ok('暂停后进入 paused 状态', p1.paused === true);
    ok('暂停时监控停下（这段时间的切窗不算分心）', p1.monitor === false, String(p1.monitor));
    ok('暂停期间没有新增分心记录', p1.added === 0, String(p1.added));
    ok('挂上了暂停计时', p1.armed === true);
    ok('刚暂停不弹提醒', p1.bar === false);

    // ---------- C. 到期：横幅 + 系统通知 ----------
    await js(`focusState.pausedAt = Date.now() - 11 * 60000`);
    await wait(5600);   // 检查周期 5 秒，留一点余量
    const p2 = await js(`(function(){
        const bar = document.getElementById('pause-alert-bar');
        const txt = bar ? bar.querySelector('.pause-alert-text').textContent : '';
        const btns = bar ? [...bar.querySelectorAll('button')].map((b) => b.textContent) : [];
        return { bar: !!bar, txt: txt, btns: btns, notes: window.__notes.slice() };
    })()`);
    ok('超过阈值弹出横幅', p2.bar === true);
    ok('横幅写明已经暂停了多少分钟', /11/.test(p2.txt || ''), p2.txt);
    ok('横幅给的是二选一，不是一句干提醒',
        p2.btns.length === 2 && p2.btns[0] === '继续' && p2.btns[1] === '结束这一场',
        p2.btns.join(' / '));
    ok('同时发了一条系统通知', p2.notes.length === 1, String(p2.notes.length));
    ok('通知里说清了阈值，不然用户不知道这个数从哪来',
        !!p2.notes[0] && /10/.test(p2.notes[0].body), p2.notes[0] && p2.notes[0].body);

    // ---------- D. 只提醒一次 ----------
    await wait(5400);
    const p3 = await js(`(function(){
        return { notes: window.__notes.length, bars: document.querySelectorAll('#pause-alert-bar').length };
    })()`);
    ok('不重复催第二次', p3.notes === 1, String(p3.notes));
    ok('横幅始终只有一条（不是叠出好几层）', p3.bars === 1, String(p3.bars));

    // ---------- E. 点「继续」把提醒收掉 ----------
    const p4 = await js(`(function(){
        const btn = [...document.querySelectorAll('#pause-alert-bar button')].find((b) => b.textContent === '继续');
        // 横幅不在时不要抛错——红检要看到一串 FAIL，而不是进程挂在异常上
        if (!btn) return { missing: true, paused: focusState.paused, bar: false };
        btn.click();
        return {
            missing: false,
            paused: focusState.paused,
            bar: !!document.getElementById('pause-alert-bar'),
            armed: !!pauseAlertTimer,
            fired: pauseAlertFired,
        };
    })()`);
    ok('点「继续」恢复专注', p4.paused === false);
    ok('横幅跟着收掉', p4.bar === false);
    ok('计时和中止标记一起清掉（下一场暂停要能重新计时）',
        p4.armed === false && p4.fired === false, p4.armed + '/' + p4.fired);

    // ---------- F. 阈值 0 = 真的不提醒 ----------
    await js(`(function(){
        Store.settings.pauseAlertMin = 0;
        pausePomodoro();
        focusState.pausedAt = Date.now() - 30 * 60000;
        window.__notes.length = 0;
    })()`);
    await wait(5600);
    const p5 = await js(`(function(){
        return { armed: !!pauseAlertTimer, bar: !!document.getElementById('pause-alert-bar'), notes: window.__notes.length };
    })()`);
    ok('设成 0 就不挂计时', p5.armed === false);
    ok('设成 0 时停 30 分钟也不提醒', p5.bar === false && p5.notes === 0,
        p5.bar + '/' + p5.notes);

    // ---------- G. 暂停中改阈值：立刻按新值重算 ----------
    const p6 = await js(`(function(){
        Store.settings.pauseAlertMin = 10;
        const el = document.getElementById('set-pause-alert');
        el.value = '2';
        saveSettings();
        return { val: Store.settings.pauseAlertMin, armed: !!pauseAlertTimer };
    })()`);
    ok('暂停中把阈值改成 2，会计入设置', Number(p6.val) === 2, p6.val);
    ok('改完立刻按新阈值重新挂表', p6.armed === true);
    await wait(5400);
    const p7 = await js(`document.querySelectorAll('#pause-alert-bar').length`);
    ok('新阈值下（已停 30 分钟）马上提醒', p7 === 1, String(p7));

    // ---------- H. 点「结束这一场」也能收掉 ----------
    const p8 = await js(`(function(){
        const btn = [...document.querySelectorAll('#pause-alert-bar button')].find((b) => b.textContent === '结束这一场');
        if (!btn) return { missing: true, focusing: isFocusing, bar: false };
        btn.click();
        return {
            missing: false,
            focusing: isFocusing,
            bar: !!document.getElementById('pause-alert-bar'),
            armed: !!pauseAlertTimer,
        };
    })()`);
    ok('点「结束这一场」结束专注', p8.focusing === false);
    ok('结束时横幅一并收掉', p8.bar === false);
    ok('结束时计时清掉', p8.armed === false);

    // ---------- I. 越界值退回，且说清范围 ----------
    const p9 = await js(`(function(){
        const el = document.getElementById('set-pause-alert');
        el.value = '999';
        saveSettings();
        const txt = document.getElementById('settings-saved').textContent;
        const bad = document.querySelector('.settings-bar').classList.contains('is-bad');
        const back = el.value;
        return { val: Store.settings.pauseAlertMin, txt: txt, bad: bad, back: back };
    })()`);
    ok('填 999 不生效，退回原值', Number(p9.val) === 2, p9.val);
    ok('退回后输入框也改回去', String(p9.back) === '2', p9.back);
    ok('回执写明 0 到 120 这个范围', /0 到 120/.test(p9.txt || ''), p9.txt);
    ok('回执是红的（不是悄悄改掉）', p9.bad === true);

    // ---------- J. 无脚本错误 ----------
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-pause.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
