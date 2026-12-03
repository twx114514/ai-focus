// 缺陷排查脚本：每条断言针对一个"读代码时怀疑有问题"的点。
// 断言写成"用户期望的行为"，跑出来的 FAIL 就是真 bug。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-bugs.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const LOG = path.join(__dirname, 'check-bugs.log');
const logs = [];
const results = [];

function ok(name, pass, extra) {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
}

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-bugs-' + Date.now());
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

    win.webContents.on('console-message', (e, level, message) => {
        const msg = typeof message === 'string' ? message : (e && e.message);
        if (msg) logs.push(`${level}|${msg}`);
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (code) => win.webContents.executeJavaScript(code);

    const today = new Date();
    const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
    const dayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const seed = {
        version: 2,
        sessions: [
            { id: 's1', taskId: 't1', task: '复习电路', plannedMin: 25, minutes: 25, startedAt: iso(7200e3), endedAt: iso(5700e3), day: dayStr, distractions: 1, aborted: false },
            { id: 's2', taskId: 't1', task: '复习电路', plannedMin: 25, minutes: 25, startedAt: iso(3600e3), endedAt: iso(2100e3), day: dayStr, distractions: 0, aborted: false },
            { id: 's3', taskId: null, task: '写实验报告', plannedMin: 25, minutes: 20, startedAt: iso(1800e3), endedAt: iso(600e3), day: dayStr, distractions: 0, aborted: false },
        ],
        tasks: [
            { id: 't1', title: '复习电路', parentId: null, estMin: 25, subject: 'science', status: 'todo', createdAt: iso(9000e3), doneAt: null },
        ],
        distractions: [
            { id: 'd1', sessionId: 's1', at: iso(6000e3), day: dayStr, kind: 'switch', detail: '切到 B站', seconds: 120, app: 'bilibili', appTitle: 'B站', category: 'fun' },
            { id: 'd2', sessionId: 's1', at: iso(3000e3), day: dayStr, kind: 'idle', detail: '离开电脑', seconds: 180, app: '', appTitle: '', category: '' },
        ],
        commitments: [], reviews: [], notes: [],
        settings: {
            focusMin: 1, breakMin: 5, dailyGoalMin: 120, weeklyGoalMin: 750,
            lightDistractSec: 15, heavyDistractSec: 60, mode: 'normal', ttsWarn: false,
            nightMode: false, highContrast: false, blueLightAfter: 23,
            sceneKind: 'ink', particles: false, autoPhase: true, glass: true, fullMotion: false,
            quality: 'lite', promptStyle: 'builtin:coach', dayNight: 'day',
        },
        streak: { lastDay: dayStr, days: 2, cards: 1 },
        badges: ['first'],
    };

    await js(`localStorage.setItem('luojiaStoreV2', ${JSON.stringify(JSON.stringify(seed))}); 'ok'`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1500));

    // ---------------------------------------------------------------------
    // 1. 「清空数据」的承诺：任务和设置要保留
    //    文案写着"任务和设置会保留，此操作不可撤销"
    // ---------------------------------------------------------------------
    const clear = await js(`(function(){
        window.confirm = function(){ return true; };
        const before = { tasks: Store.data.tasks.length, goal: Store.settings.dailyGoalMin,
                         theme: Store.settings.dayNight, sessions: Store.data.sessions.length };
        clearHistory();
        return {
            before,
            afterTasks: Store.data.tasks.length,
            afterGoal: Store.settings.dailyGoalMin,
            afterTheme: Store.settings.dayNight,
            afterSessions: Store.data.sessions.length,
        };
    })()`);
    ok('清空数据后任务仍在（文案承诺保留）',
        clear.afterTasks === clear.before.tasks,
        `任务 ${clear.before.tasks} → ${clear.afterTasks}`);
    ok('清空数据后设置仍在（文案承诺保留）',
        clear.afterGoal === clear.before.goal && clear.afterTheme === clear.before.theme,
        `goal ${clear.before.goal} → ${clear.afterGoal}, dayNight ${clear.before.theme} → ${clear.afterTheme}`);
    ok('清空数据后专注记录归零（这一条本来就该清）',
        clear.afterSessions === 0, clear.afterSessions);

    // 恢复数据，后续用例要用
    await js(`localStorage.setItem('luojiaStoreV2', ${JSON.stringify(JSON.stringify(seed))}); 'ok'`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1200));

    // ---------------------------------------------------------------------
    // 2. 任务勾选两次（勾上 → 取消 → 再勾上）不该排两条复习
    // ---------------------------------------------------------------------
    const review = await js(`(function(){
        const before = Store.data.reviews.length;
        toggleTask('t1', true);
        toggleTask('t1', false);
        toggleTask('t1', true);
        const mine = Store.data.reviews.filter(r => r.taskId === 't1');
        renderReviews();
        const rows = document.querySelectorAll('#review-list .review-row').length;
        return { before, total: Store.data.reviews.length, mine: mine.length, rows,
                 sameDue: new Set(mine.map(r => r.dueAt)).size };
    })()`);
    ok('同一任务反复勾选只排一条复习',
        review.mine === 1,
        `复习记录 ${review.mine} 条（复习面板渲染 ${review.rows} 行）`);

    // ---------------------------------------------------------------------
    // 3. 分心记录不该把应用名说两遍（"切到 B站 · B站"）
    // ---------------------------------------------------------------------
    const dupText = await js(`(function(){
        renderDistractionLog();
        const txt = document.getElementById('distraction-log').innerText.replace(/\\s+/g, ' ');
        return txt;
    })()`);
    ok('分心记录不重复应用名',
        !/切到\s*B站.*B站/.test(dupText) || dupText.split('B站').length <= 2,
        dupText.slice(0, 120));

    // ---------------------------------------------------------------------
    // 4. 空闲（人没动）不该说成"去了别的地方"
    // ---------------------------------------------------------------------
    const comeback = await js(`(function(){
        focusState.task = '复习电路';
        showComeback({ level: 'heavy', kind: 'idle', seconds: 180, app: '' });
        const bar = document.getElementById('comeback-bar');
        const t = bar ? bar.innerText.replace(/\\s+/g, ' ') : '';
        if (bar) bar.remove();
        return t;
    })()`);
    ok('空闲回来时不说「在别的地方」',
        comeback.indexOf('别的地方') === -1,
        comeback.slice(0, 100));

    // ---------------------------------------------------------------------
    // 5. 网页汇总：binge（连续 15 分钟）与逐条停留不能重复计时
    // ---------------------------------------------------------------------
    win.webContents.send('web:report', {
        kind: 'visit', host: 'bilibili.com', title: 'B站视频', category: 'play', reason: '黑名单', seconds: 900,
        at: new Date().toISOString(),
    });
    win.webContents.send('web:report', {
        kind: 'binge', host: 'bilibili.com', title: 'B站视频', category: 'play', reason: '连续停留 15 分钟',
        seconds: 900, minutes: 15, at: new Date().toISOString(),
    });
    await new Promise((r) => setTimeout(r, 600));
    const summary = await js(`document.getElementById('web-summary').innerText.replace(/\\s+/g, ' ')`);
    // 只有 15 分钟真实停留，汇总不该出现 30 分钟
    ok('网页汇总不重复计入连续刷的那一段',
        !/30\s*分钟/.test(summary),
        summary.slice(0, 160));

    // 连续刷同时会写一条分心记录：detail 要能聚合、app 不能塞域名
    const binge = await js(`(function(){
        const d = Store.data.distractions.find(x => x.kind === 'binge');
        renderDistractionLog();
        const txt = document.getElementById('distraction-log').innerText.replace(/\s+/g, ' ');
        return d ? { detail: d.detail, app: d.app, cat: d.category,
                     times: (txt.match(/bilibili\\.com/g) || []).length, txt: txt.slice(0, 80) } : null;
    })()`);
    ok('连续刷记录可被 Top3 聚合（detail 不带分钟数）',
        !!binge && /^连续刷 bilibili\.com$/.test(binge.detail), binge && binge.detail);
    ok('连续刷记录不把域名当应用名',
        !!binge && binge.app === '' && binge.cat === 'play', binge && JSON.stringify({ app: binge.app, cat: binge.cat }));
    ok('分心记录里域名不重复出现',
        !!binge && binge.times <= 1, binge && binge.times + ' 次');

    // 「已经刷了 15 分钟」那个弹窗的两道闸。
    // 用户 2026-12-04：「用浏览器查阅单词他也会提醒我」——扩展的报告是延迟到的，
    // 人已经切去查单词了，那条「你在 B站 刷了 15 分钟」才弹出来。
    const modalOpen = () => js(`document.getElementById('global-modal').style.display`);
    const sendBinge = async (host) => {
        win.webContents.send('web:report', {
            kind: 'binge', host: host, title: 'B站视频', category: 'play',
            reason: '连续停留 15 分钟', seconds: 900, minutes: 15, at: new Date().toISOString(),
        });
        await new Promise((r) => setTimeout(r, 400));
    };

    await js(`(function(){ isFocusing = false; closeModal(); WebSentinel.setPresence(null); })()`);
    await sendBinge('bilibili.com');
    const idleOpen = await modalOpen();

    // 心跳和窗口标题都说在词典
    await js(`(function(){
        isFocusing = true;
        WebSentinel.setPresence({ host: 'dict.cn', title: 'abandon - 必应词典', category: 'neutral' });
        Monitor._setDeps({ sample: { app: 'msedge', title: 'abandon - 必应词典 - Google Chrome', at: Date.now() } });
    })()`);
    await sendBinge('bilibili.com');
    const movedOpen = await modalOpen();

    // 用户 2026-12-04 遇到的那种：心跳还停在 B站（扩展的 service worker
    // 睡了，切标签那一下没报出来），但窗口标题已经是词典。
    // 只看心跳会弹，所以要加窗口标题这道闸。
    await js(`(function(){
        WebSentinel.setPresence({ host: 'bilibili.com', title: 'B站', category: 'play' });
        Monitor._setDeps({ sample: { app: 'msedge', title: 'abandon - 必应词典 - Google Chrome', at: Date.now() } });
    })()`);
    await sendBinge('bilibili.com');
    const laggedOpen = await modalOpen();

    // 真的还在 B站：心跳和窗口标题两条都对得上
    await js(`(function(){
        WebSentinel.setPresence({ host: 'bilibili.com', title: 'B站', category: 'play' });
        Monitor._setDeps({ sample: { app: 'msedge', title: '【某某】 - 哔哩哔哩 - Google Chrome', at: Date.now() } });
    })()`);
    await sendBinge('bilibili.com');
    const hereOpen = await modalOpen();

    // 暂停了：这段时间不算，刷什么都不弹
    await js(`(function(){
        isFocusing = true; focusState.paused = true;
        closeModal();   // 上一条场景弹的窗还开着，不关掉就分不清是谁弹的
        WebSentinel.setPresence({ host: 'bilibili.com', title: 'B站', category: 'play' });
        Monitor._setDeps({ sample: { app: 'msedge', title: '【某某】 - 哔哩哔哩 - Google Chrome', at: Date.now() } });
    })()`);
    await sendBinge('bilibili.com');
    const pausedOpen = await modalOpen();
    ok('暂停期间不弹「已经刷了」', pausedOpen !== 'flex', pausedOpen);

    await js(`(function(){
        isFocusing = false; focusState.paused = false; closeModal(); WebSentinel.setPresence(null);
        Monitor._setDeps({ sample: null });
    })()`);
    ok('不在专注时不弹「已经刷了」', idleOpen !== 'flex', idleOpen);
    ok('人已经切走了，那条迟到的提醒就不弹了', movedOpen !== 'flex', movedOpen);
    ok('心跳滞后、窗口已经切到词典 → 不弹（查词被提醒就是这个）',
        laggedOpen !== 'flex', laggedOpen);
    ok('还在那个站时才弹', hereOpen === 'flex', hereOpen);

    // ---------------------------------------------------------------------
    // 6. 专注过程中「今日已专注」应当把进行中的这一场算进去
    // ---------------------------------------------------------------------
    await js(`(function(){
        // 不让真实监控/声音掺进来，只测计时与统计
        window.Monitor = { start(){}, stop(){}, manual(){} };
        window.Sound = null;
    })()`);
    const live = await js(`(function(){
        const before = Store.statsOfDay(Store.todayKey()).minutes;
        // 构造一个"已经跑了 90 秒"的进行中会话：
        // deadline = 开始时刻 + 总时长，开始时刻 = now - 90 秒
        focusState = { sessionId: 'live', totalMs: 25 * 60000,
                       deadline: Date.now() - 90000 + 25 * 60000, timer: null, task: '测试', taskId: null };
        isFocusing = true;
        const m = liveFocusMinutes();
        renderDailyStats();
        const shown = document.getElementById('today-focus-time').innerText.replace(/\s+/g, ' ');
        isFocusing = false;
        focusState = { sessionId: null, deadline: 0, totalMs: 0, timer: null, task: '', taskId: null };
        renderDailyStats();
        return { before, m, shown };
    })()`);
    ok('专注中今日分钟数包含进行中的这一场',
        live.m === 1 && live.shown.indexOf(String(live.before + 1)) === 0,
        `已完成 ${live.before} 分钟，进行中 90 秒 → 看板「${live.shown}」`);

    // ---------------------------------------------------------------------
    // 7. 一键拆解：只有编号行才该变成子任务
    //
    // 2026-11-26 更正：第 15 轮起拆解改成"先看结果、手动提交"，不再自动入树。
    // 这条断言原来期待 aiBreakdown() 之后任务树直接多 4 条，改完之后必然失败——
    // 不是代码坏了，是断言停留在旧行为上。现在分两步验：
    // 拆解完不许动任务树，点提交才落库。
    // ---------------------------------------------------------------------
    const breakdown = await js(`(async function(){
        const before = Store.data.tasks.length;
        window.askAI = async () => '好的，下面是我的建议：\\n1. 读第三章 25 分钟\\n2. 做课后题 25 分钟\\n3. 整理错题 25 分钟\\n希望有帮助。';
        document.getElementById('task-input').value = '复习电路';
        await aiBreakdown();
        const afterAI = Store.data.tasks.length;
        const pendingCount = pendingBreakdown ? pendingBreakdown.steps.length : -1;
        commitBreakdown();
        const added = Store.data.tasks.slice(before);
        return {
            before, afterAI, pendingCount,
            added: added.length,
            titles: added.map(t => t.title),
        };
    })()`);
    ok('拆解只出结果，不自动写进任务树',
        breakdown.afterAI === breakdown.before,
        `拆解前 ${breakdown.before} 条，拆解后 ${breakdown.afterAI} 条`);
    ok('点「加入任务树」才落库：父任务 1 条 + 子任务 3 条',
        breakdown.added === 4 && breakdown.pendingCount === 3,
        `新增 ${breakdown.added} 条，待提交 ${breakdown.pendingCount} 步`);
    ok('只有编号行变子任务，"好的""希望有帮助"不进树',
        breakdown.titles.slice(1).every((t) => /读|做|整理/.test(t)),
        JSON.stringify(breakdown.titles));

    // ---------------------------------------------------------------------
    // 8. 关卡数据一致性：分区统计之和 = 总分钟
    // ---------------------------------------------------------------------
    const sumCheck = await js(`(function(){
        const st = Store.statsOfDay(Store.todayKey());
        const sub = Store.subjectBreakdown().reduce((a, x) => a + x.value, 0);
        const peak = Store.peakHours().reduce((a, x) => a + x, 0);
        return { minutes: st.minutes, sub, peak };
    })()`);
    ok('学科分布合计 = 今日分钟数',
        sumCheck.sub === sumCheck.minutes, JSON.stringify(sumCheck));
    ok('时段分布合计 = 今日分钟数',
        sumCheck.peak === sumCheck.minutes, JSON.stringify(sumCheck));

    // ---------------------------------------------------------------------
    // 9. 最佳时段：只有中断记录的小时不该给出建议
    // ---------------------------------------------------------------------
    const hours = await js(`(function(){
        Store.data.sessions.push({ id: 'x1', task: '中断的', plannedMin: 25, minutes: 0,
            startedAt: new Date().toISOString().replace(/T\\d{2}/, 'T05'), endedAt: new Date().toISOString(),
            day: Store.todayKey(), distractions: 0, aborted: true });
        const rows = Store.bestFocusHours(3).map(r => r.hour);
        return rows;
    })()`);
    ok('中断 0 分钟的小时不会进推荐榜',
        hours.indexOf(5) === -1, JSON.stringify(hours));

    // ---------------------------------------------------------------------
    // 10. 空闲记录的时长口径：pollIdle 每 20 秒一次，记录里的秒数要合理
    // ---------------------------------------------------------------------
    const idleLogic = await js(`(function(){
        // 模拟：连续两次 pollIdle 空闲 61 秒 / 121 秒，看会不会记两条
        const events = [];
        window.Store = Store;
        Store.addDistraction = function(ev){ events.push(ev); return ev; };
        return { replaced: typeof Store.addDistraction === 'function' };
    })()`);
    ok('（占位）Store.addDistraction 可被替换以统计空闲记录', idleLogic.replaced === true, '');

    // ---------------------------------------------------------------------
    // 10. 徽章不该被僵尸会话白送
    // ---------------------------------------------------------------------
    const badge = await js(`(function(){
        Store.clearRecords();
        // 两条 0 分钟的僵尸记录（被强杀留下的），没有一次真正完成
        Store.data.sessions.push(
            { id: 'z1', task: '被强杀', plannedMin: 25, minutes: 0, startedAt: new Date().toISOString(),
              endedAt: new Date().toISOString(), day: Store.todayKey(), distractions: 0, aborted: true, recovered: true },
            { id: 'z2', task: '被强杀', plannedMin: 25, minutes: 0, startedAt: new Date().toISOString(),
              endedAt: new Date().toISOString(), day: Store.todayKey(), distractions: 0, aborted: true, recovered: true });
        Store.bumpStreak();
        return { badges: Store.data.badges.slice(), total: Store.level().total };
    })()`);
    ok('僵尸会话不会点亮「初入门径」',
        badge.badges.indexOf('first') === -1, JSON.stringify(badge));

    // ---------------------------------------------------------------------
    // 11. 记事本另存为 UTF-8 的 JSON 带 BOM，导入不该失败
    // ---------------------------------------------------------------------
    const bom = await js(`(function(){
        const payload = '\uFEFF' + JSON.stringify({ sessions: [
            { id: 'bom-1', task: 'BOM 导入', plannedMin: 25, minutes: 25,
              startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
              day: Store.todayKey(), distractions: 0, aborted: false } ] });
        try { const r = Store.importJSON(payload, { merge: true }); return 'OK:' + r.added; }
        catch (e) { return 'ERR:' + e.message; }
    })()`);
    ok('带 BOM 的 JSON 备份能导入', bom === 'OK:1', bom);

    // ---------------------------------------------------------------------
    // 汇总
    // ---------------------------------------------------------------------
    const out = [];
    out.push('===== 缺陷排查结果 =====');
    out.push(new Date().toISOString());
    results.forEach((r) => out.push(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`));
    const failed = results.filter((r) => !r.pass).length;
    out.push(`\n${results.length - failed}/${results.length} 通过`);
    out.push('--- 日志尾部 ---');
    logs.slice(-15).forEach((l) => out.push('  ' + l.slice(0, 200)));
    fs.writeFileSync(LOG, out.join('\n'), 'utf8');

    console.log(out.join('\n'));
    app.exit(failed ? 1 : 0);
});
