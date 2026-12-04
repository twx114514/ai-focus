// 第 34 轮：声音只在入定里出声（2026-12-03）
//
// 报障两句：
//   ①「入定前就可以暂停或播放」
//   ②「下次入定前就算调整播放方式还是会延续上一场的播放内容」
//
// ② 不是播放器记错，是根本没收到通知：onSoundModeChange 里写着
//   `if (isFocusing) Sound.setMode(mode)`——不入定时只把选择存进 settings，
//   播放器里还留着上一场的 mode（往往是 local），所以下一场照旧放上一场那首。
//
// ① 是同一个病：出声的判断散在 togglePlay / _step / setMode / toggleMusic 四处，
//   每处各自判断，就必定有一处漏。现在统一走 Sound.active 一道闸：
//   入定置 true，出定置 false，_mayPlay() 是唯一判据。
//
// 这里验的是状态机与界面意图。真出声要靠声卡，离屏窗口里起不来，
// 所以 _startNoise / _startLocal 换成桩——只记录"谁被叫了"，不验音质。
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-audio.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-audchk-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1100));
    const js = (code) => win.webContents.executeJavaScript(code)
        .catch((e) => ({ __err: String((e && e.message) || e) }));

    await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        if (typeof speak === 'function') window.speak = function(){};

        // 桩：出声的两个入口只记账，不看声卡
        window.__calls = [];
        Sound._startNoise = function(){ window.__calls.push('noise'); this.noiseNode = { fake: 1 }; };
        Sound._stopNoise  = function(){ window.__calls.push('stop:noise'); this.noiseNode = null; this.noiseGain = null; };
        Sound._startLocal = function(){ window.__calls.push('local'); this.__localOn = true; };
        Sound._stopLocal  = function(){ window.__calls.push('stop:local'); this.__localOn = false; };

        // 伪造两首本地音频，不动真文件
        Sound.playlist = [{ url: 'blob:fake-1', name: 'a.mp3' }, { url: 'blob:fake-2', name: 'b.mp3' }];
        Sound.index = 0;
        Sound.userPaused = false;
        Sound.active = false;
        Store.settings.soundMode = 'rain';
        Sound.setMode('rain');
        document.getElementById('sound-select').value = 'rain';
        syncSoundControls();
        return 1;
    })()`);

    // ---- A. 入定前：不出声，但选择要真的传到播放器 ----
    const before = await js(`(function(){
        window.__calls = [];
        const sel = document.getElementById('sound-select');
        sel.value = 'rain';
        onSoundModeChange(sel);
        const btn = document.getElementById('music-toggle');
        const snap = {
            active: Sound.active,
            mode: Sound.mode,
            setting: Store.settings.soundMode,
            calls: window.__calls.slice(),
            playing: Sound.playing,
            toggled: Sound.togglePlay(),
            disabled: btn.disabled,
            text: btn.textContent.trim(),
            title: btn.title,
        };
        // 再按一次（模拟绕过灰按钮的路径：快捷键 / 读屏 / 脚本）
        window.__calls = [];
        toggleMusic();
        snap.callsAfterToggleMusic = window.__calls.slice();
        snap.playingAfterToggleMusic = Sound.playing;
        return snap;
    })()`);
    ok('初始状态不允许出声', before.active === false, before.active);
    ok('入定前改音律：设置里是听雨', before.setting === 'rain', before.setting);
    ok('入定前改音律：播放器也跟着切到听雨', before.mode === 'rain', before.mode);
    // 切模式会先 stop 掉上一路（local → rain 会叫一次 stop:local），那是清场，不算出声；
    // 这里要盯的是没有任何 start
    const startsBefore = before.calls.filter((c) => c.indexOf('stop:') !== 0);
    ok('入定前改音律不出声', startsBefore.length === 0, JSON.stringify(before.calls));
    ok('入定前 togglePlay 返回 null（没有"放"这回事）', before.toggled === null, JSON.stringify(before.toggled));
    ok('入定前按钮置灰', before.disabled === true, before.disabled);
    ok('入定前按钮写「播放」', before.text === '播放', before.text);
    ok('入定前按钮说明「入定后才播放」', before.title === '入定后才播放', before.title);
    ok('入定前调 toggleMusic 也不出声', before.callsAfterToggleMusic.length === 0
        && before.playingAfterToggleMusic === false, JSON.stringify(before.callsAfterToggleMusic));

    // ---- B. 入定：这时候才允许出声 ----
    const inFocus = await js(`(function(){
        window.__calls = [];
        reallyStart(5, '静心修习', null);
        const btn = document.getElementById('music-toggle');
        const snap = {
            focusing: isFocusing,
            active: Sound.active,
            calls: window.__calls.slice(),
            playing: Sound.playing,
            disabled: btn.disabled,
            text: btn.textContent.trim(),
        };
        toggleMusic();                       // 接个电话
        snap.afterPause = { playing: Sound.playing, text: btn.textContent.trim(), disabled: btn.disabled };
        toggleMusic();                       // 回来接着听
        snap.afterResume = { playing: Sound.playing, text: btn.textContent.trim() };
        return snap;
    })()`);
    ok('入定后允许出声', inFocus.active === true, inFocus.active);
    ok('入定后按选择的音律出声', inFocus.calls.indexOf('noise') >= 0, JSON.stringify(inFocus.calls));
    ok('入定后按钮可用', inFocus.disabled === false, inFocus.disabled);
    ok('入定后按钮写「暂停」', inFocus.text === '暂停', inFocus.text);
    ok('入定时能暂停', inFocus.afterPause.playing === false && inFocus.afterPause.text === '播放',
        JSON.stringify(inFocus.afterPause));
    ok('暂停后还能再放', inFocus.afterResume.playing === true, JSON.stringify(inFocus.afterResume));

    // ---- C. 出定：闸门关掉，按钮回灰 ----
    const after = await js(`(function(){
        Sound.userPaused = true;             // 假装这一场是手动暂停收尾的
        finishPomodoro(true);
        const btn = document.getElementById('music-toggle');
        const snap = {
            focusing: isFocusing,
            active: Sound.active,
            playing: Sound.playing,
            pausedFlag: Sound.userPaused,
            disabled: btn.disabled,
            text: btn.textContent.trim(),
        };
        window.__calls = [];
        toggleMusic();
        snap.callsAfter = window.__calls.slice();
        return snap;
    })()`);
    ok('出定后不允许出声', after.active === false, after.active);
    ok('出定后已经停了', after.playing === false, after.playing);
    ok('出定后按钮回到置灰', after.disabled === true, after.disabled);
    ok('出定后按钮写「播放」', after.text === '播放', after.text);
    ok('出定后清掉手动暂停（别让下一场莫名其妙哑着）', after.pausedFlag === false, after.pausedFlag);
    ok('出定后再点播放不出声', after.callsAfter.length === 0, JSON.stringify(after.callsAfter));

    // ---- D. 上一场是本地音频，入定前换成听雨 → 这一场必须放雨声 ----
    const switched = await js(`(function(){
        // 场景：上一场放的是本地音频，出定后停在 local
        Store.settings.soundMode = 'local';
        Sound.setMode('local');
        Sound.__localOn = false;
        window.__calls = [];

        // 入定前改成听雨
        const sel = document.getElementById('sound-select');
        sel.value = 'rain';
        onSoundModeChange(sel);
        const modeAfterChange = Sound.mode;

        // 下一场
        window.__calls = [];
        reallyStart(5, '静心修习', null);
        const calls = window.__calls.slice();
        const out = { modeAfterChange, calls, playing: Sound.playing, mode: Sound.mode };
        finishPomodoro(true);
        return out;
    })()`);
    ok('入定前换成听雨：播放器不再停在 local', switched.modeAfterChange === 'rain', switched.modeAfterChange);
    ok('下一场放的是雨声，不是上一场那首歌',
        switched.calls.indexOf('noise') >= 0 && switched.calls.indexOf('local') === -1,
        JSON.stringify(switched.calls));

    // ---- E. 入定前换「下一首」也不许出声 ----
    const stepping = await js(`(function(){
        Store.settings.soundMode = 'local';
        Sound.setMode('local');
        Sound.__localOn = false;
        window.__calls = [];
        Sound.index = 0;
        nextTrack();
        const snap = { calls: window.__calls.slice(), index: Sound.index };
        prevTrack();
        snap.callsAfterPrev = window.__calls.slice();
        snap.indexAfterPrev = Sound.index;
        return snap;
    })()`);
    ok('入定前点「下一首」不出声', stepping.calls.length === 0, JSON.stringify(stepping.calls));
    ok('入定前点「下一首」仍然换曲目', stepping.index === 1, stepping.index);
    ok('入定前点「上一首」也不出声', stepping.callsAfterPrev.length === 0, JSON.stringify(stepping.callsAfterPrev));

    // ---- F. 音量从 0 拖上来，雨声要重新启动 ----
    // _startNoise 里有一道「volume <= 0 就不建节点」的闸。于是
    // 「拖到 0 → 入定 → 再拖上来」这条路上节点从来没建过，
    // setVolume 没有 noiseGain 可调，滑块显示 60 却一路静音
    const revive = await js(`(function(){
        Store.settings.soundMode = 'rain';
        Sound.setMode('rain');
        Sound.active = true;
        Sound.volume = 0;
        Sound.noiseNode = null;      // 模拟「音量 0 时没建节点」
        Sound.noiseGain = null;
        window.__calls = [];
        const el = document.getElementById('sound-vol');
        el.value = '60';
        onEnvVolumeChange(el);
        return {
            calls: window.__calls.slice(),
            vol: Sound.volume,
            setting: Store.settings.soundVolume,
        };
    })()`);
    ok('音量从 0 拖上来会重新启动雨声',
        revive.calls.indexOf('noise') >= 0, JSON.stringify(revive.calls));
    ok('拖上来之后音量真的存成 0.6',
        Math.abs(Number(revive.setting) - 0.6) < 0.001, String(revive.setting));

    // 反向：已经在放的时候拖到 0 不该把节点拆了——
    // 拆了再拖回来就得重新起噪声，会有一下明显的断
    const mute = await js(`(function(){
        Sound.noiseNode = { fake: 1 };
        Sound.active = true;
        window.__calls = [];
        const el = document.getElementById('sound-vol');
        el.value = '0';
        onEnvVolumeChange(el);
        return { calls: window.__calls.slice(), vol: Sound.volume, hasNode: !!Sound.noiseNode };
    })()`);
    ok('拖到 0 只把增益压到 0，不拆节点',
        mute.calls.indexOf('stop:noise') < 0 && mute.hasNode === true,
        JSON.stringify(mute.calls));

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.extra ? '\n      ' + r.extra : '')));
    console.log('');
    console.log(`${pass}/${results.length} 通过`);

    app.exit(results.some((r) => !r.pass) ? 1 : 0);
});
