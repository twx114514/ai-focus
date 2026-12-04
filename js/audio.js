// ===========================================================================
// 环境音律引擎（第 20 / 29 / 191 项）
//
// 为什么不用 js/engines/AudioEngine.js：
//   那个文件是 export class，属于 ES Module，用 <script src> 引入会报
//   "Unexpected token 'export'"，页面静默不加载。这里改成普通脚本，直接挂 window.Sound。
//
// 三种声音：
//   none  → 静音
//   rain  → 实时合成的白噪音（不占体积，不依赖网络）
//   local → 用户自己导入的 mp3/wav
//
// 一个必须知道的限制：浏览器内核规定 AudioContext 必须在"用户点过之后"才能出声。
// 所以这里全部延迟到第一次点击才创建，不提前 new。
// ===========================================================================
(function () {
    'use strict';

    const Sound = {
        ctx: null,
        noiseNode: null,
        noiseGain: null,
        mode: 'none',
        localAudio: null,      // HTMLAudioElement，始终只用一个，切歌改 src
        localUrl: null,        // 当前曲目的 objectURL
        playlist: [],          // [{ url, name }]，用户导入的全部曲目
        index: 0,              // 当前播到第几首
        playMode: 'list',      // single 单曲循环 | list 列表循环 | once 顺序播完停 | shuffle 随机
        volume: 0.6,           // 0~1，环境音（雨声 / 本地音乐）
        // 0~1，提示类声音：分心那声「叮」和语音播报共用。
        //
        // 和环境音分开是因为它们的场合相反：环境音是你主动放着陪你的，
        // 提示音是在你没注意的时候插进来的。共用一个滑块的话，把雨声调小
        // 会顺带把提醒也调哑，人只会以为「提醒坏了」
        alertVolume: 0.7,
        userPaused: false,     // 用户手动按了暂停。true 时专注开始/切模式不再自动出声
        // 是否允许出声。只有入定中为 true，出定即 false。
        //
        // 加这道闸之前是散的：togglePlay / 下一首 / 切模式各有各的判断，
        // 结果入定前点播放真的会响。这跟应用自己写的「只在专注中出声」不是一回事。
        // 现在所有出声路径（_startNoise / _startLocal）都过这一处，谁也别自己判断。
        active: false,
        _fade: null,
        _urls: [],             // 所有待释放的 objectURL
        onChange: null,        // 列表/曲目变化时通知界面（自动切歌也要刷新）

        /** 通知界面重画。界面没接就静默跳过 */
        _emit() {
            if (typeof this.onChange === 'function') {
                try { this.onChange(); } catch (e) { console.warn('[声音] 界面刷新出错：', e.message); }
            }
        },

        /**
         * 出声的统一闸门：没入定就谁也别响。
         *
         * 判断放在这里而不是每个调用点各写一遍，是因为「入定前不该出声」
         * 这条规则原来散在四处：togglePlay 看 canPlay、setMode 看不看 isFocusing、
         * 切歌只看 mode。四处各判一次，就一定有一处判漏——这次漏的正是
         * 「入定前点播放」和「不入定时改音律不生效」。
         */
        _mayPlay() {
            return this.active === true;
        },

        /** 拿到或创建 AudioContext。只能在用户手势里调用，否则被挂起 */
        _ctx() {
            if (!this.ctx) {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return null;
                try {
                    this.ctx = new AC();
                } catch (e) {
                    console.warn('[声音] 无法创建音频上下文：', e.message);
                    return null;
                }
            }
            if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => { });
            return this.ctx;
        },

        // 圆板 / 颂钵的振动模态。这组比例不是整数倍（1:2:3 会听成"电子琴"），
        // 而是非谐的，金属感就来自这个"不对齐"
        _partials: [
            { r: 1.00, g: 1.00, t: 5.0 },
            { r: 2.76, g: 0.52, t: 2.8 },
            { r: 5.40, g: 0.30, t: 1.5 },
            { r: 8.93, g: 0.14, t: 0.85 },
            { r: 13.34, g: 0.06, t: 0.45 },
        ],

        /**
         * 磬声。入定偏低沉，出定偏高亮
         * @param {'in'|'out'} [kind]
         */
        chime(kind) {
            const ctx = this._ctx();
            if (!ctx || this.volume <= 0) return;

            try {
                const now = ctx.currentTime;
                // G3 与 C4：低音更"沉"，高音更"清"，相差五度
                const base = kind === 'out' ? 261.63 : 196.00;

                const master = ctx.createGain();
                master.gain.value = 0.2 * this.volume;
                master.connect(ctx.destination);

                const rev = this._reverb(ctx, master);

                this._partials.forEach((p, idx) => {
                    // 每层泛音用两个相差不到 1Hz 的振荡器。
                    // 它们的干涉产生缓慢的拍频，听感上是"嗡嗡"的呼吸感——
                    // 单个正弦无论怎么调包络都做不出来，这就是"机械"的来源
                    const detune = 0.4 + idx * 0.22;
                    [-detune, detune].forEach((d) => {
                        const osc = ctx.createOscillator();
                        osc.type = 'sine';
                        osc.frequency.value = base * p.r + d;

                        const g = ctx.createGain();
                        g.gain.setValueAtTime(0.0001, now);
                        // 起音 8ms：再慢就没有"敲"的感觉，再快会有咔哒声
                        g.gain.linearRampToValueAtTime(p.g * 0.5, now + 0.008);
                        g.gain.exponentialRampToValueAtTime(0.0001, now + p.t);

                        osc.connect(g);
                        g.connect(master);
                        if (rev) g.connect(rev);

                        osc.start(now);
                        osc.stop(now + p.t + 0.06);
                    });
                });

                // 敲击瞬间的噪声，给"槌子碰到金属"的质感
                this._strike(ctx, now, master, base);
            } catch (e) { /* 音频设备被占用时静默失败，不影响主流程 */ }
        },

        /**
         * 分心提示音：三声短促的高音（E6 → G6 → E6）。
         *
         * 2026-11-25 用户实测「提示音加了，但声音小，分心刷视频会被盖住」。
         * 被盖住不是"音量旋钮调小了一点"，是原来的两个选择都错了：
         *
         *   1) 电平太低。老版本 master 0.5 × 单音峰值 0.34，实际振幅 0.17，
         *      也就是 -15dBFS。对面是视频原声（母带常在 -10LUFS 以上），
         *      同一条混音总线上，低十几个 dB 的东西等于没响。
         *   2) 频段撞在人家主场。760/560Hz 正是人声基频、贝斯和底鼓的能量区，
         *      音乐全堆在那儿。按等响曲线，1.5~4kHz 人耳阈值最低，而流行音乐
         *      在这一段通常留了空——挪上去，同样的电平听着响一倍，还容易钻出来。
         *
         * 现在：基频 1318.51 / 1567.98Hz（E6 / G6），叠三次谐波补亮度，
         * 每声配 12ms 的 3.2kHz 带通噪声瞬态给"敲击感"，
         * 峰值 0.88 过 master 0.9 ≈ 0.79（-2dBFS）。比原来高约 13dB。
         *
         * 为什么不上压缩器：峰值 0.79 已在满刻度内，加压缩器反而会把
         * 瞬态压小（threshold 设低一点就会把 0.8 压成 0.25）。这里不需要它。
         *
         * 为什么三声上行再回落、不用连续上行：连续上行像警报，人会紧张；
         * 一次专注里这声音可能响七八回，宁可是"叫你一声"，不是"警告你"。
         *
         * 也不依赖 speechSynthesis：精简版 Windows 经常没有中文语音包，
         * 那条通道在用户机器上可能是哑的，提示音不能跟着一起哑。
         *
         * 边界：软件层最多把电平顶到 0dBFS。系统音量 20%、视频音量拉满时
         * 谁也盖不过——那是混音总线的问题，不是这段代码能解决的。
         */
        alert() {
            const ctx = this._ctx();
            if (!ctx) return;

            // 0 就是关。不建节点、不排 oscillator，省得白算一遍再乘个零
            const vol = Number(this.alertVolume);
            if (!(vol > 0)) return;

            try {
                const now = ctx.currentTime;
                const master = ctx.createGain();
                // 0.9 是原来的写死值，现在跟着设置走。
                // 乘 0.9 而不是直接用 vol：顶到 1.0 时三次谐波叠上去会削波
                master.gain.value = Math.min(1, vol * 0.9);
                master.connect(ctx.destination);

                // E6 → G6 → E6
                const notes = [1318.51, 1567.98, 1318.51];

                notes.forEach((f, i) => {
                    const at = now + i * 0.15;
                    const dur = 0.13;

                    // 基频 + 三次谐波。纯正弦在 1.3kHz 听着发闷，加奇次谐波才有金属的亮；
                    // 但只到三次为止，五次以上会刺耳——这声音要响，不能变成惩罚
                    [[1, 0.70], [3, 0.18]].forEach(([mul, amp]) => {
                        const osc = ctx.createOscillator();
                        const g = ctx.createGain();
                        osc.type = 'sine';
                        osc.frequency.setValueAtTime(f * mul, at);

                        g.gain.setValueAtTime(0.0001, at);
                        // 起音 6ms：再快有咔哒声，再慢就没有"叮"的锐度
                        g.gain.linearRampToValueAtTime(amp, at + 0.006);
                        g.gain.exponentialRampToValueAtTime(0.0001, at + dur);

                        osc.connect(g);
                        g.connect(master);
                        osc.start(at);
                        osc.stop(at + dur + 0.02);
                    });

                    this._click(ctx, at, master);
                });
            } catch (e) { /* 没有声卡就安静跳过 */ }
        },

        /**
         * 提示音的起音瞬态。12ms 带通噪声，中心 3.2kHz。
         * 短到听不出是噪声，只是一个"嗒"——没有它，声音是浮出来的而不是砸出来的。
         */
        _click(ctx, at, dest) {
            try {
                const dur = 0.012;
                const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
                const buf = ctx.createBuffer(1, len, ctx.sampleRate);
                const d = buf.getChannelData(0);
                for (let i = 0; i < len; i++) {
                    d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
                }

                const src = ctx.createBufferSource();
                src.buffer = buf;

                const bp = ctx.createBiquadFilter();
                bp.type = 'bandpass';
                bp.frequency.value = 3200;
                bp.Q.value = 0.8;

                const g = ctx.createGain();
                g.gain.value = 0.35;

                src.connect(bp);
                bp.connect(g);
                g.connect(dest);
                src.start(at);
            } catch (e) { /* 瞬态失败就当没有，主音还在 */ }
        },

        /** 极短的带通噪声。没有它，声音是"飘出来的"而不是"被敲响的" */
        _strike(ctx, at, dest, base) {
            const dur = 0.045;
            const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
            const buf = ctx.createBuffer(1, len, ctx.sampleRate);
            const d = buf.getChannelData(0);
            for (let i = 0; i < len; i++) {
                d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
            }

            const src = ctx.createBufferSource();
            src.buffer = buf;

            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = base * 6;   // 落在高频泛音区，才像金属
            bp.Q.value = 1.2;

            const g = ctx.createGain();
            g.gain.value = 0.3 * this.volume;

            src.connect(bp);
            bp.connect(g);
            g.connect(dest);
            src.start(at);
        },

        /**
         * 混响。IR 用衰减噪声现算，不需要任何音频文件，
         * 所以断网、换电脑都一样能响
         */
        _reverb(ctx, dest) {
            try {
                if (!this._ir) {
                    const secs = 2.4;
                    const len = Math.floor(ctx.sampleRate * secs);
                    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
                    for (let ch = 0; ch < 2; ch++) {
                        const d = buf.getChannelData(ch);
                        for (let i = 0; i < len; i++) {
                            const t = i / len;
                            // 前 13ms 留空：模拟直达声先到、墙面反射后到
                            d[i] = t < 0.013 ? 0 : (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2);
                        }
                    }
                    this._ir = buf;
                }
                const conv = ctx.createConvolver();
                conv.buffer = this._ir;
                const wet = ctx.createGain();
                wet.gain.value = 0.3;
                conv.connect(wet);
                wet.connect(dest);
                return conv;
            } catch (e) {
                return null;   // 混响失败就退回干声，不影响出声
            }
        },

        /**
         * 切换环境音。mode: none | rain | local
         *
         * 不入定时也允许切：只换状态，不出声（_mayPlay 把关）。
         * 早先的做法是不入定时整个跳过，结果下一场入定还放着上一场那首，
         * 用户看到的就是「改了播放方式也没用」。
         */
        setMode(mode) {
            const changed = mode !== this.mode;
            this.mode = mode;
            // 换模式是"我要听这个"的明确表态，把手动暂停解掉。
            // 不解的话，用户为了接个电话按了暂停，之后再怎么选音律都是哑的
            if (changed) this.userPaused = false;
            if (mode !== 'rain') this._stopNoise();
            if (mode !== 'local') this._stopLocal();
            if (mode === 'rain' && this._mayPlay() && !this.userPaused) this._startNoise();
            if (mode === 'local' && this._mayPlay() && !this.userPaused) this._startLocal();
        },

        /** 专注开始时调用。把当前选择的音律放起来 */
        start() {
            // 先开闸再判断暂停：这一场就算手动暂停过，闸也得开，
            // 否则后面点「播放」还是出不了声
            this.active = true;
            if (this.userPaused) return;      // 手动暂停过的，别偷偷恢复
            if (this.mode === 'rain') this._startNoise();
            else if (this.mode === 'local') this._startLocal();
        },

        /** 专注结束 / 中断时调用。淡出，不是硬切 */
        stop() {
            this.active = false;
            this._stopNoise();
            this._stopLocal();
            // 一场结束就清掉暂停状态：下一场该正常响。
            // 不清的话，用户暂停一次，之后每场都是静音，还找不出原因
            this.userPaused = false;
        },

        /** 现在是不是正在出声 */
        get playing() {
            if (this.mode === 'rain') return !!this.noiseNode;
            if (this.mode === 'local') {
                return !!(this.localAudio && this.localAudio.src && !this.localAudio.paused);
            }
            return false;
        },

        /** 有没有东西可放。没有就别让按钮看起来能按 */
        get canPlay() {
            if (this.mode === 'rain') return true;
            return this.mode === 'local' && this.playlist.length > 0;
        },

        /**
         * 播放 / 暂停。返回切完之后"应该在放"还是"应该停着"。
         *
         * 为什么不直接返回 this.playing：本地音频走的是 0.8 秒淡出，
         * 调用当下 audio.paused 还是 false，界面会看到"按了暂停但仍显示暂停中"
         * 而图标不动。界面要的是意图，不是 800 毫秒后的既成事实。
         */
        togglePlay() {
            if (!this.canPlay || !this._mayPlay()) return null;
            const want = !this.playing;
            this.userPaused = !want;
            if (want) {
                if (this.mode === 'rain') this._startNoise();
                else this._startLocal();
            } else if (this.mode === 'rain') {
                this._stopNoise();
            } else {
                this._stopLocal();
            }
            this._emit();
            return want;
        },

        setVolume(v) {
            this.volume = Math.max(0, Math.min(1, Number(v) || 0));
            if (this.noiseGain && this.ctx) {
                this.noiseGain.gain.cancelScheduledValues(this.ctx.currentTime);
                this.noiseGain.gain.setValueAtTime(0.15 * this.volume, this.ctx.currentTime + 0.3);
            }
            if (this.localAudio) this.localAudio.volume = 0.5 * this.volume;

            // 从 0 拖上来要把雨声重新启动。
            //
            // _startNoise 里有一道 `volume <= 0 就不建节点` 的闸（省得白算
            // 两秒噪声）。于是「先拖到 0 → 入定 → 再拖上来」这条路上，
            // 节点从来没建过，setVolume 没有 noiseGain 可调，结果一路静音。
            // 滑块自己看着是 60，人只会以为播放器坏了。
            //
            // 判据要和 setMode 一致（active + 没手动暂停），否则暂停之后
            // 界面一刷新（切歌、改音量）就自己又响起来
            if (this.volume > 0 && this.mode === 'rain' && !this.noiseNode
                && this._mayPlay() && !this.userPaused) {
                this._startNoise();
            }
        },

        // -------------------------------------------------------------------
        // 雨声：白噪音过低通滤波。不用下载音频文件，所以断网也能用
        // -------------------------------------------------------------------
        _startNoise() {
            if (!this.active) return;          // 没入定，不出声
            const ctx = this._ctx();
            if (!ctx || this.noiseNode || this.volume <= 0) return;

            try {
                // 2 秒的随机噪声循环播放。因为内容是随机的，听不出循环点
                const len = ctx.sampleRate * 2;
                const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
                const data = buffer.getChannelData(0);
                for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

                const noise = ctx.createBufferSource();
                noise.buffer = buffer;
                noise.loop = true;

                // 低通砍掉高频刺耳部分，再补一点低频厚度，听起来像雨不像电流声
                const lp = ctx.createBiquadFilter();
                lp.type = 'lowpass';
                lp.frequency.value = 1100;

                const hp = ctx.createBiquadFilter();
                hp.type = 'highpass';
                hp.frequency.value = 180;

                const gain = ctx.createGain();
                gain.gain.setValueAtTime(0, ctx.currentTime);

                noise.connect(lp);
                lp.connect(hp);
                hp.connect(gain);
                gain.connect(ctx.destination);
                noise.start();

                // 2 秒渐入。突然出声会吓人一跳
                gain.gain.linearRampToValueAtTime(0.15 * this.volume, ctx.currentTime + 2);

                this.noiseNode = noise;
                this.noiseGain = gain;
            } catch (e) {
                console.warn('[声音] 雨声启动失败：', e.message);
            }
        },

        _stopNoise() {
            const node = this.noiseNode;
            const gain = this.noiseGain;
            const ctx = this.ctx;

            // 先把引用摘掉再淡出：否则 0.8 秒内又点开雨声，旧定时器会把新节点关掉
            this.noiseNode = null;
            this.noiseGain = null;
            if (!node || !ctx) return;

            try {
                gain.gain.cancelScheduledValues(ctx.currentTime);
                gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
                gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8);
            } catch (e) { }

            setTimeout(() => {
                try { node.stop(); node.disconnect(); } catch (e) { }
            }, 850);
        },

        // -------------------------------------------------------------------
        // 本地音频
        //
        // 2026-11-20 之前只能导一首、写死单曲循环。专注 45 分钟听同一段
        // 三分钟的曲子，循环十五遍，比不放还难受。
        // 现在支持多首 + 四种播放方式，规则和常见的音乐播放器一致。
        // -------------------------------------------------------------------

        /** 释放所有 objectURL。切歌时不能只 revoke 当前那一个，否则列表里的会泄漏 */
        _releaseUrls() {
            this._urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { } });
            this._urls = [];
            this.localUrl = null;
        },

        /**
         * 导入一批音频，替换掉原来的列表
         * @param {FileList|File[]} files
         * @returns {{added:number, names:string[], rejected:number}}
         */
        attachFiles(files) {
            const list = Array.from(files || []).filter(Boolean);
            if (!list.length) return { added: 0, names: [], rejected: 0 };

            // 先攒出新列表，全部通过校验再替换。
            // 如果选了一堆非音频文件就把正在放的那几首清掉，等于用户手一抖歌单没了
            const fresh = [];
            let rejected = 0;
            list.forEach((f) => {
                // 只收浏览器标成 audio/* 的。有些 .m4a 的 MIME 是空的，
                // 用扩展名兜一遍，别把能放的文件丢掉
                const byMime = f.type && f.type.indexOf('audio') === 0;
                const byExt = /\.(mp3|wav|ogg|m4a|aac|flac|opus|wma)$/i.test(f.name || '');
                if (!byMime && !byExt) { rejected += 1; return; }
                let url = '';
                try {
                    url = URL.createObjectURL(f);
                } catch (e) {
                    rejected += 1;
                    return;
                }
                fresh.push({ url, name: f.name || '未命名音频' });
            });

            // 一个能放的都没有：保持原样，不动播放列表
            if (!fresh.length) return { added: 0, names: [], rejected };

            const wasPlaying = this.localAudio ? !this.localAudio.paused : false;
            // 换列表前先硬停，不能走 0.8 秒淡出：
            // 淡出是定时器驱动的，下面立刻 revoke 老 URL，正在淡出的那首会读不到数据
            if (this.localAudio) {
                try {
                    this.localAudio.pause();
                    this.localAudio.removeAttribute('src');
                } catch (e) { }
            }
            this._releaseUrls();

            this.playlist = fresh;
            this._urls = fresh.map((x) => x.url);

            if (!this.localAudio) {
                this.localAudio = new Audio();
                this.localAudio.addEventListener('ended', () => this._onEnded());
                this.localAudio.addEventListener('playing', () => { this._failCount = 0; });
                this.localAudio.addEventListener('error', () => {
                    // 连续三首放不出来就停手。不设上限的话，一批损坏文件会让
                    // error → 下一首 → error 无限打转，把主线程拖死
                    this._failCount = (this._failCount || 0) + 1;
                    console.warn('[声音] 这一首放不出来：', this.currentName);
                    if (this._failCount >= 3 || this.playlist.length <= 1) return;
                    this._step(1);
                });
            }

            this.index = 0;
            this._loadCurrent();

            // 原来正在放 → 换成新列表接着放
            if (wasPlaying && this.mode === 'local' && this._mayPlay()) this._startLocal();
            this._emit();
            return { added: this.playlist.length, names: this.playlist.map((x) => x.name), rejected };
        },

        /** 单文件导入，保留给旧调用 */
        attachFile(file) {
            const r = this.attachFiles([file]);
            return r.added ? r.names[0] : '';
        },

        /** 把第 index 首挂到 audio 元素上，不自动播放 */
        _loadCurrent() {
            const item = this.playlist[this.index];
            if (!item || !this.localAudio) return;
            this.localUrl = item.url;
            this.localAudio.src = item.url;
            this.localAudio.volume = 0;
            this.localAudio.load();
        },

        get currentName() {
            const item = this.playlist[this.index];
            return item ? item.name : '';
        },

        get count() {
            return this.playlist.length;
        },

        /**
         * @param {'single'|'list'|'once'|'shuffle'} mode
         */
        setPlayMode(mode) {
            const ok = ['single', 'list', 'once', 'shuffle'];
            if (ok.indexOf(mode) === -1) return false;
            this.playMode = mode;
            // 单曲循环用 audio.loop 更稳：靠 ended 再 play() 会有几十毫秒空档，
            // 长音频听不出来，短的鼓点 loop 会"打嗝"
            if (this.localAudio) this.localAudio.loop = (mode === 'single');
            this._emit();
            return true;
        },

        /** 一首放完后的去处 */
        _onEnded() {
            if (!this.playlist.length) return;
            if (this.playMode === 'single') {
                // loop 属性已经接管，正常情况下不会走到这里。兜底重播
                try { this.localAudio.currentTime = 0; this.localAudio.play().catch(() => { }); } catch (e) { }
                return;
            }
            if (this.playMode === 'once') {
                if (this.index >= this.playlist.length - 1) return;   // 最后一首，安静结束
                this._step(1);
                return;
            }
            this._step(1);   // list / shuffle 都往前走
        },

        /** 切到下一首（dir=1）或上一首（dir=-1） */
        _step(dir) {
            if (!this.playlist.length) return;
            if (this.playMode === 'shuffle' && this.playlist.length > 1) {
                let next = this.index;
                // 不能原地重复：随机两首一样的概率不低，听感上像卡住了
                let guard = 0;
                while (next === this.index && guard < 20) {
                    next = Math.floor(Math.random() * this.playlist.length);
                    guard += 1;
                }
                this.index = next;
            } else {
                const n = this.playlist.length;
                this.index = ((this.index + dir) % n + n) % n;
            }
            this._loadCurrent();
            // 不入定时换歌只换"选中哪首"，不出声（原来这里直接开播，
            // 于是入定前点「下一首」也会响）
            if (this.mode === 'local' && this._mayPlay()) this._startLocal();
            this._emit();
        },

        /** 手动下一首（界面按钮） */
        next() { this._step(1); },
        /** 手动上一首 */
        prev() { this._step(-1); },

        /**
         * 直接从列表里选一首（点列表行）
         * 正在放就接着放；没在放（比如不在专注中）只换曲目，不出声
         */
        jumpTo(i) {
            const n = this.playlist.length;
            if (!n) return false;
            const idx = Math.max(0, Math.min(n - 1, Math.round(Number(i) || 0)));
            const wasPlaying = Boolean(this.localAudio && !this.localAudio.paused);
            this.index = idx;
            this._loadCurrent();
            if (wasPlaying && this.mode === 'local' && this._mayPlay()) this._startLocal();
            this._emit();
            return true;
        },

        /**
         * 从列表里删掉一首。
         * 只 revoke 这一首的 URL —— 走 _releaseUrls() 会把剩下的全废掉，
         * 表现是"删了一首，其余全放不了"
         */
        removeAt(i) {
            const n = this.playlist.length;
            if (!n || i < 0 || i >= n) return false;

            const item = this.playlist[i];
            const wasPlaying = Boolean(this.localAudio && !this.localAudio.paused);
            const removingCurrent = i === this.index;

            try { URL.revokeObjectURL(item.url); } catch (e) { }
            this._urls = this._urls.filter((u) => u !== item.url);
            this.playlist.splice(i, 1);

            // 删光了：停干净，把列表空出来。留着 audio.src 会让浏览器
            // 一直握着已 revoke 的 blob，控制台刷错误
            if (!this.playlist.length) {
                clearInterval(this._fade);
                if (this.localAudio) {
                    try {
                        this.localAudio.pause();
                        this.localAudio.removeAttribute('src');
                    } catch (e) { }
                }
                this.index = 0;
                this.localUrl = null;
                this._emit();
                return true;
            }

            if (removingCurrent) {
                // 后面的补上来，停在原位；删的是最后一首就退回上一首
                this.index = Math.min(i, this.playlist.length - 1);
                this._loadCurrent();
                if (wasPlaying && this.mode === 'local' && this._mayPlay()) this._startLocal();
            } else if (i < this.index) {
                this.index -= 1;
            }

            this._emit();
            return true;
        },

        /** 清空列表（界面上的「清空」） */
        clear() {
            clearInterval(this._fade);
            if (this.localAudio) {
                try {
                    this.localAudio.pause();
                    this.localAudio.removeAttribute('src');
                } catch (e) { }
            }
            this._releaseUrls();
            this.playlist = [];
            this.index = 0;
            this._emit();
            return true;
        },

        _startLocal() {
            if (!this.active) return;          // 没入定，不出声
            if (!this.localAudio || !this.localAudio.src) return;
            clearInterval(this._fade);
            this.localAudio.volume = 0;

            const p = this.localAudio.play();
            if (p && typeof p.catch === 'function') {
                // 自动播放被拦时不会崩，只是没声音。常见于文件损坏或系统静音
                p.catch((err) => console.warn('[声音] 本地音频无法播放：', err.message));
            }

            this._fade = setInterval(() => {
                const target = 0.5 * this.volume;
                const v = Math.min(target, this.localAudio.volume + 0.05);
                this.localAudio.volume = v;
                if (v >= target) clearInterval(this._fade);
            }, 100);
        },

        _stopLocal() {
            if (!this.localAudio || !this.localAudio.src || this.localAudio.paused) return;
            clearInterval(this._fade);
            this._fade = setInterval(() => {
                const v = Math.max(0, this.localAudio.volume - 0.05);
                this.localAudio.volume = v;
                if (v <= 0) {
                    clearInterval(this._fade);
                    this.localAudio.pause();
                }
            }, 100);
        },
    };

    window.Sound = Sound;

    // 关窗时把音频释放掉。不释放的话，某些 Windows 音频驱动会让进程残留 2~3 秒
    window.addEventListener('beforeunload', () => Sound.stop());
})();
