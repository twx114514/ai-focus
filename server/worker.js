// ===========================================================================
// 中间层（Cloudflare Worker）—— 学校 Key 唯一安全的存放地点
//
// 作用：应用把"用户问了什么"发给这个地址，这个地址加上 Key 转给智谱，
//       再把结果原样送回应用。
//
// 结果：任何拿到安装包的人，把 exe 拆开、开 F12、抓网络包，
//       能看到的只有一个网址。学校 Key 从来没离开过这台服务器。
//
// 部署方法见 docs/ Key 保护说明（5 步，约 20 分钟）
// ===========================================================================

const ALLOWED_MODEL = 'glm-4-flash'; // 写死，不让调用方指定，防止被拿去跑贵的模型
const MAX_MESSAGES = 20;             // 单次最多 20 轮，防止被当免费写作工具刷

export default {
    async fetch(request, env) {
        // 浏览器预检直接放行（主进程调用其实不需要，留着方便网页端调试）
        if (request.method === 'OPTIONS') {
            return new Response(null, { headers: cors() });
        }
        if (request.method !== 'POST') {
            return json({ error: '只接受 POST' }, 405);
        }

        if (!env.ZHIPU_API_KEY) {
            return json({ error: '服务端没有配置 ZHIPU_API_KEY' }, 500);
        }

        let body;
        try {
            body = await request.json();
        } catch {
            return json({ error: '请求体不是合法 JSON' }, 400);
        }

        const messages = body?.messages;
        if (!Array.isArray(messages) || messages.length === 0) {
            return json({ error: 'messages 不能为空' }, 400);
        }
        if (messages.length > MAX_MESSAGES) {
            return json({ error: '对话轮次过多' }, 400);
        }

        const upstream = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${env.ZHIPU_API_KEY}`, // ← Key 只在这一行出现，且只在服务器上
            },
            body: JSON.stringify({ model: ALLOWED_MODEL, messages }),
        });

        // 原样转发上游响应，不加工。这样客户端能拿到 401/429 等真实状态码，
        // 出问题时你能一眼看出是"Key 过期"还是"额度用完"
        return new Response(upstream.body, {
            status: upstream.status,
            headers: { ...cors(), 'Content-Type': 'application/json' },
        });
    },
};

function cors() {
    return {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
    };
}

function json(obj, status) {
    return new Response(JSON.stringify(obj), {
        status,
        headers: { ...cors(), 'Content-Type': 'application/json' },
    });
}
