// 科目分布：按具体课程聚合，不再只分通用/理科/文科（2026-12-04）
//
// 用户的原话：「只是搞文理科和通用的话，大部分学生也不会同时用多种，
// 要么细化一下，要么就不搞这个了」。
//
// 细化的前提是任务能归到某门课。这里验的是那条链：
//   课表里的课名 → 别名（简称/去前缀/学科词）→ 匹配任务标题 → 聚合时长
//
// 重点是「不猜」：
//   · 用户明确标了理科/文科的，不拿标题去覆盖他
//   · 认不出的老实归「未归类」，不硬塞给最像的那门课
//   · 「信号与系统」和「操作系统」不能被同一个「系统」串味
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-subject.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-subj-' + Date.now());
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

    // ---------- A. 课表为空：谁也别猜 ----------
    const empty = await js(`(function(){
        Store.data.timetable.courses.length = 0;
        Store.data.tasks.length = 0;
        Store.data.sessions.length = 0;
        return {
            names: Store.courseAliases('高等数学'),
            hit: Store.inferCourse('做完高数第三章'),
            bd: Store.subjectBreakdown(),
        };
    })()`);
    ok('课表为空时什么也认不出', empty.hit === '', empty.hit);
    ok('课表为空时分布为空', empty.bd.length === 0, JSON.stringify(empty.bd));
    ok('别名里至少含全称', (empty.names || []).indexOf('高等数学') >= 0, (empty.names || []).join('/'));

    // ---------- B. 别名：简称、去前缀、学科词 ----------
    const alias = await js(`(function(){
        const a = (n) => Store.courseAliases(n);
        return {
            gs: a('高等数学'),
            xd: a('线性代数'),
            dw: a('大学物理'),
            xh: a('信号与系统'),
            jg: a('计算机网络'),
        };
    })()`);
    ok('高等数学 → 认得出「高数」', alias.gs.indexOf('高数') >= 0, alias.gs.join('/'));
    ok('高等数学 → 去掉「高等」还剩「数学」', alias.gs.indexOf('数学') >= 0, alias.gs.join('/'));
    ok('线性代数 → 认得出「线代」', alias.xd.indexOf('线代') >= 0, alias.xd.join('/'));
    ok('大学物理 → 去掉「大学」还剩「物理」', alias.dw.indexOf('物理') >= 0, alias.dw.join('/'));
    ok('信号与系统 → 只取「信号」，不取「系统」',
        alias.xh.indexOf('信号') >= 0 && alias.xh.indexOf('系统') < 0, alias.xh.join('/'));
    ok('「计算机网络」也认得出「网络」（学生不会写全称）',
        alias.jg.indexOf('网络') >= 0, alias.jg.join('/'));

    // ---------- C. 标题匹配：长别名优先，不串味 ----------
    await js(`(function(){
        Store.data.timetable.courses.length = 0;
        Store.addCourse({ name: '高等数学', weekday: 1, from: 1, to: 2 });
        Store.addCourse({ name: '大学物理', weekday: 2, from: 3, to: 4 });
        Store.addCourse({ name: '信号与系统', weekday: 3, from: 5, to: 6 });
        Store.addCourse({ name: '操作系统', weekday: 4, from: 7, to: 8 });
        return 1;
    })()`);
    const match = await js(`(function(){
        return {
            gs: Store.inferCourse('做完高数第三章 1-5 题'),
            gsFull: Store.inferCourse('复习高等数学第七章'),
            wl: Store.inferCourse('写完物理实验报告'),
            xh: Store.inferCourse('信号与系统 第 2 章'),
            os: Store.inferCourse('操作系统实验三'),
            none: Store.inferCourse('整理一下桌面'),
        };
    })()`);
    ok('「高数作业」归到高等数学', match.gs === '高等数学', match.gs);
    ok('写全称也认得出', match.gsFull === '高等数学', match.gsFull);
    ok('「物理实验报告」归到大学物理', match.wl === '大学物理', match.wl);
    ok('「信号与系统」不会被操作系统抢走', match.xh === '信号与系统', match.xh);
    ok('「操作系统实验」归到操作系统', match.os === '操作系统', match.os);
    ok('认不出的任务老实返回空', match.none === '', match.none);

    // ---------- D. 聚合：科目时长 + 明确标注优先 ----------
    const agg = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.sessions.length = 0;

        const t1 = Store.addTask({ title: '做完高数第三章' });                 // 通用 → 靠标题识别
        const t2 = Store.addTask({ title: '复习高等数学第七章' });
        const t3 = Store.addTask({ title: '写完物理实验报告' });
        const t4 = Store.addTask({ title: '整理一下桌面' });                    // 认不出
        const t5 = Store.addTask({ title: '数学建模比赛', subject: 'science' }); // 用户明确标了理科

        const mk = (t, min) => Store.data.sessions.push({
            id: Store.uid(), taskId: t.id, task: t.title, plannedMin: min,
            startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
            day: Store.todayKey(), minutes: min, distractions: 0, aborted: false,
        });
        mk(t1, 30); mk(t2, 20); mk(t3, 40); mk(t4, 10); mk(t5, 50);

        const bd = Store.subjectBreakdown();
        const by = {};
        bd.forEach((d) => { by[d.name] = d.value; });
        return { bd: bd, by: by };
    })()`);
    ok('高等数学合并为一条 50 分钟（30+20）', agg.by['高等数学'] === 50, String(agg.by['高等数学']));
    ok('大学物理单独一条 40 分钟', agg.by['大学物理'] === 40, String(agg.by['大学物理']));
    ok('明确标了理科的「数学建模比赛」不按标题算成高等数学',
        agg.by['science'] === 50 && !agg.by['高等数学'] === false,
        JSON.stringify(agg.by));
    ok('认不出的归未归类（general）', agg.by['general'] === 10, String(agg.by['general']));
    ok('按分钟数从大到小排', agg.bd[0].value >= agg.bd[agg.bd.length - 1].value,
        agg.bd.map((d) => d.name + ':' + d.value).join(' / '));

    // ---------- E. 科目下拉：列出课表里的课，且不丢当前选择 ----------
    const sel = await js(`(function(){
        Store.settings.planSubject = '大学物理';
        syncSubjectOptions();
        const el = document.getElementById('subject-select');
        const vals = [...el.options].map((o) => o.value);
        const picked = el.value;

        // 课表清掉后重填：选项没了，要退回通用，但设置里的值不动
        Store.data.timetable.courses.length = 0;
        syncSubjectOptions();
        const after = el.value;
        const keepSetting = Store.settings.planSubject;
        return { vals: vals, picked: picked, after: after, keepSetting: keepSetting };
    })()`);
    ok('下拉里有三个固定档',
        ['general', 'science', 'liberal'].every((v) => sel.vals.indexOf(v) >= 0), sel.vals.join('/'));
    ok('下拉里列出了课表课程名',
        ['高等数学', '大学物理', '信号与系统', '操作系统'].every((v) => sel.vals.indexOf(v) >= 0),
        sel.vals.join('/'));
    ok('重填后仍选着原来那门课', sel.picked === '大学物理', sel.picked);
    ok('课程被删后下拉退回通用', sel.after === 'general', sel.after);
    ok('但设置里的值不替用户清掉', sel.keepSetting === '大学物理', sel.keepSetting);

    // ---------- F. 文理提示：选了课程名也要给对应的拆解风格 ----------
    const kind = await js(`(function(){
        return {
            gs: subjectKind('高等数学'),
            en: subjectKind('大学英语'),
            gen: subjectKind('general'),
            sci: subjectKind('science'),
            unk: subjectKind('某某学院选修'),
        };
    })()`);
    ok('课名「高等数学」→ 按理科拆解', kind.gs === 'science', kind.gs);
    ok('课名「大学英语」→ 按文科拆解', kind.en === 'liberal', kind.en);
    ok('固定档原样返回', kind.gen === 'general' && kind.sci === 'science', kind.gen + '/' + kind.sci);
    ok('认不出的科目退回通用', kind.unk === 'general', kind.unk);

    // ---------- G. 无脚本错误 ----------
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-subject.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
