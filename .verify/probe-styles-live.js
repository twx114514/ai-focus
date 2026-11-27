// 实测：五档真的跑一遍模型，把【判断】段和【步骤】段摊开看
// 用的是应用自己的 KeyStore（读 %APPDATA%/ai-focus 里的密钥），不打印 Key
//
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/probe-styles-live.js
//
// 只读取、只发请求，不写任何应用数据。
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const P = require(path.join(ROOT, 'js/prompts.js'));

const REAL = path.join(process.env.APPDATA || '', 'ai-focus');
app.setPath('userData', REAL);

const TASK = process.argv.find((a) => a.startsWith('--task='))?.slice(7)
    || '写一篇关于材料学的论文，3000字左右';
const SUBJECT = process.argv.find((a) => a.startsWith('--subject='))?.slice(10) || 'general';
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7) || '';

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

    let target;
    try {
        target = store.getChatTarget();
    } catch (e) {
        console.log('拿不到可用 Key：' + e.message);
        app.exit(1);
        return;
    }
    console.log(`目标：${target.providerName} / ${target.model}（Key ${target.key ? '有' : '无'}）`);
    console.log(`输入：${TASK}\n科目：${SUBJECT}\n`);

    const ask = async (messages) => {
        const res = await fetch(target.url, {
            method: 'POST',
            headers: target.key
                ? { 'Content-Type': 'application/json', Authorization: `Bearer ${target.key}` }
                : { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: target.model, messages }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 160));
        const data = await res.json();
        return data?.choices?.[0]?.message?.content ?? '';
    };

    const out = [];
    for (const preset of P.PROMPT_PRESETS) {
        if (ONLY && preset.id !== ONLY) continue;
        const prompt = P.buildBreakdownPrompt(SUBJECT, preset.id);
        const t0 = Date.now();
        let raw = '';
        try {
            raw = await ask([
                { role: 'system', content: prompt },
                { role: 'user', content: `把下面这个目标拆开：「${TASK}」` },
            ]);
        } catch (e) {
            out.push(`\n===== ${preset.name}（${preset.id}）=====\n请求失败：${e.message}`);
            continue;
        }
        const parsed = P.parseBreakdown(raw);
        const ms = Date.now() - t0;
        out.push([
            `\n===== ${preset.name}（${preset.id}） ${ms}ms${parsed.usedMarker ? '' : '  [未命中【步骤】标记]'} =====`,
            '--- 判断段 ---',
            parsed.judge || '(空)',
            '--- 步骤段 ---',
            parsed.steps.map((s, i) => `${i + 1}. ${s}（${s.length} 字）`).join('\n') || '(空)',
            '--- 原始输出 ---',
            raw.trim(),
        ].join('\n'));
        console.log(out[out.length - 1]);
        await new Promise((r) => setTimeout(r, 1200));
    }

    fs.writeFileSync(path.join(__dirname, 'style-live.log'), out.join('\n'));
    console.log('\n已写入 .verify/style-live.log');
    app.exit(0);
});
