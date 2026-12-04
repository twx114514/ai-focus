// 分心提示的验收（2026-11-22 第 1、3 条）
//
// 用户原话：「除去语音提示外，能否增加弹窗提示进行补充，有时不开声音会错过」
//           「浏览器刷 b 站没有提示，是扩展没装的问题吗」
//
// 第 3 条查下来是真 bug，而且不是扩展的事：
//   policy() 每一类都返回 level:'light'，全文件没有一处产生 'heavy'；
//   Store.addDistraction 又根本没把 level 落库。
//   于是「语音只在 heavy 播」「回来条只在 heavy 出」这两条判定永远为假——
//   分心提示实际只剩屏幕边缘红一秒，人在浏览器里刷视频根本看不见。
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-notify.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const out = [];
const log = (s) => { out.push(s); };
let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
    if (cond) { pass += 1; log(`PASS  ${name}${extra ? '  ' + extra : ''}`); }
    else { fail += 1; log(`FAIL  ${name}${extra ? '  ' + extra : ''}`); }
};

// 一段「在 B 站待着」的模拟：固定前台样本，手动驱动 tick
function scene(p) {
    return `(async function () {
        const P = ${JSON.stringify(p)};
        const wait = (ms) => new Promise(function (r) { setTimeout(r, ms); });
        Store.data.distractions.length = 0;
        Store.settings.lightDistractSec = P.light;
        Store.settings.heavyDistractSec = P.heavy;

        const got = [];
        Monitor.stop();
        Monitor._setDeps({
            idle: function () { return 0; },
            sample: { app: 'msedge.exe', title: '哔哩哔哩 (゜-゜)つロ 干杯~-bilibili - Microsoft Edge', at: Date.now() },
        });
        Monitor.setPaperMode(false);
        Monitor.start('sess-notify', {
            onEvent: function (ev) { got.push({ level: ev.level, seconds: ev.seconds, id: ev.id, kind: ev.kind }); },
            manual: true,
        });

        for (let i = 0; i < (P.rounds || 1); i++) {
            await Monitor._tick();
            if (i < (P.rounds || 1) - 1) await wait(P.wait);
        }
        Monitor.stop();

        return {
            calls: got,
            stored: Store.data.distractions.map(function (d) { return { level: d.level, seconds: d.seconds }; }),
        };
    })()`;
}

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-notify-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 3000));
    const js = (code) => win.webContents.executeJavaScript(code);

    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    const renderSrc = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
    const monitorSrc = fs.readFileSync(path.join(ROOT, 'js', 'monitor.js'), 'utf8');
    const storeSrc = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

    // -----------------------------------------------------------------------
    log('---- 一、断链本身：level 与升级线 ----');

    const scale = await js(`(function(){
        const cfg = { lightDistractSec: 15, heavyDistractSec: 60 };
        return {
            escalate: Monitor.escalateSec(cfg),
            lightTooHigh: Monitor.escalateSec({ lightDistractSec: 15, heavyDistractSec: 5 }),
            hasFn: typeof Monitor.escalateSec === 'function',
        };
    })()`);
    ok('升级线存在', scale.hasFn === true);
    ok('默认设置下升级线 = 60 秒（重度阈值）', scale.escalate === 60, String(scale.escalate));
    ok('重度阈值设得比轻度还小时，升级线不会越过轻度（至少 light+5）',
        scale.lightTooHigh === 20, String(scale.lightTooHigh));

    // Store 有没有把 level 落库 —— 这是断链的第二处
    const storeLevel = await js(`(function(){
        Store.data.distractions.length = 0;
        const a = Store.addDistraction({ kind:'switch', counted:true, level:'heavy', detail:'测试', seconds: 5 });
        const b = Store.addDistraction({ kind:'switch', counted:true, detail:'测试2', seconds: 5 });
        const c = Store.addDistraction({ kind:'idle', counted:true, level:'light', detail:'测试3', seconds: 5 });
        return { heavy: a && a.level, absent: b && b.level, light: c && c.level };
    })()`);
    ok('level:heavy 会落库', storeLevel.heavy === 'heavy', String(storeLevel.heavy));
    ok('没传 level 时默认 light（不是 undefined）', storeLevel.absent === 'light', String(storeLevel.absent));
    ok('level:light 原样保留', storeLevel.light === 'light', String(storeLevel.light));

    const escalate = await js(`(function(){
        Store.data.distractions.length = 0;
        const ev = Store.addDistraction({ kind:'switch', counted:true, level:'light', detail:'测试', seconds: 5 });
        const up = Store.escalateDistraction(ev.id, 90);
        // 同一个对象引用，后面再改会跟着变，所以要当场取快照
        const snap = { level: up && up.level, seconds: up && up.seconds };
        const again = Store.escalateDistraction(ev.id, 120);
        const miss = Store.escalateDistraction('不存在的 id', 10);
        return { level: snap.level, seconds: snap.seconds, again: again && again.seconds, miss: miss };
    })()`);
    ok('escalateDistraction 把 level 改成 heavy', escalate.level === 'heavy', String(escalate.level));
    ok('顺便刷新时长', escalate.seconds === 90, String(escalate.seconds));
    ok('id 不存在时返回 null，不抛异常', escalate.miss === null, String(escalate.miss));

    // -----------------------------------------------------------------------
    log('');
    log('---- 二、真实判定走一遍：轻度 → 升级 → 不重复喊 ----');

    // 第一轮 tick 建段（dur=0），等 6 秒第二轮够 5 秒阈值 → 记一条 light
    const one = await js(scene({ light: 5, heavy: 5, rounds: 2, wait: 6000 }));
    ok('到阈值记 1 条', one.stored.length === 1, JSON.stringify(one.stored));
    ok('第一次回调是 light', one.calls[0] && one.calls[0].level === 'light', JSON.stringify(one.calls[0]));
    ok('kind 是 switch（娱乐）', one.calls[0] && one.calls[0].kind === 'switch', one.calls[0] && one.calls[0].kind);
    ok('只回调 1 次（不按 5 秒刷屏）', one.calls.length === 1, String(one.calls.length));

    // 三段：建段 → 记录 → 升级。升级线 = max(light+5, heavy) = 10 秒
    const two = await js(scene({ light: 5, heavy: 5, rounds: 3, wait: 6000 }));
    ok('继续待着会再回调一次（升级）', two.calls.length === 2, String(two.calls.length));
    ok('第二次是 heavy', two.calls[1] && two.calls[1].level === 'heavy', JSON.stringify(two.calls[1]));
    ok('升级的是同一条记录，不是新记一条', two.calls[0] && two.calls[1] && two.calls[0].id === two.calls[1].id,
        `${two.calls[0] && two.calls[0].id} vs ${two.calls[1] && two.calls[1].id}`);
    ok('库里仍然只有 1 条', two.stored.length === 1, JSON.stringify(two.stored));
    ok('库里的 level 已经变 heavy', two.stored[0] && two.stored[0].level === 'heavy', JSON.stringify(two.stored[0]));
    ok('升级后时长被刷新（不是停在 6 秒）', two.stored[0] && two.stored[0].seconds >= 10, JSON.stringify(two.stored[0]));

    // -----------------------------------------------------------------------
    log('');
    log('---- 三、四条通道的接线 ----');

    ok('渲染层有系统通知实现', /new Notification\(/.test(renderSrc));
    ok('通知点了会把窗口叫到前面', /n\.onclick[\s\S]{0,200}focusWindow/.test(renderSrc));
    ok('通知静音（声音交给语音通道，避免双重响）', /silent:\s*true/.test(renderSrc));
    ok('通知按「事件 id + 级别」去重', /notifiedEvents\.has\(key\)/.test(renderSrc));

    ok('有任务栏闪烁调用', /host\.setFlash\(true\)/.test(renderSrc));
    ok('窗口回到前台会停闪', /addEventListener\('focus'[\s\S]{0,120}setFlash\(false\)/.test(renderSrc));

    ok('只在窗口不在前台时才发通知 / 闪任务栏',
        /if \(!document\.hasFocus\(\)\) \{[\s\S]{0,400}setFlash\(true\)/.test(renderSrc));
    ok('语音仍然只在 heavy 播', /if \(heavy\) \{[\s\S]{0,220}?speak\(/.test(renderSrc));
    ok('语音不再先判开关（0 由 speak 自己判，两道判断容易走岔）',
        !/Store\.settings\.ttsWarn/.test(renderSrc) && !/Store\.settings\.notifySound/.test(renderSrc));
    ok('回来条 light 也出（原来只有 heavy，等于不存在）',
        /function showComeback[\s\S]{0,300}!ev\.counted/.test(renderSrc) && !/ev\.level !== 'heavy'\) return;/.test(renderSrc));

    ok('preload 暴露 setFlash', /setFlash:\s*\(on\)\s*=>\s*ipcRenderer\.invoke\('host:flash'/.test(preloadSrc));
    ok('preload 暴露 focusWindow', /focusWindow:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('host:focus-window'/.test(preloadSrc));
    ok('主进程实现 host:flash', /ipcMain\.handle\('host:flash'[\s\S]{0,200}flashFrame/.test(mainSrc));
    ok('主进程实现 host:focus-window', /ipcMain\.handle\('host:focus-window'/.test(mainSrc));
    ok('窗口获得焦点时主进程也停闪', /win\.on\('focus'[\s\S]{0,120}flashFrame\(false\)/.test(mainSrc));
    ok('设了 AppUserModelId（否则通知显示成 electron.app.Electron）',
        /setAppUserModelId\('com\.luojia\.focus'\)/.test(mainSrc));

    // -----------------------------------------------------------------------
    log('');
    log('---- 四、设置项 ----');

    const ui = await js(`(function(){
        const g = (id) => document.getElementById(id);
        return {
            alertVol: !!g('set-alert-vol'),
            ttsVol: !!g('set-tts-vol'),
            desktop: !!g('set-notify-desktop'),
            flash: !!g('set-notify-flash'),
            oldSound: !!g('set-notify-sound'),
            oldTts: !!g('set-tts'),
            desktopChecked: g('set-notify-desktop') ? g('set-notify-desktop').checked : null,
            flashChecked: g('set-notify-flash') ? g('set-notify-flash').checked : null,
        };
    })()`);
    ok('设置里有「系统通知」', ui.desktop === true);
    ok('设置里有「任务栏闪烁」', ui.flash === true);
    ok('设置里有提示音音量滑块', ui.alertVol === true);
    ok('设置里有语音音量滑块', ui.ttsVol === true);
    ok('系统通知默认勾上', ui.desktopChecked === true);
    ok('任务栏闪烁默认勾上', ui.flashChecked === true);
    ok('旧的两个声音开关已经下线（0 就是关）', ui.oldSound === false && ui.oldTts === false);

    ok('默认值写进 store', /notifyDesktop:\s*true/.test(storeSrc) && /notifyFlash:\s*true/.test(storeSrc));
    ok('老数据没这两字段时按开处理', /s\.notifyDesktop !== false/.test(renderSrc) && /s\.notifyFlash !== false/.test(renderSrc));
    ok('保存时读这两个开关',
        /s\.notifyDesktop = ndEl\.checked/.test(renderSrc)
        && /s\.notifyFlash = nfEl\.checked/.test(renderSrc));
    ok('界面文案说明了「拖到 0 就是关」', /拖到 0 就是关/.test(htmlSrc));

    // 提示音（2026-11-25）。和语音分开的一条独立通道：
    // 语音要系统里有中文语音包，提示音是本地合成的，什么机器都能响
    ok('有独立的提示音实现', /alert\(\) \{/.test(fs.readFileSync(path.join(ROOT, 'js', 'audio.js'), 'utf8')));
    ok('提示音在分心回调里响，且不依赖任何开关', /Sound\.alert\(\)/.test(renderSrc));
    ok('提示音的音量是独立字段', /alertVolume:\s*0\.7/.test(storeSrc));

    // -----------------------------------------------------------------------
    log('');
    log('---- 五、离开阈值那句提示对不对 ----');

    const away = await js(`(function(){
        Store.settings.heavyDistractSec = 60;
        return { shown: awaySecOf(), real: Monitor.awayThreshold({ heavyDistractSec: 60 }) };
    })()`);
    ok('界面显示的离开阈值 = 判定器实际用的', away.shown === away.real, `${away.shown} vs ${away.real}`);
    ok('默认是 300 秒（5 分钟）', away.real === 300, String(away.real));
    ok('界面不再写「这条不进分心次数」', !/这条不进分心次数/.test(htmlSrc));
    ok('monitor 里 away 是计数的', /case 'away':[\s\S]{0,400}counted: true/.test(monitorSrc));

    log('');
    log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-notify.log'), out.join('\n'), 'utf8');
    console.log(out.join('\n'));

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
    app.exit(fail === 0 ? 0 : 1);
}).catch((e) => {
    console.error('脚本自身出错：', e);
    app.exit(1);
});
