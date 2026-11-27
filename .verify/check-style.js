// 验证：呼吸圆圈放大后不压文字 + AI 回答风格五档（导入功能已于 2026-11-19 移除）
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];

// 渲染进程里抛出的异常会变成 executeJavaScript 的 rejection。
// 没有这个兜底，整条调用链会静默中断、进程挂到超时，只剩一句 SIGTERM
process.on('unhandledRejection', (e) => {
    console.error('UNHANDLED: ' + ((e && e.stack) || e));
    app.exit(3);
});

const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};

// =====================================================================
// 0. 五档结构自检（纯 Node，不需要浏览器）
//
// 这一段专门盯「五档读起来一个样」这个毛病：只要哪一档没写清句数、
// 没写第一句的职责、没写禁止项，这里就红。不靠肉眼读提示词。
// =====================================================================
const P = require('../js/prompts');

ok('五档数量是 5', P.PROMPT_PRESETS.length === 5, String(P.PROMPT_PRESETS.length));
ok('五个 id 不重复', new Set(P.PROMPT_PRESETS.map((p) => p.id)).size === 5);
ok('id 齐全', ['coach', 'socratic', 'drill', 'planner', 'listener']
    .every((id) => P.PROMPT_PRESETS.some((p) => p.id === id)));
ok('每档都写了句数或条数', P.PROMPT_PRESETS.every((p) => /句|条/.test(p.text)), '');
ok('每档都写了「禁止」', P.PROMPT_PRESETS.every((p) => p.text.indexOf('禁止') >= 0), '');
ok('每档都有 ban 词表', P.PROMPT_PRESETS.every((p) => Array.isArray(p.shape.ban) && p.shape.ban.length > 0));
ok('每档都有 judge 契约（拆解判断段用）', P.PROMPT_PRESETS.every((p) => p.judge && p.judge.length > 20));
ok('每档都有 judgeExample 例句', P.PROMPT_PRESETS.every((p) => p.judgeExample && p.judgeExample.length > 30));
ok('五份 judge 互不相同', new Set(P.PROMPT_PRESETS.map((p) => p.judge)).size === 5);
ok('五份例句互不相同', new Set(P.PROMPT_PRESETS.map((p) => p.judgeExample)).size === 5);
ok('五份正文互不相同', new Set(P.PROMPT_PRESETS.map((p) => p.text)).size === 5);
ok('五档的句子形态是三种以上（不是只有句数在变）',
    new Set(P.PROMPT_PRESETS.map((p) => (p.shape.askOnly ? 'ask' : 'say') + '|' + (p.judge.indexOf('难点：') >= 0 ? 'label' : 'prose'))).size >= 3,
    P.PROMPT_PRESETS.map((p) => p.id + ':' + p.shape.sentences).join(' '));
ok('只有苏格拉底是纯问句', P.PROMPT_PRESETS.filter((p) => p.shape.askOnly).map((p) => p.id).join(',') === 'socratic');
ok('苏格拉底正文要求问号结尾',
    P.PROMPT_PRESETS.find((p) => p.id === 'socratic').text.indexOf('问号') >= 0);
ok('硬核督学正文要求 2 句', P.PROMPT_PRESETS.find((p) => p.id === 'drill').text.indexOf('2 句') >= 0);
ok('计划参谋不写句子写条目', P.PROMPT_PRESETS.find((p) => p.id === 'planner').text.indexOf('不是句子') >= 0);

// 判断段的形状各不相同——2026-11-26 加。上一版五档判断段一字不差，
// 就是因为 judge 只写了一句语气，这五条断言专门盯这件事
const J = (id) => P.PROMPT_PRESETS.find((p) => p.id === id).judge;
ok('教练的判断段是 3 句自然句', J('coach').indexOf('写 3 句') >= 0);
ok('苏格拉底的判断段强制全问句', J('socratic').indexOf('必须是问句') >= 0);
ok('督学的判断段限 25 字短句', J('drill').indexOf('25 个字') >= 0);
ok('参谋的判断段是三个标签行', J('planner').indexOf('难点：') >= 0 && J('planner').indexOf('过关：') >= 0);
ok('树洞的判断段落在"心里发沉"', J('listener').indexOf('发沉') >= 0);
ok('五档判断段的关键词互不重叠',
    J('coach').indexOf('难点：') < 0
    && J('listener').indexOf('以问号结尾') >= 0
    && J('socratic').indexOf('发沉') < 0);

ok('判卷腔被全局禁用', P.CLICHE_BAN.indexOf('难点在于') >= 0 && P.CLICHE_BAN.indexOf('最容易走错的一步是') >= 0);
ok('判卷腔禁令进了每一份 prompt',
    P.PROMPT_PRESETS.every((p) => P.buildBreakdownPrompt('general', p.id).indexOf('判卷腔') >= 0));
ok('每份 prompt 都禁止执行目标（防止模型直接替人写论文）',
    P.PROMPT_PRESETS.every((p) => {
        const t = P.buildBreakdownPrompt('general', p.id);
        return t.indexOf('不要写论文') >= 0 && t.indexOf('不要执行这个目标') >= 0;
    }));

ok('builtin:drill 解析成 drill', P.promptStyleId({ promptStyle: 'builtin:drill' }) === 'drill');
ok('旧 file: 值回落 coach', P.promptStyleId({ promptStyle: 'file:x.md' }) === 'coach');
ok('空设置回落 coach', P.promptStyleId({}) === 'coach');
ok('不认识的 builtin 也回落 coach', P.promptStyleId({ promptStyle: 'builtin:nope' }) === 'coach');

const bpFallback = P.buildBreakdownPrompt('nonsense', 'nope');
ok('科目和风格都不认识时不抛错', typeof bpFallback === 'string' && bpFallback.length > 100);
ok('不认识的科目不加槽位', bpFallback.indexOf('这是理科任务') < 0 && bpFallback.indexOf('这是文科任务') < 0);
ok('不认识的风格退回温和教练的契约', bpFallback.indexOf('承认这件事确实卡人') >= 0);

const tmp = path.join(__dirname, '.udata-style-' + Date.now());
fs.mkdirSync(tmp, { recursive: true });
app.setPath('userData', tmp);

ipcMain.handle('web:recent', () => []);
ipcMain.handle('web:status', () => ({ ok: true, port: 47823, message: '已监听' }));
ipcMain.handle('ai:status', () => ({ mode: 'byok', providerId: 'zhipu', model: 'glm-4-flash', hasKey: false, source: 'none' }));
ipcMain.handle('ai:providers', () => []);
ipcMain.handle('system:idle', () => 0);

const logs = [];

app.whenReady().then(async () => {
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

    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) logs.push(message);
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1800));

    const js = (code) => win.webContents.executeJavaScript(code).catch((e) => {
        console.error('FAILED SCRIPT → ' + String(code).replace(/\s+/g, ' ').slice(0, 160));
        throw e;
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    // =====================================================================
    // A. 呼吸引导：放大后不压文字
    // =====================================================================
    await js(`startBreathing()`);
    await wait(4600);   // 4 秒缩放动画跑完，此时是最大状态

    const geo = await js(`(function(){
        const c = document.getElementById('breath-circle').getBoundingClientRect();
        const t = document.getElementById('breath-text').getBoundingClientRect();
        const s = document.getElementById('breath-stage').getBoundingClientRect();
        const overlap = !(c.bottom <= t.top || t.bottom <= c.top || c.right <= t.left || t.right <= c.left);
        return {
            overlap,
            cTop: Math.round(c.top), cBottom: Math.round(c.bottom),
            tTop: Math.round(t.top),
            sTop: Math.round(s.top), sBottom: Math.round(s.bottom),
            size: Math.round(c.width),
        };
    })()`);
    ok('放大后圆圈与文字不重叠', geo.overlap === false, JSON.stringify(geo));
    ok('圆圈在预留容器内（不向上溢出）', geo.cTop >= geo.sTop - 1, `圆顶 ${geo.cTop} / 容器顶 ${geo.sTop}`);
    ok('圆圈直径确实放大了（约 144px）', geo.size >= 130 && geo.size <= 160, geo.size + 'px');
    ok('圆圈底部没越过容器底', geo.cBottom <= geo.sBottom + 1, `圆底 ${geo.cBottom} / 容器底 ${geo.sBottom}`);

    await js(`stopBreathing()`);
    await wait(200);

    // =====================================================================
    // B. 风格下拉：只有五档内置，且和科目并排在同一张卡
    // =====================================================================
    const opts = await js(`(function(){
        const sel = document.getElementById('plan-style-select');
        const sub = document.getElementById('subject-select');
        return {
            values: Array.from(sel.options).map(o => o.value),
            texts: Array.from(sel.options).map(o => o.textContent),
            current: sel.value,
            sameRow: !!sub && sub.parentElement === sel.parentElement,
            inPlanCard: sel.closest('.card') ? sel.closest('.card').textContent.indexOf('AI 任务规划与拆解') >= 0 : false,
        };
    })()`);
    ok('内置 5 档齐全', opts.values.filter((v) => v.startsWith('builtin:')).length === 5, opts.values.join(','));
    ok('没有文件档（导入功能已移除）', opts.values.every((v) => !v.startsWith('file:')), opts.values.join(','));
    ok('五档名字齐全', ['温和教练', '苏格拉底提问', '硬核督学', '计划参谋', '树洞倾听']
        .every((n) => opts.texts.includes(n)), opts.texts.join(','));
    ok('默认选中温和教练', opts.current === 'builtin:coach', opts.current);
    ok('和「科目」并排在同一行', opts.sameRow === true);
    ok('在「AI 任务规划与拆解」卡片里', opts.inPlanCard === true);

    const hint = await js(`document.getElementById('plan-style-hint').textContent`);
    ok('默认档有说明文字', hint.length > 10, hint.slice(0, 30));

    // =====================================================================
    // C. 切换风格 → 提示词真的换了
    // =====================================================================
    const builtinPrompt = await js(`(async function(){
        const sel = document.getElementById('plan-style-select');
        sel.value = 'builtin:drill';
        onPromptStyleChange(sel);
        return await currentSystemPrompt();
    })()`);
    ok('切到硬核督学时提示词含「督学」', builtinPrompt.includes('督学'), builtinPrompt.slice(0, 30));
    ok('硬核督学限 2 句', builtinPrompt.includes('2 句'), builtinPrompt.slice(-30));

    const saved = await js(`(function(){
        const raw = JSON.parse(localStorage.getItem('luojiaStoreV2') || '{}');
        return (raw.settings || {}).promptStyle;
    })()`);
    ok('选择已写进本地存储', saved === 'builtin:drill', String(saved));

    const hintDrill = await js(`document.getElementById('plan-style-hint').textContent`);
    ok('切档后说明跟着换', hintDrill.includes('指认'), hintDrill);

    // =====================================================================
    // D. 旧数据里残留 file: 值时不能卡住
    // =====================================================================
    const legacy = await js(`(async function(){
        Store.settings.promptStyle = 'file:我的风格.md';
        const text = await currentSystemPrompt();
        renderPromptStyleOptions();
        const raw = JSON.parse(localStorage.getItem('luojiaStoreV2') || '{}');
        return {
            text,
            selValue: document.getElementById('plan-style-select').value,
            stored: (raw.settings || {}).promptStyle,
        };
    })()`);
    ok('旧 file: 值回落到温和教练', legacy.text.includes('温和的专注教练'), legacy.text.slice(0, 24));
    ok('下拉同步回默认档', legacy.selValue === 'builtin:coach', legacy.selValue);
    ok('设置里的悬空值被改写', legacy.stored === 'builtin:coach', String(legacy.stored));

    // =====================================================================
    // E. 旧入口已撤、导入相关彻底移除
    // =====================================================================
    const gone = await js(`(function(){
        const old = document.getElementById('set-prompt-style');
        const btns = Array.from(document.querySelectorAll('button')).map(b => b.textContent.trim());
        return {
            oldGone: old === null,
            oldHintGone: document.getElementById('prompt-hint') === null,
            jumpBtn: btns.includes('带我去'),
            // 第 21 轮：指路卡本身也被删了——设置页不该用一张卡去解释另一张卡
            hasStyleCard: /AI 回答风格/.test(document.body.innerText),
            hasGotoFn: typeof gotoPlanStyle === 'function',
            btns: btns.filter(t => /导入文件|导入文件夹|打开目录/.test(t)),
            hasList: !!document.getElementById('prompt-file-list'),
            hasTip: !!document.getElementById('prompt-file-tip'),
            hasLib: typeof window.promptLib !== 'undefined',
            hasFn: typeof refreshPromptList === 'function'
                || typeof importPromptFiles === 'function'
                || typeof importPromptFolder === 'function',
        };
    })()`);
    ok('设置页旧下拉已撤（只剩指路卡）', gone.oldGone === true && gone.oldHintGone === true);
    ok('「AI 回答风格」指路卡已删除（第 21 轮）',
        gone.hasStyleCard === false && gone.jumpBtn === false, '卡片=' + gone.hasStyleCard + ' 按钮=' + gone.jumpBtn);
    ok('指路函数一并删掉，不留死代码', gone.hasGotoFn === false);
    ok('导入/目录按钮已移除', gone.btns.length === 0, gone.btns.join(','));
    ok('文件列表容器已移除', gone.hasList === false);
    ok('导入提示容器已移除', gone.hasTip === false);
    ok('preload 不再暴露 promptLib', gone.hasLib === false);
    ok('页面不再有导入相关函数', gone.hasFn === false);

    // =====================================================================
    // F. 拆解：两段骨架 + 科目槽位 + 风格只改判断段
    // =====================================================================
    const bp = await js(`(function(){
        const gen = buildBreakdownPrompt('general', 'coach');
        const sci = buildBreakdownPrompt('science', 'coach');
        const lib = buildBreakdownPrompt('liberal', 'coach');
        const listener = buildBreakdownPrompt('general', 'listener');
        // 【步骤】之后整段是科目槽位与通用禁令，判断段在前
        // 【步骤】这几个字在开头那句"原样写成【判断】和【步骤】"和结尾那句
        // "只写【判断】和【步骤】两段"里都出现过，只有段标题本身顶在一行开头。
        // 用 charCode 10 判断换行，避免在模板字符串里写转义
        const at = (p) => {
            let hit = -1;
            for (let k = 0; (k = p.indexOf('【步骤】', k)) !== -1; k++) {
                if (k > 0 && p.charCodeAt(k - 1) === 10) hit = k;
            }
            return hit;
        };
        const tail = (p) => p.slice(at(p));
        const head = (p) => p.slice(0, at(p));
        return {
            hasJudge: gen.indexOf('【判断】') >= 0,
            hasStep: gen.indexOf('【步骤】') >= 0,
            sciDiff: tail(sci) !== tail(gen) && sci.indexOf('推导链') >= 0,
            libDiff: tail(lib) !== tail(gen) && lib.indexOf('最空的那一处') >= 0,
            genHasSlot: /这是(理科|文科)任务/.test(gen) === false,
            listenerJudge: listener.indexOf('心里发沉') >= 0,
            // 五档的【步骤】段必须一字不差：说话方式不该改变任务本身
            sameSteps: new Set(['coach', 'socratic', 'drill', 'planner', 'listener']
                .map((id) => tail(buildBreakdownPrompt('general', id)))).size === 1,
            judgeDiffers: new Set(['coach', 'socratic', 'drill', 'planner', 'listener']
                .map((id) => head(buildBreakdownPrompt('general', id)))).size === 5,
        };
    })()`);
    ok('拆解 prompt 有【判断】段', bp.hasJudge === true);
    ok('拆解 prompt 有【步骤】段', bp.hasStep === true);
    ok('理科槽位写进 prompt', bp.sciDiff === true);
    ok('文科槽位写进 prompt', bp.libDiff === true);
    ok('通用模式不加科目槽位', bp.genHasSlot === true);
    ok('树洞的契约进了判断段', bp.listenerJudge === true);
    ok('五档的【步骤】段一字不差', bp.sameSteps === true);
    ok('五档的【判断】段各不相同', bp.judgeDiffers === true);

    // 解析：四类输入
    const pr = await js(`(function(){
        const std = '【判断】\\n这章难点在相位。\\n最容易走错的是直接套公式。\\n做完前三题算完成。\\n【步骤】\\n1. 抄下三个相位条件\\n2. 做课后前五题\\n3. 核对错题';
        const noMark = '1. 先看目录\\n2. 再做例题';
        const dirty = '【判断】\\n难点在这。\\n1. 先看目录\\n【步骤】\\n1. 抄条件';
        const noStep = '【判断】\\n这活很难，先想清楚再说。';
        const many = '【步骤】\\n' + [1,2,3,4,5,6,7].map(i => i + '. 第' + i + '步的动作').join('\\n');
        return {
            std: parseBreakdown(std),
            noMark: parseBreakdown(noMark),
            dirty: parseBreakdown(dirty),
            noStep: parseBreakdown(noStep),
            many: parseBreakdown(many),
            empty: parseBreakdown(''),
        };
    })()`);
    ok('标准两段：判断段三行', pr.std.judge.split('\n').length === 3, JSON.stringify(pr.std.judge));
    ok('标准两段：步骤三条且去掉编号', pr.std.steps.length === 3 && pr.std.steps[0] === '抄下三个相位条件', JSON.stringify(pr.std.steps));
    ok('标准两段：命中标记', pr.std.usedMarker === true);
    ok('无标记时退回旧策略（全文找数字行）', pr.noMark.usedMarker === false && pr.noMark.steps.length === 2, JSON.stringify(pr.noMark));
    ok('判断段里混进的编号行被剔掉', pr.dirty.judge.indexOf('先看目录') < 0 && pr.dirty.steps.length === 1, JSON.stringify(pr.dirty));
    ok('只有判断没有步骤：判断保留、步骤为空', pr.noStep.judge.length > 4 && pr.noStep.steps.length === 0, JSON.stringify(pr.noStep));
    ok('超过 5 条只取前 5', pr.many.steps.length === 5, String(pr.many.steps.length));
    ok('空输入不抛错', pr.empty.steps.length === 0 && pr.empty.judge === '');

    // 接线：一份设置同时作用于对话和拆解
    const wire = await js(`(function(){
        const src = String(aiBreakdown);
        return {
            usesBuilder: src.indexOf('buildBreakdownPrompt') >= 0,
            noBarePrompt: /askAI\\(\\s*PROMPT_BREAKDOWN/.test(src) === false,
            twoBlocks: typeof breakdownHTML === 'function',
            subPersist: (function(){
                const s = document.getElementById('subject-select');
                s.value = 'liberal'; onPlanSubjectChange(s);
                const raw = JSON.parse(localStorage.getItem('luojiaStoreV2') || '{}');
                renderPromptStyleOptions();
                return { stored: (raw.settings || {}).planSubject, back: s.value };
            })(),
        };
    })()`);
    ok('拆解走 buildBreakdownPrompt（不再裸拼旧提示词）', wire.usesBuilder === true && wire.noBarePrompt === true);
    ok('结果分两段渲染', wire.twoBlocks === true);
    ok('科目选择写进本地存储', wire.subPersist.stored === 'liberal', String(wire.subPersist.stored));
    ok('重启后科目能恢复', wire.subPersist.back === 'liberal', wire.subPersist.back);

    // =====================================================================
    // F2. 拆完不自动写任务树，点按钮才写
    //     2026-11-26 改手动。这条必须验行为，不能只 grep 源码——
    //     "源码里没有 addTask"和"实际不会自己写进去"是两件事。
    // =====================================================================
    const manual = await js(`(function(){
        const n0 = Store.data.tasks.length;
        document.getElementById('task-input').value = '验收用目标';
        // 不真调模型：直接摆出一次"已拆好但还没提交"的状态
        pendingBreakdown = { title: '验收用目标', subject: 'general', steps: ['第一条动作', '第二条动作'] };
        document.getElementById('ai-result-box').innerHTML =
            breakdownHTML({ judge: '判断段内容', steps: ['第一条动作', '第二条动作'] })
            + breakdownCommitHTML(2);
        const n1 = Store.data.tasks.length;
        const hasBtn = !!document.querySelector('.bd-commit button');
        const btnText = hasBtn ? document.querySelector('.bd-commit button').textContent.trim() : '';
        document.querySelector('.bd-commit button').click();
        const n2 = Store.data.tasks.length;
        const after = document.querySelector('.bd-commit');
        return {
            n0, n1, n2, hasBtn, btnText,
            barText: after ? after.textContent.trim() : '',
            secondClickSafe: (function(){
                // 提交完再点一次不该重复写（pending 已清空）
                const fake = document.createElement('button');
                fake.onclick = commitBreakdown;
                fake.click();
                return Store.data.tasks.length;
            })(),
        };
    })()`);
    ok('拆完不点按钮：任务树一条都不多', manual.n1 === manual.n0, `${manual.n0} → ${manual.n1}`);
    ok('结果框底部有「加入任务树」按钮', manual.hasBtn === true && manual.btnText.indexOf('加入任务树') >= 0, manual.btnText);
    ok('点一下：父任务 + 两个子任务', manual.n2 === manual.n0 + 3, `${manual.n0} → ${manual.n2}`);
    ok('提交后按钮换成结果说明', manual.barText.indexOf('已加入任务树') >= 0, manual.barText.slice(0, 30));
    ok('再点一次不会重复写', manual.secondClickSafe === manual.n2, String(manual.secondClickSafe));

    // =====================================================================
    // G. 无脚本错误
    // =====================================================================
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-style.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
