// 探针：这台机器上配的智谱 Key，能不能调视觉模型
// 只发一次最小请求，不写任何应用数据
//
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/probe-vision.js
//
const { app, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
app.setPath('userData', path.join(process.env.APPDATA || '', 'ai-focus'));

const CANDIDATES = ['glm-4v-flash', 'glm-4v-plus', 'glm-4v', 'glm-4.6v', 'glm-4.5v', 'glm-4v-plus-0111'];

app.whenReady().then(async () => {
    const { KeyStore } = require(path.join(ROOT, 'lib/keystore.js'));
    const CONFIG = (() => {
        try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.local.json'), 'utf8')); }
        catch { return {}; }
    })();
    const store = new KeyStore({
        builtinKey: CONFIG.zhipuApiKey || '',
        proxyUrl: CONFIG.proxyUrl || '',
        model: CONFIG.model || 'glm-4-flash',
    });
    const target = store.getChatTarget();
    console.log(`Key 来源：${target.providerName}，有 Key：${Boolean(target.key)}\n`);

    // 缩到 800px 再转 jpeg，省 token
    const img = nativeImage.createFromPath(path.join(ROOT, '.verify/shots/plan-card-light.png'));
    const small = img.resize({ width: 800, quality: 'good' });
    const b64 = small.toJPEG(72).toString('base64');
    console.log(`图：${small.getSize().width}x${small.getSize().height}，base64 ${Math.round(b64.length / 1024)} KB\n`);

    const base = target.url.replace(/\/chat\/completions$/, '');
    for (const model of CANDIDATES) {
        const body = {
            model,
            messages: [{
                role: 'user',
                content: [
                    { type: 'text', text: '这张图上最大的标题是什么？只回答标题文字。' },
                    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
                ],
            }],
        };
        try {
            const res = await fetch(`${base}/chat/completions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${target.key}` },
                body: JSON.stringify(body),
            });
            const text = await res.text();
            if (!res.ok) {
                console.log(`${model.padEnd(18)} HTTP ${res.status}  ${text.slice(0, 100)}`);
                continue;
            }
            const data = JSON.parse(text);
            const say = data?.choices?.[0]?.message?.content ?? '(空)';
            console.log(`${model.padEnd(18)} OK  → ${String(say).replace(/\s+/g, ' ').slice(0, 80)}`);
        } catch (e) {
            console.log(`${model.padEnd(18)} 抛错  ${e.message.slice(0, 80)}`);
        }
    }

    // 顺便看看纯文本模型收到图片是什么反应（决定了要不要提前拦）
    const r2 = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${target.key}` },
        body: JSON.stringify({
            model: target.model,
            messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64.slice(0, 200)}` } }] }],
        }),
    });
    console.log(`\n当前模型 ${target.model} 收到图片数组 → HTTP ${r2.status}: ${(await r2.text()).slice(0, 120)}`);

    app.exit(0);
});
