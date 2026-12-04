// 三条音量（2026-12-04 重写）
//
// 上一版是「两个开关 + 一个提示音量」：开关管要不要响，滑块管多响。
// 这两种状态能互相矛盾——开关开着但音量 0、开关关着但音量 70，
// 用户没法判断到底会不会响。这一版把开关并进滑块，0 就是关。
//
// 这里验六件事：
//   ① 三条音量互相独立：调一个不动另外两个（这是分开三条的唯一理由）
//   ② 拖滑块即时生效、即时落盘，不用点保存
//   ③ 0 = 真的不响：不建节点、不调 speechSynthesis
//   ④ 老存档缺字段时回填默认值，不能因为 NaN 把人变成静音
//   ⑤ 旧存档里显式关掉的开关，迁移成音量 0
//   ⑥ 开关已经从界面上消失，不会留下一个「关着但没生效」的残留
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-alert.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-alert-' + Date.now());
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

    // 把两路出声都换成桩：离屏窗口没有声卡，真放也听不到
    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';

        window.__chimes = 0;
        // 桩必须复述「0 就不响」这道闸。只数调用次数的话，
        // 这条断言测的是桩，不是产品——真把判 0 那行删了照样绿。
        // 真实代码里那道闸另有一条静态断言兜着（见下面 K 段）
        Sound.alert = function(){
            if (!(Number(Sound.alertVolume) > 0)) return;
            window.__chimes++;
        };

        // speechSynthesis 在 window 上是「只有 getter」的属性，
        // 直接赋值会静默失败（非严格模式下不报错、也不生效），
        // 于是桩根本没装上去，断言全是假绿。必须走 defineProperty
        window.__spoke = [];
        Object.defineProperty(window, 'speechSynthesis', {
            configurable: true,
            value: { speak: (u) => window.__spoke.push({ text: u.text, volume: u.volume }) },
        });
        Object.defineProperty(window, 'SpeechSynthesisUtterance', {
            configurable: true,
            writable: true,
            value: function (t) { this.text = t; this.volume = 1; },
        });

        // 让 speak 别被「没有中文语音包」挡住
        tts.checked = true;
        tts.available = true;
        return 1;
    })()`);

    // ---------- A. 三条默认值与回填 ----------
    const def = await js(`(function(){
        const g = (id) => document.getElementById(id);
        return {
            alertSet: Store.settings.alertVolume,
            ttsSet: Store.settings.ttsVolume,
            envSet: Store.settings.soundVolume,
            alertSlider: g('set-alert-vol') ? g('set-alert-vol').value : null,
            ttsSlider: g('set-tts-vol') ? g('set-tts-vol').value : null,
            envSlider: g('sound-vol') ? g('sound-vol').value : null,
            alertLabel: g('set-alert-vol-val') ? g('set-alert-vol-val').textContent : null,
            ttsLabel: g('set-tts-vol-val') ? g('set-tts-vol-val').textContent : null,
            envLabel: g('sound-vol-val') ? g('sound-vol-val').textContent : null,
            soundAlert: window.Sound ? Sound.alertVolume : null,
            soundEnv: window.Sound ? Sound.volume : null,
        };
    })()`);
    ok('提示音默认 0.7', Math.abs(Number(def.alertSet) - 0.7) < 0.001, String(def.alertSet));
    ok('语音默认 0.7', Math.abs(Number(def.ttsSet) - 0.7) < 0.001, String(def.ttsSet));
    ok('环境音默认 0.6', Math.abs(Number(def.envSet) - 0.6) < 0.001, String(def.envSet));
    ok('三条滑块都回填了', def.alertSlider === '70' && def.ttsSlider === '70' && def.envSlider === '60',
        [def.alertSlider, def.ttsSlider, def.envSlider].join('/'));
    ok('三个数字也跟着回填', def.alertLabel === '70' && def.ttsLabel === '70' && def.envLabel === '60',
        [def.alertLabel, def.ttsLabel, def.envLabel].join('/'));
    ok('播放器拿到提示音 0.7', Math.abs(Number(def.soundAlert) - 0.7) < 0.001, String(def.soundAlert));
    ok('播放器拿到环境音 0.6', Math.abs(Number(def.soundEnv) - 0.6) < 0.001, String(def.soundEnv));

    // ---------- B. 拖提示音：只动这一条 ----------
    const dragAlert = await js(`(function(){
        const el = document.getElementById('set-alert-vol');
        el.value = '30';
        onAlertVolumeChange(el);
        return {
            alert: Store.settings.alertVolume,
            tts: Store.settings.ttsVolume,
            env: Store.settings.soundVolume,
            soundAlert: Sound.alertVolume,
            label: document.getElementById('set-alert-vol-val').textContent,
        };
    })()`);
    ok('拖到 30 存成 0.3', Math.abs(Number(dragAlert.alert) - 0.3) < 0.001, String(dragAlert.alert));
    ok('提示音变了，语音不动', Math.abs(Number(dragAlert.tts) - 0.7) < 0.001, String(dragAlert.tts));
    ok('提示音变了，环境音不动', Math.abs(Number(dragAlert.env) - 0.6) < 0.001, String(dragAlert.env));
    ok('播放器同步 0.3（不用重启、不用点保存）',
        Math.abs(Number(dragAlert.soundAlert) - 0.3) < 0.001, String(dragAlert.soundAlert));
    ok('数字跟着变', dragAlert.label === '30', dragAlert.label);

    // ---------- C. 试听：有声时响，无声时说明 ----------
    const preview = await js(`(function(){
        window.__chimes = 0;
        const el = document.getElementById('set-alert-vol');
        el.value = '60'; onAlertVolumeChange(el);
        previewAlertVolume();
        const rang = window.__chimes;

        el.value = '0'; onAlertVolumeChange(el);
        window.__chimes = 0;
        previewAlertVolume();
        const silent = window.__chimes;
        const toastEl = document.getElementById('app-toast');
        return { rang: rang, silent: silent, toast: toastEl ? toastEl.textContent : '' };
    })()`);
    ok('点「试听」会响一声', preview.rang >= 1, String(preview.rang));
    ok('音量 0 时不响', preview.silent === 0, String(preview.silent));
    ok('音量 0 时告诉用户听不到，不是按了没反应',
        /听不到/.test(preview.toast || ''), preview.toast);

    // ---------- D. 语音有自己的音量，不跟着提示音 ----------
    const ttsVol = await js(`(function(){
        tts.checked = true; tts.available = true;
        Store.settings.alertVolume = 0.3;   // 提示音很低
        Store.settings.ttsVolume = 0.9;     // 语音很高
        window.__spoke = [];
        speak('测试一句');
        return {
            n: window.__spoke.length,
            vol: window.__spoke[0] ? window.__spoke[0].volume : null,
        };
    })()`);
    ok('语音用的是自己的音量（0.9），不是提示音的 0.3',
        ttsVol.n === 1 && Math.abs(Number(ttsVol.vol) - 0.9) < 0.001,
        'n=' + ttsVol.n + ' vol=' + ttsVol.vol);

    // ---------- E. 两条互不牵连：一条为 0，另一条照常 ----------
    const indep = await js(`(function(){
        tts.checked = true; tts.available = true;

        // 语音 0，提示音 0.6 → 叮要响、嘴要闭
        Store.settings.ttsVolume = 0;
        Store.settings.alertVolume = 0.6;
        Sound.alertVolume = 0.6;
        window.__spoke = [];
        window.__chimes = 0;
        speak('测试一句');
        try { Sound.alert(); } catch (e) { }
        const a = { spoke: window.__spoke.length, chime: window.__chimes };

        // 提示音 0，语音 0.6 → 叮要哑、嘴要说
        Store.settings.ttsVolume = 0.6;
        Store.settings.alertVolume = 0;
        Sound.alertVolume = 0;
        window.__spoke = [];
        window.__chimes = 0;
        speak('测试一句');
        try { Sound.alert(); } catch (e) { }
        const b = { spoke: window.__spoke.length, chime: window.__chimes };

        return { a: a, b: b };
    })()`);
    ok('语音 0 时不出声，但提示音照响', indep.a.spoke === 0 && indep.a.chime === 1,
        JSON.stringify(indep.a));
    ok('提示音 0 时不响，但语音照说', indep.b.chime === 0 && indep.b.spoke === 1,
        JSON.stringify(indep.b));

    // ---------- F. 环境音滑块：只管雨声和音乐 ----------
    const envDrag = await js(`(function(){
        Store.settings.alertVolume = 0.5;
        Store.settings.ttsVolume = 0.5;
        Sound.alertVolume = 0.5;
        const el = document.getElementById('sound-vol');
        el.value = '25';
        onEnvVolumeChange(el);
        return {
            env: Store.settings.soundVolume,
            alert: Store.settings.alertVolume,
            tts: Store.settings.ttsVolume,
            sound: Sound.volume,
            label: document.getElementById('sound-vol-val').textContent,
        };
    })()`);
    ok('拖到 25 存成 0.25', Math.abs(Number(envDrag.env) - 0.25) < 0.001, String(envDrag.env));
    ok('环境音变了，两条提示音都不动',
        Math.abs(Number(envDrag.alert) - 0.5) < 0.001 && Math.abs(Number(envDrag.tts) - 0.5) < 0.001,
        envDrag.alert + '/' + envDrag.tts);
    ok('播放器同步环境音 0.25', Math.abs(Number(envDrag.sound) - 0.25) < 0.001, String(envDrag.sound));
    ok('环境音数字跟着变', envDrag.label === '25', envDrag.label);

    // ---------- G. 拖到 0：数字写「关」 ----------
    const zero = await js(`(function(){
        const a = document.getElementById('set-alert-vol');
        a.value = '0'; onAlertVolumeChange(a);
        const t = document.getElementById('set-tts-vol');
        t.value = '0'; onTtsVolumeChange(t);
        const e = document.getElementById('sound-vol');
        e.value = '0'; onEnvVolumeChange(e);
        return {
            a: document.getElementById('set-alert-vol-val').textContent,
            t: document.getElementById('set-tts-vol-val').textContent,
            e: document.getElementById('sound-vol-val').textContent,
        };
    })()`);
    ok('三条都为 0 时数字写「关」而不是 0',
        zero.a === '关' && zero.t === '关' && zero.e === '关',
        [zero.a, zero.t, zero.e].join('/'));

    // ---------- H. 旧开关已经下线 ----------
    const gone = await js(`(function(){
        return {
            ttsBox: !!document.getElementById('set-tts'),
            soundBox: !!document.getElementById('set-notify-sound'),
            desktopBox: !!document.getElementById('set-notify-desktop'),
            flashBox: !!document.getElementById('set-notify-flash'),
        };
    })()`);
    ok('语音播报的 checkbox 已删除', gone.ttsBox === false);
    ok('提示音的 checkbox 已删除', gone.soundBox === false);
    ok('系统通知的 checkbox 还在（它不是声音，没有「音量」可表达）', gone.desktopBox === true);
    ok('任务栏闪烁的 checkbox 还在', gone.flashBox === true);

    // ---------- I. 老存档缺字段 → 回填默认，不能变静音 ----------
    const legacy = await js(`(function(){
        delete Store.settings.alertVolume;
        delete Store.settings.ttsVolume;
        delete Store.settings.soundVolume;
        syncSettingsUI();
        const g = (id) => document.getElementById(id);
        return {
            alert: g('set-alert-vol').value,
            tts: g('set-tts-vol').value,
            env: g('sound-vol').value,
        };
    })()`);
    ok('老存档回填成 70 / 70 / 60',
        legacy.alert === '70' && legacy.tts === '70' && legacy.env === '60',
        [legacy.alert, legacy.tts, legacy.env].join('/'));

    const legacySound = await js(`(function(){
        Store.settings.alertVolume = undefined;
        Store.settings.soundVolume = undefined;
        restoreSoundPreference();
        syncSoundControls();
        return { alert: Sound.alertVolume, env: Sound.volume };
    })()`);
    ok('老存档时播放器退回 0.7 / 0.6，不是静音',
        Math.abs(Number(legacySound.alert) - 0.7) < 0.001
        && Math.abs(Number(legacySound.env) - 0.6) < 0.001,
        legacySound.alert + '/' + legacySound.env);

    // ---------- J. 旧开关的存档迁移成音量 0 ----------
    // 这一段要重载页面：迁移发生在 Store.load()，只能从存档里读一次
    await js(`(function(){
        localStorage.setItem('luojiaStoreV2', JSON.stringify({
            sessions: [],
            settings: { notifySound: false, ttsWarn: false },
        }));
        return 1;
    })()`);
    win.reload();
    await wait(1600);

    const migrated = await js(`(function(){
        return {
            alert: Store.settings.alertVolume,
            tts: Store.settings.ttsVolume,
            env: Store.settings.soundVolume,
            oldSound: Store.settings.notifySound,
            oldTts: Store.settings.ttsWarn,
        };
    })()`);
    ok('旧档 notifySound:false 迁移成提示音 0', Number(migrated.alert) === 0, String(migrated.alert));
    ok('旧档 ttsWarn:false 迁移成语音 0', Number(migrated.tts) === 0, String(migrated.tts));
    ok('迁移不牵连环境音（旧档没关过它）',
        Math.abs(Number(migrated.env) - 0.6) < 0.001, String(migrated.env));
    ok('旧字段被复位，不会每次启动都把音量再压回 0',
        migrated.oldSound === true && migrated.oldTts === true,
        migrated.oldSound + '/' + migrated.oldTts);

    // ---------- K. 真实代码里那道「0 就不响」的闸 ----------
    // 上面 E 段的桩复述了这个判据，桩本身不能证明产品里还在。
    // 这条直接读源码，防止有人把 audio.js 里那行删了而测试全绿
    const audioSrc = fs.readFileSync(path.join(ROOT, 'js', 'audio.js'), 'utf8');
    ok('alert() 里真的判了 0，不是只靠桩',
        /alert\(\) \{[\s\S]{0,400}if \(!\(vol > 0\)\) return;/.test(audioSrc));

    // ---------- L. 无脚本错误 ----------
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-alert.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
