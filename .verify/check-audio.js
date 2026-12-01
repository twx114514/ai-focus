// 第 29 轮：音乐播放 / 暂停（2026-12-01）
//
// 之前只有「上一首 / 下一首」，没有播放暂停：专注中想接个电话，
// 要么去设置里把音律切成「万籁俱寂」（回来还得切回去），要么硬听。
//
// 这里覆盖的是"意图层"：按钮该显示什么、暂停后会不会被下一场专注
// 偷偷恢复、切模式时暂停状态怎么处理。真出声不出声取决于系统音频设备，
// 在离屏窗口里不能当断言。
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
        // 测试期不出声、不念话：这两个在离屏窗口里只会制造噪音
        if (window.Sound) Sound.volume = 0.6;
        if (typeof speak === 'function') window.speak = function(){};
        return 1;
    })()`);

    // ---- 1. 万籁俱寂时按钮不让按 ----
    const idle = await js(`(function(){
        Store.settings.soundMode = 'none';
        if (window.Sound) Sound.setMode('none');
        syncSoundControls();
        const btn = document.getElementById('music-toggle');
        return {
            can: Sound.canPlay,
            disabled: btn.disabled,
            text: btn.textContent.trim(),
            toggled: Sound.togglePlay(),
        };
    })()`);
    ok('静音模式没有可放的东西', idle.can === false);
    ok('按钮置灰（按了没反应会让人以为坏了）', idle.disabled === true);
    ok('按钮显示「播放」', idle.text === '播放', idle.text);
    ok('没有可放的东西时 togglePlay 返回 null', idle.toggled === null, JSON.stringify(idle.toggled));

    // ---- 2. 雨声：能暂停，暂停后不会被 start() 偷偷恢复 ----
    // 雨声是实时合成的，起没起来取决于有没有可用音频设备。离屏窗口里
    // 这个前提不成立，所以把"起/停"两个动作换成桩：只验状态机，
    // 不验声卡。真机上这两个函数就是把 noiseNode 建起来 / 摘掉
    const rain = await js(`(function(){
        Sound._startNoise = function(){ this.noiseNode = { fake: true }; };
        Sound._stopNoise = function(){ this.noiseNode = null; this.noiseGain = null; };
        Sound.mode = 'rain';
        Sound.userPaused = false;

        const canPlay = Sound.canPlay;
        const playingBefore = Sound.playing;        // 还没点：静着

        const first = Sound.togglePlay();           // 第一下：放
        const playingAfterFirst = Sound.playing;
        const pausedFlag1 = Sound.userPaused;

        const second = Sound.togglePlay();          // 第二下：停
        const playingAfterSecond = Sound.playing;
        const pausedFlag2 = Sound.userPaused;

        // 暂停状态下开始一场专注：不许偷偷响起来
        Sound.start();
        const playingAfterStart = Sound.playing;

        syncSoundControls();
        const btn = document.getElementById('music-toggle');
        return {
            canPlay, playingBefore, first, second, pausedFlag1, pausedFlag2,
            playingAfterFirst, playingAfterSecond, playingAfterStart,
            text: btn.textContent.trim(), disabled: btn.disabled,
        };
    })()`);
    ok('选听雨之后按钮可用', rain.canPlay === true);
    ok('刚选完还没点：静着', rain.playingBefore === false);
    ok('点一下 → 进入播放', rain.first === true && rain.playingAfterFirst === true, JSON.stringify(rain.first));
    ok('再点一下 → 暂停', rain.second === false && rain.playingAfterSecond === false, JSON.stringify(rain.second));
    ok('暂停后标记 userPaused', rain.pausedFlag2 === true);
    ok('暂停后 start()（专注开始）不会偷偷恢复', rain.playingAfterStart === false);
    ok('暂停后按钮显示「播放」、仍然可点', rain.text === '播放' && rain.disabled === false, `${rain.text}/${rain.disabled}`);

    // ---- 3. 切模式把手动暂停解掉 ----
    const reset = await js(`(function(){
        // 接着上一段：现在处于暂停状态
        const before = Sound.userPaused;
        Store.settings.soundMode = 'local';
        Sound.setMode('local');
        return { before, after: Sound.userPaused };
    })()`);
    ok('换音律模式是「我要听这个」的表态，暂停状态被解除',
        reset.before === true && reset.after === false, `${reset.before}→${reset.after}`);

    // ---- 4. 本地音频：空列表不能按；导入后能按 ----
    const local = await js(`(function(){
        Sound.clear();
        const empty = { can: Sound.canPlay, t: Sound.togglePlay() };

        // 造两首假音频：不读真文件，只为了有列表可点
        Sound.playlist = [{ url: 'blob:fake-1', name: 'a.mp3' }, { url: 'blob:fake-2', name: 'b.mp3' }];
        Sound._urls = [];
        Sound.index = 0;
        const withList = { can: Sound.canPlay };

        syncSoundControls();
        const btn = document.getElementById('music-toggle');
        const out = { empty, withList, disabled: btn.disabled, text: btn.textContent.trim() };
        Sound.clear();
        return out;
    })()`);
    ok('本地音频模式、列表为空：按钮不可用', local.empty.can === false && local.withList.can === true);
    ok('空列表时 togglePlay 也不硬来', local.empty.t === null);
    ok('有歌之后按钮恢复可点', local.disabled === false, local.disabled);

    // ---- 5. 专注结束的 stop() 清掉暂停状态 ----
    const stopReset = await js(`(function(){
        Sound.mode = 'rain';
        Sound.userPaused = true;
        Sound.stop();
        return { paused: Sound.userPaused };
    })()`);
    ok('一场结束清掉暂停：下一场该正常出声', stopReset.paused === false);

    // ---- 6. 按钮文案跟着状态变（不靠刷新页面） ----
    const label = await js(`(function(){
        const btn = document.getElementById('music-toggle');
        const stub = {
            mode: 'rain', canPlay: true, playing: true, count: 0, playlist: [], index: 0,
            onChange: null,
        };
        const real = window.Sound;
        window.Sound = stub;
        syncSoundControls();
        const a = { text: btn.textContent.trim(), cls: btn.classList.contains('is-playing') };
        stub.playing = false;
        syncSoundControls();
        const b = { text: btn.textContent.trim(), cls: btn.classList.contains('is-playing') };
        window.Sound = real;
        syncSoundControls();
        return { a, b };
    })()`);
    ok('在放的时候按钮写「暂停」并带 is-playing',
        label.a.text === '暂停' && label.a.cls === true, JSON.stringify(label.a));
    ok('停着的时候按钮写「播放」',
        label.b.text === '播放' && label.b.cls === false, JSON.stringify(label.b));

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.extra ? '\n      ' + r.extra : '')));
    console.log('');
    console.log(`${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
