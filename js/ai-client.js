// ===========================================================================
// AI 调用封装 —— 页面里所有"要问模型"的地方，都从这里走
//
// 为什么单独一个文件：你的 js/main.js 里现在有 6 个"假 AI"函数，
// 它们用 setTimeout 假装思考，返回写死的文字。要变成真调用，只需要
// 把它们的函数体换成 askAI(...)，不用到处写重复的错误处理。
// ===========================================================================

// ---------------------------------------------------------------------------
// 提示词：告诉模型"你是谁、怎么回答"
// 写短一点。免费模型也吃 token，句子越啰嗦，等的时间越长。
// ---------------------------------------------------------------------------
const PROMPT_BREAKDOWN = `你是一个学习规划助手。把用户给的目标拆成 3 个具体小步骤，每步约 25 分钟。
要求：中文；每步一行，以数字开头；不写开场白和总结；全文字数不超过 80 字。`;

const PROMPT_ESTIMATE = `你是一个学习时间估算助手。根据用户给的任务，估算需要几个 25 分钟的专注时段。
要求：中文；一句话回答，格式是"预计需要 X 个专注时段，约 Y 分钟"；不解释理由。`;

const PROMPT_CHAT = `你是一个温和的专注教练，用户是在校学生，容易分心。
要求：中文；每次回答不超过 3 句话；先接住他的情绪，再给一个可以立刻做的小动作；不说教、不列清单。`;

// ---------------------------------------------------------------------------
// 基础封装
// ---------------------------------------------------------------------------

/**
 * 问模型一句话，返回纯文本
 * @param {string} systemPrompt 角色设定
 * @param {string} userText     用户输入
 * @returns {Promise<string>}
 */
async function askAI(systemPrompt, userText) {
    // window.ai 由 preload.js 注入。为 undefined 说明 preload 没加载
    // （常见于直接用浏览器双击打开 index.html，而不是 npm start）
    if (!window.ai) {
        throw new Error('NO_BRIDGE: 没有检测到 Electron 桥接，请用 npm start 启动');
    }

    return await window.ai.chat([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userText },
    ]);
}

/** 转义 HTML，防止模型输出里的尖括号把页面结构搞乱 */
function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}

/** 把模型的纯文本变成可以塞进 innerHTML 的格式 */
function formatAIReply(text) {
    return escapeHTML(text).replace(/\n/g, '<br>');
}

/**
 * 把错误翻译成人话。
 * 主进程抛出来的错误带前缀（AUTH / RATE_LIMIT / NO_KEY …），
 * 这里翻译一次，所有功能共用，不用每个函数各写一遍。
 */
function formatAIError(e) {
    const msg = String((e && e.message) || e);

    if (msg.includes('NO_BRIDGE')) return '请用 npm start 启动，不要直接双击 html。';
    if (msg.includes('NO_KEY')) return msg.replace(/^NO_KEY:\s*/, '') + '。点右下角 ✦ 按钮填一个。';
    if (msg.includes('AUTH')) return msg.replace(/^AUTH:\s*/, 'Key 无效或过期：');
    if (msg.includes('RATE_LIMIT')) return '请求太频繁或额度用完了，等 10 秒再试。';
    // 图片发给了只看文字的模型。智谱回的是「messages.content.type 参数非法」，
    // 直接把它甩给用户等于没说，这里翻译成「换哪个模型」的具体动作
    if (/content\.type|"code"\s*:\s*"1210"|does not support image|image.*not supported|invalid.*image_url/i.test(msg)) {
        return '当前这个模型只能读文字、看不了图片。到设置里换一个能看图的：智谱 glm-4v-flash（免费）'
            + '或 glm-4.6v（更准），通义 qwen-vl-max，本地 ollama 的 llava 也可以。换完再点一次。';
    }
    if (msg.includes('MODEL')) return msg.replace(/^MODEL:\s*/, '');
    if (msg.includes('SERVER')) return msg.replace(/^SERVER:\s*/, '服务端出错：');
    if (msg.includes('NETWORK')) return msg.replace(/^NETWORK:\s*/, '');
    if (msg.includes('BAD_URL')) return '还没填接口地址。点右下角 ✦ 按钮填一个。';
    if (msg.includes('BAD_INPUT')) return '输入为空，请先写点什么。';
    if (/Failed to fetch|ENOTFOUND|ECONNREFUSED|net::|ERR_/.test(msg)) {
        return '网络连不上。检查网络，或稍后再试。';
    }
    return '调用失败：' + msg;
}

// ---------------------------------------------------------------------------
// 三个可以立刻替换假函数的高层封装
// ---------------------------------------------------------------------------

async function aiBreakdownTask(task, subject, styleId) {
    // 走 prompts.js 的骨架，别让这条封装留在旧格式上：
    // 留着的话，谁以后调它，风格和【判断】/【步骤】两段就静默失效
    if (typeof buildBreakdownPrompt === 'function') {
        return await askAI(buildBreakdownPrompt(subject || 'general', styleId || 'coach'), task);
    }
    return await askAI(PROMPT_BREAKDOWN, task);
}

async function aiEstimateTask(task) {
    return await askAI(PROMPT_ESTIMATE, task);
}

async function aiCoachReply(userText) {
    // 风格由 js/prompts.js 解析：内置五档之一，或用户导入的 .txt/.md 全文。
    // 读取失败一律回落到 PROMPT_CHAT —— 一个空文件、一个被删掉的文件，
    // 都不该让整个聊天报错。
    let systemPrompt = PROMPT_CHAT;
    if (typeof currentSystemPrompt === 'function') {
        try {
            systemPrompt = await currentSystemPrompt();
        } catch (e) {
            console.warn('[ai] 读取回答风格失败，改用默认风格：' + e.message);
        }
    }
    return await askAI(systemPrompt, userText);
}
