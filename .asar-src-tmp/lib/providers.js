'use strict';

// ===========================================================================
// 大模型提供商表
//
// 设计前提：国内主流厂商都提供了「OpenAI 兼容」接口，请求体、返回结构、
// 鉴权方式完全一致，只有 baseUrl 和 model 名不同。所以不需要为每家写一套
// 适配器，一张表 + 一个拼接函数就够了。
//
// 智谱的 v4 接口本身就是这个格式（/api/paas/v4/chat/completions），
// 所以它和 DeepSeek、Kimi 走同一条代码路径。
//
// 新增厂商只需要在 PRESETS 里加一行，不用改任何请求逻辑。
// ===========================================================================

const PRESETS = [
    {
        id: 'zhipu',
        name: '智谱 GLM',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        // 带 v 的是视觉模型：能读图片/截图/扫描件，「长文速读」丢图片进来就用它们。
        // glm-4v-flash 免费，够读板书和课件截图；glm-4.6v 更准，按量计费
        models: ['glm-4-flash', 'glm-4-flash-250414', 'glm-4.6', 'glm-4-plus', 'glm-4v-flash', 'glm-4.6v'],
        defaultModel: 'glm-4-flash',
        needsKey: true,
        keyUrl: 'https://open.bigmodel.cn',
        // 智谱是唯一有特殊格式的：id.secret
        keyPattern: '^[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}$',
        keyHint: '形如 xxxxxxxx.xxxxxxxx（在 open.bigmodel.cn 创建）',
        free: '免费额度够个人日常用',
    },
    {
        id: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        models: ['deepseek-chat', 'deepseek-reasoner'],
        defaultModel: 'deepseek-chat',
        needsKey: true,
        keyUrl: 'https://platform.deepseek.com',
        keyHint: '形如 sk-xxxxxxxx（在 platform.deepseek.com 创建）',
        free: '按量计费，无免费额度',
    },
    {
        id: 'moonshot',
        name: 'Kimi（月之暗面）',
        baseUrl: 'https://api.moonshot.cn/v1',
        models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-k2-0905-preview', 'moonshot-v1-8k-vision-preview'],
        defaultModel: 'moonshot-v1-8k',
        needsKey: true,
        keyUrl: 'https://platform.moonshot.cn',
        keyHint: '形如 sk-xxxxxxxx',
        free: '新账号有少量赠送额度',
    },
    {
        id: 'dashscope',
        name: '通义千问（阿里）',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        models: ['qwen-flash', 'qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-vl-max'],
        defaultModel: 'qwen-flash',
        needsKey: true,
        keyUrl: 'https://bailian.console.aliyun.com',
        keyHint: '形如 sk-xxxxxxxx',
        free: '新账号每个模型有免费额度',
    },
    {
        id: 'siliconflow',
        name: '硅基流动',
        baseUrl: 'https://api.siliconflow.cn/v1',
        models: ['Qwen/Qwen2.5-7B-Instruct', 'Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-VL-72B-Instruct'],
        defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
        needsKey: true,
        keyUrl: 'https://cloud.siliconflow.cn',
        keyHint: '形如 sk-xxxxxxxx',
        free: '部分小模型免费',
    },
    {
        id: 'ollama',
        name: '本地模型（Ollama）',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: ['qwen2.5:3b', 'qwen2.5:7b', 'llama3.2:3b', 'gemma2:2b', 'llava:7b'],
        defaultModel: 'qwen2.5:3b',
        needsKey: false,
        keyUrl: 'https://ollama.com',
        keyHint: '不需要 Key。先装 Ollama 并运行 ollama pull qwen2.5:3b',
        free: '完全免费、离线、不联网',
    },
    {
        id: 'custom',
        name: '自定义（OpenAI 兼容）',
        baseUrl: '',
        models: [],
        defaultModel: '',
        needsKey: true,
        keyUrl: '',
        keyHint: '填你的服务要求的那串密钥，没有就留空',
        free: '取决于你的服务',
    },
];

const DEFAULT_ID = 'zhipu';

function list() {
    // 只把界面需要的字段吐出去，keyPattern 是内部校验用的
    return PRESETS.map((p) => ({
        id: p.id,
        name: p.name,
        baseUrl: p.baseUrl,
        models: p.models,
        defaultModel: p.defaultModel,
        needsKey: p.needsKey,
        keyUrl: p.keyUrl,
        keyHint: p.keyHint,
        free: p.free,
    }));
}

function get(id) {
    return PRESETS.find((p) => p.id === id) || null;
}

/**
 * 拼出完整的 chat/completions 地址
 * 用户填的 baseUrl 可能带或不带结尾斜杠，统一处理
 */
function chatUrl(baseUrl) {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    // 不少人会直接粘文档里那条完整地址（https://x/v1/chat/completions）。
    // 再拼一次就成了 /chat/completions/chat/completions，服务端回 404，
    // 而用户在界面上只看到"找不到模型"，根本查不到原因
    if (/\/chat\/completions$/i.test(base)) return base;
    return base + '/chat/completions';
}

module.exports = { PRESETS, DEFAULT_ID, list, get, chatUrl };
