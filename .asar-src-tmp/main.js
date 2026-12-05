// ===========================================================================
// 主进程（Main Process）—— 这个文件里的代码，页面里的 JS 永远看不到
//
// Electron 有两个进程：
//   主进程  = 后台的"大管家"，能读文件、能发网络请求、能开窗口
//   渲染进程 = 你写的 index.html + js/main.js，跑在窗口里，能力被限制
//
// 所有与密钥有关的操作都留在主进程。页面只知道"有没有 Key"，不知道"Key 是什么"。
// ===========================================================================

const {
    app, BrowserWindow, ipcMain, powerMonitor, shell, dialog, clipboard,
    globalShortcut, powerSaveBlocker, nativeTheme,
    Tray, Menu, nativeImage, Notification,
} = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { KeyStore } = require('./lib/keyStore');
const { createForegroundWatcher } = require('./lib/foreground');
const providers = require('./lib/providers');
const { checkOrigin } = require('./lib/origin');
const outlinks = require('./lib/outlinks');
const siteai = require('./lib/siteai');
const appbrain = require('./lib/appbrain');
const webfilter = require('./lib/webfilter');
const traymenu = require('./lib/traymenu');
const webstore = require('./lib/webstore');
const docread = require('./lib/docread');

// 分心提示音要在「没人点过页面」的时候也能响（人正泡在浏览器里刷视频）。
// Chromium 默认要求 AudioContext 先有用户手势；开始入定那一下虽然算手势，
// 但提示音可能出现在二十分钟之后，中间页面还可能重新加载过。
// 关掉这条限制是 Electron 里的标准做法，代价是页面里的媒体也能自动播——
// 这个应用没有广告位，没有会被误触的东西
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// 数据目录钉死在这里，不跟着产品名走。
// app.getName() 决定 %APPDATA%\<name>，而安装包的产品名是「珞珈专注」——
// 不钉的话，装完新版打开会是"数据全没了"（其实是换了目录，老记录还在旧文件夹里躺着）。
// 这一行必须在任何 getPath('userData') 之前执行，所以放在文件最上面
app.setName('ai-focus');

// ---------------------------------------------------------------------------
// 0. 崩溃与未捕获异常落盘
//
// 打包版没有终端，页面崩了、主进程抛了，用户能给的只有一句「它闪退了」。
// 这里把三类事件写进 userData/error.log：主进程未捕获异常、页面进程消失、
// 页面加载失败。只记时间与原因，不写 Key、不写任务内容。
// 不拦异常（不吞），只是留证据——装得比装死有用。
// ---------------------------------------------------------------------------
function logFatal(tag, detail) {
    try {
        const line = `${new Date().toISOString()}  [${tag}]  ${detail}\n`;
        fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), line, 'utf8');
    } catch (e) { /* 写不进去就算了，不能在兜底里再抛 */ }
}

process.on('uncaughtException', (err) => {
    logFatal('main-uncaught', (err && err.stack) || String(err));
    console.error('[主进程异常]', err);
});
process.on('unhandledRejection', (reason) => {
    logFatal('main-rejection', (reason && reason.stack) || String(reason));
    console.error('[未处理的 Promise]', reason);
});


// ---------------------------------------------------------------------------
// 0. 单实例锁
//
// 双击两次图标会开两个窗口，两个窗口写同一个 localStorage。
// 后写的覆盖先写的，时间线会错乱，而且两边的专注计时互不知道对方存在。
//
// 第二个实例直接退出，把已有的那个窗口叫到前面来。
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            // 窗口可能已经收进托盘（hide），只 focus 是叫不出来的
            mainWindow.show();
            mainWindow.focus();
        }
    });
}

// ---------------------------------------------------------------------------
// 1. 读取配置
//    优先级：环境变量 > config.local.json > 空
//    config.local.json 里放真 Key，已被 .gitignore 排除，且打包时必须排除
// ---------------------------------------------------------------------------
function loadConfig() {
    const cfg = { apiKey: '', model: 'glm-4-flash', proxyUrl: '' };

    const p = path.join(__dirname, 'config.local.json');
    if (fs.existsSync(p)) {
        try {
            Object.assign(cfg, JSON.parse(fs.readFileSync(p, 'utf8')));
        } catch (e) {
            console.warn('[focus] config.local.json 格式错误：', e.message);
        }
    }

    // 环境变量优先级最高，方便临时换 Key 测试
    if (process.env.ZHIPU_API_KEY) cfg.apiKey = process.env.ZHIPU_API_KEY;

    return cfg;
}

const CONFIG = loadConfig();
const keyStore = new KeyStore({
    builtinKey: CONFIG.apiKey,
    proxyUrl: CONFIG.proxyUrl,
    model: CONFIG.model,
});

// ---------------------------------------------------------------------------
// 2. 密钥相关通道
// ---------------------------------------------------------------------------

// 界面启动时问一次：该显示什么界面、有没有可用的 Key
ipcMain.handle('ai:status', () => keyStore.status());

// 可选的厂商列表。表在 lib/providers.js，加一行就多一家，不用改这里
ipcMain.handle('ai:providers', () => providers.list());

// 切换厂商 / 模型。baseUrl 只有"自定义"时才需要传
ipcMain.handle('ai:set-provider', (_event, id, model, baseUrl) => {
    try {
        return keyStore.setProvider(id, model, baseUrl);
    } catch (e) {
        return { ok: false, code: 'UNKNOWN', message: String(e.message || e) };
    }
});

ipcMain.handle('ai:save-key', (_event, key, providerId) => {
    try {
        keyStore.saveUserKey(key, providerId);
        return { ok: true };
    } catch (e) {
        // 把错误码和中文解释一起返回，前端直接弹出来，不用猜
        const [code, ...rest] = String(e.message).split(':');
        return { ok: false, code, message: rest.join(':').trim() || e.message };
    }
});

ipcMain.handle('ai:clear-key', (_event, providerId) => {
    keyStore.clearUserKey(providerId);
    return { ok: true };
});

// ---------------------------------------------------------------------------
// 3. AI 请求 —— 真正发出网络请求的地方
//    分两条路：
//      proxy 模式 → 请求发给自己的中间层，本机一个 Key 都没有
//      其他模式   → 请求直连智谱，Key 从主进程内存里取
// ---------------------------------------------------------------------------
async function chatViaProxy(messages) {
    // 代理模式下，只发消息内容，不带任何身份凭证。
    // 别人在自己的电脑上抓包，也只能抓到"这个人问了一句什么"，
    // 抓不到学校 Key —— 因为 Key 在服务器上，从来不下来。
    const res = await fetch(CONFIG.proxyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: CONFIG.model, messages }),
    });

    if (!res.ok) {
        if (res.status === 429) throw new Error('RATE_LIMIT: 同时使用的人太多，等 10 秒再试');
        if (res.status === 401 || res.status === 403) throw new Error('SERVER: 服务端配置有问题，请联系提供方');
        throw new Error(`HTTP_${res.status}: ${(await res.text()).slice(0, 200)}`);
    }

    // 兼容两种返回：一种是智谱原始结构，一种是中间层直接返回纯文本
    const text = await res.text();
    try {
        const data = JSON.parse(text);
        return data?.choices?.[0]?.message?.content ?? data?.content ?? '';
    } catch {
        return text;
    }
}

async function chatDirect(messages) {
    // 目标地址、模型名、Key 全部由当前选中的厂商决定
    // 可能抛 NO_KEY / BAD_URL，错误信息已经是给人看的
    const target = keyStore.getChatTarget();

    const headers = { 'Content-Type': 'application/json' };
    // 本地模型（Ollama）不需要鉴权，带了反而可能被拒
    if (target.key) headers.Authorization = `Bearer ${target.key}`;

    let res;
    try {
        res = await fetch(target.url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: target.model, messages }),
        });
    } catch (e) {
        // 本地模型没启动、或者断网，都会走到这里
        throw new Error(`NETWORK: 连不上 ${target.providerName}（${target.url}）。`
            + (target.providerId === 'ollama' ? '先确认 Ollama 正在运行：ollama list' : '检查网络或接口地址'));
    }

    // 状态码翻译成人话。默认的 "HTTP 429 {...一大坨 JSON}" 用户看不懂，
    // 而且他会以为是软件坏了，实际只是等 10 秒就好
    if (!res.ok) {
        const detail = (await res.text()).slice(0, 200);

        if (res.status === 401 || res.status === 403) {
            throw new Error(`AUTH: ${target.providerName} 的 Key 无效、过期或没有该模型权限`);
        }
        if (res.status === 404) {
            throw new Error(`MODEL: ${target.providerName} 找不到模型「${target.model}」，检查模型名是否写错`);
        }
        if (res.status === 429) {
            throw new Error('RATE_LIMIT: 请求太频繁或额度已用完，等 10 秒再试');
        }
        if (res.status >= 500) {
            throw new Error(`SERVER: ${target.providerName} 服务端出错（${res.status}），稍后再试`);
        }
        throw new Error(`HTTP_${res.status}: ${detail}`);
    }

    const data = await res.json();
    return data?.choices?.[0]?.message?.content ?? '';
}

ipcMain.handle('ai:chat', async (_event, messages) => {
    if (!Array.isArray(messages) || messages.length === 0) {
        throw new Error('BAD_INPUT: messages 不能为空');
    }
    return keyStore.mode === 'proxy' ? chatViaProxy(messages) : chatDirect(messages);
});

// ---------------------------------------------------------------------------
// 3a-2. 读本地文件（「长文速读」用）
//
// 边界：
//   1. 弹窗选文件，路径由用户自己给出；不提供「列目录」这类能扫盘的接口
//   2. 只读。docread 里没有任何写文件的代码
//   3. 按扩展名分派，未知格式直接拒绝（不做「猜猜这是什么」）
//
// PDF 解析组件在 vendor/pdfjs。它是 ESM，只能动态 import —— asar 里的
// ESM 在 Electron 45 上实测可加载，所以不用为了它把 vendor 挪到 asar 外面。
// ---------------------------------------------------------------------------
const DOC_FILTERS = [
    { name: '能读的（PDF / docx / 图片 / 纯文本）', extensions: ['pdf', 'docx', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'webp'] },
    { name: '文档', extensions: ['pdf', 'docx'] },
    { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
    { name: '纯文本', extensions: ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'srt', 'log'] },
    { name: '全部文件', extensions: ['*'] },
];

ipcMain.handle('doc:pick', async () => {
    try {
        const r = await dialog.showOpenDialog(mainWindow || undefined, {
            title: '选一份材料',
            buttonLabel: '读这份',
            properties: ['openFile'],
            filters: DOC_FILTERS,
        });
        if (r.canceled || !r.filePaths || !r.filePaths.length) return { canceled: true };
        return { canceled: false, file: r.filePaths[0] };
    } catch (e) {
        return { canceled: true, message: String(e.message || e) };
    }
});

ipcMain.handle('doc:read', async (_event, filePath) => {
    if (typeof filePath !== 'string' || !filePath) {
        return { ok: false, kind: 'error', name: '', size: 0, message: '没有拿到文件路径' };
    }
    return docread.readFile(filePath, { vendorDir: path.join(__dirname, 'vendor', 'pdfjs') });
});

// ---------------------------------------------------------------------------
// 3b. 系统状态 —— 给渲染进程用
//     为什么要走主进程：系统空闲时间是操作系统层面的信息，页面读不到。
//     getSystemIdleTime() 只返回"多少秒没人动键鼠"，不返回按了什么。
//     这是唯一一种既能判断"人在不在"，又不构成键盘记录的做法。
// ---------------------------------------------------------------------------
ipcMain.handle('system:idle', () => {
    try {
        return powerMonitor.getSystemIdleTime();
    } catch (e) {
        return 0;
    }
});


// ---------------------------------------------------------------------------
// 3b-3. 前台窗口采样（哪个程序在最前面）
//
// 实现放在 lib/foreground.js，这里只做三件事：启停、把样本推给页面、报告能力状态。
//
// 为什么只在专注期间跑：没人专注时每隔 2 秒读一次前台窗口，是纯粹的隐私浪费。
// 页面在 startPomodoro 时开、结束时关；进程被杀掉说明本次会话结束，也要关。
// ---------------------------------------------------------------------------
const foreground = createForegroundWatcher({
    intervalMs: 2000,
    onSample: (s) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('fg:sample', s);
        }
    },
});

ipcMain.handle('fg:start', () => {
    const ok = foreground.start();
    return { ok, running: foreground.running };
});

ipcMain.handle('fg:stop', () => {
    foreground.stop();
    return { ok: true };
});

ipcMain.handle('fg:status', () => {
    const last = foreground.last;
    return {
        running: foreground.running,
        lastApp: last.app || '',
        lastTitle: last.title || '',
        lastAt: last.at || 0,
    };
});

// ---------------------------------------------------------------------------
// 3c. 网页哨兵接收端
//
// 为什么需要这一层：Electron 应用看不到你在 Chrome 里干什么——那是另一个进程，
// 系统没有给第三方 App 读别人浏览器标签页的接口。所以由浏览器扩展采集，
// 通过本机 HTTP 把「域名 + 标题 + 停留秒数」推过来。
//
// 三条安全边界：
//   1. 只绑 127.0.0.1，不绑 0.0.0.0（否则同一个 WiFi 下别人也能往里推数据）
//   2. 只收几百字节的 JSON，超过 8KB 直接掐断
//   3. 只留最近 2000 条，按天落盘到 userData/web-reports/YYYY-MM-DD.json
//
// 第 3 条改过。早先只存在内存里、上限 50 条，关掉应用就清零——但界面写的是
// "今日网页报告"。结果是：上午用两小时、中午重启一次，上午的记录全没了，
// 用户还以为扩展坏了。现在按天存文件，跨天自动换文件，不把昨天的混进今天。
// ---------------------------------------------------------------------------
const REPORT_PORT = Number(CONFIG.reportPort || 47823);
const WEB_MAX = 2000;        // 单日上限。一条几十字节，2000 条也就 200KB
const WEB_KEEP_DAYS = 14;    // 超过 14 天的文件自动删掉，不无限膨胀

let webReports = [];         // 内存里就是"今天"这一份
let webLoadedDay = '';       // 上面这份对应哪一天
let webSaveTimer = null;
let reportServer = null;
let mainWindow = null;

// 现在是否处于一场入定里（含暂停？不含——暂停时人可能真在刷视频，
// 那一段既不计分心，也就不该采集网页）。
//
// 2026-11-25 用户实测反馈：装了扩展后，没开始入定也在记录网址。
// 说得对——这个产品要知道的只有「入定期间你去了哪」，其余时间你干什么与它无关。
// 所以非入定期间收到的上报一律丢弃：不落盘、不推送、不叫 AI。
// 扩展那边照常发（它不知道应用的状态），127.0.0.1 上一次几十字节的请求，代价可忽略。
let focusWatch = false;

// 最近一次「扩展说当前标签页是什么」。只存内存，不落盘。
// 分心判定要用它把「打开 Edge」细化成「Edge · bilibili.com」。
let webPresence = null;

// 端口状态要能被界面读到。原来只在终端 console.warn，用户什么都看不到，
// 表现就是"扩展明明装了，卡片一直是空的"
let webStatus = { ok: false, port: REPORT_PORT, message: '尚未启动' };

function pushWebStatus(next) {
    webStatus = next;
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('web:status', webStatus);
    }
}

// ---- 网页记录的落盘 -------------------------------------------------------
// 读写细节在 lib/webstore.js（一天一个文件、本地日期、2000 条上限、14 天清理）。
// 抽出去是为了能在临时目录里跑真实的读写测试，不用真启动一次应用。
const webRoot = () => app.getPath('userData');

function localDayKey(d) {
    return webstore.dayKey(d);
}

function loadWebReports() {
    const got = webstore.load(webRoot());
    webLoadedDay = got.day;
    webReports = got.items;
    // 重启后把已经问过的站点结论贴回来，否则上午标好的"娱乐"，
    // 下午重启一次又变回"中性"
    try { reapplyCachedVerdicts(); } catch (e) { /* 缓存坏了不影响读取 */ }
    return webReports;
}

// 上报很密（每切一次页面一条），每条都写盘等于每几秒一次磁盘 IO。
// 合并成 800ms 一次；退出前强制 flush 一次，不丢末尾几条
function scheduleWebSave() {
    if (webSaveTimer) return;
    webSaveTimer = setTimeout(() => {
        webSaveTimer = null;
        flushWebReports();
    }, 800);
}

function flushWebReports() {
    webstore.save(webRoot(), webLoadedDay, webReports);
}

function purgeOldWebFiles() {
    webstore.purge(webRoot(), WEB_KEEP_DAYS);
}

function startReportServer() {
    if (reportServer) return;

    reportServer = http.createServer((req, res) => {
        // 扩展的来源是 chrome-extension://，属于跨域，必须放行对应头。
        // 但只放行扩展：原来写的是 '*'，等于任何网页都能 POST 到这个端口伪造
        // 「我在学习」，也能靠能不能连上来判断本应用是否在运行。
        // 判定逻辑在 lib/origin.js，可以脱离 Electron 单测
        const gate = checkOrigin(req.headers.origin);
        if (!gate.ok) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end('{"error":"forbidden origin"}');
            return;
        }
        res.setHeader('Access-Control-Allow-Origin', gate.allow);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');

        if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

        if (req.method !== 'POST' || !req.url.startsWith('/report')) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end('{"error":"not found"}');
            return;
        }

        let body = '';
        req.on('data', (chunk) => {
            body += chunk;
            if (body.length > 8192) req.destroy();
        });

        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch (e) { /* 坏包直接丢 */ }

            // 收不收、怎么收，判断在 lib/webfilter.js（那里有单测）。
            // 不在入定里一律丢：不落盘、不推送、不叫 AI
            const gate = webfilter.decide({ focusOn: focusWatch, kind: data.kind });
            if (gate === 'drop') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end('{"ok":true,"focus":false}');
                return;
            }

            // presence = 「现在这个标签页是什么」的心跳，30 秒一条。
            //
            // 为什么要它：扩展原来只在"切走"时才结算上报，也就是你看 B 站的时候
            // 应用一条数据都收不到，等切回来才收到"刚才在 bilibili 停留 8 分钟"。
            // 这就解释了分心记录为什么只写「打开 Edge」——实时信息根本不存在。
            // 心跳只进内存、不落盘、不进列表，用完即弃。
            if (gate === 'presence') {
                webPresence = {
                    host: String(data.host || '').slice(0, 120),
                    title: String(data.title || '').slice(0, 200),
                    category: ['work', 'play', 'neutral'].includes(data.category) ? data.category : 'neutral',
                    reason: String(data.reason || '').slice(0, 60),
                    at: Date.now(),
                };
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('web:presence', webPresence);
                }
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end('{"ok":true,"focus":true}');
                return;
            }

            const item = {
                // visit = 一次切换停留；binge = 同一娱乐站连续待满 15 分钟
                kind: data.kind === 'binge' ? 'binge' : 'visit',
                host: String(data.host || '').slice(0, 120),
                title: String(data.title || '').slice(0, 200),
                category: ['work', 'play', 'neutral'].includes(data.category) ? data.category : 'neutral',
                reason: String(data.reason || '').slice(0, 60),
                seconds: Math.max(0, Math.min(86400, Number(data.seconds) || 0)),
                minutes: Math.max(0, Math.min(1440, Number(data.minutes) || 0)),
                at: data.at || new Date().toISOString(),
            };

            if (item.host) {
                // 应用一直开着过了零点：换到新文件，不能继续往昨天的文件里写
                const day = localDayKey();
                if (day !== webLoadedDay) {
                    flushWebReports();
                    webLoadedDay = day;
                    webReports = [];
                }

                webstore.append(webReports, item, WEB_MAX);
                scheduleWebSave();

                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('web:report', item);
                }

                // 规则判不出来 → 排进 AI 队列（有缓存就直接回填，不发请求）
                try { enqueueSite(item.host, item.title, item.category); } catch (e) { /* 判定不影响记录 */ }
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
        });
    });

    // 端口被占用时不要让整个应用崩掉，只关掉这个功能——但要让人看得见
    reportServer.on('error', (e) => {
        console.warn('[web] 网页哨兵启动失败（端口 ' + REPORT_PORT + ' 被占用）：', e.message);
        reportServer = null;
        pushWebStatus({
            ok: false,
            port: REPORT_PORT,
            code: e.code || 'ERROR',
            message: e.code === 'EADDRINUSE'
                ? `端口 ${REPORT_PORT} 被别的程序占用，网页哨兵收不到数据`
                : `网页哨兵启动失败：${e.message}`,
        });
    });

    reportServer.listen(REPORT_PORT, '127.0.0.1', () => {
        console.log('[web] 网页哨兵已监听 http://127.0.0.1:' + REPORT_PORT);
        pushWebStatus({ ok: true, port: REPORT_PORT, message: '已监听' });
    });
}

ipcMain.handle('web:recent', () => {
    // 跨天后第一次来问，也要换文件。否则应用开着过夜，第二天看到的还是昨天的
    if (localDayKey() !== webLoadedDay) loadWebReports();
    return webReports;
});
ipcMain.handle('web:status', () => webStatus);

// 渲染层在入定开始 / 恢复时打开，暂停 / 结束时关掉。
// 只有打开期间，扩展发来的东西才会被收下（见上面 /report 的门控）。
ipcMain.handle('web:focus', (_e, on) => {
    const next = Boolean(on);
    if (next !== focusWatch) {
        focusWatch = next;
        // 换一场就清掉上一场的「当前页面」。不清的话，新一场刚开始那几秒，
        // 判定会拿上一场最后看的那个站，把人冤枉一次
        if (!next) webPresence = null;
    }
    return { ok: true, focus: focusWatch };
});

// ---------------------------------------------------------------------------
// 3c-2. 站点用途的 AI 判定
//
// 规则表（extension/background.js 的 PLAY_HOSTS / WORK_HOSTS）只能覆盖
// 已知域名，判不出来的一律 neutral，报告里就变成「今天有一段不知道在干嘛」。
// 这一段补的就是这个缺口：把「域名 + 标题」交给用户自己配的大模型，
// 判成 work / play，然后回填当天已经记下的那几条记录。
//
// 花钱的三道闸：
//   1. 只问 neutral 的。规则能定的不问。
//   2. 同一域名问一次，结论缓存 30 天（userData/site-ai.json）。
//   3. 串行 + 间隔 1.2 秒，失败进 10 分钟冷却。没有这三条，一开浏览器
//      就是几十个并发请求，用户的额度半小时见底。
//
// 隐私：只发域名和标题，发给用户自己在设置里选的服务商。
// 不打开这个功能，一个字节都不出去。
// ---------------------------------------------------------------------------
let siteAiEnabled = true;
let siteBrain = null;
const siteQueue = [];
let siteTimer = null;

function siteFile() {
    return path.join(app.getPath('userData'), 'site-ai.json');
}

function loadSiteCache() {
    try {
        const raw = JSON.parse(fs.readFileSync(siteFile(), 'utf8'));
        return raw && typeof raw === 'object' ? raw : {};
    } catch (e) {
        return {};   // 第一次用没有这个文件，正常
    }
}

function saveSiteCache() {
    if (!siteBrain) return;
    try {
        const dir = path.dirname(siteFile());
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(siteFile(), JSON.stringify(siteBrain.snapshot()));
    } catch (e) {
        console.warn('[site] 缓存写盘失败：', e.message);
    }
}

/** 真正发请求。没配 Key 就直接抛，由 classify 兜住（不消耗任何请求） */
async function askModelForSite(host, title) {
    const st = keyStore.status();
    if (!st.hasKey && st.mode !== 'proxy') throw new Error('NO_KEY');
    const messages = [
        {
            role: 'system',
            content: '你是网页用途分类器。只输出一个英文单词：work、play 或 neutral，'
                + '不要标点、不要解释。work=学习/工作/查资料/编程/文档；'
                + 'play=娱乐/视频/游戏/社交/购物/小说；neutral=信息不足，判不出来。',
        },
        {
            role: 'user',
            content: `域名：${host}\n标题：${String(title || '').slice(0, 120) || '（无标题）'}`,
        },
    ];
    return keyStore.mode === 'proxy' ? chatViaProxy(messages) : chatDirect(messages);
}

function getSiteBrain() {
    if (!siteBrain) {
        siteBrain = siteai.createSiteBrain({ ask: askModelForSite, cache: loadSiteCache() });
    }
    return siteBrain;
}

// ---------------------------------------------------------------------------
// 3c-2. AI 判应用用途
//
// 2026-11-25 加。服务的是「规则表和版本信息关键词都判不出的长尾软件」——
// 比如 Outlook（olk.exe）、IDM、某些国产工具。发出去的只有产品名 + 厂商 +
// 文件描述，不发窗口标题（标题里有文件名和聊天对象名）。
//
// 2026-12-05 起模型可以答 study / fun（三档），但 fun 只用来标注用途，
// 永远不进分心次数——扣分只能由确定的关键词表来扣。这条约束落在
// js/monitor.js 的 aiFun 上，不在返回值里：这里只回答「它像什么」。
//
// 缓存落在 userData/app-ai.json，一个软件问一次，重启不重复花钱。
// ---------------------------------------------------------------------------
let appBrain = null;

function appFile() {
    return path.join(app.getPath('userData'), 'app-ai.json');
}

function loadAppCache() {
    try {
        const raw = JSON.parse(fs.readFileSync(appFile(), 'utf8'));
        return raw && typeof raw === 'object' ? raw : {};
    } catch (e) {
        return {};
    }
}

function saveAppCache() {
    if (!appBrain) return;
    try {
        fs.writeFileSync(appFile(), JSON.stringify(appBrain.snapshot()));
    } catch (e) {
        console.warn('[app] 缓存写盘失败：', e.message);
    }
}

/** 真正发请求。没有 Key 直接抛，由 classify 兜住（不消耗任何请求） */
async function askModelForApp(product, company, desc) {
    const st = keyStore.status();
    if (!st.hasKey && st.mode !== 'proxy') throw new Error('NO_KEY');
    const messages = [
        {
            role: 'system',
            content: '你是桌面软件用途分类器。只输出一个英文单词：study、fun 或 neutral，'
                + '不要标点、不要解释。'
                + 'study=学习、办公、编程、写作、阅读、笔记、工程仿真这类生产力软件；'
                + 'fun=娱乐、游戏、视频音乐播放器、社交聊天；'
                + 'neutral=系统组件、驱动、更新程序、后台服务，或者信息不足判不出来。',
        },
        {
            role: 'user',
            content: `软件：${String(product || '').slice(0, 80)}\n`
                + `厂商：${String(company || '（未知）').slice(0, 80)}\n`
                + `描述：${String(desc || '（无）').slice(0, 120)}`,
        },
    ];
    return keyStore.mode === 'proxy' ? chatViaProxy(messages) : chatDirect(messages);
}

function getAppBrain() {
    if (!appBrain) {
        appBrain = appbrain.createAppBrain({ ask: askModelForApp, cache: loadAppCache() });
    }
    return appBrain;
}

/**
 * 页面问一次「这个软件算什么」。
 *
 * 同步返回缓存命中，异步返回模型结论。页面那头不 await——
 * 判定是 5 秒一轮的，等一次网络往返会把 tick 拖垮。
 * 判不出来（没 Key、系统组件、模型含糊）就回 null。注意返回 fun 只代表
 * 「模型觉得像娱乐」，页面会把它写成标注，不会据此扣分。
 */
ipcMain.handle('app:ai-classify', async (_e, payload) => {
    const p = payload || {};
    const product = String(p.product || '').slice(0, 80);
    const company = String(p.company || '').slice(0, 80);
    const desc = String(p.desc || '').slice(0, 120);

    if (!siteAiEnabled) return { category: null, reason: 'off' };
    if (!product) return { category: null, reason: 'no-name' };
    if (appbrain.looksLikeSystem(product, desc)) return { category: null, reason: 'system' };

    const brain = getAppBrain();
    const known = brain.known(product, company);
    if (known) return { category: known, cached: true };

    const cat = await brain.classify(product, company, desc);
    if (cat) saveAppCache();
    return { category: cat || null };
});

/** 把判定结果写回今天所有还是 neutral 的同域名记录 */
function applySiteVerdict(host, cat) {
    if (!cat) return;
    const h = siteai.normalizeHost(host);
    let touched = false;
    webReports.forEach((it) => {
        if (it.category !== 'neutral') return;
        if (siteai.normalizeHost(it.host) !== h) return;
        it.category = cat;
        it.ai = true;
        it.reason = 'AI 判定';
        touched = true;
    });
    if (touched) scheduleWebSave();
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('web:classified', { host: h, category: cat });
    }
}

function enqueueSite(host, title, category) {
    if (!siteAiEnabled) return;
    // 规则表能定的不问。这一行是"省钱"的全部含义：
    // 少了它，B 站、知网这种已经判好的站也会被送进模型
    if (category !== 'neutral') return;

    const h = siteai.normalizeHost(host);
    if (!h) return;

    const brain = getSiteBrain();
    const known = brain.known(h);
    if (known) { applySiteVerdict(h, known); return; }   // 缓存命中，不花钱
    if (!brain.shouldAsk(h)) return;                     // 冷却中

    if (siteQueue.some((q) => q.host === h)) return;     // 已经排着了
    siteQueue.push({ host: h, title });
    if (siteQueue.length > 12) siteQueue.length = 12;    // 防一次开太多标签页
    if (!siteTimer) siteTimer = setTimeout(drainSiteQueue, 1500);
}

async function drainSiteQueue() {
    siteTimer = null;
    if (!siteAiEnabled) { siteQueue.length = 0; return; }

    const job = siteQueue.shift();
    if (!job) return;

    let cat = null;
    try {
        cat = await getSiteBrain().classify(job.host, job.title);
    } catch (e) {
        cat = null;   // classify 内部已经兜过，这里再兜一层，绝不影响主流程
    }
    if (cat) { applySiteVerdict(job.host, cat); saveSiteCache(); }

    if (siteQueue.length) siteTimer = setTimeout(drainSiteQueue, 1200);
}

/** 应用重启后，把缓存里已有结论的当天记录重新标一遍 */
function reapplyCachedVerdicts() {
    if (!webReports.length) return;
    let touched = false;
    const brain = getSiteBrain();
    webReports.forEach((it) => {
        if (it.category !== 'neutral') return;
        const c = brain.known(it.host);
        if (!c) return;
        it.category = c;
        it.ai = true;
        it.reason = 'AI 判定（缓存）';
        touched = true;
    });
    if (touched) scheduleWebSave();
}

// 开关来自界面（Store 在渲染层，主进程读不到 localStorage）
ipcMain.handle('web:ai', (_e, on) => {
    siteAiEnabled = !!on;
    if (!siteAiEnabled) {
        siteQueue.length = 0;
        if (siteTimer) { clearTimeout(siteTimer); siteTimer = null; }
    }
    return { ok: true, enabled: siteAiEnabled };
});

ipcMain.handle('web:ai-status', () => {
    const st = keyStore.status();
    return {
        enabled: siteAiEnabled,
        hasKey: Boolean(st.hasKey) || st.mode === 'proxy',
        provider: st.providerName,
        cached: getSiteBrain().size(),
    };
});

// ---------------------------------------------------------------------------
// 3d. 宿主能力 —— 那些页面自己做不到、必须主进程来办的事
//
// 全在这里，不散落到业务代码里：
//   全局快捷键  专注时人不在窗口里，没有它就得切回来找按钮
//   屏幕常亮    自习/看课时不希望熄屏
//   开机自启    工具类应用的基本期待
//   防截屏      投屏演示时用，默认关
//   系统主题    只有主进程知道 Windows 现在是深色还是浅色
//   电源事件    拔掉电源时提醒一句
// ---------------------------------------------------------------------------
let awakeBlocker = null;
let shortcutState = { focus: false, break: false };

function registerShortcuts() {
    if (!mainWindow) return shortcutState;
    const bind = (accel, channel) => {
        try {
            // register 返回 false 说明这个组合被别的程序占了。不抛异常，
            // 但要把结果留给界面显示——静默失败等于用户按了半天没反应
            return globalShortcut.register(accel, () => {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send(channel);
                }
            }) === true;
        } catch (e) {
            return false;
        }
    };
    shortcutState.focus = bind('Control+Alt+F', 'host:hotkey-focus');
    shortcutState.break = bind('Control+Alt+B', 'host:hotkey-break');
    if (!shortcutState.focus) console.warn('[host] Ctrl+Alt+F 注册失败，可能被其他程序占用');
    return shortcutState;
}

ipcMain.handle('host:shortcut-status', () => shortcutState);

// 专注期间阻止显示器休眠。用 prevent-display-sleep 而不是 prevent-app-suspension：
// 后者只保证程序继续跑，屏幕照样黑掉，用户会以为电脑卡死了
ipcMain.handle('host:awake', (_e, on) => {
    try {
        if (on) {
            if (awakeBlocker === null || !powerSaveBlocker.isStarted(awakeBlocker)) {
                awakeBlocker = powerSaveBlocker.start('prevent-display-sleep');
            }
            return { ok: true, on: true };
        }
        if (awakeBlocker !== null && powerSaveBlocker.isStarted(awakeBlocker)) {
            powerSaveBlocker.stop(awakeBlocker);
        }
        awakeBlocker = null;
        return { ok: true, on: false };
    } catch (e) {
        return { ok: false, message: String(e.message || e) };
    }
});

// 用系统默认浏览器打开白名单站点（目前只有教务）。
//
// 为什么是系统浏览器而不是应用内窗口：脚本要在 DevTools 的 Console 里跑，
// 用户熟悉的是自己浏览器的 F12；应用内窗口还得再教他怎么开 devtools，
// 等于把省下的一步又还回去。
//
// 页面只递 key，URL 留在主进程（见 lib/outlinks.js）——渲染层被注入也开不出别的站
ipcMain.handle('host:open-url', async (_e, key) => {
    const url = outlinks.resolve(key);
    if (!url) return { ok: false, reason: 'unknown' };
    try {
        await shell.openExternal(url);
        return { ok: true, url };
    } catch (e) {
        return { ok: false, reason: 'error', message: String(e.message || e) };
    }
});

// 浏览器扩展所在的目录。
//
// 打包后扩展被复制到 exe 同级的 extension/（见 pack-offline.js），不在 asar 里——
// Chrome 读不了 asar 内部的路径，"加载已解压的扩展程序"会直接报错。
// 开发模式下就是项目根的 extension/。
function extensionDir() {
    return app.isPackaged
        ? path.join(path.dirname(app.getPath('exe')), 'extension')
        : path.join(__dirname, 'extension');
}

// 把用户送到扩展目录。装扩展这件事没法绕过开发者模式（Chromium 的硬规定），
// 能省的是"找到那个文件夹"和"地址栏敲 chrome://extensions"这两步：
// 前者这里打开，后者靠界面上一行字给出现成的地址
ipcMain.handle('host:ext-path', async (_e, action) => {
    const dir = extensionDir();
    if (!fs.existsSync(dir)) {
        return { ok: false, reason: 'missing', dir };
    }
    if (action === 'copy') {
        clipboard.writeText(dir);
        return { ok: true, dir, copied: true };
    }
    // 只问路径、不做事。验收脚本靠它检查目录对不对，
    // 不用真去开资源管理器窗口或者覆盖用户剪贴板
    if (action === 'check') {
        return { ok: true, dir };
    }
    try {
        // openPath 失败是返回错误字符串而不是抛异常，别用 try/catch 就以为成功了
        const err = await shell.openPath(dir);
        if (err) return { ok: false, reason: 'error', message: err, dir };
        return { ok: true, dir };
    } catch (e) {
        return { ok: false, reason: 'error', message: String(e.message || e), dir };
    }
});

// ---------------------------------------------------------------------------
// 自定义背景图
//
// 页面那边只能拿到 dataURL，图片文件本身由主进程管：
//   · 存进 userData/wallpaper.jpg，不塞 localStorage（5MB，一张大图就顶爆）
//   · 落盘前缩到 1920 宽、JPEG 82，1080p 屏够用，4K 也不至于糊
//   · 只允许系统文件框里挑，不接受页面传路径——页面能传路径就等于能读任意文件
// ---------------------------------------------------------------------------
const WALLPAPER_MAX_W = 1920;

function wallpaperPath() {
    return path.join(app.getPath('userData'), 'wallpaper.jpg');
}

ipcMain.handle('host:wallpaper-get', () => {
    const p = wallpaperPath();
    if (!fs.existsSync(p)) return { ok: true, dataUrl: null };
    try {
        const buf = fs.readFileSync(p);
        const img = nativeImage.createFromBuffer(buf);
        if (img.isEmpty()) return { ok: false, reason: 'decode' };
        const size = img.getSize();
        return {
            ok: true,
            dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64'),
            width: size.width,
            height: size.height,
            bytes: buf.length,
        };
    } catch (e) {
        return { ok: false, reason: 'read', message: String((e && e.message) || e) };
    }
});

ipcMain.handle('host:wallpaper-pick', async () => {
    let picked;
    try {
        picked = await dialog.showOpenDialog({
            title: '选一张背景图',
            properties: ['openFile'],
            filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
        });
    } catch (e) {
        return { ok: false, reason: 'error', message: String((e && e.message) || e) };
    }
    if (!picked || picked.canceled || !picked.filePaths.length) return { ok: false, reason: 'cancel' };

    const src = picked.filePaths[0];
    let img = nativeImage.createFromPath(src);
    if (img.isEmpty()) return { ok: false, reason: 'decode' };

    const size0 = img.getSize();
    if (size0.width > WALLPAPER_MAX_W) {
        img = img.resize({ width: WALLPAPER_MAX_W, quality: 'good' });
    }
    const buf = img.toJPEG(82);
    try {
        fs.writeFileSync(wallpaperPath(), buf);
    } catch (e) {
        return { ok: false, reason: 'write', message: String((e && e.message) || e) };
    }
    const size = img.getSize();
    return {
        ok: true,
        dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64'),
        width: size.width,
        height: size.height,
        bytes: buf.length,
        name: path.basename(src),
    };
});

ipcMain.handle('host:wallpaper-clear', () => {
    try {
        if (fs.existsSync(wallpaperPath())) fs.unlinkSync(wallpaperPath());
        return { ok: true };
    } catch (e) {
        return { ok: false, reason: 'error', message: String((e && e.message) || e) };
    }
});

// 开机自启。开发模式下写进去的会是 electron.exe 的路径，没有意义——
// 明确告诉界面「打包后才生效」，而不是假装成功
ipcMain.handle('host:autostart-status', () => {
    if (!app.isPackaged) return { ok: false, reason: 'dev', enabled: false };
    try {
        return { ok: true, enabled: !!app.getLoginItemSettings().openAtLogin };
    } catch (e) {
        return { ok: false, reason: 'error', enabled: false, message: String(e.message || e) };
    }
});

ipcMain.handle('host:autostart', (_e, enable) => {
    if (!app.isPackaged) return { ok: false, reason: 'dev', enabled: false };
    try {
        app.setLoginItemSettings({ openAtLogin: !!enable, path: process.execPath, args: [] });
        return { ok: true, enabled: !!app.getLoginItemSettings().openAtLogin };
    } catch (e) {
        return { ok: false, reason: 'error', enabled: false, message: String(e.message || e) };
    }
});

// 防截屏（Windows 上是 SetWindowDisplayAffinity）。开了之后截图、录屏、
// 直播里这个窗口都是黑的——演示时慎用，所以默认关、并且在界面上写明后果
ipcMain.handle('host:protect', (_e, on) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    try {
        mainWindow.setContentProtection(!!on);
        return { ok: true, on: !!on };
    } catch (e) {
        return { ok: false, message: String(e.message || e) };
    }
});

// 系统深浅色。Windows 的「应用模式」是主进程读得到、页面读不到的信息
ipcMain.handle('host:system-theme', () => ({ dark: !!nativeTheme.shouldUseDarkColors }));

// 「关于」：版本号和数据目录。
//
// 为什么值得单开一个口：交付给别人时，第一个问题一定是「我的数据存在哪、
// 怎么备份、怎么删干净」。答案只能在主进程拿（app.getPath / app.getVersion），
// 页面上写死一个路径，换台机器或换了用户名就成了错的
ipcMain.handle('host:about', () => ({
    version: app.getVersion(),
    userData: app.getPath('userData'),
    electron: process.versions.electron,
    packaged: app.isPackaged,
}));

// 打开数据目录。备份就是把这个文件夹拷走——比让用户在资源管理器里
// 一层层找 AppData 现实得多
ipcMain.handle('host:open-data-dir', async () => {
    try {
        const err = await shell.openPath(app.getPath('userData'));
        return err ? { ok: false, message: err } : { ok: true };
    } catch (e) {
        return { ok: false, message: String(e.message || e) };
    }
});

// 页面里的「彻底退出」。
//
// 不留后手：走的就是托盘菜单「退出」那条路（quitApp → isQuitting=true → app.quit），
// 所以 before-quit 里那套收尾（注销快捷键、关端口、冲盘）全都照跑。
// 唯一不做的是再问一次「确定吗」——这个按钮本身已经是一次明确的决定，
// 再弹一个确认框就等于把「点两次」原样搬了进来。
//
// 先返回再退：app.quit() 会同步走到关窗口，渲染进程当场销毁，这条 IPC 的
// 回执就没处送了，控制台会留一句 "Reply was never sent"。推到下一个 tick，
// 让回执先落地，退出照旧
ipcMain.handle('host:quit', () => {
    setTimeout(() => { try { quitApp(); } catch (e) { console.error('[quit] 退出失败', e); } }, 0);
    return { ok: true };
});

/**
 * 只把窗口收起来，不退出。
 *
 * 点 × 之后弹出的那个选择框里，「后台运行」走这里。
 * 不能靠页面里 window.close() 来实现：那条路会再回到 close 事件，
 * 又弹一次选择框——用户点一次「后台运行」，窗口没动，框又出来了。
 */
ipcMain.handle('host:hide', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    try {
        mainWindow.hide();
        hintTrayOnce();
        return { ok: true };
    } catch (e) {
        return { ok: false, message: String((e && e.message) || e) };
    }
});

// 任务栏闪烁。
//
// 为什么必须走主进程：页面里没有任何 API 能让任务栏按钮闪。而这条通道是
// 「不开声音也不错过」的最后一道保险——用户正在浏览器里刷视频，
// 窗口在后台，系统通知可能在专注模式下被折叠，只有任务栏那一下闪烁一定看得见。
// Windows 上会一直闪到窗口获得焦点；页面拿到焦点时再显式关一次，双保险。
ipcMain.handle('host:flash', (_e, on) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    try {
        mainWindow.flashFrame(!!on);
        return { ok: true };
    } catch (e) {
        return { ok: false, message: String(e.message || e) };
    }
});

// 把窗口叫到前面。点系统通知时用：通知点开却没反应，等于没通知
ipcMain.handle('host:focus-window', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    try {
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (!mainWindow.isVisible()) mainWindow.show();
        mainWindow.focus();
        mainWindow.flashFrame(false);
        return { ok: true };
    } catch (e) {
        return { ok: false, message: String(e.message || e) };
    }
});

nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('host:system-theme', { dark: !!nativeTheme.shouldUseDarkColors });
    }
});

// 拔掉电源：这时候提醒一句「省电」，比等电量见底再说有用
powerMonitor.on('on-battery', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('host:on-battery');
    }
});

// ---------------------------------------------------------------------------
// 4. 创建窗口
// ---------------------------------------------------------------------------
function createWindow() {
    const win = new BrowserWindow({
        width: 1280,
        height: 860,
        minWidth: 960,
        minHeight: 640,
        title: '珞珈 · 专注',
        icon: path.join(__dirname, 'build', 'icon.png'),
        center: true,
        // 先不显示，等页面画完第一帧再显示。不加这两行，启动会闪一下白屏，
        // 深色模式下那一下白闪特别刺眼
        show: false,
        backgroundColor: '#f4f1e8',
        // Windows 上默认会留一条 File/Edit/View 菜单栏，和国风界面完全不是一套东西
        autoHideMenuBar: true,
        webPreferences: {
            contextIsolation: true, // 安全默认值，别改
            nodeIntegration: false, // 安全默认值，别改
            preload: path.join(__dirname, 'preload.js'), // 没有它，页面里用不了 window.ai
            // 最小化后 Chromium 会把定时器降到 1 分钟一次，专注到点不提醒、
            // 分心采样也停摆。用户实测反馈「最小化后就不生效」就是这个。
            // 关掉节流，后台照常走 250ms 的计时心跳
            backgroundThrottling: false,
        },
    });

    mainWindow = win;

    // 关窗口 = 收进托盘，不是退出。
    //
    // 原来 window-all-closed 直接 quit，用户点一次 × 这一场专注就断了：
    // 计时没了、分心采样停了、系统也不知道他还在不在。而「点 × 只是想让它
    // 别挡着我」是最常见的动作，不是「我不想再用了」。
    //
    // 2026-12-01 改成「点 × 先问一句」：用户点叉的手势是下意识的，
    // 直接收进托盘会让他以为关掉了（下次双击图标又冒出来，像 bug），
    // 直接退出又可能把正在计时的专注掐断。问一次，两条路都摆出来。
    //
    // 真退出走页面里选「退出应用」（host:quit → isQuitting=true）或托盘菜单，
    // 那两条路都会把 isQuitting 置真，这里的拦截随之让行。
    win.on('close', (e) => {
        if (isQuitting) return;
        // 托盘没建起来（图标缺失、系统拒绝）就不能藏：藏了就再也叫不出来，
        // 进程变成一个占着内存、用户杀不掉的僵尸。这种情况下按正常关闭处理
        if (!tray) { isQuitting = true; return; }
        e.preventDefault();
        try {
            // 页面崩了就别指望它弹框，直接按「后台运行」处理——总比卡着关不掉好
            if (win.webContents.isDestroyed()) { win.hide(); hintTrayOnce(); return; }

            // 先把窗口叫到前面，再发「要关吗」。
            //
            // 2026-12-04 用户报：应用在后台时从任务栏点 ×，什么都不发生，
            // 得切到前台才看见那个选择框。原因是窗口藏在后面，框也弹在后面。
            // 点 × 的人此刻正看着别的东西，他看不到框就会再点一次，
            // 或者以为程序卡死了。叫到前面是让这个问题能被看见，不是抢焦点
            if (win.isMinimized()) win.restore();
            if (!win.isVisible()) win.show();
            win.focus();

            win.webContents.send('host:ask-close');
        } catch (err) {
            win.hide();
            hintTrayOnce();
        }
    });

    // 窗口拿到焦点就把闪烁停掉。Windows 自己也会在获得焦点时停，
    // 但最小化→还原这条路径上偶尔不停，留着一直闪到用户手动点开很烦
    win.on('focus', () => {
        try { win.flashFrame(false); } catch (e) { }
    });

    win.once('ready-to-show', () => win.show());
    win.loadFile(path.join(__dirname, 'index.html'));

    // 页面崩溃 / 加载失败：无论开发版还是打包版都要留证据（写 userData/error.log），
    // 只有开发版额外打到终端
    win.webContents.on('render-process-gone', (e, details) => {
        logFatal('render-gone', details && details.reason);
        if (!app.isPackaged) console.error('[页面崩溃]', details.reason);
    });
    win.webContents.on('did-fail-load', (e, code, desc, url) => {
        logFatal('load-fail', `${code} ${desc} ${url}`);
        if (!app.isPackaged) console.error('[加载失败]', code, desc, url);
    });

    // 开发期把页面里的报错转发到终端。没有这一段，页面里 JS 报错你只能
    // 靠 F12 才看得到，打包后连 F12 都没有
    if (!app.isPackaged) {
        win.webContents.on('console-message', (event, level, message) => {
            // Electron 45 起第一个参数是事件对象，消息在 level 或 message 里，两种都兼容
            const msg = typeof message === 'string' ? message : (event && event.message);
            if (msg) console.log('[页面]', msg);
        });
    }
}

// ---------------------------------------------------------------------------
// 托盘
//
// 三个必须有的能力，缺一个这个功能就没意义：
//   1. 关窗口后程序还在（专注计时继续跑）
//   2. 托盘里能看到「现在在不在入定、还剩多久」
//   3. 托盘里能开始 / 暂停 / 结束，不用把窗口翻出来
//
// 菜单文案由渲染层报上来的状态决定（host:focus-state）。主进程不自己算剩余时间——
// 计时在页面里，主进程再算一遍必然对不上，两个数字打架比没有更糟。
// ---------------------------------------------------------------------------
let tray = null;
let isQuitting = false;
let trayHintShown = false;
let focusUiState = { focusing: false, paused: false, task: '', left: '' };

function trayImage() {
    // Windows 的托盘图标要 .ico 才清晰，其它平台用 png。
    // 文件缺失时不能抛——托盘建不起来只是少个入口，不该拦住整个应用
    const candidates = process.platform === 'win32'
        ? ['build/icon.ico', 'build/icon.png']
        : ['build/icon.png'];
    for (const rel of candidates) {
        try {
            const p = path.join(__dirname, rel);
            if (!fs.existsSync(p)) continue;
            const img = nativeImage.createFromPath(p);
            if (img.isEmpty()) continue;
            // 16px 是 Windows 托盘的标准尺寸；大了系统也会缩，缩出来糊
            return process.platform === 'win32' ? img : img.resize({ width: 18, height: 18 });
        } catch (e) { /* 试下一个 */ }
    }
    return nativeImage.createEmpty();
}

let uiLang = 'zh-CN';

function trayLabel() {
    return traymenu.statusText(focusUiState, uiLang);
}

// 页面把当前界面语言推过来。托盘菜单跟着重建一次
ipcMain.handle('host:set-lang', (_e, lang) => {
    uiLang = lang === 'en-US' ? 'en-US' : 'zh-CN';
    rebuildTrayMenu();
    return { ok: true };
});

function rebuildTrayMenu() {
    if (!tray) return;
    const menu = Menu.buildFromTemplate(traymenu.template(focusUiState, {
        show: showMainWindow,
        toggle: () => {
            showMainWindow();
            sendToPage('tray:toggle');
        },
        end: () => {
            showMainWindow();
            sendToPage('tray:end');
        },
        quit: quitApp,
    }, uiLang));
    tray.setContextMenu(menu);
    tray.setToolTip(traymenu.words(uiLang).tip + ' — ' + trayLabel());
}

function showMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
    } catch (e) { }
}

function sendToPage(channel) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try { mainWindow.webContents.send(channel); } catch (e) { }
}

function hintTrayOnce() {
    if (trayHintShown) return;
    trayHintShown = true;
    // 第一次收进托盘必须说一声，否则用户以为程序被关掉了，
    // 下次想用会去双击图标，结果触发「第二个实例」——虽然也能叫出窗口，
    // 但他心里会一直觉得这软件有 bug
    try {
        if (Notification.isSupported()) {
            new Notification({
                title: '还在后台运行',
                body: '窗口已收到托盘。计时和分心检测没有停，右键托盘图标可以暂停或结束本场。',
                silent: true,
            }).show();
        }
    } catch (e) { /* 系统禁了通知就算了，托盘图标本身还在 */ }
}

function createTray() {
    if (tray) return;
    try {
        tray = new Tray(trayImage());
    } catch (e) {
        console.warn('[tray] 托盘创建失败：', e.message);
        tray = null;
        return;
    }
    tray.on('click', showMainWindow);          // Windows 单击托盘图标 = 把窗口叫出来
    tray.on('double-click', showMainWindow);
    rebuildTrayMenu();
    console.log('[tray] 托盘已就绪：关窗口只是收起来，真退出走托盘菜单的「退出」');
}

function quitApp() {
    isQuitting = true;
    app.quit();
}

ipcMain.handle('host:focus-state', (_e, st) => {
    const next = {
        focusing: !!(st && st.focusing),
        paused: !!(st && st.paused),
        task: String((st && st.task) || '').slice(0, 40),
        left: String((st && st.left) || '').slice(0, 12),
    };
    // 剩余时间每几秒就变，重建菜单没必要（菜单是弹出来才渲染的），
    // 但 tooltip 要跟着变。结构变了（开始/暂停/换任务）才重建
    const structural = next.focusing !== focusUiState.focusing
        || next.paused !== focusUiState.paused
        || next.task !== focusUiState.task;
    focusUiState = next;
    if (tray) {
        if (structural) rebuildTrayMenu();
        else tray.setToolTip('珞珈 · 专注 — ' + trayLabel());
    }
    return { ok: true };
});

app.whenReady().then(() => {
    if (!gotLock) return;   // 第二个实例：已经 quit，这里不再建窗口

    // Windows 上要有这个 ID，系统通知才会带正确的应用名和图标，
    // 否则通知标题显示成 electron.app.Electron，用户以为是垃圾消息直接划掉
    try { app.setAppUserModelId('com.luojia.focus'); } catch (e) { }

    loadWebReports();       // 把今天已有的记录读回来，重启不清零
    purgeOldWebFiles();
    startReportServer();
    createWindow();
    createTray();           // 托盘要在窗口之后，菜单里的「显示主窗口」才有得指
    registerShortcuts();    // 窗口建好之后再注册，回调里有 mainWindow 可用
});

// 关应用前把监听端口关掉。不关的话，下次启动会占用同一个端口失败
// 顺便把还没写盘的网页记录冲出去——节流里的最后几条不该丢
app.on('before-quit', () => {
    // 标记「这次是真的退出」，close 处理器见到它才放行。
    // 放在最前面：app.quit() 的路径不止托盘那一个（系统关机、任务管理器结束）
    isQuitting = true;

    // 全局快捷键是系统级的，不退干净的话进程没了它还在，下次启动会注册失败
    try { globalShortcut.unregisterAll(); } catch (e) { }
    if (awakeBlocker !== null) {
        try { if (powerSaveBlocker.isStarted(awakeBlocker)) powerSaveBlocker.stop(awakeBlocker); } catch (e) { }
        awakeBlocker = null;
    }
    if (webSaveTimer) {
        clearTimeout(webSaveTimer);
        webSaveTimer = null;
        flushWebReports();
    }
    if (reportServer) {
        try { reportServer.close(); } catch (e) { }
        reportServer = null;
    }
});

app.on('window-all-closed', () => {
    // 正常情况下走不到这里：close 被拦下改成 hide，窗口并没有真的关。
    // 但托盘没建起来时（图标缺失、系统拒绝），hide 之后就没有入口了，
    // 那时候必须退出，否则进程变成一个叫不出来的僵尸
    if (!tray) {
        if (process.platform !== 'darwin') app.quit();
    }
});
