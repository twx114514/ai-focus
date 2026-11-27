// 用真实已存的 Key 打一次真实请求，确认 AI 链路是否真的通。
// 只读：不改设置、不写存档、不打印完整 Key。
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LOG = path.join(__dirname, 'ai-live.log');

function log(s) { try { fs.appendFileSync(LOG, s + '\n'); } catch (_) { } }
try { fs.writeFileSync(LOG, ''); } catch (_) { }

process.on('uncaughtException', (e) => log('UNCAUGHT: ' + (e && e.stack || e)));
process.on('unhandledRejection', (e) => log('REJECTED: ' + (e && e.stack || e)));
log('boot ok');

// 直跑 electron 时 userData 默认是 Roaming\Electron，而应用真实数据在 Roaming\ai-focus。
// 不指过去就只能读到空目录，会误判成"没填 Key"
app.setPath('userData', path.join(process.env.APPDATA, 'ai-focus'));

app.whenReady().then(async () => {
    log('ready');
    log('userData: ' + app.getPath('userData'));

    const { KeyStore } = require(path.join(ROOT, 'lib', 'keyStore.js'));
    const ks = new KeyStore({});
    log('status: ' + JSON.stringify(ks.status()));

    const t = ks.getChatTarget();
    if (!t || !t.url) { log('NO_TARGET'); app.exit(1); return; }
    log('target: ' + JSON.stringify({ provider: t.provider, model: t.model, url: t.url }));

    let key = '';
    try {
        key = ks.resolveKey();
    } catch (e) {
        log('RESOLVE_FAIL: ' + e.message);
        app.exit(1);
        return;
    }
    log('key 长度: ' + key.length + '，形如 ' + key.slice(0, 4) + '****' + key.slice(-2));

    const t0 = Date.now();
    try {
        const res = await fetch(t.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
            body: JSON.stringify({
                model: t.model,
                messages: [{ role: 'user', content: '只回两个字：通了' }],
                max_tokens: 20,
            }),
        });
        const text = await res.text();
        log('HTTP ' + res.status + ' / ' + (Date.now() - t0) + 'ms');
        log('body: ' + text.slice(0, 400));
    } catch (e) {
        log('FETCH_ERROR: ' + e.message);
    }
    app.exit(0);
});
