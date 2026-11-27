// 本地音频播放列表的验收（2026-11-21 第二次实测第 3 条）
//
// 用户原话：「能导入多首音乐但不会显示列表，这样无论是想选定一首单曲循环
// 还是看播放顺序都会受限」。
//
// 这里验的不是"有没有一个 ul"，而是用户会做的六个动作：
//   导入三首 → 列表里出现三行 → 点第三行 → 只放第三首 →
//   切单曲循环 → 删掉第一首 → 清空
// 外加两个边界：混进非音频文件不能清空歌单；自动切歌时界面要跟着动。
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-player.js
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

// 44 字节的 WAV 头 + 一小段静音。不需要真能出声，
// 只要 Audio 元素不立刻报错就行（报错会触发 _step，把断言搅乱）
const WAV_B64 = 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-player-' + Date.now());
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
    await new Promise((r) => setTimeout(r, 1200));
    const js = (code) => win.webContents.executeJavaScript(code);

    // 让界面进入「本地音频」模式（否则列表是藏起来的）
    await js(`(function(){
        Store.settings.soundMode = 'local';
        syncSoundControls();
        return true;
    })()`);

    // ---- 1. 导入三首 ----
    const added = await js(`(function(){
        const bin = atob('${WAV_B64}');
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const mk = (name) => new File([bytes], name, { type: 'audio/wav' });
        const r = Sound.attachFiles([mk('雨落屋檐.wav'), mk('松风.wav'), mk('夜航.wav')]);
        syncSoundControls();
        return r;
    })()`);
    ok('三首都能导入', added && added.added === 3, JSON.stringify(added));

    const ui1 = await js(`(function(){
        const rows = document.querySelectorAll('#track-list .track-item');
        const panel = document.getElementById('track-panel');
        return {
            rows: rows.length,
            panelShown: panel && panel.style.display !== 'none',
            first: rows[0] ? rows[0].querySelector('.track-name').innerText : '',
            second: rows[1] ? rows[1].querySelector('.track-name').innerText : '',
            current: document.querySelector('#track-list .track-item.is-current .track-idx')?.innerText || '',
            head: document.getElementById('track-count').innerText,
        };
    })()`);
    ok('列表里出现三行', ui1.rows === 3, JSON.stringify(ui1));
    ok('列表可见（选了「导入本地音频」才显示）', ui1.panelShown === true);
    ok('显示的是文件名，不是「已加载 3 首」', ui1.first === '雨落屋檐.wav' && ui1.second === '松风.wav', ui1.first);
    ok('默认第一首是当前曲目', ui1.current === '1', ui1.current);
    ok('表头写明总首数和播放方式', /共 3 首/.test(ui1.head) && /列表循环/.test(ui1.head), ui1.head);

    // ---- 2. 点第三行，直接放它 ----
    const picked = await js(`(function(){
        playTrack(2);
        const rows = document.querySelectorAll('#track-list .track-item');
        return {
            index: Sound.index,
            name: Sound.currentName,
            currentRow: document.querySelector('#track-list .track-item.is-current .track-idx')?.innerText || '',
            marked: rows[2] ? rows[2].classList.contains('is-current') : false,
        };
    })()`);
    ok('点第三行 → 播放器切到第 3 首', picked.index === 2 && picked.name === '夜航.wav', JSON.stringify(picked));
    ok('高亮跟着走（第 3 行是当前项）', picked.marked === true && picked.currentRow === '3', JSON.stringify(picked));

    // ---- 3. 切单曲循环 ----
    const single = await js(`(function(){
        const sel = document.getElementById('sound-play-mode');
        sel.value = 'single';
        onSoundPlayModeChange(sel);
        return {
            mode: Sound.playMode,
            loop: Sound.localAudio ? Sound.localAudio.loop : null,
            head: document.getElementById('track-count').innerText,
        };
    })()`);
    ok('单曲循环：播放器进入 single', single.mode === 'single', JSON.stringify(single));
    ok('单曲循环用 audio.loop（不靠 ended 重播，避免鼓点打嗝）', single.loop === true);
    ok('表头同步显示「单曲循环」', /单曲循环/.test(single.head), single.head);

    // ---- 4. 自动切歌时界面要跟着动 ----
    const autoNext = await js(`(function(){
        Sound._step(1);
        return {
            index: Sound.index,
            currentRow: document.querySelector('#track-list .track-item.is-current .track-idx')?.innerText || '',
        };
    })()`);
    ok('自动切下一首后，列表高亮跟着刷新（不用手点）',
        autoNext.currentRow === String(autoNext.index + 1), JSON.stringify(autoNext));

    // ---- 5. 删掉第一首 ----
    const removed = await js(`(function(){
        const before = Sound.count;
        removeTrack(0);
        const rows = document.querySelectorAll('#track-list .track-item');
        return {
            before,
            after: Sound.count,
            rows: rows.length,
            index: Sound.index,
            names: Sound.playlist.map((x) => x.name),
        };
    })()`);
    ok('删一首 → 数量减一', removed.after === removed.before - 1, JSON.stringify(removed));
    ok('删完列表只剩两行', removed.rows === 2, String(removed.rows));
    ok('删掉的是被点的那一首', removed.names.indexOf('雨落屋檐.wav') === -1, JSON.stringify(removed.names));
    ok('当前曲目索引没有越界', removed.index >= 0 && removed.index < removed.after, String(removed.index));

    // ---- 6. 混进非音频文件：不能把歌单清掉 ----
    const mixed = await js(`(function(){
        const before = Sound.count;
        const txt = new File([new Uint8Array([1,2,3])], '笔记.txt', { type: 'text/plain' });
        const r = Sound.attachFiles([txt]);
        syncSoundControls();
        return { before, after: Sound.count, rejected: r.rejected, added: r.added };
    })()`);
    ok('只选非音频文件 → 一个都不加', mixed.added === 0, JSON.stringify(mixed));
    ok('原有歌单不被清空（手一抖不能把歌弄没）', mixed.after === mixed.before, JSON.stringify(mixed));

    // ---- 7. 清空 ----
    const cleared = await js(`(function(){
        clearTracks();
        const panel = document.getElementById('track-panel');
        return {
            count: Sound.count,
            panelShown: panel && panel.style.display !== 'none',
            rows: document.querySelectorAll('#track-list .track-item').length,
        };
    })()`);
    ok('清空 → 播放器里 0 首', cleared.count === 0, String(cleared.count));
    ok('清空 → 列表收起来，不留空壳', cleared.panelShown === false && cleared.rows === 0, JSON.stringify(cleared));

    // ---- 8. 结构检查 ----
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    ok('导入框支持多选', /id="audio-upload"[^>]*multiple/.test(html));
    ok('播放方式有四种', /value="single"/.test(html) && /value="shuffle"/.test(html));

    const audioSrc = fs.readFileSync(path.join(ROOT, 'js', 'audio.js'), 'utf8');
    ok('删单曲只 revoke 那一首（不是 _releaseUrls 全清）',
        /removeAt[\s\S]{0,600}?revokeObjectURL\(item\.url\)/.test(audioSrc));
    ok('播放器有变化回调（界面靠它刷新）', /onChange/.test(audioSrc) && /_emit\(/.test(audioSrc));

    log('');
    log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-player.log'), out.join('\n'), 'utf8');
    console.log(out.join('\n'));
    app.exit(fail === 0 ? 0 : 1);
});
