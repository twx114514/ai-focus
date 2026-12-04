// 自我管理页「最近两周」柱图（2026-12-04）
//
// 用户说「改完后自我管理有点空」——复习卡搬走之后，右列只剩一句语录
// 和两个数字。等级讲总共、连续讲没断过，都不回答「这两周我到底有没有在动」。
//
// 这里验的是这张小图没画错：
//   十四根柱子、今天那根是强调色、有记录的天有标记、
//   高的那根对应分钟多的那天、汇总那行数字对得上
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-bars.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

const keyOf = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() - offset);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-bars-' + Date.now());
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

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));

    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        return 1;
    })()`);

    // ---------- A. 空数据 ----------
    const empty = await js(`(function(){
        Store.data.sessions.length = 0;
        renderMiniBars();
        return {
            bars: document.querySelectorAll('#mini-bars .mini-bar').length,
            sum: document.getElementById('mini-bars-sum').textContent,
            data: document.querySelectorAll('#mini-bars .mini-bar.has-data').length,
        };
    })()`);
    ok('没有记录时也画满 14 根（空着不等于没这一天）', empty.bars === 14, String(empty.bars));
    ok('没有记录时汇总说「还没有记录」', /还没有记录/.test(empty.sum || ''), empty.sum);
    ok('没有记录时没有任何一根被标成有数据', empty.data === 0, String(empty.data));

    // ---------- B. 有数据：位置、高度、汇总 ----------
    const filled = await js(`(function(){
        Store.data.sessions.length = 0;
        const mk = (day, minutes) => Store.data.sessions.push({
            id: 's' + Math.random(), taskId: null, task: 'x', plannedMin: minutes,
            startedAt: day + 'T09:00:00.000Z', endedAt: day + 'T10:00:00.000Z',
            day: day, minutes: minutes, distractions: 0, aborted: false,
        });
        // 今天 90、昨天 45、三天前 15，其余没有
        mk('${keyOf(0)}', 90);
        mk('${keyOf(1)}', 45);
        mk('${keyOf(3)}', 15);
        // 同一天两场要合并
        mk('${keyOf(3)}', 15);
        renderMiniBars();

        const bars = [...document.querySelectorAll('#mini-bars .mini-bar')];
        const heights = bars.map((b) => parseInt(b.querySelector('i').style.height, 10) || 0);
        return {
            n: bars.length,
            todayIsLast: bars[bars.length - 1].classList.contains('is-today'),
            todayMarked: bars[bars.length - 1].classList.contains('has-data'),
            dataCount: bars.filter((b) => b.classList.contains('has-data')).length,
            heights: heights,
            sum: document.getElementById('mini-bars-sum').textContent,
            title: bars[bars.length - 1].getAttribute('title'),
        };
    })()`);
    ok('还是 14 根', filled.n === 14, String(filled.n));
    ok('今天那根在最后且被标出来', filled.todayIsLast === true);
    ok('今天有记录，也标成有数据', filled.todayMarked === true);
    ok('只有三天有记录（同一天两场算一天）', filled.dataCount === 3, String(filled.dataCount));
    ok('今天（90 分钟）那根最高', filled.heights[13] > filled.heights[12],
        filled.heights.join(','));
    ok('昨天（45 分钟）比三天前（30 分钟）高', filled.heights[12] > filled.heights[10],
        filled.heights.join(','));
    ok('汇总写「3 天有记录」', /3 天有记录/.test(filled.sum || ''), filled.sum);
    // 90 + 45 + 15 + 15 = 165 分钟 = 2 小时 45 分
    ok('汇总里的总时长是 165 分钟（2 小时 45 分）',
        /2 小时 45 分|165/.test(filled.sum || ''), filled.sum);
    ok('柱子带 title，鼠标停上去能看那天多少分钟',
        /分钟/.test(filled.title || ''), filled.title);

    // ---------- C. 两周以前的记录不算进来 ----------
    const old = await js(`(function(){
        Store.data.sessions.length = 0;
        Store.data.sessions.push({
            id: 'old', taskId: null, task: 'x', plannedMin: 60,
            startedAt: '2020-01-01T09:00:00.000Z', endedAt: '2020-01-01T10:00:00.000Z',
            day: '2020-01-01', minutes: 60, distractions: 0, aborted: false,
        });
        renderMiniBars();
        return {
            data: document.querySelectorAll('#mini-bars .mini-bar.has-data').length,
            sum: document.getElementById('mini-bars-sum').textContent,
        };
    })()`);
    ok('两周前的记录不进这张图', old.data === 0, String(old.data));
    ok('也不会算进汇总', /还没有记录/.test(old.sum || ''), old.sum);

    // ---------- D. 数据一览四个数 ----------
    const board = await js(`(function(){
        Store.data.sessions.length = 0;
        const mk = (minutes, aborted) => Store.data.sessions.push({
            id: 's' + Math.random(), taskId: null, task: 'x', plannedMin: minutes,
            startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
            day: Store.todayKey(), minutes: minutes, distractions: 0, aborted: aborted,
        });
        mk(90, false);
        mk(45, false);
        mk(30, false);
        mk(60, true);          // 中断的那场：算进累计，不算完成场次
        renderStatBoard();
        const g = (id) => document.getElementById(id).textContent;
        return {
            total: g('stat-total'),
            count: g('stat-count'),
            longest: g('stat-longest'),
            badges: g('stat-badges'),
        };
    })()`);
    // 90 + 45 + 30 + 60 = 225 分钟 = 3 小时 45 分
    ok('累计专注把中断的那场也算进去', /3 小时 45 分|225/.test(board.total || ''), board.total);
    ok('完成场次不含中断的那场（3 场）', String(board.count) === '3', board.count);
    ok('最长一场是 90 分钟', /90/.test(board.longest || ''), board.longest);
    ok('徽章写成「已得 / 总数」', /\d+ \/ \d+/.test(board.badges || ''), board.badges);

    // ---------- E. 无脚本错误 ----------
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-bars.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
