// 新功能验证：今日三件事 / 本周复盘 / 课程表 / 中断原因。
// 每条断言对应"用户真正会做的一个动作"，不是函数有没有定义。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-features.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const outlinks = require(path.join(ROOT, 'lib', 'outlinks'));
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-feat-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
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
    const d = new Date();
    const dayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const H = 3600e3;
    const D = 86400e3;

    // 种子的时间必须相对"本周一"而不是"现在"。
    // 之前写成 iso(2*H) / iso(3*D)，在周日跑没问题，一到周一
    // "3 天前"就掉进上周，本周复盘立刻少算一场。
    const nowRef = new Date();
    const dowRef = (nowRef.getDay() + 6) % 7;
    const mondayMs = new Date(nowRef.getFullYear(), nowRef.getMonth(), nowRef.getDate() - dowRef, 0, 0, 0, 0).getTime();
    const atMon = (min) => new Date(mondayMs + min * 60000).toISOString();
    const atPrevMon = (min) => new Date(mondayMs - 7 * D + min * 60000).toISOString();
    const dayKeyOf = (ms) => {
        const x = new Date(ms);
        return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    };

    const seed = {
        version: 2,
        sessions: [
            // 本周：两场，共 50 分钟
            { id: 'a1', taskId: null, task: '高数', plannedMin: 25, minutes: 25, startedAt: atMon(20), endedAt: atMon(45), day: dayKeyOf(mondayMs), distractions: 0, aborted: false },
            { id: 'a2', taskId: null, task: '电路', plannedMin: 25, minutes: 25, startedAt: atMon(60), endedAt: atMon(85), day: dayKeyOf(mondayMs), distractions: 0, aborted: false },
            // 上周同期：一场 20 分钟
            { id: 'b1', taskId: null, task: '英语', plannedMin: 20, minutes: 20, startedAt: atPrevMon(20), endedAt: atPrevMon(45), day: dayKeyOf(mondayMs - 7 * D), distractions: 0, aborted: false },
        ],
        tasks: [
            { id: 't1', title: '复习电路', parentId: null, estMin: 25, subject: 'science', status: 'todo', createdAt: iso(9e6), doneAt: null },
            { id: 't2', title: '写实验报告', parentId: null, estMin: 30, subject: 'science', status: 'todo', createdAt: iso(9e6), doneAt: null },
            { id: 't3', title: '背单词', parentId: null, estMin: 15, subject: 'liberal', status: 'todo', createdAt: iso(9e6), doneAt: null },
            { id: 't4', title: '第四件事', parentId: null, estMin: 20, subject: 'general', status: 'todo', createdAt: iso(9e6), doneAt: null },
        ],
        distractions: [], commitments: [], notes: [], reviews: [],
        todayPlan: { day: '', ids: [] },
        timetable: { slots: [], courses: [] },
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
    await new Promise((r) => setTimeout(r, 1300));

    // =====================================================================
    // 一、今日三件事
    // =====================================================================
    const plan1 = await js(`(function(){
        toggleTodayPlan('t1');
        toggleTodayPlan('t2');
        const rows = document.querySelectorAll('#today-plan-list .plan-row').length;
        const filled = document.querySelectorAll('#today-plan-list .plan-row:not(.empty)').length;
        return { ids: Store.planIds(), rows, filled };
    })()`);
    ok('点「今」把任务加进今日三件事',
        plan1.ids.length === 2 && plan1.filled === 2,
        `已加入 ${plan1.ids.length} 件，界面渲染 ${plan1.filled} 件`);
    ok('始终显示三个槽位（空的用虚线占位）',
        plan1.rows === 3,
        `槽位 ${plan1.rows} 个`);

    const planFull = await js(`(function(){
        toggleTodayPlan('t3');
        toggleTodayPlan('t4');       // 第四件应该被拦下
        const modalOpen = document.getElementById('global-modal').style.display !== 'none';
        const title = document.getElementById('modal-title').textContent;
        closeModal();
        return { count: Store.planIds().length, modalOpen, title };
    })()`);
    ok('第四件被拦住，并明确告知上限是三件',
        planFull.count === 3 && planFull.modalOpen && /三件/.test(planFull.title),
        `当前 ${planFull.count} 件，弹窗「${planFull.title}」`);

    const planToggle = await js(`(function(){
        toggleTodayPlan('t2');       // 再点一次 = 移出
        return Store.planIds();
    })()`);
    ok('再点一次「✓」可以移出',
        planToggle.length === 2 && planToggle.indexOf('t2') === -1,
        `剩余 ${planToggle.join(',')}`);

    const planCrossDay = await js(`(function(){
        // 把日期改成昨天，模拟过夜
        Store.data.todayPlan = { day: '1999-01-01', ids: ['t1', 't3'] };
        const after = Store.planIds();
        return after.length;
    })()`);
    ok('跨天后今日三件事自动清空（不用等到手动清理）',
        planCrossDay === 0,
        `改日期后返回 ${planCrossDay} 件`);

    const planOrphan = await js(`(function(){
        Store.data.todayPlan = { day: Store.todayKey(), ids: ['t1', 't3'] };
        Store.removeTask('t3');
        return { ids: Store.planIds(), tasks: Store.data.tasks.length };
    })()`);
    ok('任务被删后自动从三件事里消失，不留「已删除任务」',
        planOrphan.ids.indexOf('t3') === -1,
        `删除后剩余 ${planOrphan.ids.length} 件`);

    // =====================================================================
    // 二、本周复盘（重点是"同期"口径）
    // =====================================================================
    const week = await js(`(function(){
        const r = Store.weekReport();
        return { curMin: r.cur.minutes, prevMin: r.prev.minutes, delta: r.deltaPct, days: r.daysPassed };
    })()`);
    ok('本周只统计本周一到现在',
        week.curMin === 50,
        `本周 ${week.curMin} 分钟（种子里本周 25+25）`);
    ok('对比的是「上周同期」而不是上周整周',
        week.prevMin === 20,
        `上周同期 ${week.prevMin} 分钟（种子里 7 天前那一场）`);
    ok('能算出与上周同期的增减百分比',
        week.delta === 150,
        `50 对 20 → ${week.delta}%`);

    const weekUi = await js(`(function(){
        renderWeekReport();
        const box = document.getElementById('week-report');
        return {
            hasBig: /week-big/.test(box.innerHTML),
            text: box.innerText.replace(/\\s+/g, ' ').slice(0, 120),
            foot: /上周同期/.test(box.innerText),
        };
    })()`);
    ok('周报卡片渲染出数字、对比和口径说明',
        weekUi.hasBig && weekUi.foot,
        weekUi.text);

    const weekNoPrev = await js(`(function(){
        // 清掉上周的记录，只留本周
        Store.data.sessions = Store.data.sessions.filter(s => s.id !== 'b1');
        const r = Store.weekReport();
        return { delta: r.deltaPct };
    })()`);
    ok('上周没有数据时不硬造百分比',
        weekNoPrev.delta === null,
        `deltaPct=${weekNoPrev.delta}`);

    // =====================================================================
    // 三、课程表
    // =====================================================================
    const parsed = await js(`(function(){
        return parseTimetable([
            '课程名\\t星期\\t开始节\\t结束节\\t地点\\t教师\\t周次',
            '高等数学,1,1,2,教三201,张老师,1-16',
            '大学物理\\t3\\t3\\t4\\t教二105\\t李老师\\t1-16单',
            '线性代数,2,5-6,教三108,赵老师,1-8',
            '-- 这行是垃圾 --',
            '大学英语,周三,3,4,外语楼201,,1-16',
        ].join('\\n'));
    })()`);
    ok('逗号、制表符两种分隔都能解析',
        parsed.list.length === 4,
        `认出 ${parsed.list.length} 门`);
    ok('跳过表头和认不出的行',
        parsed.skipped.length === 1,
        `跳过 ${parsed.skipped.length} 行`);
    ok('支持「5-6」这种合并节次写法',
        parsed.list.some((c) => c.name === '线性代数' && c.from === 5 && c.to === 6),
        JSON.stringify(parsed.list.find((c) => c.name === '线性代数')));
    ok('星期支持「周三」这种中文写法',
        parsed.list.some((c) => c.name === '大学英语' && c.weekday === 3),
        JSON.stringify(parsed.list.find((c) => c.name === '大学英语')));

    const wkRange = await js(`(function(){
        return {
            inRange: Store.weekInRange('1-16', 3),
            outRange: Store.weekInRange('1-16', 20),
            odd3: Store.weekInRange('1-16单', 3),
            odd4: Store.weekInRange('1-16单', 4),
            even4: Store.weekInRange('1-16双', 4),
            gap9: Store.weekInRange('1-8,10-16', 9),
            gap10: Store.weekInRange('1-8,10-16', 10),
            empty: Store.weekInRange('', 5),
        };
    })()`);
    ok('周次区间、单周、双周、跳周都判断正确',
        wkRange.inRange && !wkRange.outRange && wkRange.odd3 && !wkRange.odd4
        && wkRange.even4 && !wkRange.gap9 && wkRange.gap10 && wkRange.empty,
        JSON.stringify(wkRange));

    const imported = await js(`(function(){
        const { list } = parseTimetable('高等数学,4,3,4,教三201,张老师,1-16');
        Store.replaceCourses(list);
        renderTimetable();
        const grid = document.getElementById('tt-grid');
        return {
            n: Store.ttCourses().length,
            courses: grid.querySelectorAll('.tt-course').length,
            heads: grid.querySelectorAll('.tt-th').length,
            listRows: document.querySelectorAll('#tt-list .log-row').length,
        };
    })()`);
    ok('导入后周视图渲染出课程格',
        imported.n === 1 && imported.courses === 1,
        `1 门课 → ${imported.courses} 个课程格`);
    ok('周视图固定七列',
        imported.heads === 7,
        `${imported.heads} 个表头`);
    ok('下方课程清单同步',
        imported.listRows === 1,
        `${imported.listRows} 行`);

    const courseNow = await js(`(function(){
        // 2026-11-19 是周四；这门课周四 3-4 节（10:00-11:40）
        const hit = Store.courseAt(new Date('2026-11-19T10:30:00'));
        const miss = Store.courseAt(new Date('2026-11-19T12:30:00'));
        return { hit: hit ? hit.name : null, miss: miss ? miss.name : null };
    })()`);
    ok('能判断「此刻正在上什么课」',
        courseNow.hit === '高等数学' && courseNow.miss === null,
        `10:30 → ${courseNow.hit}，12:30 → ${courseNow.miss}`);

    const weekFilter = await js(`(function(){
        Store.setTermStart(${JSON.stringify(dayKeyOf(mondayMs))});   // 本学期第一周 = 本周一
        const wk = Store.currentWeekNo();
        Store.replaceCourses([
            { name: '只在第1周', weekday: 4, from: 1, to: 2, weeks: '1' },
            { name: '每周都有', weekday: 4, from: 5, to: 6, weeks: '1-16' },
        ]);
        renderTimetable();
        const shown = [...document.querySelectorAll('#tt-grid .tt-course b')].map(b => b.textContent);
        return { wk, shown };
    })()`);
    ok('设了学期开始日期后按周次过滤课程',
        weekFilter.wk === 1 && weekFilter.shown.length === 2,
        `第 ${weekFilter.wk} 周，显示 ${JSON.stringify(weekFilter.shown)}`);

    const weekFilter2 = await js(`(function(){
        Store.setTermStart(${JSON.stringify(dayKeyOf(mondayMs - 28 * D))});   // 四周前 = 第 5 周
        const wk = Store.currentWeekNo();
        renderTimetable();
        const shown = [...document.querySelectorAll('#tt-grid .tt-course b')].map(b => b.textContent);
        return { wk, shown };
    })()`);
    ok('非该周的课被过滤掉（第 5 周看不到「只在第1周」）',
        weekFilter2.wk === 5 && weekFilter2.shown.length === 1 && weekFilter2.shown[0] === '每周都有',
        `第 ${weekFilter2.wk} 周，显示 ${JSON.stringify(weekFilter2.shown)}`);

    const cleared = await js(`(function(){
        Store.replaceCourses([]);
        renderTimetable();
        return {
            n: Store.ttCourses().length,
            empty: /还没有课/.test(document.getElementById('tt-grid').innerText),
        };
    })()`);
    ok('清空课表后回到空状态',
        cleared.n === 0 && cleared.empty,
        `剩 ${cleared.n} 门，空态文案 ${cleared.empty}`);

    // ---- 一键打开教务系统 ----
    // 页面只递 key、URL 留在主进程。白名单本身先测掉：
    // 只要有一个不该通的值能通，这个口子就能被拿来开任意网页
    ok('白名单只认识 edu，给的是教务首页',
        outlinks.resolve('edu') === 'https://zhlj.whu.edu.cn/pc/index');
    ok('白名单拒绝任意网址', outlinks.resolve('https://evil.example/') === null);
    ok('白名单拒绝原型链上的名字（不然传 constructor 能拿到一个函数当网址）',
        outlinks.resolve('constructor') === null && outlinks.resolve('__proto__') === null);
    ok('白名单拒绝空值与怪类型',
        outlinks.resolve(null) === null && outlinks.resolve(undefined) === null && outlinks.resolve({}) === null);

    const eduUi = await js(`(function(){
        const b = [].slice.call(document.querySelectorAll('button')).find((x) => /打开教务系统/.test(x.textContent || ''));
        return {
            has: !!b,
            fn: typeof window.openEdu,
            hasApi: !!(window.host && typeof window.host.openUrl === 'function'),
        };
    })()`);
    ok('课表页有「打开教务系统」按钮，链到主进程',
        eduUi.has && eduUi.fn === 'function' && eduUi.hasApi, JSON.stringify(eduUi));

    // 点一下。这个测试进程没起 main.js，主进程那头没人接，必然失败——
    // 正好用来验证失败时给的是「能执行的下一步」，不是弹窗、也不是没反应
    await js(`(function(){
        const b = [].slice.call(document.querySelectorAll('button')).find((x) => /打开教务系统/.test(x.textContent || ''));
        if (b) b.click();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    const eduTip = await js(`(document.getElementById('tt-fetch-tip') || {}).textContent || ''`);
    ok('打不开时只说人话并给出替代办法',
        /zhlj\.whu\.edu\.cn/.test(eduTip), eduTip);

    // =====================================================================
    // 四、中断原因
    // =====================================================================
    const abort = await js(`(function(){
        reallyStart(1, '测试中断', null);
        const sid = focusState.sessionId;
        finishPomodoro(true);
        const btns = [...document.querySelectorAll('#modal-body button')];
        const labels = btns.map(b => b.textContent);
        const want = btns.find(b => b.textContent.indexOf('不想做') === 0);
        if (want) want.click();
        const s = Store.data.sessions.find(x => x.id === sid);
        return { labels, reason: s ? s.reason : null, closed: document.getElementById('global-modal').style.display === 'none' };
    })()`);
    ok('中断时给出四个可选原因',
        abort.labels.length === 4,
        JSON.stringify(abort.labels));
    ok('选了原因之后写进这条记录',
        abort.reason === '不想做' && abort.closed,
        `记录里 reason=${abort.reason}`);

    // =====================================================================
    // 五、长休息与久坐提醒
    // =====================================================================
    const restLong = await js(`(function(){
        // 今天已有 3 场完成的专注，再来一场就是第 4 个
        const t = Store.todayKey();
        const mk = (i, min) => ({
            id: 'done' + i, taskId: null, task: 'x', plannedMin: min, minutes: min,
            startedAt: new Date(Date.now() - (i + 1) * 7200e3).toISOString(),
            endedAt: new Date().toISOString(), day: t, distractions: 0, aborted: false,
        });
        Store.data.sessions = [mk(0, 25), mk(1, 25), mk(2, 25)];
        Store.save();

        reallyStart(1, '第四个', null);
        finishPomodoro(false);
        const btns = [...document.querySelectorAll('#modal-body button')];
        const rest = btns.find(b => /休息/.test(b.textContent));
        // 2026-12-01：按钮行改成 .modal-actions 之后，<p> 不再是 modal-body 的
        // 最后一个子节点（它后面还有那个 div）。断言要的是"有一句提示"，
        // 不是"它是最后一个节点"——按内容找，不按位置找。
        // 注意不要在这里用 \d：这段代码是塞进模板字符串里的，\d 会被当成
        // 普通 d，正则就永远匹配不上
        const tag = [...document.querySelectorAll('#modal-body p')]
            .find(p => p.textContent.indexOf('今天第') >= 0);
        return {
            doneToday: Store.sessionsOfDay(t).filter(x => !x.aborted).length,
            label: rest ? rest.textContent : null,
            tag: tag ? tag.textContent : '',
        };
    })()`);
    ok('完成第 4 个专注时，休息换成长休息 15 分钟',
        restLong.doneToday === 4 && restLong.label === '休息 15 分钟',
        `今天第 ${restLong.doneToday} 个，按钮「${restLong.label}」`);
    ok('长休息时说明这是第几个',
        /第 4 个/.test(restLong.tag),
        `提示语「${restLong.tag}」`);

    const restShort = await js(`(function(){
        // 第 5 个：不是 4 的倍数，回到短休息
        reallyStart(1, '第五个', null);
        finishPomodoro(false);
        const btns = [...document.querySelectorAll('#modal-body button')];
        const rest = btns.find(b => /休息/.test(b.textContent));
        return { label: rest ? rest.textContent : null };
    })()`);
    ok('第 5 个回到短休息 5 分钟',
        restShort.label === '休息 5 分钟',
        `按钮「${restShort.label}」`);

    const restCfg = await js(`(function(){
        Store.settings.longBreakEvery = 2;
        Store.settings.longBreakMin = 20;
        // 清掉今天记录，只留 1 个，再来一个凑成 2 的倍数
        const t = Store.todayKey();
        Store.data.sessions = [{
            id: 'z1', taskId: null, task: 'x', plannedMin: 25, minutes: 25,
            startedAt: new Date(Date.now() - 7200e3).toISOString(),
            endedAt: new Date().toISOString(), day: t, distractions: 0, aborted: false,
        }];
        Store.save();
        reallyStart(1, '自定义', null);
        finishPomodoro(false);
        const btns = [...document.querySelectorAll('#modal-body button')];
        const rest = btns.find(b => /休息/.test(b.textContent));
        return { label: rest ? rest.textContent : null };
    })()`);
    ok('长休息的间隔和时长都跟着设置走',
        restCfg.label === '休息 20 分钟',
        `改成「每 2 个 / 20 分钟」后按钮「${restCfg.label}」`);

    // ---- 托盘（渲染层这一半） ----
    // 托盘菜单在主进程，这里验证「点了之后页面做什么」：用 webContents.send
    // 模拟托盘点击，走的正是 preload 里那条 IPC，和真点菜单同一条路
    await js(`(function(){ closeModal(); return 1; })()`);
    win.webContents.send('tray:toggle');
    await new Promise((r) => setTimeout(r, 700));
    const trayOpen = await js(`(function(){
        const m = document.getElementById('global-modal');
        return {
            open: !!(m && m.style.display === 'flex'),
            title: (document.getElementById('modal-title') || {}).innerText || '',
        };
    })()`);
    ok('托盘点「开始入定」→ 打开确认框（不是背着用户直接开始）',
        trayOpen.open && /入定前确认/.test(trayOpen.title), JSON.stringify(trayOpen));

    const trayEnd = await js(`(function(){
        closeModal();
        window.__trayEndBefore = typeof isFocusing !== 'undefined' ? isFocusing : null;
        return 1;
    })()`);
    win.webContents.send('tray:end');
    await new Promise((r) => setTimeout(r, 500));
    const trayAfter = await js(`(function(){
        const m = document.getElementById('global-modal');
        return {
            focusing: typeof isFocusing !== 'undefined' ? isFocusing : null,
            modal: !!(m && m.style.display === 'flex'),
        };
    })()`);
    ok('没在入定时，托盘「结束本场」不会乱弹窗',
        trayAfter.focusing === false, JSON.stringify(trayAfter));

    // ---- 分心提示音 ----
    const snd = await js(`(function(){
        const has = !!(window.Sound && typeof Sound.alert === 'function');
        let threw = '';
        try { if (has) Sound.alert(); } catch (e) { threw = e.message; }
        const hasCtx = !!(window.Sound && Sound.ctx);
        return { has, threw, hasCtx };
    })()`);
    ok('有独立的提示音（不依赖语音包）', snd.has && !snd.threw, JSON.stringify(snd));

    // ---- 网页采集开关 ----
    const wf = await js(`(function(){
        const api = window.webSentinel;
        return {
            hasFocus: !!(api && typeof api.setFocus === 'function'),
            hasPresence: !!(api && typeof api.onPresence === 'function'),
            sync: typeof syncWebWatch === 'function',
        };
    })()`);
    ok('页面能把「在不在入定」告诉主进程',
        wf.hasFocus && wf.hasPresence && wf.sync, JSON.stringify(wf));

    // ---- 提示音音量在设置页（开关已并进滑块，0 = 关）----
    const soundUi = await js(`(function(){
        const el = document.getElementById('set-alert-vol');
        const old = document.getElementById('set-notify-sound');
        return { has: !!el, value: el ? Number(el.value) : null, old: !!old };
    })()`);
    ok('设置页有提示音音量，默认 70', soundUi.has && soundUi.value === 70, JSON.stringify(soundUi));
    ok('旧的提示音开关已经下线', soundUi.old === false);

    const sit = await js(`(function(){
        const before = sitStart;
        showSitTip(70);
        const bar = document.getElementById('sit-bar');
        const hasReset = typeof resetSitTimer === 'function';
        const text = bar ? bar.innerText : '';
        if (bar) bar.remove();
        return {
            shown: !!bar, text, hasReset,
            defaultWarn: Store.settings.sedentaryWarn,
            defaultMin: Store.settings.sedentaryMin,
            hasTimer: !!sitTimer,
        };
    })()`);
    ok('久坐提醒默认开启，并已挂上计时器',
        sit.defaultWarn === true && sit.defaultMin === 60 && sit.hasTimer,
        `开关=${sit.defaultWarn} 间隔=${sit.defaultMin} 分钟 定时器=${sit.hasTimer}`);
    ok('坐满时弹出可关闭的底部提示',
        sit.shown && /坐了 70 分钟/.test(sit.text),
        sit.text.replace(/\s+/g, ' ').slice(0, 60));

    // ---- 长文速读的文件入口（第 16 轮加的） ----
    // 这几条盯的是"找得到、看得出"：面板默认收起，所以标题本身必须写明能传文件；
    // 挂上文件后要收起拖拽说明，否则两行字挤在一个窄面板里全是废话
    const dg = await js(`(function(){
        const panel = document.getElementById('digest-panel');
        const drop = document.getElementById('digest-drop');
        const btn = document.getElementById('digest-pick-btn');
        const sum = panel ? panel.querySelector('summary') : null;
        const text = drop ? drop.querySelector('.digest-drop-text') : null;
        const r = {
            hasPanel: !!panel,
            openByDefault: !!(panel && panel.open),
            summary: sum ? sum.textContent.replace(/\s+/g, ' ').trim() : '',
            borderStyle: drop ? getComputedStyle(drop).borderTopStyle : '',
            pickType: typeof window.pickDigestFile,
            stateType: typeof window.digestSetFileState,
            btnIdle: btn ? btn.textContent.trim() : '',
        };
        if (panel) panel.open = true;
        if (window.digestSetFileState) window.digestSetFileState(true);
        r.textHidden = text ? getComputedStyle(text).display === 'none' : false;
        r.btnWithFile = btn ? btn.textContent.trim() : '';
        r.tipInline = drop ? getComputedStyle(document.getElementById('digest-file-tip')).flexBasis : '';
        if (window.digestSetFileState) window.digestSetFileState(false);
        r.btnBack = btn ? btn.textContent.trim() : '';
        // 三个动作的按钮必须自解释：文案说不清的，靠 title 补一句「点完能得到什么」
        r.acts = [...document.querySelectorAll('button')]
            .filter((b) => /aiDigest/.test(b.getAttribute('onclick') || ''))
            .map((b) => ({
                text: b.textContent.trim(),
                title: (b.getAttribute('title') || '').trim(),
            }));
        if (panel) panel.open = false;
        return r;
    })()`);
    ok('速读面板默认收起，标题里写明能传 PDF / Word / 图片',
        dg.hasPanel && !dg.openByDefault && /PDF/.test(dg.summary) && /图片/.test(dg.summary),
        dg.summary.slice(0, 40));
    ok('文件入口是虚线框，看得出可以往里拖', dg.borderStyle === 'dashed', dg.borderStyle);
    ok('入口挂了 pickDigestFile / digestSetFileState', dg.pickType === 'function' && dg.stateType === 'function');
    ok('挂上文件后收起拖拽说明、按钮变「换一个」',
        dg.textHidden && dg.btnWithFile === '换一个', `隐藏=${dg.textHidden} 按钮=${dg.btnWithFile}`);
    ok('去掉文件后按钮变回「选文件」', dg.btnBack === '选文件', dg.btnBack);
    ok('有文件时文件信息与按钮并排（不再单占一行）', dg.tipInline === 'auto', dg.tipInline);
    ok('三个动作的按钮名都是「动词 + 对象」，不是「压成」「讲人话」这种半截话',
        dg.acts.length === 3 && dg.acts.every((a) => a.text.length >= 4),
        dg.acts.map((a) => a.text).join(' / '));
    ok('每个动作都写了点完能得到什么（title）',
        dg.acts.length === 3 && dg.acts.every((a) => a.title.length >= 6),
        dg.acts.map((a) => a.text + '：' + (a.title || '（没有）')).join('｜'));

    // ---- 成就（第 18 轮：从 6 个扩到 12 个，补齐条件和进度；
    //      第 20 轮：卡内 details 改成弹窗，页面高度不再被撑开） ----
    const bd = await js(`(function(){
        const cat = Store.badgeCatalog();
        const book = document.querySelector('.badge-book-entry');
        const list = document.getElementById('badge-list');
        const rows = document.querySelectorAll('#badge-book-list .badge-row');
        const txt = list ? list.textContent : '';
        const counter = document.getElementById('badge-count');
        return {
            count: cat.length,
            allDesc: cat.every((b) => b.desc && b.desc.length >= 4),
            allWant: cat.every((b) => typeof b.want === 'number' && b.want > 0),
            allHave: cat.every((b) => typeof b.have === 'number' && b.have >= 0),
            ids: cat.map((b) => b.id),
            hasBook: !!book,
            rows: rows.length,
            questionMarks: (txt.match(/\\?\\?\\?/g) || []).length,
            counter: counter ? counter.textContent.trim() : '',
            owned: (Store.data.badges || []).length,
            savedEarly: (Store.data.badges || []).indexOf('early') >= 0,
            // details 还在就等于没改干净：它一展开就会把右卡拉高
            oldDetails: !!document.querySelector('details.badge-book'),
        };
    })()`);
    ok('成就至少 12 个', bd.count >= 12, `实际 ${bd.count} 个`);
    ok('每个成就都写了解锁条件', bd.allDesc, '');
    ok('每个成就的目标值都是正数', bd.allWant, '');
    ok('进度值都算得出来（不是 undefined）', bd.allHave, '');
    ok('成就 id 不重复', new Set(bd.ids).size === bd.ids.length, bd.ids.join(','));
    ok('有「全部成就」入口', bd.hasBook);
    ok('卡内不再用 details 展开（展开会撑高同一行的卡片）', bd.oldDetails === false);
    ok('12 条都渲染出来了', bd.rows === bd.count, `${bd.rows} 行 / ${bd.count} 个`);
    ok('未解锁不再显示 ???', bd.questionMarks === 0, `还剩 ${bd.questionMarks} 个问号`);
    ok('「已解锁 X / 12」写得出来', /^\d+ \/ \d+$/.test(bd.counter), bd.counter);
    ok('老的「晨钟」id 还是 early（换 id 会把已有徽章抹掉）', bd.ids.indexOf('early') >= 0, bd.ids.join(','));

    // 点开入口：应该在弹窗里看到全部条目，且右边那张语录卡一点没变
    const bk = await js(`(async function(){
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        switchTab('tab-module5');
        await wait(120);
        const card = document.getElementById('quote-box').closest('.card');
        const h0 = Math.round(card.getBoundingClientRect().height);
        const before = document.getElementById('quote-box').textContent.trim();
        document.querySelector('.badge-book-entry').click();
        await wait(120);
        const m = document.getElementById('global-modal');
        const open = getComputedStyle(m).display !== 'none';
        const h1 = Math.round(card.getBoundingClientRect().height);
        const rows = document.querySelectorAll('#modal-body .badge-row').length;
        const title = document.getElementById('modal-title').textContent.trim();
        const after = document.getElementById('quote-box').textContent.trim();
        closeModal();
        return { open, rows, title, h0, h1, before, after };
    })()`);
    ok('点「全部成就」真的打开弹窗', bk.open === true, JSON.stringify(bk));
    ok('弹窗里条数等于成就总数', bk.rows === bd.count, `${bk.rows} 行 / ${bd.count} 个`);
    ok('弹窗标题写着已解锁几个', new RegExp('^全部成就 · \\d+ / ' + bd.count + '$').test(bk.title), bk.title);
    ok('打开成就后「今日一句」卡片没被拉高', bk.h1 <= bk.h0 + 8, `${bk.h0}px → ${bk.h1}px`);
    ok('打开成就前后那句话都还在', !!bk.after && bk.after === bk.before, JSON.stringify([bk.before, bk.after]));

    // ---- 成长页「今日一句」下面那块本周数据（第 19 轮加的） ----
    // 只造「今天」的数据：本周一可能是今天也可能是六天前，造别的日子会
    // 随运行当天是星期几而变，那种断言过两个月自己就红了
    const wq = await js(`(function(){
        const backup = JSON.stringify(Store.data.sessions);
        const now = new Date();
        const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
            + '-' + String(d.getDate()).padStart(2, '0');
        const today = ymd(now);
        // 小时取当前小时，保证 startedAt 落在「本周一到此刻」之间
        const mk = (minutes) => ({
            id: 'wq-' + minutes, day: today,
            startedAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(),
                Math.max(0, now.getHours() - 1), 0, 0).toISOString(),
            endedAt: now.toISOString(),
            task: '断言用', plannedMin: minutes, minutes, distractions: 0, aborted: false,
        });
        const run = (list) => { Store.data.sessions = list; return Store.weekLine(); };

        const empty = run([]);
        const d25 = run([mk(25)]);
        const d90 = run([mk(90)]);
        const d60 = run([mk(60)]);
        Store.data.sessions = JSON.parse(backup);
        return { empty, d25, d90, d60, hasFn: typeof Store.weekLine === 'function' };
    })()`);

    ok('Store.weekLine 存在', wq.hasFn);
    ok('本周零记录时写「—」不写 0（0 会让人觉得成绩是零，实际只是没开始）',
        wq.empty.days === '—' && wq.empty.dur === '—', `${wq.empty.days} / ${wq.empty.dur}`);
    ok('空态给一句能开始的话',
        /25 分钟/.test(wq.empty.sub || ''), wq.empty.sub);
    ok('今天坐了 25 分钟：1 天 / 25 分钟',
        wq.d25.days === 1 && wq.d25.dur === '25 分钟', `${wq.d25.days} / ${wq.d25.dur}`);
    ok('90 分钟写成「1 小时 30 分」，不是 90 分钟',
        wq.d90.dur === '1 小时 30 分', wq.d90.dur);
    ok('整小时不带多余的 0 分',
        wq.d60.dur === '1 小时', wq.d60.dur);
    ok('上周同期没数据时不写百分比（否则会出现「增长 300%」这种噪音）',
        !/%/.test(wq.d25.sub || ''), wq.d25.sub);

    // ---- 网页哨兵的安装说明（第 19 轮改的） ----
    const ext = await js(`(function(){
        // 用 textContent 不用 innerText：安装说明默认是收起的，
        // innerText 只返回可见文字，收起的 <details> 里一个字都拿不到
        const body = document.body.textContent;
        const card = [...document.querySelectorAll('.card')]
            .find((c) => c.textContent.indexOf('网页哨兵') >= 0);
        const cardText = card ? card.textContent : '';
        const steps = card ? card.querySelectorAll('.ext-steps div') : [];
        const btns = card ? [...card.querySelectorAll('.ext-actions button')] : [];
        const detail = card ? card.querySelector('details.more-info') : null;
        return {
            hasCard: !!card,
            // 这句是错的：桌面端本来就在读窗口标题认站，不装扩展也认得出 B站/知乎
            wrongClaim: body.indexOf('才能知道你在看哪个网站') >= 0,
            saysOptional: cardText.indexOf('不装也能用') >= 0,
            title: card ? card.querySelector('h3').textContent.replace(/\\s+/g, ' ').trim() : '',
            steps: steps.length,
            stepText: [...steps].map((d) => d.textContent.replace(/\\s+/g, ' ').trim()).join(' | '),
            hasChromeUrl: cardText.indexOf('chrome://extensions') >= 0,
            hasEdgeUrl: cardText.indexOf('edge://extensions') >= 0,
            btns: btns.map((b) => b.textContent.trim()),
            closedByDefault: detail ? !detail.open : false,
            bridge: typeof (window.host && window.host.extPath),
        };
    })()`);

    ok('网页哨兵卡还在', ext.hasCard);
    ok('标题写明是可选的（「装了更准」而不是「必须装」）',
        /可选/.test(ext.title), ext.title);
    ok('不再写「装了扩展才能知道你在看哪个网站」（这句是错的）',
        !ext.wrongClaim);
    ok('说清了不装也能用，并列出补的是哪两个缺口',
        ext.saysOptional, '');
    ok('安装说明是四步，且给了两个浏览器的地址',
        ext.steps === 4 && ext.hasChromeUrl && ext.hasEdgeUrl,
        `${ext.steps} 步`);
    ok('步骤里写明了开发者模式这一步',
        /开发者模式/.test(ext.stepText), '');
    ok('有「打开扩展文件夹」「复制路径」两个按钮',
        ext.btns.length === 2 && /文件夹/.test(ext.btns[0]) && /路径/.test(ext.btns[1]),
        ext.btns.join(' / '));
    ok('安装说明默认收起（不占首屏）', ext.closedByDefault);
    ok('preload 暴露了 host.extPath', ext.bridge === 'function', String(ext.bridge));


    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => {
        console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name);
        if (r.extra) console.log('      ' + r.extra);
    });
    console.log(`\n${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
