// 英文界面残留中文扫描。
//
// 为什么要这个：截图逐屏看会漏，而且漏的往往是弹窗和折叠区。
// 这里切到 en-US、把每个页签点一遍、再把主要弹窗开一遍，遍历所有文本节点
// 和 placeholder/title，凡是还含汉字的都打出来。
//
// 打印格式： [页签] 类型 | 选择器 | 文本
// 用户自己录入的内容（课程名、任务名、日程标题）也会被打出来——那是数据，
// 不是漏翻，看的时候按选择器分辨。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'scan-zh.txt');
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };

function finish(code) {
    try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (e) { /* 写不出就算了 */ }
    app.exit(code || 0);
}

app.whenReady().then(async () => {
    try {
        const tmp = path.join(__dirname, '.udata-scan-' + Date.now());
        fs.mkdirSync(tmp, { recursive: true });
        app.setPath('userData', tmp);

        const win = new BrowserWindow({
            width: 1440, height: 1000, show: false,
            webPreferences: {
                contextIsolation: true, nodeIntegration: false,
                preload: path.join(ROOT, 'preload.js'),
                offscreen: true, backgroundThrottling: false,
            },
        });

        const js = (c) => Promise.race([
            win.webContents.executeJavaScript(c, true),
            new Promise((_, rej) => setTimeout(() => rej(new Error('JS 超时')), 6000)),
        ]);
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));

        await win.loadFile(path.join(ROOT, 'index.html'));
        await wait(1200);

        // 先灌一批假数据：空 profile 下报告卡片、图表、徽章、诊断段全是空态，
        // 扫不到那些只在有数据时才出现的文案
        const seed = await js(`(function(){
            if (!window.Store) return 'no-store';
            const key = (d) => {
                const p = (n) => String(n).padStart(2, '0');
                return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
            };
            const sessions = [];
            for (let i = 0; i < 18; i++) {
                const d = new Date();
                d.setDate(d.getDate() - (i % 12));
                d.setHours(9 + (i % 10), 0, 0, 0);
                const aborted = i % 5 === 0;
                sessions.push({
                    id: 'seed' + i, taskId: null, task: '高等数学', plannedMin: 30,
                    minutes: aborted ? 8 : 30, startedAt: d.toISOString(),
                    endedAt: d.toISOString(), day: key(d), distractions: i % 3,
                    aborted: aborted, reason: aborted ? ['计划有变', '困了', '被打断'][i % 3] : '',
                });
            }
            Store.data.sessions = sessions.concat(Store.data.sessions);

            ['交实验报告', '复习线代', '背单词', '写周报', '整理笔记'].forEach(function (t, i) {
                const task = Store.addTask({ title: t, estMin: 30, subject: i % 2 ? 'science' : 'general' });
                if (i < 2) Store.updateTask(task.id, { status: 'done' });
            });

            Store.addEvent({ title: '交电路实验报告', date: key(new Date()), time: '23:59', remindDays: 0 });
            Store.addEvent({ title: '报名截止', date: key(new Date(Date.now() + 864e5)), time: '', remindDays: 1 });
            Store.save();
            return 'ok';
        })()`);
        log('灌数据: ' + seed);

        const set = await js(`(function(){
            if (!window.Store) return 'no-store';
            Store.settings.lang = 'en-US';
            Store.save();
            return 'ok';
        })()`);
        log('设置语言: ' + set);

        // 用 loadFile 重新载入，不用 reload：reload 之后紧接着 executeJavaScript
        // 会卡在"页面正在导航"上
        await win.loadFile(path.join(ROOT, 'index.html'));
        await wait(1400);

        const lang = await js(`(function(){
            return { i18n: window.I18N ? I18N.current() : null, html: document.documentElement.lang };
        })()`);
        log('当前语言 ' + JSON.stringify(lang));

        // 扫描代码放在 scan-zh-inject.js 里单独维护：模板字符串里嵌正则会吃掉反斜杠
        const scanOne = fs.readFileSync(path.join(__dirname, 'scan-zh-inject.js'), 'utf8');

        const all = [];
        const collect = async (label) => {
            try {
                const rows = await js(scanOne);
                rows.forEach((r) => all.push(label + '\t' + r));
            } catch (e) {
                log('!! 扫描失败 ' + label + '：' + e.message);
            }
        };

        const PANES = [
            ['tab-module1', '1 · AI Assist'],
            ['tab-module2', '2 · Guard'],
            ['tab-module4', '3 · Dashboard'],
            ['tab-module5', '4 · Growth'],
            ['tab-timetable', '5 · Timetable'],
            ['tab-settings', 'Settings'],
        ];
        for (const pane of PANES) {
            try {
                await js(`(function(){
                    var el = document.getElementById(${JSON.stringify(pane[0])});
                    var btn = document.querySelector('.nav-btn');
                    if (typeof switchTab === 'function') switchTab(${JSON.stringify(pane[0])}, btn);
                    else if (el) el.classList.add('active');
                    return 1;
                })()`);
            } catch (e) { /* 单个页签失败不影响其它 */ }
            await wait(600);
            await collect(pane[1]);
        }

        // AI 面板是右下角的浮层，不在任何页签里，得单独点开
        try {
            const opened = await js(`(function(){
                var f = document.getElementById('ai-fab');
                var p = document.getElementById('ai-panel');
                if (f) f.click(); else if (p) p.classList.add('show');
                return p ? p.classList.contains('show') : 'none';
            })()`);
            log('AI 面板打开: ' + opened);
        } catch (e) { log('!! AI 面板打开失败 ' + e.message); }
        await wait(700);
        await collect('浮层:AI 面板');

        // 弹窗：入定确认、点叉的询问、专注中的退出确认
        const modals = [
            ['入定确认', `(function(){ try { startPomodoro(document.querySelector('.focus-wrapper')); } catch(e) { return 'E:' + e.message; } return 1; })()`],
            ['退出询问', `(function(){ try { askCloseChoice(); } catch(e) { return 'E:' + e.message; } return 1; })()`],
            ['专注中退出', `(function(){ try { focusState.deadline = Date.now() + 9*60000; focusState.totalMs = 25*60000; isFocusing = true; askQuitApp(); } catch(e) { return 'E:' + e.message; } return 1; })()`],
        ];
        for (const pair of modals) {
            const label = pair[0];
            const code = pair[1];
            try { await js(`(function(){ try { closeModal(); } catch(e) {} return 1; })()`); } catch (e) { /* 忽略 */ }
            let r = null;
            try { r = await js(code); } catch (e) { r = 'E:' + e.message; }
            await wait(500);
            await collect('弹窗:' + label);
            if (typeof r === 'string' && r.indexOf('E:') === 0) log('!! 弹窗失败 ' + label + ' ' + r);
        }

        const seen = new Set();
        const uniq = all.filter((line) => {
            const k = line.split('\t').slice(1).join('\t');
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
        log('==== 残留中文 ' + uniq.length + ' 条 ====');
        uniq.forEach((l) => log(l));
        finish(0);
    } catch (e) {
        log('FATAL ' + ((e && e.stack) || e));
        finish(1);
    }
});
