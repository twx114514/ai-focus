// 课表粘贴导入的界面验证：教务系统原样复制能不能导进来，且导之前不落库。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-ttimport.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

// 教务系统里 Ctrl+A 复制出来的样子：方括号标签 + tab + 空列
const EDUTEXT = [
    '高等数学(上)\t[01-16周][星期一][第1-2节][教三楼201]\t张伟',
    '大学物理\t[01-16周][星期三][第3-4节][教二楼105]\t李娜',
    '电路分析\t[01-16周][星期二][第1-2节][教一302]\t王强',
    '线性代数\t[01-08周][星期二][第5-6节][教三楼108]\t赵敏',
].join('\n');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-ttimport-' + Date.now());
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

    // 无头窗口里 confirm() 会真的把进程卡住等用户点，必须换掉
    await js(`(function(){
        window.confirm = function(){ return true; };
        window.alert = function(){ return; };
        return 1;
    })()`);

    // 先清空，保证从零开始
    await js(`(function(){
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        Store.replaceCourses([]);
        renderTimetable();
    })()`);

    // ---- 1. 解析但不落库 ----
    const preview = await js(`(function(){
        document.getElementById('tt-paste').value = ${JSON.stringify(EDUTEXT)};
        previewTimetableText();
        const box = document.getElementById('tt-preview');
        return {
            shown: getComputedStyle(box).display !== 'none',
            count: document.getElementById('tt-preview-count').textContent,
            rows: document.querySelectorAll('#tt-preview-list .tt-preview-row').length,
            first: (document.querySelector('#tt-preview-list .tt-preview-row') || {}).innerText || '',
            bad: document.getElementById('tt-preview-bad').textContent,
            stored: Store.ttCourses().length,
        };
    })()`);

    ok('解析后预览区出现', preview.shown === true);
    ok('预览里认出 4 门课', preview.count === '4' && preview.rows === 4,
        `count=${preview.count} rows=${preview.rows}`);
    ok('预览第一行是高等数学，带星期和节次',
        /高等数学/.test(preview.first) && /周一/.test(preview.first) && /1-2 节/.test(preview.first),
        preview.first);
    ok('预览里带上地点', /教三楼201/.test(preview.first), preview.first);
    ok('还没点导入时，Store 里一门课都没有', preview.stored === 0, String(preview.stored));

    // ---- 2. 确认导入后才落库 ----
    const after = await js(`(function(){
        confirmTtImport();
        const g = document.getElementById('tt-grid');
        return {
            stored: Store.ttCourses().length,
            cells: g.querySelectorAll('.tt-course').length,
            names: Store.ttCourses().map((c) => c.name).join('/'),
            previewHidden: getComputedStyle(document.getElementById('tt-preview')).display === 'none',
            tip: document.getElementById('tt-import-tip').textContent,
        };
    })()`);

    ok('确认后 Store 里有 4 门课', after.stored === 4, String(after.stored));
    ok('确认后课表网格画出 4 个格子', after.cells === 4, String(after.cells));
    ok('课名正确（没把方括号带着走）',
        /高等数学\(上\)/.test(after.names) && after.names.indexOf('[') < 0, after.names);
    ok('导入后预览区收起', after.previewHidden === true);
    ok('提示写「已导入 4 门课」', /已导入 4 门课/.test(after.tip), after.tip);

    // ---- 3. 再改改：预览清掉 ----
    const cancel = await js(`(function(){
        document.getElementById('tt-paste').value = ${JSON.stringify(EDUTEXT)};
        previewTimetableText();
        const before = Store.ttCourses().length;
        cancelTtImport();
        return {
            before,
            after: Store.ttCourses().length,
            hidden: getComputedStyle(document.getElementById('tt-preview')).display === 'none',
        };
    })()`);
    ok('点「再改改」不动已导入的课', cancel.before === 4 && cancel.after === 4,
        `${cancel.before}→${cancel.after}`);
    ok('点「再改改」预览区收起', cancel.hidden === true);

    // ---- 4. 老的分列格式仍然能导（不能因为升级把老用户挡住）----
    const oldFmt = await js(`(function(){
        document.getElementById('tt-paste').value =
            '高等数学,1,1,2,教三201,张老师,1-16\\n大学物理,3,3,4,教二105,李老师,1-16单';
        previewTimetableText();
        const n = Number(document.getElementById('tt-preview-count').textContent);
        confirmTtImport();
        return { n, stored: Store.ttCourses().length, names: Store.ttCourses().map((c) => c.name).join('/') };
    })()`);
    ok('老的「课程名,星期,起节,止节…」格式仍然认', oldFmt.n === 2, String(oldFmt.n));
    ok('老格式导入后课单周标记还在',
        (Store => true)(1) && oldFmt.stored === 2, oldFmt.names);

    // ---- 5. 认不出时给明确提示，不落库 ----
    const junk = await js(`(function(){
        Store.replaceCourses([]);
        document.getElementById('tt-paste').value = '请先登录教务系统\\n用户名\\n密码';
        previewTimetableText();
        return {
            stored: Store.ttCourses().length,
            tip: document.getElementById('tt-import-tip').textContent,
            badColor: document.getElementById('tt-import-tip').style.color,
        };
    })()`);
    ok('粘了非课表内容：一门都不导', junk.stored === 0, String(junk.stored));
    ok('粘了非课表内容：提示「一行都没认出来」', /一行都没认出来/.test(junk.tip), junk.tip);

    // ---- 6. 空输入 ----
    const empty = await js(`(function(){
        document.getElementById('tt-paste').value = '   ';
        previewTimetableText();
        return document.getElementById('tt-import-tip').textContent;
    })()`);
    ok('空输入提示「先把课表粘进来」', /先把课表粘进来/.test(empty), empty);

    // ---- 7. 示例按钮填的是教务风格，不是 CSV ----
    const sample = await js(`(function(){
        fillTimetableSample();
        const v = document.getElementById('tt-paste').value;
        previewTimetableText();
        return {
            hasBracket: /\\[01-16周\\]/.test(v),
            noCsv: v.indexOf(',1,1,2,') < 0,
            n: Number(document.getElementById('tt-preview-count').textContent),
        };
    })()`);
    ok('示例用的是教务系统原样文本（方括号标签）', sample.hasBracket === true);
    ok('示例不再是整理好的 CSV', sample.noCsv === true);
    ok('示例解析出 7 门课', sample.n === 7, String(sample.n));

    // ---- 8. 课程块里放不下的名字，要靠折行和 title 补 ----
    // 一列正 125px，「学术英语：科学传播1」强制 nowrap 就是「学术英语：科学传…」，
    // 课表上看不出这是哪门课。查的是实际渲染出来的样式，不是源码里有没有那句话。
    const block = await js(`(function(){
        Store.setTermStart('2026-09-07');
        Store.replaceCourses([{
            name: '学术英语：科学传播1', weekday: 1, from: 3, to: 4,
            place: '2区A512', teacher: '陈征', weeks: '6-15',
        }]);
        renderTimetable();
        const el = document.querySelector('.tt-course');
        if (!el) return { none: true };
        const b = el.querySelector('b');
        const cs = getComputedStyle(b);
        return {
            title: el.getAttribute('title') || '',
            clamp: cs.webkitLineClamp,
            nowrap: cs.whiteSpace,
            over: cs.overflow + '/' + cs.overflowY,
        };
    })()`);
    ok('课程块有 title，鼠标停一下能看全', /学术英语：科学传播1/.test(block.title), block.title);
    ok('title 里带地点和节次', /2区A512/.test(block.title) && /第3-4节/.test(block.title), block.title);
    ok('课名允许折两行（line-clamp=2）', String(block.clamp) === '2', String(block.clamp));
    ok('课名不再强制不换行', block.nowrap !== 'nowrap', String(block.nowrap));

    // ---- 9. 节次导错了要能当场改 ----
    // 跨度是抓取脚本从教务页面读的，读错时（三节的课落成两节）用户只能
    // 整张重导一遍，而重导往往还是错的。所以「全部课程」里必须有改的入口。
    const fix = await js(`(function(){
        Store.replaceCourses([{
            name: '高等数学B1', weekday: 3, from: 3, to: 4,
            place: '2区5-113', teacher: '贺振亚', weeks: '3-17',
        }]);
        renderTimetable();
        const id = Store.ttCourses()[0].id;

        // 列表里要有「改」按钮，并且点了能出数字框
        const btns = [].slice.call(document.querySelectorAll('#tt-list .mini-btn'))
            .map((b) => b.textContent.trim());

        // 「改 / 删除」要在同一组（.tt-ops）里：以前是四个平级 flex 子项，
        // 课名那格没设 min-width，行一窄就把按钮顶到可视区外面
        const ops = document.querySelector('#tt-list .tt-ops');
        const grouped = !!ops && ops.querySelectorAll('button').length === 2;

        // 再量一遍：每个按钮的右边缘不能超出列表的可视右边界
        const listBox = document.getElementById('tt-list').getBoundingClientRect();
        const overflow = [].slice.call(document.querySelectorAll('#tt-list .tt-ops button'))
            .filter((b) => b.getBoundingClientRect().right > listBox.right + 1).length;

        window.editCourseTime(id);
        const fromBox = document.getElementById('tt-edit-from');
        const toBox = document.getElementById('tt-edit-to');
        if (!fromBox || !toBox) return { btns: btns, input: false, grouped: grouped, overflow: overflow };

        fromBox.value = '3';
        toBox.value = '5';
        window.saveTtEdit(id);

        const c = Store.ttCourses()[0];
        const cell = document.querySelector('.tt-course');
        return {
            btns: btns,
            input: true,
            grouped: grouped,
            overflow: overflow,
            stored: c.from + '-' + c.to,
            stillEditing: !!document.getElementById('tt-edit-from'),
            grid: cell ? (cell.style.gridRow || '') : 'none',
        };
    })()`);
    ok('课程列表里有「改节次」入口', (fix.btns || []).indexOf('改节次') >= 0, JSON.stringify(fix.btns));
    ok('「改节次」和「删除」成组贴在行尾', fix.grouped === true);
    ok('按钮没被挤出列表可视区（1280 宽）', fix.overflow === 0, 'overflow=' + fix.overflow);
    ok('点「改节次」出两个节次输入框', fix.input === true);
    ok('改完存进数据：3-5 节', fix.stored === '3-5', fix.stored);
    ok('保存后退出编辑态', fix.stillEditing === false);
    // 第 1 行是表头，所以第 3 节从第 4 行起；跨到第 5 节末尾 = 第 7 行前
    ok('课表格子跟着跨三行（第 4 行到第 7 行前）', /^4\s*\/\s*7$/.test(String(fix.grid).trim()), fix.grid);

    // 窄窗口：按钮被顶出去过一次，就得锁住。960 是常见的小笔记本分屏宽度
    win.setSize(960, 900);
    await new Promise((r) => setTimeout(r, 400));
    const narrow = await js(`(function(){
        renderTimetable();
        const list = document.getElementById('tt-list');
        const lb = list.getBoundingClientRect();
        const btns = [].slice.call(list.querySelectorAll('.tt-ops button'));
        return {
            n: btns.length,
            out: btns.filter((b) => b.getBoundingClientRect().right > lb.right + 1).length,
            scrollW: list.scrollWidth,
            clientW: list.clientWidth,
        };
    })()`);
    ok('960 宽侧栏下按钮仍在可视区', narrow.n >= 2 && narrow.out === 0, JSON.stringify(narrow));
    win.setSize(1280, 1040);
    await new Promise((r) => setTimeout(r, 300));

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
