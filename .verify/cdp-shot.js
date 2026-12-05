// 截当前运行中的页面（连 --remote-debugging-port=9333），存成 png。
//
// 用法：node .verify/cdp-shot.js <输出路径> "<先执行的 JS>"
// 只是诊断/验收工具，不参与打包。
const fs = require('fs');
const http = require('http');

function list(port) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/json' }, (res) => {
            let b = '';
            res.on('data', (d) => { b += d; });
            res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
        }).on('error', reject);
    });
}

(async () => {
    const out = process.argv[2];
    const setup = process.argv[3] || '1';
    const port = Number(process.env.CDP_PORT) || 9333;
    const targets = await list(port);
    const page = targets.find((t) => t.type === 'page' && /index\.html/.test(t.url || ''));
    if (!page) { console.log('找不到页面'); process.exit(1); }

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const send = (method, params) => {
        const mid = ++id;
        ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
        return new Promise((r) => pending.set(mid, r));
    };

    ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    };

    ws.onopen = async () => {
        await send('Runtime.evaluate', { expression: setup, returnByValue: true, awaitPromise: true });
        await new Promise((r) => setTimeout(r, 900));
        const r = await send('Page.captureScreenshot', { format: 'png' });
        const b64 = r.result && r.result.data;
        if (!b64) { console.log('截图失败', JSON.stringify(r).slice(0, 200)); process.exit(1); }
        fs.writeFileSync(out, Buffer.from(b64, 'base64'));
        console.log('OK ' + out);
        ws.close();
        process.exit(0);
    };

    ws.onerror = (e) => { console.log('WS_ERROR', e.message); process.exit(1); };
})();
