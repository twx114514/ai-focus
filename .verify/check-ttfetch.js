// 「从教务课表页拉全学期」的验证。
//
// 重点不是脚本能不能跑（那要在真浏览器里跑才知道），而是三件能在应用里查的事：
//   1. 生成的脚本语法必须是好的——模板字符串会把 \d 吃成 d、把 \n 吃成真换行，
//      这种错在本地看不出，粘到 Console 才会炸
//   2. 没填学期第一天就不能给脚本，否则周次全是错的
//   3. 剪贴板里混着日志时，只能挑出 7 列的课表行
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-ttfetch.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

// 模拟脚本跑完之后剪贴板里的东西：前面混着进度日志，后面才是 CSV
const MIXED = [
    '页面读到 11 个课程块，跨度按块高度换算好了',
    '已拉 40/140',
    '已拉 80/140',
    '已拉 120/140',
    '===== 3 行 =====',
    '高等数学B1,1,1,2,2区5-113,贺振亚,6-17',
    '国际交际英语 1,2,6,7,2区A110,卢晓仙,6-11',
    '国际交际英语 1,2,6,7,2区A110,田卓灵,12-17',
    '已复制到剪贴板，回应用点「粘贴结果并解析」',
].join('\n');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-ttfetch-' + Date.now());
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
    // 出错时把消息带出来，否则 executeJavaScript 的 rejection 没人接，
    // 整个测试会静默挂到超时
    const js = (code) => win.webContents.executeJavaScript(code)
        .catch((e) => ({ __err: String(e && e.message || e) }));

    await js(`(function(){ window.confirm = function(){ return true; }; return 1; })()`);

    // ---- 1. 界面元素在 ----
    const dom = await js(`(function(){
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        return {
            card: !!document.querySelector('#tab-timetable .tt-tag'),
            copyBtn: [...document.querySelectorAll('#tab-timetable button')].some((b) => /复制抓取脚本/.test(b.textContent)),
            pasteBtn: [...document.querySelectorAll('#tab-timetable button')].some((b) => /粘贴结果并解析/.test(b.textContent)),
            scriptBox: !!document.getElementById('tt-fetch-script'),
            tipBox: !!document.getElementById('tt-fetch-tip'),
        };
    })()`);
    ok('卡片有「武大」角标', dom.card === true);
    ok('有「复制抓取脚本」按钮', dom.copyBtn === true);
    ok('有「粘贴结果并解析」按钮', dom.pasteBtn === true);
    ok('有脚本预览框和提示行', dom.scriptBox === true && dom.tipBox === true);

    // ---- 2. 没填学期第一天：拦下来，不给脚本 ----
    const noTerm = await js(`(function(){
        Store.setTermStart('');
        document.getElementById('tt-fetch-script').value = '';
        copyTtFetchScript();
        return {
            tip: document.getElementById('tt-fetch-tip').textContent,
            bad: document.getElementById('tt-fetch-tip').style.color,
            script: document.getElementById('tt-fetch-script').value,
        };
    })()`);
    ok('没填学期第一天：提示去填日期', /学期第一周的周一/.test(noTerm.tip), noTerm.tip);
    ok('没填学期第一天：提示是告警色', /accent/.test(noTerm.bad), noTerm.bad);
    ok('没填学期第一天：不生成脚本', noTerm.script === '', noTerm.script.slice(0, 40));

    // ---- 3. 填了之后生成脚本，检查放在 Node 侧 ----
    // 这些断言原本写在页面里，要穿两层模板字符串转义，极容易写出病句。
    // 改成把脚本原文取回来，在 Node 里直接查，所见即所得。
    await js(`(function(){ Store.setTermStart('2026-09-07'); return 1; })()`);
    const scriptText = await js('buildTtFetchScript()');

    ok('脚本非空', scriptText.length > 2000, 'len=' + scriptText.length);
    ok('START 是学期第一天的毫秒值', scriptText.indexOf('const START = 1788739200000') >= 0);
    ok('带上了武大接口路径', scriptText.indexOf('/whdxSchedule/getScheduleData') >= 0);
    ok('SLOT 表含第 1 节 08:00', scriptText.indexOf('"08:00":1') >= 0);
    ok('SLOT 表含第 13 节 20:10', scriptText.indexOf('"20:10":13') >= 0);
    ok('正则没被模板字符串吃掉（仍是 \d）',
        scriptText.indexOf('(?<![-\\d])(\\d{1,2})\\s*节') >= 0,
        '拿生成后的脚本文本查，不是查源码');
    // 输出给 Excel 的 CSV 必须是 CRLF（第 17 轮的教训：裸 LF 会被读成一行）。
    // 这条盯的是「模板字符串把换行吃掉」——脚本里必须留着转义写法，不能变成字面反斜杠
    ok('join 的是真 CRLF（脚本里是转义写法，不是字面反斜杠）',
        scriptText.indexOf('lines.join("\\r\\n")') >= 0);
    ok('脚本里没有未展开的模板占位', scriptText.indexOf('${') < 0);

    // ---- 3b. 提速与健壮性 ----
    ok('先探几发判断接口粒度', scriptText.indexOf('probeDates.map(p => once(p, 1))') >= 0);
    ok('探测隔周取样，不只看第一周', scriptText.indexOf('[0, 4, 8].map') >= 0);
    ok('整周模式按 18 次拉', scriptText.indexOf('step > 1 ? 18 : 126') >= 0);
    ok('日模式并发提到 24', scriptText.indexOf('step > 1 ? 6 : 24') >= 0);
    ok('去掉了每条请求之间的固定 sleep', scriptText.indexOf('setTimeout(r, 60)') < 0);
    ok('请求失败会重试', scriptText.indexOf('t < 3') >= 0 && scriptText.indexOf('failed++') >= 0);
    ok('4xx/5xx 当失败处理，不被当成没课', scriptText.indexOf('if (!r.ok) throw') >= 0);
    ok('顺手试 dateType=2 能不能按周/整学期拿', scriptText.indexOf('once(probeDates[2], 2)') >= 0);
    ok('整学期一次拿完就不再重复拉', scriptText.indexOf('whole ? 0 : (step > 1 ? 18 : 126)') >= 0);

    // ---- 3c. 跨度：块高 ÷ 节数 定行高，纵向位置定「第几行」 ----
    // 前三版依次栽在表头、行标、周次区间上，都是在读页面上的「文字」。
    // 文字会变（同一页有 12 处「周X」、行标不是纯文本、两门高数四项全同），
    // 几何不会变：卡片高度 = 节数 × 行高，课表行横竖对齐。
    ok('跨度直接取卡片上的「N节」', scriptText.indexOf('span: sp.n') >= 0);
    // 课块没有独立包裹元素时，向上找的第一个含「N-M周，K节」的祖先可能是
    // 整行甚至整张表，textContent 里第一个匹配属于隔壁那门课——跨度张冠李戴。
    // 要求那一层里该模式只出现一次，出现两次以上就不吃这张卡
    ok('只吃「只含这一门课」的那层，不吃到隔壁课',
        scriptText.indexOf('spanCount(t)') >= 0 && scriptText.indexOf('if (n > 1) break;') >= 0);
    ok('行高 = 中位数(块高 / 节数)', scriptText.indexOf('rat = cards.map(c => c.h / c.span)') >= 0);
    ok('比值散得厉害就不敢反推节数', scriptText.indexOf('rowHsg <= 0.6') >= 0);
    ok('块高与写的节数不符时按块高改正', scriptText.indexOf('Math.round(c.h / rowH)') >= 0);
    // 同名课（周一高数 2 节、周三 3 节）文字上完全一样，唯一区别是画在第几行
    ok('同名课按「画在第几行」分跨度',
        scriptText.indexOf('Math.round((c.top - top0) / rowH)') >= 0
        && scriptText.indexOf('spanMap[name + "|" + best]') >= 0);
    ok('不再依赖表头文字', scriptText.indexOf('hi / lo <= 1.3') < 0 && scriptText.indexOf('best.wd') < 0);
    ok('不再依赖左侧行标文字', scriptText.indexOf('r.cy - rowH / 2') < 0 && scriptText.indexOf('1-2})节$') < 0);
    ok('分不出跨度时明确报出来', scriptText.indexOf('算不出「上几节」') >= 0);
    ok('把同名课分了哪些跨度打出来让人核对', scriptText.indexOf('同名课按「画在第几行」分的跨度') >= 0);

    // ---- 3c. 不在课表页就一条都不输出 ----
    // 页面上没有课程块时（不在课表页 / 这一周没课），继续拉接口只会产出
    // 一张「全部按 2 节」的课表——三节的课就这么静默变两节，且输出看着正常。
    // 所以必须在请求发出之前 return，而不是只打一句提示继续跑。
    const stopAt = scriptText.indexOf('没读到课程块，已停止');
    const firstReq = scriptText.indexOf('const post = (date, dt) => fetch');
    ok('没读到课程块时中止（不是只警告）',
        stopAt >= 0 && scriptText.indexOf('return;', stopAt) > stopAt);
    ok('中止发生在发出任何请求之前', stopAt >= 0 && firstReq > stopAt, 'stop=' + stopAt + ' req=' + firstReq);

    // ---- 3d. 交付：下载兜底 ----
    // 上一版的三条复制路径在真 Chrome 里全挂了：copy() 取不到，
    // clipboard/execCommand 要用户手势，而脚本 await 了半分钟，手势早过期
    ok('剪贴板失败后走下载', scriptText.indexOf('a.download') >= 0);
    ok('复制仍先试 DevTools 的 copy()', scriptText.indexOf('copy(csv)') >= 0);
    ok('有请求失败时明确告警', scriptText.indexOf('重试后仍然失败') >= 0);

    // ---- 4. 生成的脚本语法必须是好的 ----
    // 不能在页面里用 new Function 验：应用带 CSP，禁止 unsafe-eval，
    // 一调就抛 CSP 错误，看起来像脚本语法坏了。改到 Node 侧解析。
    let syntaxOk = true;
    let syntaxErr = '';
    try {
        new (require('vm').Script)(scriptText);
    } catch (e) {
        syntaxOk = false;
        syntaxErr = e.message;
    }
    ok('生成的脚本语法可通过解析', syntaxOk === true, syntaxErr);

    // ---- 5. 剪贴板里混着日志：只挑 7 列的行 ----
    // 替换读取函数，不碰 navigator.clipboard：那个属性不可覆写，
    // 而且真去调在没有焦点的窗口里会一直挂着
    await js(`(function(){
        window.readClipboardText = () => Promise.resolve(${JSON.stringify(MIXED)});
        return 1;
    })()`);

    const pasted = await js(`(async function(){
        Store.replaceCourses([]);
        renderTimetable();
        await pasteTtFetchResult();
        return {
            rows: document.getElementById('tt-paste').value.split('\\n').filter(Boolean),
            count: document.getElementById('tt-preview-count').textContent,
            shown: getComputedStyle(document.getElementById('tt-preview')).display !== 'none',
            tip: document.getElementById('tt-fetch-tip').textContent,
            stored: Store.ttCourses().length,
        };
    })()`);
    ok('日志行被过滤，只留 3 行课表', pasted.rows.length === 3, pasted.rows.join(' | '));
    ok('第一行是高等数学', /高等数学B1/.test(pasted.rows[0] || ''), pasted.rows[0]);
    ok('预览认出 3 门课', pasted.count === '3', pasted.count);
    ok('预览区出现', pasted.shown === true);
    ok('提示写了读入几行', /读入 3 行/.test(pasted.tip), pasted.tip);
    ok('还没点导入时不落库', pasted.stored === 0, String(pasted.stored));

    // ---- 6. 分段授课的课，两段都要在 ----
    const both = await js(`(function(){
        confirmTtImport();
        return Store.ttCourses().map((c) => c.name + '@' + c.weeks).join(' | ');
    })()`);
    ok('国际交际英语拆成两段都进来了',
        /6-11/.test(both) && /12-17/.test(both), both);

    // ---- 6b. 同一格子里两段课：必须都看得见 ----
    // 上一版两个块落在同一个 grid 区域，后画的盖住先画的，
    // 屏幕上只剩一个周次，用户以为课漏了
    const stacked = await js(`(function(){
        Store.replaceCourses([
            { name: '甲课', weekday: 3, from: 1, to: 3, place: 'A101', weeks: '1-20' },
            { name: '乙课', weekday: 3, from: 1, to: 3, place: 'B202', weeks: '1-20' },
        ]);
        renderTimetable();
        const st = document.querySelector('#tt-grid .tt-stack');
        return {
            stacks: document.querySelectorAll('#tt-grid .tt-stack').length,
            items: st ? st.querySelectorAll('.tt-stack-item').length : 0,
            names: st ? [...st.querySelectorAll('.tt-stack-item b')].map((b) => b.textContent).join('|') : '',
            row: st ? st.style.gridRow : '',
        };
    })()`);
    ok('同格子两段课竖排成两块',
        stacked.stacks === 1 && stacked.items === 2, JSON.stringify(stacked));
    ok('两段的课名都在', /甲课/.test(stacked.names) && /乙课/.test(stacked.names), stacked.names);
    ok('竖排壳跨到第 1-3 节', String(stacked.row).replace(/\s/g, '') === '2/5', stacked.row);

    // ---- 6c. 文件导入和剪贴板走同一套解析 ----
    const viaText = await js(`(function(){
        Store.replaceCourses([]);
        const done = applyTtFetchText('一些无关的日志行\\n高等数学B1,1,1,3,2区5-113,贺振亚,6-17');
        return { done, raw: document.getElementById('tt-paste').value.trim() };
    })()`);
    ok('文件/粘贴共用一套解析', viaText.done === true && /高等数学B1/.test(viaText.raw), JSON.stringify(viaText));
    ok('三节的课按 1-3 节落库', /,1,1,3,/.test(viaText.raw), viaText.raw);

    // ---- 7. 剪贴板为空：给提示，不写脏数据 ----
    await js(`(function(){
        window.readClipboardText = () => Promise.resolve('');
        document.getElementById('tt-paste').value = '占位';
        return 1;
    })()`);
    const emptyCb = await js(`(async function(){
        await pasteTtFetchResult();
        return {
            tip: document.getElementById('tt-fetch-tip').textContent,
            paste: document.getElementById('tt-paste').value,
        };
    })()`);
    ok('剪贴板为空：提示手动复制', /剪贴板是空的/.test(emptyCb.tip), emptyCb.tip);
    ok('剪贴板为空：不覆盖已有内容', emptyCb.paste === '占位', emptyCb.paste);

    // ---- 8. 剪贴板里全是日志：拒绝 ----
    await js(`(function(){
        window.readClipboardText = () => Promise.resolve('已拉 40/140\\n已拉 80/140');
        return 1;
    })()`);
    const junkCb = await js(`(async function(){
        await pasteTtFetchResult();
        return document.getElementById('tt-fetch-tip').textContent;
    })()`);
    ok('剪贴板里没课表行：明确说没有', /没有可用的课表行/.test(junkCb), junkCb);

    // ---- 输出 ----
    const pass = results.filter((x) => x.pass).length;
    results.forEach((x) => {
        console.log((x.pass ? 'PASS  ' : 'FAIL  ') + x.name + (x.extra && !x.pass ? '  [' + x.extra + ']' : ''));
    });
    console.log(`\n${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
