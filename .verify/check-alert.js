// 提示音量与语音开关（2026-12-04）
//
// 用户的要求：「加一个可以调整是否开启语音提示和改变提示音量的功能」。
//
// 开关其实早就有（设置页「语音播报」那一项），一直没有的是音量：
// 分心那声「叮」写死 0.9，语音播报完全没有音量控制。
//
// 这里验四件事：
//   ① 提示音量只作用于提示类声音，不动环境音（雨声 / 音乐）
//   ② 拖滑块即时生效，不用点保存
//   ③ 音量 0 = 真的不响，不是「调到 0 还照说」
//   ④ 老存档没有这个字段时回填 70，不能因为 NaN 把人变成静音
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
        Sound.alert = function(){ window.__chimes++; };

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

    // ---------- A. 默认值与回填 ----------
    const def = await js(`(function(){
        const el = document.getElementById('set-alert-vol');
        const val = document.getElementById('set-alert-vol-val');
        return {
            setting: Store.settings.alertVolume,
            slider: el ? el.value : null,
            label: val ? val.textContent : null,
            sound: window.Sound ? Sound.alertVolume : null,
        };
    })()`);
    ok('默认提示音量 70%', Number(def.setting) === 0.7, String(def.setting));
    ok('滑块回填成 70', String(def.slider) === '70', def.slider);
    ok('旁边那个数字也是 70', String(def.label) === '70', def.label);
    ok('播放器拿到的是 0.7', Math.abs(Number(def.sound) - 0.7) < 0.001, String(def.sound));

    // ---------- B. 拖滑块：即时存、即时生效 ----------
    const drag = await js(`(function(){
        const el = document.getElementById('set-alert-vol');
        el.value = '30';
        onAlertVolumeChange(el);
        return {
            setting: Store.settings.alertVolume,
            label: document.getElementById('set-alert-vol-val').textContent,
            sound: Sound.alertVolume,
        };
    })()`);
    ok('拖到 30 存成 0.3', Math.abs(Number(drag.setting) - 0.3) < 0.001, String(drag.setting));
    ok('数字跟着变', String(drag.label) === '30', drag.label);
    ok('播放器同步成 0.3（不用重启、不用点保存）',
        Math.abs(Number(drag.sound) - 0.3) < 0.001, String(drag.sound));

    // ---------- C. 试听：有声时响，无声时说明 ----------
    const preview = await js(`(function(){
        window.__chimes = 0;
        document.getElementById('set-alert-vol').value = '60';
        onAlertVolumeChange(document.getElementById('set-alert-vol'));
        previewAlertVolume();
        const rang = window.__chimes;

        // 拖到 0
        document.getElementById('set-alert-vol').value = '0';
        onAlertVolumeChange(document.getElementById('set-alert-vol'));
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

    // ---------- D. 音量 0 也不说话 ----------
    const mute = await js(`(function(){
        // 启动时有一段异步探测，会把 tts.available 改成 false（本机没有中文
        // 语音包时）。不重置的话，这里「不说话」是探测挡的，不是音量挡的——假绿
        tts.checked = true; tts.available = true;
        window.__spoke = [];
        speak('测试一句');
        return { n: window.__spoke.length };
    })()`);
    ok('音量 0 时语音播报也不开口', mute.n === 0, String(mute.n));

    // ---------- E. 恢复音量后两路都回来 ----------
    const back = await js(`(function(){
        tts.checked = true; tts.available = true;
        Store.settings.alertVolume = 0.8;
        if (window.Sound) Sound.alertVolume = 0.8;
        window.__spoke = [];
        speak('测试一句');
        return { n: window.__spoke.length, vol: window.__spoke[0] ? window.__spoke[0].volume : null };
    })()`);
    ok('音量调回来之后语音能说', back.n === 1, String(back.n));
    ok('语音用的是同一个音量（0.8）', Math.abs(Number(back.vol) - 0.8) < 0.001, String(back.vol));

    // ---------- F. 环境音音量不被牵连 ----------
    const env = await js(`(function(){
        const before = Store.settings.soundVolume;
        const el = document.getElementById('set-alert-vol');
        el.value = '20';
        onAlertVolumeChange(el);
        return { before: before, after: Store.settings.soundVolume, sound: Sound.volume };
    })()`);
    ok('改提示音量不动环境音设置',
        env.before === env.after, String(env.before) + '→' + String(env.after));

    // ---------- G. 老存档没有这个字段 → 回填 70，不能变静音 ----------
    const legacy = await js(`(function(){
        delete Store.settings.alertVolume;
        syncSettingsUI();
        const el = document.getElementById('set-alert-vol');
        return { slider: el.value, label: document.getElementById('set-alert-vol-val').textContent };
    })()`);
    ok('老存档回填成 70', String(legacy.slider) === '70', legacy.slider);
    ok('数字也是 70', String(legacy.label) === '70', legacy.label);

    // 播放器那边同理：NaN 不能当成 0
    const legacySound = await js(`(function(){
        Store.settings.alertVolume = undefined;
        syncSoundControls();
        return { vol: Sound.alertVolume };
    })()`);
    ok('老存档时播放器退回 0.7，不是静音',
        Math.abs(Number(legacySound.vol) - 0.7) < 0.001, String(legacySound.vol));

    // ---------- H. 语音开关还在（用户要的那一半） ----------
    const toggle = await js(`(function(){
        const el = document.getElementById('set-tts');
        return { exists: !!el, checked: el ? el.checked : null };
    })()`);
    ok('「语音播报」开关还在设置页', toggle.exists === true);
    ok('默认是开着的', toggle.checked === true);

    // ---------- I. 无脚本错误 ----------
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
