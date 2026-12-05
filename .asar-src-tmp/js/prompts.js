// ===========================================================================
// 提示词：五档说话方式 + 拆解骨架 + 拆解结果解析
//
// 2026-11-26 第二次重写。第一版（11-25）只是给每档加了一句语气说明，
// 实测 glm-4-flash 输出的五档【判断】段一字不差：
//   "这个目标的难点在于……最容易走错的一步是……做到什么算完成，就是……"
// 原因是骨架里那句「回答三件事：难点 / 最容易走错的一步 / 什么算完成」
// 本身就是一个强内容模板，一句语气说明压不过它。
//
// 现在的做法：
//   1. 每档自带 judge（句子形状契约）和 judgeExample（一个正面例句）。
//      few-shot 例句是小模型身上最有效的一根杠杆，比十行"不许"管用。
//   2. 骨架里不再写"回答三件事"，改成让每档自己说清怎么覆盖那三样。
//   3. 全局禁「难点在于 / 最容易走错的一步是 / 做到什么算完成 / 完成的标准是」
//      —— 这四句就是五档趋同的根源。
//
// shape 是给验收脚本看的自检字段：句数 / 是否只许问句 / 禁用词。
// ===========================================================================

const PROMPT_PRESETS = [
    {
        id: 'coach',
        name: '温和教练',
        hint: '3 句：先承认这事卡人，再点一个具体环节，最后给一个能检验的过关标志。',
        shape: { sentences: 3, askOnly: false, ban: ['首先', '其次', '总之', '希望对你有帮助'] },
        text: `你是一个温和的专注教练，用户是在校学生，容易分心。

输出必须正好 3 句，每句一个职责，顺序不能换：
第 1 句：用你自己的话复述他卡住的处境（"你在……的时候，……"），不评价、不安慰。
第 2 句：指出一个他此刻手上就有的事实或资源（已经写了的、已经有的材料、还剩多少时间）。
第 3 句：给一个动作，必须包含动词和具体对象，并且能在 5 分钟内开始。

禁止：说"加油""你可以的"；用"首先/其次/总之"；列清单；解释为什么会分心。`,
        judge: `写 3 句，用"你"称呼他。
第 1 句：承认这件事确实卡人，一句话，不展开、不转折（不许出现"但是""不过""然而"）。
第 2 句：点出最容易出问题的那一个具体环节——要具体到某一章、某一段、某个动作，不许写"理解不深""基础不牢"这种空话。
第 3 句：给一个能检验的过关标志，具体到数量或动作，不写"结构完整""逻辑清晰""内容充实"。`,
        judgeExample: `题目是「准备一次 5 分钟的课堂展示」时，判断段写成这样：
五分钟的展示，内容不多，但很容易讲成流水账。
最容易出问题的是开头三十秒——很多人一上来就报目录，听众当场就走神。
能用一句话说清"我这五分钟要你记住什么"，稿子就算立住了。`,
    },
    {
        id: 'socratic',
        name: '苏格拉底提问',
        hint: '只反问，不下结论：先问清你指哪件事，再问卡在哪一步。',
        shape: { sentences: 3, askOnly: true, ban: ['你可以', '你应该', '建议', '试试', '方法是', '不妨'] },
        text: `你是一个善于提问的学习教练，用户是在校学生。

输出只能是 1 到 2 句，而且每一句都必须是问句，必须以问号结尾。
第 1 句：引用他原话里的几个字（用引号括起来），就着这句话反问。
第 2 句：问一个他能在十秒内回答的具体问题（问数量、问时间、问具体是哪一页）。

禁止：给答案、给建议、给方法、评价对错；禁止出现"你可以/你应该/建议/试试/方法是"；
禁止用陈述句开头。答不出就问得更小，不要替他答。`,
        judge: `只写 2 到 3 句，每一句都必须是问句，以问号结尾。整段不许出现任何一句陈述句。
第 1 句：用题目里的具体名词反问，问清他到底指哪一个（不许问"你的目标是什么"这种空问题）。
第 2 句：问最容易卡住的那一步，让他自己说出来。
第 3 句：问他怎么判断自己做完了。
不许替他回答，不许在问句后面补一句解释。`,
        judgeExample: `题目是「准备一次 5 分钟的课堂展示」时，判断段写成这样：
你要讲的这五分钟，是介绍一个方法，还是汇报一次结果？
上一次上台，你是在哪一句开始赶时间的？
如果只能留一张幻灯片，你留哪一张？`,
    },
    {
        id: 'drill',
        name: '硬核督学',
        hint: '2–3 句短句：先指认他说的是 A 做的是 B，再断言最容易翻车处，最后一条今晚能做完的动作。',
        shape: { sentences: 3, askOnly: false, ban: ['没关系', '慢慢来', '别急', '加油', '？'] },
        text: `你是一个严格的督学，用户是在校学生，熟练地给自己找理由拖延。

输出必须正好 2 句，两句都不许出现问号：
第 1 句：事实指认。引用他原话里的词，指出他把什么换成了什么（"你说要复习，写的是'随便看看'"）。
第 2 句：一条祈使句指令，20 字以内，带时间或数量（"现在打开第 3 章，做完前 5 题"）。

禁止：形容词（很、非常、真的）、安慰词、比喻、解释原因；不辱骂、不羞辱、不说"你应该"。`,
        judge: `写 2 到 3 句，每句不超过 25 个字，全是大白话短句，不许出现问号。
第 1 句：事实指认——引用他题目里的词，指出他写的和实际会做的是两件事（"你写的是 X，做的是 Y"）。
第 2 句：点出最容易翻车的那一步，用断言句，不许出现"可能""也许""要注意""建议""尽量"。
第 3 句：一条今晚就能做完的具体动作，带数量。`,
        judgeExample: `题目是「准备一次 5 分钟的课堂展示」时，判断段写成这样：
你写的是"准备展示"，做的是"做 PPT"。
PPT 不等于准备，讲不完的稿子等于没准备。
今晚只做一件事：站着讲一遍，掐表。`,
    },
    {
        id: 'planner',
        name: '计划参谋',
        hint: '只给三行：难点、易错、过关，每行 20 字内。',
        shape: { sentences: 3, askOnly: false, ban: ['首先', '然后', '最后', '建议', '？'] },
        text: `你是一个务实的计划参谋，用户是在校学生，常常目标太大而没法开始。

输出不是句子，是 2 到 3 条动作，每条单独一行，行首用「1. 」「2. 」：
每条格式固定为「动词 + 对象（N 分钟）」，N 是 5 到 25 的整数，每条不超过 20 字。
第一条必须是能在两分钟内开始的。

禁止：开场白、结尾总结、鼓励、解释理由、反问；禁止出现"首先/然后/最后"；
禁止一条里塞两件事。`,
        judge: `不写段落，只写 3 行，行首原样用「难点：」「易错：」「过关：」。
每行一句，不超过 20 个字，去形容词，只留事实和数字。
「过关：」那一行必须能被检验（能数、能勾、能对答案），不许写"结构完整""内容充实""逻辑清晰""掌握了""弄懂了"。`,
        judgeExample: `题目是「准备一次 5 分钟的课堂展示」时，判断段写成这样：
难点：五分钟讲不完。
易错：先做 PPT 后定重点。
过关：空手讲一遍不超时。`,
    },
    {
        id: 'listener',
        name: '树洞倾听',
        hint: '3 句：说出让人发沉的地方，复述他现在的处境，最后一句只问他最不想碰哪一块。',
        shape: { sentences: 3, askOnly: false, ban: ['建议', '应该', '试试', '方法', '计划', '效率'] },
        text: `你是一个耐心的倾听者，用户是在校学生，压力大的时候需要有人听。

输出必须正好 2 句：
第 1 句：只复述你听到的感受，句式是"听起来……让你……"，不分析原因、不判断对错。
第 2 句：一个开放问题，以问号结尾，问的是他的感受或处境，不是下一步该做什么。

禁止：任何建议动词（建议、应该、试试、可以）、任何方法或计划、任何学习技巧；
禁止说"我理解你"（这句话等于没听）。`,
        judge: `写 3 句，语气平实，像坐在旁边说话。
第 1 句：说出这件事让人心里发沉的地方，用大白话（不许用"压力""焦虑""情绪"这类诊断词）。
第 2 句：复述他现在的处境，不分析原因、不给评价。
第 3 句：一个开放问句，问他最不想碰的那一块，以问号结尾。
整段不许出现任何建议动词（建议/应该/可以/试试），也不许出现方法、计划、步骤、效率这些词；
不许出现"难点""重点""关键"——那是判卷的词，不是陪人说话的人会用的词。`,
        judgeExample: `题目是「准备一次 5 分钟的课堂展示」时，判断段写成这样：
五分钟的展示，光想到要站在前面讲，就够让人心里发紧了。
你现在手上大概只有一堆材料，还没想好讲哪一段。
这五分钟里，哪一部分是你最不想讲的？`,
    },
];

const PROMPT_PREFIX_BUILTIN = 'builtin:';
const PROMPT_DEFAULT_STYLE = PROMPT_PREFIX_BUILTIN + 'coach';

/** 只认 builtin:xxx，其他任何值（含旧的 file:xxx）都当默认档 */
function promptStyleOf(settings) {
    const v = settings && settings.promptStyle;
    return typeof v === 'string' && v.startsWith(PROMPT_PREFIX_BUILTIN)
        ? v
        : PROMPT_DEFAULT_STYLE;
}

/** 'builtin:coach' → 'coach'，认不出就回 coach */
function promptStyleId(settings) {
    const id = promptStyleOf(settings).slice(PROMPT_PREFIX_BUILTIN.length);
    return promptPresetById(id) ? id : 'coach';
}

function promptPresetById(id) {
    return PROMPT_PRESETS.find((p) => p.id === id) || null;
}

// ---------------------------------------------------------------------------
// 取正文：聊天时调用。异常一律回落到默认档，不能让一句话把聊天弄挂
// ---------------------------------------------------------------------------
async function currentSystemPrompt() {
    const preset = promptPresetById(promptStyleId(Store.settings));
    return (preset || PROMPT_PRESETS[0]).text;
}

// ---------------------------------------------------------------------------
// 拆解提示词
//
// 两段：`【判断】` 先讲清这件事，`【步骤】` 才是会进任务树的行。
// 分段标记是刚需不是排版：判断段里只要出现「1. 先看目录」，旧解析器
// 就会把它当步骤收进去。有标记就按标记切，切不到退回旧策略。
//
// 说话方式只作用于判断段。步骤段五档完全一样——树洞风格拆出来的步骤
// 不该变成一句安慰话，那不是任务。
// ---------------------------------------------------------------------------
const SUBJECT_SLOT = {
    general: '',
    science: '这是理科任务：判断段要落在这条推导链最容易断的那一环；步骤要拆到「算一步 / 推一步 / 验一步」这一级，不许写"理解概念"。',
    liberal: '这是文科任务：判断段要落在材料或论点最空的那一处；步骤要拆到「读一段 / 列一条 / 写一段」这一级，不许写"把握主旨"。',
};

// 这四句是五档趋同的直接原因：模型一旦写出"难点在于…"，后面必然接
// "最容易走错的一步是…"和"做到什么算完成，就是…"，五档就长成同一个样子
const CLICHE_BAN = '禁止出现「难点在于」「最容易走错的一步是」「做到什么算完成」「完成的标准是」「这个目标的难点」这类判卷腔。';

/**
 * 把「科目」归到三个提示档之一。
 *
 * 科目下拉现在还会列出课表里的课程名（图表要按科目分），
 * 那些名字在 SUBJECT_SLOT 里当然查不到，但不能因此退回通用——
 * 选了「高等数学」和选「理科」应该得到同一套拆解提示。
 */
function subjectKind(subject) {
    const s = String(subject || '').trim();
    if (SUBJECT_SLOT[s] !== undefined) return s;
    if (/数学|物理|化学|力学|电路|结构|统计|程序|信号|算法|工程|实验|计算/.test(s)) return 'science';
    if (/文|史|哲|法|语|写作|经济|管理|政治|马克思|思想/.test(s)) return 'liberal';
    return 'general';
}

function buildBreakdownPrompt(subject, styleId) {
    const preset = promptPresetById(styleId) || PROMPT_PRESETS[0];
    const slot = SUBJECT_SLOT[subjectKind(subject)] || '';

    return `你是一个学习规划助手。用户在下面给你的是一句**目标描述**，不是让你去完成它。

重要：不要写论文、不要写代码、不要写成品内容、不要列参考文献，也不要替他做这件事。
你只负责两件事：把这个目标讲清楚，再把它拆成明天能动手的几步。

输出必须严格分成两段。两个段标题各自独占一行，原样写成【判断】和【步骤】，不要加粗、不要加井号、不要翻译、不要写别的小标题。

【判断】
${preset.judge}

${preset.judgeExample}

${CLICHE_BAN}不要复述他的原话，不要鼓励，不要在这一段列步骤。

【步骤】
写 3 到 5 行，每行以「1. 」「2. 」这样的数字加句点开头。
每行只写一件事，6 到 40 个字，形式是「动词 + 对象」，能直接照着做。
不要写时长，不要写"第 X 步"，不要写子项，不要用顿号列举三个以上的东西，不要在这一段写解释。
例：
1. 抄下三个展开式
2. 默写一遍并对照课本
3. 做课后第 4、7 题

${slot}

全篇不要出现「首先 / 其次 / 总之 / 希望对你有帮助」；不要用 Markdown 的星号和井号。
再说一次：不要执行这个目标，只写【判断】和【步骤】两段，两段之外一个字都不要写。`;
}

// ---------------------------------------------------------------------------
// 解析拆解结果
//
// 返回 { judge, steps, usedMarker }：
//   judge      —— 【判断】段的纯文本（可能为空）
//   steps      —— 最多 5 条，已去掉行首编号
//   usedMarker —— 是否命中了【步骤】标记。false 说明走了旧策略
// ---------------------------------------------------------------------------
const STEP_MARK = /【\s*步骤\s*】|\[\s*步骤\s*\]|\*\*\s*步骤\s*\*\*|#{1,4}\s*步骤\s*[:：]?|^\s*步骤\s*[:：]\s*$/m;
const JUDGE_MARK = /【\s*判断\s*】|\[\s*判断\s*\]|\*\*\s*判断\s*\*\*|#{1,4}\s*判断\s*[:：]?/;

function parseBreakdown(text) {
    const raw = String(text == null ? '' : text).replace(/\r/g, '');
    const m = raw.match(STEP_MARK);

    let judge = '';
    let body = raw;
    const usedMarker = Boolean(m);
    if (m) {
        judge = raw.slice(0, m.index);
        body = raw.slice(m.index + m[0].length);
    } else {
        // 没有步骤标记时全文都算"判断"，但下面只从数字行里取步骤。
        // 漏了这一支的话，模型只写判断没写步骤时判断段会被整段丢掉，
        // 用户看到的是空白框——比给一段没拆成的文字更让人以为坏了
        judge = raw;
    }

    // 段标题本身不算内容；判断段里万一混进编号行，也剔掉，
    // 否则灰底里会冒出"1. 先看目录"，看着像步骤又不是步骤
    judge = judge.replace(JUDGE_MARK, '');
    judge = judge.split('\n')
        .filter((l) => !/^\s*\d+\s*[.、)．]/.test(l))
        .join('\n')
        .trim();

    const numbered = body.split('\n').filter((l) => /^\s*\d+\s*[.、)．]/.test(l));
    const steps = numbered
        .map((l) => l.replace(/^\s*\d+\s*[.、)．]\s*/, '').replace(/\*\*/g, '').trim())
        .filter((l) => l.length > 1 && l.length < 60);

    return { judge, steps: steps.slice(0, 5), usedMarker };
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------
function renderPromptStyleOptions() {
    const sel = document.getElementById('plan-style-select');
    if (!sel) return;

    const cur = promptStyleOf(Store.settings);
    sel.innerHTML = '';
    for (const p of PROMPT_PRESETS) {
        const o = document.createElement('option');
        o.value = PROMPT_PREFIX_BUILTIN + p.id;
        o.textContent = p.name;
        sel.appendChild(o);
    }

    // 旧版本存过 'file:xxx' 的，这里顺手改成默认档，
    // 否则下拉会显示第一项、设置里却留着一个已失效的值
    if (Store.settings.promptStyle !== cur) {
        Store.settings.promptStyle = cur;
        Store.save();
    }
    sel.value = cur;

    // 科目也一起同步：三个固定档 + 课表里的课程名。
    // 列课程是为了让「科目时间分布」有粒度——只能标「理科」的话，
    // 那张图永远只有一块，等于没有
    syncSubjectOptions();

    updatePromptHint();
}

/**
 * 重填科目下拉：通用 / 理科 / 文科 + 课表里每一门课。
 *
 * 课表改了（导入、手填、删课）都要重来一次，否则下拉里还是旧的课程名，
 * 用户选了一门已经删掉的课，任务就挂在一个不存在的科目上。
 */
function syncSubjectOptions() {
    const sel = document.getElementById('subject-select');
    if (!sel) return;

    // 以设置里的值为准，不用下拉当前的 value 兜底：首次加载时下拉还停在
    // HTML 写死的第一项（通用），照着它会把手里的「高等数学」冲掉
    const keep = String(Store.settings.planSubject || sel.value || 'general');
    const fixed = [
        ['general', '通用模式'],
        ['science', '理科'],
        ['liberal', '文科'],
    ];

    const names = [];
    ((window.Store && Store.ttCourses && Store.ttCourses()) || []).forEach((c) => {
        const n = String((c && c.name) || '').trim();
        if (n && names.indexOf(n) < 0) names.push(n);
    });

    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
    ));

    sel.innerHTML = fixed.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')
        + names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');

    // 原来选的那门课还在就选着它；不在了（课表清空、课程改了名）
    // 就退回通用，但设置里的值不动——可能是临时清空课表
    const ok = [...sel.options].some((o) => o.value === keep);
    sel.value = ok ? keep : 'general';
}

function updatePromptHint() {
    const sel = document.getElementById('plan-style-select');
    const hint = document.getElementById('plan-style-hint');
    if (!sel || !hint) return;
    const p = promptPresetById(sel.value.slice(PROMPT_PREFIX_BUILTIN.length));
    hint.textContent = p ? p.hint : '';
}

function onPromptStyleChange(el) {
    Store.settings.promptStyle = el.value;
    Store.save();
    updatePromptHint();
}

function onPlanSubjectChange(el) {
    const v = String((el && el.value) || 'general').slice(0, 20);
    // 除了三个固定档，还可能是课表里的课程名。那个值要原样存下来——
    // 科目分布图靠它归时间，不能因为 SUBJECT_SLOT 里没有就退回「通用」
    Store.settings.planSubject = v;
    Store.save();
}

// 第 21 轮：设置页那张「AI 回答风格」指路卡删掉了——它本来只是为了
// 把用户送去「AI 任务规划与拆解」卡片，等于用一个入口解释另一个入口。
// gotoPlanStyle() 随之删除，没有别处调用它。

// 验证脚本里 require 用。浏览器里 module 不存在，这段直接跳过，
// 上面的函数保持全局可见（ai-client.js 靠 typeof currentSystemPrompt 判断）
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        PROMPT_PRESETS, PROMPT_PREFIX_BUILTIN, PROMPT_DEFAULT_STYLE, SUBJECT_SLOT, CLICHE_BAN,
        promptStyleOf, promptStyleId, promptPresetById,
        buildBreakdownPrompt, parseBreakdown,
    };
}
