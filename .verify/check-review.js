// 复习队列（2026-12-04）
//
// 用户的原话：「复习的功能过于简陋啊，且不明显，用户容易忽略而导致复盘率低」。
//
// 简陋在哪：只有一个「已复习」按钮。今天没空复习，就只能任它逾期，
// 逾期越堆越多，人就不看了。
// 不明显在哪：埋在「四 · 自我管理」最底下，要滚过等级、连续、成就、语录。
//
// 这里验的是改完之后的那条链：
//   勾完成 → 排一条（明天）→ 到点出现在任务树下面 → 三个出口
//   出口① 复习完了 → 排下一轮（2/4/7/15/30 天）
//   出口② 明天 → 只挪日期，不动轮次
//   出口③ × → 这一轮不要了
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-review.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

const dayKey = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-rev-' + Date.now());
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

    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        return 1;
    })()`);

    // ---------- A. 位置：在任务树下面，不在自我管理页 ----------
    const place = await js(`(function(){
        const card = document.getElementById('review-card');
        const tree = document.getElementById('task-tree');
        const inModule1 = !!document.querySelector('#tab-module1 #review-card');
        const afterTree = card && tree &&
            (tree.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) ? true : false;
        const inGrow = !!document.querySelector('#tab-module5 #review-card');
        return { inModule1, afterTree, inGrow };
    })()`);
    ok('复习卡在「一 · AI 辅助」页', place.inModule1 === true);
    ok('紧跟在任务树后面（做完 → 复习是同一条链）', place.afterTree === true);
    ok('不再留在「四 · 自我管理」最底下', place.inGrow === false);

    // ---------- B. 空态 ----------
    const empty = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.reviews.length = 0;
        renderReviews();
        return {
            text: document.getElementById('review-list').textContent,
            badge: document.getElementById('review-count').textContent,
            future: document.getElementById('review-future').style.display,
        };
    })()`);
    ok('空态说明「做完勾上，明天回来」，不是干巴巴一句没有',
        /明天/.test(empty.text || ''), empty.text);
    ok('没有到期时不显示数量徽标', empty.badge === '', empty.badge);
    ok('没有未来排期时折叠块整个隐藏', empty.future === 'none', empty.future);

    // ---------- C. 勾完成 → 排一条（明天）----------
    const queued = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.reviews.length = 0;
        const t = Store.addTask({ title: '做完高数第三章' });
        toggleTask(t.id, true);
        const mine = Store.data.reviews.filter(r => r.taskId === t.id);
        const due = new Date(mine[0].dueAt);
        const toastEl = document.getElementById('app-toast');
        return {
            id: t.id,
            n: mine.length,
            done: mine[0].done,
            dayDiff: Math.round((due.getTime() - Date.now()) / 86400000),
            toast: toastEl ? toastEl.textContent : '',
            toastOn: toastEl ? toastEl.classList.contains('is-on') : false,
        };
    })()`);
    ok('勾完自动排一条复习', queued.n === 1, String(queued.n));
    ok('排期是明天（不是今天、也不是一周后）', queued.dayDiff === 1, String(queued.dayDiff));
    ok('新排的那条还没复习', queued.done === false);
    ok('当场告诉用户「已排入复习」，不是悄悄发生',
        /已排入复习/.test(queued.toast || ''), queued.toast);
    ok('提示真的显示出来了（不是只写了个 textContent）', queued.toastOn === true);

    // ---------- D. 到期渲染：任务名 / 轮次 / 逾期 ----------
    const dueView = await js(`(function(){
        Store.data.reviews.length = 0;
        Store.data.reviews.push({ id: 'r1', taskId: '${queued.id}', dueAt: new Date(Date.now() - 2 * 86400000).toISOString(), done: false });
        renderReviews();
        const row = document.querySelector('#review-list .review-row');
        const btns = row ? [...row.querySelectorAll('button')].map(b => b.textContent) : [];
        return {
            name: row ? row.querySelector('.review-name').textContent : '',
            meta: row ? row.querySelector('.review-meta').textContent : '',
            late: row ? row.classList.contains('is-late') : false,
            btns: btns,
            badge: document.getElementById('review-count').textContent,
        };
    })()`);
    ok('到期的那条显示任务名', /高数/.test(dueView.name || ''), dueView.name);
    ok('写明是第几次、逾期几天', /第 1 次/.test(dueView.meta) && /逾期 2 天/.test(dueView.meta), dueView.meta);
    ok('逾期的那行有标记（不然和今天到期长得一样）', dueView.late === true);
    ok('三个出口都在：复习完了 / 明天 / ×',
        dueView.btns.length === 3 && dueView.btns[0] === '复习完了' && dueView.btns[1] === '明天',
        dueView.btns.join(' / '));
    ok('标题旁标出「1 件到期」', /1 件到期/.test(dueView.badge), dueView.badge);

    // ---------- E. 「复习完了」→ 排下一轮 ----------
    const reviewed = await js(`(function(){
        markReviewed('r1');
        const mine = Store.data.reviews.filter(r => r.taskId === '${queued.id}');
        const doneOne = mine.find(r => r.done);
        const nextOne = mine.find(r => !r.done);
        const due = nextOne ? new Date(nextOne.dueAt) : null;
        return {
            total: mine.length,
            doneAt: doneOne ? !!doneOne.doneAt : false,
            nextIn: due ? Math.round((due.getTime() - Date.now()) / 86400000) : null,
            badge: document.getElementById('review-count').textContent,
            toast: document.getElementById('app-toast').textContent,
        };
    })()`);
    ok('复习完标记成已复习，并记下时间', reviewed.doneAt === true);
    ok('自动排下一轮', reviewed.total === 2, String(reviewed.total));
    ok('下一轮是 2 天后（1 / 2 / 4 / 7 …）', reviewed.nextIn === 2, String(reviewed.nextIn));
    ok('清空后徽标跟着消失', reviewed.badge === '', reviewed.badge);
    ok('告诉用户下次什么时候来', /2 天后/.test(reviewed.toast || ''), reviewed.toast);

    // ---------- F. 未来排期摊开 ----------
    const future = await js(`(function(){
        renderReviews();
        const wrap = document.getElementById('review-future');
        const sum = document.getElementById('review-future-sum').textContent;
        return { shown: wrap.style.display !== 'none', sum: sum };
    })()`);
    ok('有未来排期时显示「接下来还有 N 件」', /接下来还有 1 件/.test(future.sum || ''), future.sum);
    ok('折叠块可见', future.shown === true);

    // ---------- G. 「明天」只挪日期，不动轮次 ----------
    const snoozed = await js(`(function(){
        Store.data.reviews.length = 0;
        Store.data.reviews.push({ id: 'r2', taskId: '${queued.id}', dueAt: new Date(Date.now() - 3 * 86400000).toISOString(), done: false });
        renderReviews();
        const beforeRound = reviewRoundOf('${queued.id}');
        // 点按钮，不直接调函数——用户是按按钮的，测试也该按按钮
        const btn = [...document.querySelectorAll('#review-list .review-row button')]
            .find((b) => b.textContent === '明天');
        if (!btn) return { missing: true };
        btn.click();
        const r = Store.data.reviews.find(x => x.id === 'r2');
        const due = new Date(r.dueAt);
        return {
            dayDiff: Math.round((due.getTime() - Date.now()) / 86400000),
            total: Store.data.reviews.length,
            beforeRound: beforeRound,
            afterRound: reviewRoundOf('${queued.id}'),
            toast: document.getElementById('app-toast').textContent,
        };
    })()`);
    ok('「明天」把到期日挪到明天', snoozed.dayDiff === 1, String(snoozed.dayDiff));
    ok('推迟不新增记录（不是复制一条）', snoozed.total === 1, String(snoozed.total));
    ok('推迟不改轮次', snoozed.beforeRound === snoozed.afterRound, snoozed.beforeRound + '→' + snoozed.afterRound);
    ok('推迟也有一句回执', /明天/.test(snoozed.toast || ''), snoozed.toast);

    // ---------- H. × 跳过这一轮 ----------
    const dropped = await js(`(function(){
        // 上一步点「明天」之后这条已经不在到期列表里了，重新造一条到期的
        Store.data.reviews.length = 0;
        Store.data.reviews.push({ id: 'r3', taskId: '${queued.id}', dueAt: new Date(Date.now() - 86400000).toISOString(), done: false });
        renderReviews();
        const btn = [...document.querySelectorAll('#review-list .review-row button')]
            .find((b) => b.textContent === '×');
        if (!btn) return { missing: true, total: -1 };
        btn.click();
        return {
            total: Store.data.reviews.length,
            rows: document.querySelectorAll('#review-list .review-row').length,
            text: document.getElementById('review-list').textContent,
        };
    })()`);
    ok('× 删掉这一条', dropped.total === 0, String(dropped.total));
    ok('删完回到空态', dropped.rows === 0 && /明天/.test(dropped.text || ''), dropped.text);

    // ---------- I. 删任务时排期一起清，不留下点不动的幽灵 ----------
    const orphan = await js(`(function(){
        Store.data.reviews.length = 0;
        const t = Store.addTask({ title: '临时任务' });
        Store.data.reviews.push({ id: 'r3', taskId: t.id, dueAt: new Date().toISOString(), done: false });
        renderReviews();
        const before = document.getElementById('review-count').textContent;
        deleteTask(t.id);
        renderReviews();
        return { before: before, after: Store.data.reviews.length, badge: document.getElementById('review-count').textContent };
    })()`);
    ok('删任务时它的复习排期一起清掉', orphan.after === 0, String(orphan.after));
    ok('徽标不会留着一个点不动的数', orphan.badge === '', orphan.badge);

    // ---------- J. 「今日三件事」下面那行提示 ----------
    const hint = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.data.reviews.length = 0;
        const t = Store.addTask({ title: '复习电路第二章' });
        Store.data.reviews.push({ id: 'h1', taskId: t.id, dueAt: new Date(Date.now() - 3600e3).toISOString(), done: false });
        renderReviews();      // 先让到期列表画出来，下面要点它的按钮
        renderTodayPlan();
        const el = document.getElementById('plan-review-hint');
        const shown = el.style.display !== 'none';
        const txt = el.textContent;
        const btn = el.querySelector('button');

        // 点「去看看」应该滚到复习卡（离屏窗口里 scrollIntoView 不会报错，只验它被调用）
        let scrolled = false;
        const card = document.getElementById('review-card');
        const oldScroll = card.scrollIntoView;
        card.scrollIntoView = function () { scrolled = true; };
        if (btn) btn.click();
        card.scrollIntoView = oldScroll;

        // 点掉那条复习，提示要跟着消失
        const rb = [...document.querySelectorAll('#review-list .review-row button')]
            .find((b) => b.textContent === '复习完了');
        if (rb) rb.click();
        const afterShown = document.getElementById('plan-review-hint').style.display !== 'none';

        return { shown, txt, hasBtn: !!btn, scrolled, afterShown };
    })()`);
    ok('有到期复习时，「今日三件事」下面提一句', hint.shown === true, hint.txt);
    ok('提示里写明几件', /1 件要复习/.test(hint.txt || ''), hint.txt);
    ok('带一个「去看看」的按钮', hint.hasBtn === true);
    ok('点了会滚到复习卡', hint.scrolled === true);
    ok('复习点掉后提示自动收起（数字不会停在旧值）', hint.afterShown === false);

    // ---------- K. 无脚本错误 ----------
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-review.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
