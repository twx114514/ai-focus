// 生成的抓取脚本端到端跑一遍。
//
// 为什么必须真跑：check-ttfetch 只能证明脚本文本是合法的 JS，证明不了
// 它会发多少次请求、合并对不对。上一版就是文本看着没问题、实际发了 140 次。
//
// 做法：把 window.fetch 换成假的（按周返回 7 天），把 copy() 换成一个只
// 记录内容的函数，然后执行脚本原文。断言落在「发了几次请求」「合并出几行」
// 「跨度和分段授课有没有错」这三件事上。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

const results = [];
const ok = (name, pass, extra) => results.push({ name, pass: !!pass, extra: extra || '' });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-speed-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));

    const js = (code) => win.webContents.executeJavaScript(code)
        .catch((e) => ({ __err: String((e && e.message) || e) }));

    // ---- 桩：假接口 + 假 copy ----
    const setup = await js(`(function(){
        Store.setTermStart('2026-09-07');

        // 页面上摆几个课程块，脚本靠它们换算「上几节」。
        //
        // 照真实教务页搭：卡片是网格里的一块，上沿对齐它第一行的上沿，
        // 高度 = 节数 × 行高。新算法只认这两件事，不认表头文字也不认行标文字，
        // 所以这里照样把表头和行标摆上——摆着是为了证明「不看它们也对」。
        const LBL = 60, CW = 140, RH = 60, TOP = 40;
        const DAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
        DAYS.forEach((t, i) => {
            const d = document.createElement('div');
            d.style.cssText = 'position:absolute;left:' + (LBL + i * CW) + 'px;width:' + CW + 'px;height:' + TOP + 'px;top:0;text-align:center;line-height:' + TOP + 'px;';
            d.textContent = t;
            document.body.appendChild(d);
        });
        for (let n = 1; n <= 13; n++) {
            const d = document.createElement('div');
            d.style.cssText = 'position:absolute;left:0;width:' + LBL + 'px;height:' + RH + 'px;top:' + (TOP + (n - 1) * RH) + 'px;line-height:' + RH + 'px;';
            d.textContent = n + '节';
            document.body.appendChild(d);
        }
        // 线上那页还有一坨别的「周X」（别的模块的筛选器），上一版被它带偏
        ['周一', '周二', '周三', '周四', '周五'].forEach((t, i) => {
            const d = document.createElement('div');
            d.style.cssText = 'position:absolute;left:' + (1100 + i * 60) + 'px;width:40px;height:20px;top:700px;';
            d.textContent = t;
            document.body.appendChild(d);
        });
        // h 参数可给：块实际占几行。不给就按 span 算。
        // 有的页面上块的书写节数和实际占的行数不一致，脚本会用「块高 ÷ 行高」改正。
        const mk = (name, addr, span, weeks, col, slot, h) => {
            const rows = h || span;
            const box = document.createElement('div');
            box.style.cssText = 'position:absolute;left:' + (LBL + col * CW) + 'px;width:' + CW + 'px;height:' + (rows * RH) + 'px;top:' + (TOP + (slot - 1) * RH) + 'px;';
            // 文本顺序照真实页面：课名 → 「周次，节数」 → 地址
            box.textContent = name + ' ' + weeks + '周，' + span + '节' + (addr ? '，' + addr : '');
            const h3 = document.createElement('h3');
            h3.setAttribute('title', name);
            box.appendChild(h3);
            document.body.appendChild(box);
        };
        // 真数据（2026-2027 第 12 周）：两门高数课名、教室、教师、周次全一样，
        // 只有「周一第 1 节 2 节」和「周三第 3 节 3 节」不同；
        // 素质体育 1 一周两次，周五带教室、周六那张卡不写教室。
        mk('高等数学B1', '2区5-113', 2, '3-17', 1, 1);        // 周一第 1 节，2 节
        mk('高等数学B1', '2区5-113', 3, '3-17', 3, 3);        // 周三第 3 节，3 节
        mk('军事理论与技能', '2区5-213', 2, '3-17', 2, 1, 3);  // 写 2 节，块却占 3 行
        mk('身边的材料学', '2区5-409', 3, '6-13', 1, 11);      // 周一 11-13 节
        mk('国际交际英语 1', '2区A110', 2, '6-17', 2, 6);      // 周二 6-7 节
        mk('素质体育1', '松园操场田径场', 2, '5-17', 5, 6);    // 周五 6-7 节
        mk('素质体育1', '', 2, '12-13', 6, 2);                // 周六 2-3 节，卡上没写教室
        const DAY = 86400000;
        const START = Date.parse('2026-09-07T00:00:00Z');
        const WD = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];

        const plan = [
            { name: '高等数学B1', addr: '2区5-113', teacher: '贺振亚', hhmm: '08:00', wd: 1, w0: 3, w1: 17, skip: [5] },
            { name: '高等数学B1', addr: '2区5-113', teacher: '贺振亚', hhmm: '09:50', wd: 3, w0: 3, w1: 17, skip: [5] },
            // 第 5 周国庆调休，周六补周三的课：起始节和周三那次一样，跨度也该一样
            { name: '高等数学B1', addr: '2区5-113', teacher: '贺振亚', hhmm: '09:50', wd: 6, w0: 5, w1: 5 },
            { name: '军事理论与技能', addr: '2区5-213', teacher: '徐志凌', hhmm: '08:00', wd: 2, w0: 3, w1: 17 },
            { name: '身边的材料学', addr: '2区5-409', teacher: '肖文凯', hhmm: '18:30', wd: 1, w0: 6, w1: 13 },
            { name: '国际交际英语 1', addr: '2区A110', teacher: '卢晓仙', hhmm: '14:05', wd: 2, w0: 6, w1: 11 },
            { name: '国际交际英语 1', addr: '2区A110', teacher: '田卓灵', hhmm: '14:05', wd: 2, w0: 12, w1: 17 },
            { name: '素质体育1', addr: '松园操场田径场', teacher: '张威', hhmm: '14:05', wd: 5, w0: 5, w1: 17 },
            { name: '素质体育1', addr: '', teacher: '张威', hhmm: '08:50', wd: 6, w0: 12, w1: 13 },
        ];

        window.__calls = 0;
        window.__copied = '';
        window.fetch = (url, opt) => {
            if (String(url).indexOf('getScheduleData') < 0) {
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            }
            window.__calls++;
            const date = JSON.parse(opt.body).date;
            const base = Date.parse(date + 'T00:00:00Z');
            const data = [];
            // 一次返回一整周（真实接口若一次只回一天，脚本会自动退回按天拉）
            for (let i = 0; i < 7; i++) {
                const ms = base + i * DAY;
                const d = new Date(ms);
                const wd = d.getUTCDay();
                const wk = Math.floor((ms - START) / (7 * DAY)) + 1;
                const list = plan
                    // skip：那一周不上（真数据里第 5 周国庆，高数断了一周，
                    // 于是同一门课在 CSV 里是「3-4」「6-17」两段）
                    .filter((c) => c.wd === wd && wk >= c.w0 && wk <= c.w1
                        && !(c.skip && c.skip.indexOf(wk) >= 0))
                    .map((c) => ({
                        title: c.name, address: c.addr,
                        describeContent: '授课老师：' + c.teacher,
                        beginHour: c.hhmm, iconName: '课程',
                        date: d.toISOString().slice(0, 10),
                    }));
                if (list.length) {
                    data.push({ date: d.toISOString().slice(0, 10), week: WD[wd], whdxScheduleVoList: list });
                }
            }
            return Promise.resolve({ ok: true, json: () => Promise.resolve({ result: 1, data }) });
        };
        window.__realFetch = window.fetch;
        // DevTools 的 copy() 在页面里没有，补一个能记账的替身
        window.copy = (t) => { window.__copied = t; };
        return 1;
    })()`);
    ok('桩装好了', setup === 1 || setup === undefined, JSON.stringify(setup));

    // ---- 执行脚本原文（executeJavaScript 不受页面 CSP 限制）----
    const started = Date.now();
    const scriptText = await js('buildTtFetchScript()');
    if (typeof scriptText !== 'string') {
        ok('取到脚本原文', false, JSON.stringify(scriptText));
    } else {
        await win.webContents.executeJavaScript(scriptText).catch((e) => {
            ok('脚本执行没抛错', false, String(e && e.message));
        });
    }
    const elapsed = Date.now() - started;

    const snap = await js(`(function(){
        const csv = window.__copied || '';
        return {
            calls: window.__calls,
            csv,
            // 课表 CSV 是 CRLF（给 Excel 的），只按换行符切会给每行留一个回车，
            // 后面所有精确相等都会假失败——数据是对的，是解析没跟上
            lines: csv.split(/\\r?\\n/).filter(Boolean),
        };
    })()`);

    // ---- 请求次数 ----
    // 4 次探测（3 个按天 + 1 个 dateType=2）+ 18 周。旧实现是 140 次，
    // 这就是一分多钟的来源。桩对 dateType 不作区分，宽查询的结果覆盖了窄查询，
    // 所以脚本会认下 dateType=2，按周拉 18 次。
    ok('请求次数降到 22（4 探测 + 18 周）', snap.calls === 22, '实际 ' + snap.calls + ' 次');
    ok('没有按天拉 126 次', snap.calls < 30, String(snap.calls));
    ok('本地桩下跑完很快', elapsed < 5000, elapsed + 'ms');

    // ---- 合并结果 ----
    const lines = snap.lines || [];
    // 高数两个时段各断成 3-4 / 6-17 两段（第 5 周国庆），军事 1 段、材料学 1 段、
    // 国际交际英语换老师 2 段、素质体育 2 段、周六补课 1 段：2+2+1+1+2+2+1 = 11
    ok('输出 11 行', lines.length === 11, JSON.stringify(lines, null, 1));
    ok('自动复制走通了', snap.csv.indexOf('高等数学B1') >= 0);

    const has = (s) => lines.some((l) => l === s);
    ok('周一高数：第 1-2 节',
        has('高等数学B1,1,1,2,2区5-113,贺振亚,3-4') && has('高等数学B1,1,1,2,2区5-113,贺振亚,6-17'), lines.join(' | '));
    ok('周三高数：第 3-5 节（同名同教室同周次，靠「画在第几行」认出跨度是 3）',
        has('高等数学B1,3,3,5,2区5-113,贺振亚,3-4') && has('高等数学B1,3,3,5,2区5-113,贺振亚,6-17'), lines.join(' | '));
    ok('第 5 周周六补课的高数也是第 3-5 节（跟周三那次同一个起始节）',
        has('高等数学B1,6,3,5,2区5-113,贺振亚,5'), lines.join(' | '));
    ok('军事理论：第 1-3 节（卡上写 2 节、块却占 3 行，按块高改正）',
        has('军事理论与技能,2,1,3,2区5-213,徐志凌,3-17'), lines.join(' | '));
    ok('材料学：第 11-13 节',
        has('身边的材料学,1,11,13,2区5-409,肖文凯,6-13'), lines.join(' | '));
    ok('分段授课前半段：6-11 卢晓仙',
        has('国际交际英语 1,2,6,7,2区A110,卢晓仙,6-11'), lines.join(' | '));
    ok('分段授课后半段：12-17 田卓灵',
        has('国际交际英语 1,2,6,7,2区A110,田卓灵,12-17'), lines.join(' | '));
    ok('素质体育 周五：第 6-7 节',
        has('素质体育1,5,6,7,松园操场田径场,张威,5-17'), lines.join(' | '));
    ok('素质体育 周六：第 2-3 节（同课名同教师，靠画在第几行分开；卡上没写教室也不能丢）',
        has('素质体育1,6,2,3,,张威,12-13'), lines.join(' | '));

    // ---- 失败要报出来，不能静默少课 ----
    const failCase = await js(`(async function(){
        window.__calls = 0;
        window.__bad = 0;
        // 按日期定位失败，不按第几次调用：探测次数会随命中情况变化，
        // 按次数写死会让 500 落在探测上，测的就不是想测的东西
        const BAD = '2026-10-12';
        const base = window.__realFetch;
        // 正常请求走 base，由 base 自己记一次；只有 500 这条不经过 base，
        // 才在这里补记。两边都记会让每个请求被算两次
        window.fetch = (url, opt) => {
            if (String(url).indexOf('getScheduleData') < 0) return base(url, opt);
            if (JSON.parse(opt.body).date === BAD && window.__bad < 2) {
                window.__bad++;
                window.__calls++;
                return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
            }
            return base(url, opt);
        };
        window.__copied = '';
        return 1;
    })()`);
    ok('换成会 500 的接口', failCase === 1);

    if (typeof scriptText === 'string') {
        const before = await js('window.__calls');
        // 500 那次会重试 3 次，最终算 1 次失败；脚本不该崩
        const r = await win.webContents.executeJavaScript(scriptText)
            .then(() => 'ok').catch((e) => 'throw:' + (e && e.message));
        ok('接口 500 时脚本不崩（重试后继续）', r === 'ok', r);

        const after = await js(`({ calls: window.__calls, bad: window.__bad })`);
        // 用两次执行之间的差值，不依赖页面里把 __calls 重置成 0：
        // 上一轮的计数只要还有残留，绝对值就不可信，差值不会
        const run = after.calls - before;
        ok('500 会重试两次而不是当成没课',
            run === snap.calls + 2,
            '本轮 ' + run + ' 次，基线 ' + snap.calls + '，失败 ' + after.bad + ' 次');
    }

    // ---- 页面上那些文字全没了也得对 ----
    // 前面三版都靠页面文字：表头认列、左列「N节」认行。表头一改版、
    // 行标一变成图片，跨度就退回 2 节。这一版只认卡片自己的几何，
    // 所以把表头和行标全删掉，结果必须一模一样。
    await js(`(function(){
        document.querySelectorAll('div').forEach((d) => {
            if (d.children.length) return;
            const t = (d.textContent || '').trim();
            if (/^(星期|周|礼拜)[一二三四五六日天]$/.test(t) || /^\d{1,2}节$/.test(t)) d.remove();
        });
        window.__logs = [];
        window.__oldLog = console.log;
        console.log = function () { window.__logs.push([].slice.call(arguments).join(' ')); };
        window.__copied = '';
        return 1;
    })()`);
    if (typeof scriptText === 'string') {
        await win.webContents.executeJavaScript(scriptText).catch(() => {});
    }
    const noHead = await js(`(function(){
        console.log = window.__oldLog;
        return { csv: window.__copied || '', logs: window.__logs || [] };
    })()`);
    ok('删掉表头和左列行标，结果一模一样（跨度只靠卡片几何）',
        (noHead.csv || '') === (snap.csv || ''),
        JSON.stringify((noHead.csv || '').split('\n')));
    ok('并且没有谎报「算不出跨度」',
        !(noHead.logs || []).some((l) => l.indexOf('算不出') >= 0),
        JSON.stringify(noHead.logs));

    // ---- 周次写法换成断周 / 单双周，结果必须一模一样 ----
    //
    // 页面上的周次不一定是「3-17周」这种整段。断周（「3-4,6-17周」）和
    // 单双周（「6-13周(单)」）都见过。原来的正则只认整段一种写法，
    // 认不出就整张卡都不要——卡没了，跨度退回 2 节，三节的课静默变两节。
    // 这里把两门课的周次文字改成那两种写法，其余不动，CSV 必须逐字相同。
    await js(`(function(){
        document.querySelectorAll('div').forEach(function (d) {
            if (d.childElementCount !== 1) return;
            const h3 = d.firstElementChild;
            if (!h3 || h3.tagName !== 'H3') return;
            const t = d.textContent || '';
            // 只改文字节点，不能整体重写 textContent——那会把卡片里的 h3
            // 一起删掉，脚本就再也找不到这张卡（测的就不是周次写法了）
            let tn = null;
            for (let i = 0; i < d.childNodes.length; i++) {
                if (d.childNodes[i].nodeType === 3) { tn = d.childNodes[i]; break; }
            }
            if (!tn) return;
            if (t.indexOf('高等数学B1') === 0 && t.indexOf('2节') >= 0) {
                tn.nodeValue = '高等数学B1 3-4,6-17周，2节，2区5-113';
            } else if (t.indexOf('身边的材料学') === 0) {
                tn.nodeValue = '身边的材料学 6-13周(单)，3节，2区5-409';
            }
        });
        window.__copied = '';
        return 1;
    })()`);
    if (typeof scriptText === 'string') {
        await win.webContents.executeJavaScript(scriptText).catch(() => {});
    }
    const oddWeeks = await js('window.__copied || ""');
    ok('周次写成断周 / 单双周，跨度照样读得出来（整张 CSV 与基准一致）',
        (oddWeeks || '') === (snap.csv || ''),
        JSON.stringify((oddWeeks || '').split('\n')));

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => {
        console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name);
        if (!r.pass && r.extra) console.log('      ' + r.extra);
    });
    console.log(`\n${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
    app.exit(pass === results.length ? 0 : 1);
});
