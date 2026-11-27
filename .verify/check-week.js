// 课表周次验证：13 节画满 + 逐周翻看 + 分段单双周。
// 每条断言对应一个用户真会遇到的困惑，不是函数有没有定义。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-week.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-week-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1040, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1000));
    const js = (code) => win.webContents.executeJavaScript(code);

    // ---- 1. 周次语法的纯逻辑 ----
    const wm = await js(`(function () {
        const W = (spec, wk) => Store.weekInRange(spec, wk);
        return {
            plain: W('1-16', 5),
            oddIn: W('1-16单', 5),
            oddOut: W('1-16单', 6),
            evenIn: W('1-16双', 6),
            evenOut: W('1-16双', 5),
            // 分段：前八周每周都上，第 4 周必须算上（原来会被全局「单」误杀）
            segOdd4: W('1-8,10-16单', 4),
            segOdd2: W('1-8,10-16单', 2),
            segOdd11: W('1-8,10-16单', 11),
            segOdd12: W('1-8,10-16单', 12),
            gap9: W('1-8,10-16', 9),
            gap10: W('1-8,10-16', 10),
            singles5: W('3,5,7', 5),
            singles6: W('3,5,7', 6),
            cnOdd: W('1-16周单', 5),
            cnOddOut: W('1-16周单', 6),
            cnParen: W('1-16周（双）', 4),
            cnWeek: W('第3周', 3),
            tilde: W('1~8', 5),
            zhi: W('1至8', 5),
            dash: W('1－8', 5),
            empty: W('', 9),
            every: W('每周', 9),
            nulWk: W('1-16', null),
            nulSpec: W(null, 3),
        };
    })()`);

    ok('1-16 覆盖第 5 周', wm.plain === true);
    ok('1-16单 第 5 周在、第 6 周不在', wm.oddIn === true && wm.oddOut === false,
        `5周=${wm.oddIn} 6周=${wm.oddOut}`);
    ok('1-16双 第 6 周在、第 5 周不在', wm.evenIn === true && wm.evenOut === false,
        `6周=${wm.evenIn} 5周=${wm.evenOut}`);
    ok('1-8,10-16单：第 4 周仍要上（原来被全局「单」误杀）',
        wm.segOdd4 === true && wm.segOdd2 === true,
        `4周=${wm.segOdd4} 2周=${wm.segOdd2}`);
    ok('1-8,10-16单：第 11 周在、第 12 周不在',
        wm.segOdd11 === true && wm.segOdd12 === false,
        `11周=${wm.segOdd11} 12周=${wm.segOdd12}`);
    ok('1-8,10-16：第 9 周是空的、第 10 周有课',
        wm.gap9 === false && wm.gap10 === true, `9周=${wm.gap9} 10周=${wm.gap10}`);
    ok('3,5,7 只认这几周', wm.singles5 === true && wm.singles6 === false);
    ok('中文写法：1-16周单 命中第 5 周、不命中第 6 周；1-16周（双）命中第 4 周',
        wm.cnOdd === true && wm.cnOddOut === false && wm.cnParen === true,
        `5周=${wm.cnOdd} 6周=${wm.cnOddOut} 双4周=${wm.cnParen}`);
    ok('第3周 / 波浪号 / 至 / 全角横线 都认',
        wm.cnWeek && wm.tilde && wm.zhi && wm.dash,
        `${wm.cnWeek} ${wm.tilde} ${wm.zhi} ${wm.dash}`);
    ok('留空或「每周」= 每周都有', wm.empty === true && wm.every === true);
    ok('没设学期起点时不按周过滤', wm.nulWk === true && wm.nulSpec === true);

    // ---- 2. 网格画满 13 节 ----
    const gridInfo = await js(`(function () {
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);

        // 把学期起点设成「本周一」，当前就是第 1 周，翻周才好算
        const d = new Date();
        const wd = (d.getDay() + 6) % 7;
        const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - wd);
        const p = (n) => String(n).padStart(2, '0');
        const iso = mon.getFullYear() + '-' + p(mon.getMonth() + 1) + '-' + p(mon.getDate());
        Store.setTermStart(iso);

        Store.replaceCourses([
            { name: '高等数学', weekday: 1, from: 1, to: 2, place: '教三201', weeks: '1-16' },
            { name: '大学物理', weekday: 3, from: 3, to: 4, place: '教二105', weeks: '1-16单' },
            { name: '分段课', weekday: 2, from: 5, to: 6, place: '教一302', weeks: '1-8,10-16单' },
        ]);
        ttViewWeek = null;
        renderTimetable();

        const g = document.getElementById('tt-grid');
        const times = [...g.querySelectorAll('.tt-time')];
        return {
            rows: times.length,
            first: times[0] ? times[0].innerText.replace(/\\s+/g, ' ') : '',
            last: times.length ? times[times.length - 1].innerText.replace(/\\s+/g, ' ') : '',
            heights: times.map((t) => Math.round(t.getBoundingClientRect().height)),
            templateRows: g.style.gridTemplateRows,
            courses: [...g.querySelectorAll('.tt-course b')].map((b) => b.textContent),
            label: (document.getElementById('tt-week-label') || {}).textContent,
            title: (document.getElementById('tt-title') || {}).textContent,
        };
    })()`);

    ok('最晚的课在第 4 节，网格仍画满 13 节',
        gridInfo.rows === 13, `行数=${gridInfo.rows}`);
    ok('第一行是第 1 节 08:00', /^1\s*08:00/.test(gridInfo.first), gridInfo.first);
    ok('最后一行是第 13 节 20:10', /^13\s*20:10/.test(gridInfo.last), gridInfo.last);
    ok('13 行高度一致（没有被挤扁的行）',
        new Set(gridInfo.heights).size === 1, gridInfo.heights.join(','));
    ok('行模板是 13 行 × 54px',
        /36px repeat\(13, 54px\)/.test(gridInfo.templateRows), gridInfo.templateRows);
    ok('当前周显示三门课', gridInfo.courses.length === 3, gridInfo.courses.join('/'));
    ok('标题写「本周课表」、标签写第 1 周',
        gridInfo.title === '本周课表' && /第 1 周/.test(gridInfo.label),
        `${gridInfo.title} / ${gridInfo.label}`);

    // ---- 3. 翻到第 2 周：单周课消失、分段课还在 ----
    const wk2 = await js(`(function () {
        ttShiftWeek(1);
        const g = document.getElementById('tt-grid');
        const names = [...g.querySelectorAll('.tt-course b')].map((b) => b.textContent);
        const back = document.getElementById('tt-week-back');
        const cur = document.getElementById('tt-current');
        const rows = [...document.getElementById('tt-list').querySelectorAll('.log-row')]
            .map((r) => r.innerText.replace(/\\s+/g, ' '));
        return {
            names,
            title: document.getElementById('tt-title').textContent,
            label: document.getElementById('tt-week-label').textContent,
            backShown: back ? getComputedStyle(back).display !== 'none' : false,
            curHidden: cur ? getComputedStyle(cur).display === 'none' : false,
            rows,
            view: ttViewWeek,
            rowsCount: g.querySelectorAll('.tt-time').length,
        };
    })()`);

    ok('翻到第 2 周，标题改成「第 2 教学周课表」',
        /第 2 教学周/.test(wk2.title), wk2.title);
    ok('翻到第 2 周，标签写第 2 周', /第 2 周/.test(wk2.label), wk2.label);
    ok('第 2 周：单周课「大学物理」不显示',
        wk2.names.indexOf('大学物理') < 0, wk2.names.join('/'));
    ok('第 2 周：「分段课」（1-8 每周）仍然显示',
        wk2.names.indexOf('分段课') >= 0, wk2.names.join('/'));
    ok('第 2 周：高等数学仍在', wk2.names.indexOf('高等数学') >= 0, wk2.names.join('/'));
    ok('翻走之后不再显示「正在上什么」', wk2.curHidden === true);
    ok('翻走之后出现「回到本周」按钮', wk2.backShown === true);
    ok('翻周后网格仍是 13 行', wk2.rowsCount === 13, String(wk2.rowsCount));
    ok('全部课程列表里标出「这周不上」',
        wk2.rows.some((t) => /大学物理/.test(t) && /这周不上/.test(t)),
        wk2.rows.join(' | ').slice(0, 120));

    // ---- 4. 回到本周 ----
    const back2 = await js(`(function () {
        ttBackToNow();
        return {
            view: ttViewWeek,
            title: document.getElementById('tt-title').textContent,
            backShown: getComputedStyle(document.getElementById('tt-week-back')).display !== 'none',
            curShown: getComputedStyle(document.getElementById('tt-current')).display !== 'none',
            courses: [...document.querySelectorAll('#tt-grid .tt-course b')].map((b) => b.textContent),
        };
    })()`);

    ok('回到本周：状态清空', back2.view === null, String(back2.view));
    ok('回到本周：标题复原', back2.title === '本周课表', back2.title);
    ok('回到本周：按钮收起、现在上什么恢复',
        back2.backShown === false && back2.curShown === true,
        `按钮=${back2.backShown} 现在=${back2.curShown}`);
    ok('回到本周：单周课回来了', back2.courses.indexOf('大学物理') >= 0, back2.courses.join('/'));

    // ---- 5. 翻到第 9 周：分段课中断的那一周 ----
    const wk9 = await js(`(function () {
        ttViewWeek = 9;
        renderTimetable();
        return {
            names: [...document.querySelectorAll('#tt-grid .tt-course b')].map((b) => b.textContent),
        };
    })()`);
    ok('第 9 周：1-8,10-16 的课不上（断档）', wk9.names.indexOf('分段课') < 0, wk9.names.join('/'));

    // ---- 6. 没设学期起点时，翻周不能翻成第 -3 周 ----
    const noTerm = await js(`(function () {
        Store.setTermStart('');
        ttViewWeek = null;
        renderTimetable();
        const before = ttViewWeek;
        ttShiftWeek(1);
        return {
            before,
            after: ttViewWeek,
            title: document.getElementById('tt-title').textContent,
            hint: document.getElementById('tt-week-hint').textContent,
            rows: document.querySelectorAll('#tt-grid .tt-time').length,
        };
    })()`);

    ok('没设学期起点时，点翻周不会跳到第 -1 周',
        noTerm.after === null, `翻周前=${noTerm.before} 翻周后=${noTerm.after}`);
    ok('没设学期起点时给出「先填学期第一周的周一」的提示',
        /学期第一周的周一/.test(noTerm.hint), noTerm.hint);
    ok('没设学期起点时课表照常显示（13 行）', noTerm.rows === 13, String(noTerm.rows));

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
