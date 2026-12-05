// 调试探针：连到正在运行的应用（--remote-debugging-port=9333），
// 在页面里求值一段表达式并把结果打出来。
//
// 用法：node .verify/cdp.js "JSON.stringify(Monitor.lastDecision)"
// 只是诊断工具，不参与打包，也不会被应用引用。
const http = require('http');

function list(port) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/json' }, (res) => {
            let b = '';
            res.on('data', (d) => { b += d; });
            res.on('end', () => {
                try { resolve(JSON.parse(b)); } catch (e) { reject(e); }
            });
        }).on('error', reject);
    });
}

(async () => {
    const port = Number(process.env.CDP_PORT) || 9333;
    const expr = process.argv[2] || '1';
    const targets = await list(port);
    const page = targets.find((t) => t.type === 'page' && /index\.html/.test(t.url || ''));
    if (!page) { console.log('找不到页面目标：', targets.map((t) => t.url)); process.exit(1); }

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();

    function send(method, params) {
        const mid = ++id;
        ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
        return new Promise((r) => pending.set(mid, r));
    }

    ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id && pending.has(m.id)) {
            pending.get(m.id)(m);
            pending.delete(m.id);
        }
    };

    ws.onopen = async () => {
        const r = await send('Runtime.evaluate', {
            expression: expr, returnByValue: true, awaitPromise: true,
        });
        if (r.result && r.result.exceptionDetails) {
            console.log('EXCEPTION:', JSON.stringify(r.result.exceptionDetails));
        } else {
            const v = r.result && r.result.result ? r.result.result.value : undefined;
            console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
        }
        ws.close();
        process.exit(0);
    };

    ws.onerror = (e) => { console.log('WS_ERROR', e.message); process.exit(1); };
})();
