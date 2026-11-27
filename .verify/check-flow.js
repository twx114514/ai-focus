// 交互流程验证：上一轮 check-flow 里 7 条 FAIL 的修复验收。
// 每条都真的去点按钮 / 调函数，不看代码猜。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-flow.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-flow-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 860, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1000));
    const js = (code) => win.webContents.executeJavaScript(code);

    const iso = (ago) => new Date(Date.now() - ago).toISOString();
    const today = new Date();
    const dayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const seed = {
        version: 2,
        sessions: [],
        tasks: [
            { id: 't1', title: '复习电路', parentId: null, estMin: 45, subject: 'science', status: 'todo', createdAt: iso(9e6), doneAt: null },
        ],
        distractions: [], commitments: [], notes: [],
        reviews: [
            { id: 'r1', taskId: 't1', dueAt: iso(6e5), done: false },
            { id: 'r2', taskId: 't1', dueAt: iso(9e5), done: true },
        ],
        settings: {
            focusMin: 25, breakMin: 5, dailyGoalMin: 120, weeklyGoalMin: 750,
            lightDistractSec: 15, heavyDistractSec: 60, mode: 'normal', ttsWarn: false,
            nightMode: false, highContrast: false, blueLightAfter: 23,
            sceneKind: 'ink', particles: false, autoPhase: true, glass: true, fullMotion: false,
            quality: 'lite', promptStyle: 'builtin:coach', dayNight: 'day',
        },
        streak: { lastDay: dayStr, days: 1, cards: 1 },
        badges: [],
    };
    await js(`localStorage.setItem('luojiaStoreV2', ${JSON.stringify(JSON.stringify(seed))}); 'ok'`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1200));

    // ------------------------------------------------------------------
    // 1. 点任务「专注」直接弹确认框，且默认时长 = 任务的预估 45 分钟
    // ------------------------------------------------------------------
    const pick = await js(`(function(){
        const btn = [...document.querySelectorAll('.task-ops button')]
            .find(b => b.getAttribute('title') === '以此为目标开始专注');
        if (!btn) return { found: false };
        btn.click();
        const modalOpen = document.getElementById('global-modal').style.display !== 'none';
        const active = document.querySelector('.dur-chip.active');
        return {
            found: true, modalOpen,
            activeMin: active ? active.dataset.min : null,
            preview: (document.getElementById('dur-preview') || {}).textContent,
            chips: document.querySelectorAll('.dur-chip').length,
            custom: !!document.getElementById('dur-custom'),
        };
    })()`);
    ok('点任务「专注」会弹出确认框',
        pick.found && pick.modalOpen,
        `modalOpen=${pick.modalOpen}`);
    ok('默认时长取任务的预估（45 分钟）',
        String(pick.activeMin) === '45' && String(pick.preview) === '45',
        `选中胶囊=${pick.activeMin} 分钟，预览=${pick.preview}`);
    ok('确认框里能改时长（胶囊 + 自定义输入）',
        pick.chips >= 4 && pick.custom,
        `胶囊 ${pick.chips} 个，自定义输入框 ${pick.custom}`);

    // ------------------------------------------------------------------
    // 2. 选 60 分钟 → 确认 → 真的按 60 分钟开始
    // ------------------------------------------------------------------
    const started = await js(`(function(){
        const b = [...document.querySelectorAll('.dur-chip')].find(x => x.dataset.min === '60');
        b.click();
        document.getElementById('commit-check-tmp').checked = true;
        const okBtn = [...document.querySelectorAll('#modal-body button')].find(x => x.textContent === '确认入定');
        okBtn.click();
        return {
            focusing: isFocusing === true,
            totalMin: Math.round(focusState.totalMs / 60000),
            modalClosed: document.getElementById('global-modal').style.display === 'none',
            actionsShown: document.getElementById('focus-actions').style.display === 'flex',
            pauseBtn: (document.getElementById('pause-btn') || {}).textContent,
        };
    })()`);
    ok('确认后按所选 60 分钟开始计时',
        started.focusing && started.totalMin === 60,
        `isFocusing=${started.focusing}，totalMs=${started.totalMin} 分钟`);
    ok('专注中露出「暂停 / 提前结束」按钮',
        started.actionsShown && started.pauseBtn === '暂停',
        `display=${started.actionsShown}，按钮文字=${started.pauseBtn}`);

    // ------------------------------------------------------------------
    // 3. 暂停：剩余时间冻结、不再监控、按钮变「继续」
    // ------------------------------------------------------------------
    const paused = await js(`(async function(){
        togglePause();
        const first = focusState.remainMs;
        await new Promise(r => setTimeout(r, 2200));
        const second = focusState.remainMs;
        return {
            isPaused: focusState.paused,
            frozen: first === second,
            label: document.getElementById('focus-time-text').innerText,
            btn: document.getElementById('pause-btn').textContent,
            bodyCls: document.body.classList.contains('is-paused'),
            text: Math.floor(first / 1000),
        };
    })()`);
    ok('暂停后剩余时间不再减少',
        paused.isPaused && paused.frozen,
        `暂停 2.2 秒后 remainMs 仍为 ${paused.text} 秒`);
    ok('暂停时界面有明确标识（文字 + 按钮 + 降饱和）',
        paused.label === '已暂停' && paused.btn === '继续' && paused.bodyCls,
        `倒计时显示「${paused.label}」，按钮「${paused.btn}」`);

    // ------------------------------------------------------------------
    // 4. 继续：deadline 被推后，倒计时重新走
    // ------------------------------------------------------------------
    const resumed = await js(`(async function(){
        togglePause();
        const t0 = focusState.deadline;
        await new Promise(r => setTimeout(r, 1200));
        return {
            isPaused: focusState.paused,
            deadlineMoved: focusState.deadline === t0,
            running: Date.now() < focusState.deadline,
            btn: document.getElementById('pause-btn').textContent,
        };
    })()`);
    ok('继续后计时恢复、按钮变回「暂停」',
        !resumed.isPaused && resumed.running && resumed.btn === '暂停',
        `isPaused=${resumed.isPaused}，按钮「${resumed.btn}」`);

    // ------------------------------------------------------------------
    // 5. 暂停期间不计入专注时长
    // ------------------------------------------------------------------
    const elapsed = await js(`(function(){
        // 手动构造：总共 60 分钟，已走 10 分钟，暂停中还剩 50 分钟
        focusState.totalMs = 60 * 60000;
        focusState.remainMs = 50 * 60000;
        focusState.paused = true;
        finishPomodoro(true);
        const s = Store.data.sessions[Store.data.sessions.length - 1];
        return { minutes: s.minutes, aborted: s.aborted };
    })()`);
    ok('中断时的分钟数扣掉暂停（60 分钟里只走了 10）',
        elapsed.minutes === 10 && elapsed.aborted === true,
        `记为 ${elapsed.minutes} 分钟`);

    // ------------------------------------------------------------------
    // 6. 结束时提供「休息 N 分钟」按钮，且休息条能起停
    // ------------------------------------------------------------------
    // 休息按钮只在「正常完成」时给，中断时不该劝人休息。
    // 所以先跑一场 1 分钟的完整专注，再验按钮。
    const rest = await js(`(function(){
        reallyStart(1, '测试休息', null);
        finishPomodoro(false);
        const btns = [...document.querySelectorAll('#modal-body button')];
        const restBtn = btns.find(b => /休息\\s*\\d+\\s*分钟/.test(b.textContent));
        if (!restBtn) return { found: false, titles: btns.map(b => b.textContent) };
        restBtn.click();
        const bar = document.getElementById('break-bar');
        return {
            found: true,
            text: restBtn.textContent,
            barShown: !!bar,
            hasCountdown: !!(bar && document.getElementById('break-left')),
            modalClosed: document.getElementById('global-modal').style.display === 'none',
        };
    })()`);
    ok('专注正常结束时有「休息 N 分钟」入口，点了出现倒计时条',
        rest.found && rest.barShown && rest.hasCountdown,
        rest.found ? `按钮「${rest.text}」，倒计时条 ${rest.barShown}` : `弹窗里只有：${JSON.stringify(rest.titles)}`);

    const restEnd = await js(`(function(){
        endBreak();
        return { gone: !document.getElementById('break-bar'), timer: breakTimer };
    })()`);
    ok('休息可以提前结束，计时器被清掉',
        restEnd.gone && restEnd.timer === null,
        `条消失=${restEnd.gone}，timer=${restEnd.timer}`);

    // ------------------------------------------------------------------
    // 7. 删任务连带清掉它的复习排期
    // ------------------------------------------------------------------
    const orphan = await js(`(function(){
        const before = Store.data.reviews.length;
        Store.removeTask('t1');
        return { before, after: Store.data.reviews.length };
    })()`);
    ok('删除任务时一并清掉它的复习排期',
        orphan.after === 0,
        `删前 ${orphan.before} 条（含 1 条已复习），删后 ${orphan.after} 条`);

    // ------------------------------------------------------------------
    // 8. 跨天检测：日期一变就重绘
    // ------------------------------------------------------------------
    const roll = await js(`(function(){
        const realBefore = renderedDay;
        renderedDay = '1999-01-01';
        const changed = checkDayRollover();
        return { changed, after: renderedDay, realBefore, today: Store.todayKey() };
    })()`);
    ok('跨天检测能发现日期变化并重绘',
        roll.changed === true && roll.after === roll.today,
        `renderedDay 从 1999-01-01 更新为 ${roll.after}`);
    ok('同一天内不重复重绘（避免每 30 秒白刷）',
        (await js(`checkDayRollover()`)) === false,
        '同一天第二次检查返回 false');

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => {
        console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name);
        if (!r.pass && r.extra) console.log('      ' + r.extra);
    });
    console.log(`\n${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
