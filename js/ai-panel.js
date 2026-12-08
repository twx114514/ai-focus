// ===========================================================================
// AI 设置面板 —— 选厂商、选模型、填 Key
//
//   local 模式（内置 Key）→ 默认用团队共享的服务，但允许自己换一家
//   byok  模式（无内置）  → 右下角出现"连接 AI"，点开填自己的 Key
//   proxy 模式（后端代理）→ 只显示"服务不可用"，不暴露概念细节
//
// 用法：在 index.html 的 </body> 前加一行
//   <script src="js/ai-panel.js"></script>
//
// 整个文件不碰你的业务逻辑，只负责这一件事。
// ===========================================================================

(function () {
    'use strict';

    // preload 没加载时（比如直接双击 index.html 而不是 npm start）
    // window.ai 是 undefined，这里静默退出，不报错吓人
    if (!window.ai) {
        console.warn('[ai-panel] 未检测到 preload 桥接，AI 面板不启用');
        return;
    }

    // 翻译。这个文件是独立模块，不共享 main.js 的作用域，自己带一个。
    // 查不到就回落原文——和 i18n.js 的约定一致，漏翻显示中文而不是键名
    const T = (str, vars) => (window.I18N ? window.I18N.t(str, vars) : str);

    const state = { mode: 'byok', hasKey: false, source: 'none', providers: [] };
    let fab, panel;
    let elProvider, elModel, elModelList, elUrlWrap, elUrl, elKeyWrap, elKey, elDesc, msgBox;

    // -----------------------------------------------------------------------
    // 样式：一次性注入，避免污染你的 css
    // -----------------------------------------------------------------------
    function injectStyle() {
        const css = `
        #ai-fab{position:fixed;right:22px;bottom:22px;z-index:9998;width:48px;height:48px;
            border-radius:50%;border:1px solid rgba(var(--accent-rgb),.35);cursor:pointer;font-size:17px;
            background:linear-gradient(160deg,var(--accent),var(--accent-deep));color:#fff;
            box-shadow:0 10px 26px -10px rgba(var(--accent-rgb),.85);
            transition:transform .18s ease,box-shadow .18s ease;}
        #ai-fab:hover{transform:translateY(-2px) scale(1.04);}
        #ai-fab.is-warn{background:linear-gradient(160deg,var(--accent-2),#3f58a0);}
        #ai-panel{position:fixed;right:22px;bottom:82px;z-index:9999;width:340px;
            max-height:calc(100vh - 120px);overflow-y:auto;
            background:var(--card);color:var(--ink-1);border:1px solid var(--line);border-radius:14px;
            padding:20px;box-shadow:var(--shadow-pop);display:none;
            font:13px/1.7 var(--font-ui);}
        #ai-panel.show{display:block;}
        #ai-panel h4{margin:0 0 6px;font-family:var(--font-display);font-size:17px;font-weight:600;letter-spacing:.04em;}
        #ai-panel p{margin:0 0 12px;font-size:12px;line-height:1.7;color:var(--ink-3);}
        #ai-panel .lbl{display:block;margin:12px 0 5px;font-size:11.5px;color:var(--ink-3);}
        #ai-panel input,#ai-panel select{width:100%;box-sizing:border-box;padding:6px 11px;height:33px;
            font-size:12.5px;border:1px solid var(--line);border-radius:7px;background:var(--card-2);
            outline:none;font-family:var(--font-ui);color:var(--ink-1);}
        #ai-panel input:focus,#ai-panel select:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(var(--accent-rgb),.16);}
        #ai-panel select{appearance:none;padding-right:30px;
            background-image:url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23857b6c' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
            background-position:right 11px center;background-repeat:no-repeat;}
        #ai-panel .row{display:flex;gap:8px;margin-top:16px;}
        #ai-panel button{flex:1;min-height:32px;padding:6px 0;font-size:12.5px;border-radius:7px;cursor:pointer;
            border:1px solid var(--line);background:var(--card-2);color:var(--ink-2);font-family:var(--font-ui);}
        #ai-panel button:hover{border-color:rgba(var(--accent-rgb),.5);color:var(--accent);background:var(--accent-tint);}
        #ai-panel button.primary{background:linear-gradient(180deg,var(--accent),var(--accent-deep));color:#fff;border-color:transparent;}
        #ai-panel button:disabled{opacity:.45;cursor:default;}
        #ai-panel .msg{margin-top:10px;font-size:12px;min-height:18px;}
        #ai-panel .msg.err{color:var(--accent);}
        #ai-panel .msg.ok{color:var(--ok);}
        #ai-panel .hint{font-size:11px;color:var(--ink-3);margin-top:4px;line-height:1.6;}
        `;
        const el = document.createElement('style');
        el.textContent = css;
        document.head.appendChild(el);
    }

    // -----------------------------------------------------------------------
    // 结构
    // -----------------------------------------------------------------------
    function build() {
        fab = document.createElement('button');
        fab.id = 'ai-fab';
        fab.type = 'button';
        fab.textContent = '✦';
        fab.title = T('连接 AI（填 API Key）');
        fab.addEventListener('click', () => panel.classList.toggle('show'));
        document.body.appendChild(fab);

        panel = document.createElement('div');
        panel.id = 'ai-panel';
        panel.innerHTML = `
            <h4>${T('连接 AI')}</h4>
            <p id="ai-panel-desc"></p>

            <label class="lbl" for="ai-provider">${T('模型厂商')}</label>
            <select id="ai-provider"></select>

            <label class="lbl" for="ai-model">${T('模型')}</label>
            <input id="ai-model" list="ai-model-list" autocomplete="off" spellcheck="false">
            <datalist id="ai-model-list"></datalist>
            <div class="hint" id="ai-model-hint"></div>

            <div id="ai-url-wrap" style="display:none;">
                <label class="lbl" for="ai-baseurl">${T('接口地址')}</label>
                <input id="ai-baseurl" placeholder="${T('https://你的服务/v1')}" autocomplete="off" spellcheck="false">
            </div>

            <div id="ai-key-wrap">
                <label class="lbl" for="ai-key-input">API Key</label>
                <input id="ai-key-input" type="password" placeholder="${T('粘贴你的 API Key')}" autocomplete="off" spellcheck="false">
                <div class="hint" id="ai-key-hint"></div>
            </div>

            <div class="row">
                <button type="button" id="ai-btn-save" class="primary">${T('保存')}</button>
                <button type="button" id="ai-btn-clear">${T('清除 Key')}</button>
            </div>
            <div class="msg" id="ai-panel-msg"></div>
        `;
        document.body.appendChild(panel);

        elDesc = panel.querySelector('#ai-panel-desc');
        elProvider = panel.querySelector('#ai-provider');
        elModel = panel.querySelector('#ai-model');
        elModelList = panel.querySelector('#ai-model-list');
        elUrlWrap = panel.querySelector('#ai-url-wrap');
        elUrl = panel.querySelector('#ai-baseurl');
        elKeyWrap = panel.querySelector('#ai-key-wrap');
        elKey = panel.querySelector('#ai-key-input');
        msgBox = panel.querySelector('#ai-panel-msg');

        panel.querySelector('#ai-btn-save').addEventListener('click', onSave);
        panel.querySelector('#ai-btn-clear').addEventListener('click', onClear);
        elProvider.addEventListener('change', () => applyProvider(elProvider.value));
        elKey.addEventListener('keypress', (e) => { if (e.key === 'Enter') onSave(); });
    }

    // -----------------------------------------------------------------------
    // 行为
    // -----------------------------------------------------------------------
    function setMsg(text, type) {
        msgBox.textContent = text || '';
        msgBox.className = 'msg' + (type ? ' ' + type : '');
    }

    function currentPreset() {
        return state.providers.find((p) => p.id === elProvider.value) || state.providers[0];
    }

    /** 切换厂商时，把模型列表、地址框、Key 框一起换掉 */
    function applyProvider(id, opts) {
        const preset = state.providers.find((p) => p.id === id);
        if (!preset) return;

        // 模型下拉候选
        elModelList.innerHTML = preset.models.map((m) => `<option value="${m}"></option>`).join('');

        // 只有"自定义"才显示地址框
        const needUrl = preset.id === 'custom';
        elUrlWrap.style.display = needUrl ? '' : 'none';
        elUrl.placeholder = needUrl ? T('https://你的服务/v1') : preset.baseUrl;

        // 本地模型不需要 Key，整块藏起来，少一个让人困惑的输入框
        elKeyWrap.style.display = preset.needsKey ? '' : 'none';
        elKey.placeholder = preset.needsKey ? T('粘贴 API Key') : '';

        const keyHint = panel.querySelector('#ai-key-hint');
        // keyHint 是主进程 providers.js 里的原文（中文），翻译在前端做
        if (keyHint) keyHint.textContent = preset.keyHint ? T(preset.keyHint) : '';

        const modelHint = panel.querySelector('#ai-model-hint');
        if (modelHint) {
            modelHint.textContent = preset.id === 'custom'
                ? T('填你的服务支持的模型名')
                : (preset.models.length ? T('可以直接输入，不限于上面这些') : '');
        }

        if (!opts || !opts.keepModel) {
            elModel.value = preset.defaultModel || '';
        }
        elModel.placeholder = preset.defaultModel || T('填这个服务支持的模型名');
        if (!opts || !opts.keepUrl) {
            elUrl.value = '';
        }
    }

    async function onSave() {
        const pid = elProvider.value;
        const preset = state.providers.find((p) => p.id === pid);
        if (!preset) { setMsg(T('厂商列表没加载出来，重开一次试试。'), 'err'); return; }

        const btn = panel.querySelector('#ai-btn-save');
        btn.disabled = true;
        setMsg(T('保存中…'));

        try {
            // 先落设置（厂商 + 模型 + 地址），再存 Key。
            // 顺序不能反：Key 是存到"当前厂商"名下的
            const r1 = await window.ai.setProvider(pid, elModel.value.trim(), elUrl.value.trim());
            if (!r1.ok) {
                const map = {
                    BAD_URL: T('接口地址要以 http:// 或 https:// 开头'),
                    BAD_PROVIDER: T('这个厂商不存在'),
                };
                setMsg(map[r1.code] || T('保存失败：{msg}', { msg: r1.message }), 'err');
                return;
            }

            const key = elKey.value.trim();
            if (preset.needsKey && key) {
                const r2 = await window.ai.saveKey(key, pid);
                if (!r2.ok) {
                    const map = {
                        FORMAT: r2.message || T('Key 格式不对'),
                        NO_ENCRYPT: T('当前系统不支持安全存储，Key 无法保存。请检查系统权限。'),
                        EMPTY: T('Key 不能为空。'),
                    };
                    setMsg(map[r2.code] || T('保存失败：{msg}', { msg: r2.message }), 'err');
                    return;
                }
                elKey.value = '';  // 存完立刻从输入框抹掉，避免被截图
            }

            setMsg((preset.needsKey
                ? (key ? T('已保存。这台电脑上的其他账户无法解密它。') : T('已切换，沿用之前存的 Key。'))
                : T('已切换到本地模型，不需要 Key。'))
                + (r1.warning ? ' ' + T('注意：{msg}', { msg: r1.warning }) : ''), 'ok');
            await refresh();
        } finally {
            btn.disabled = false;
        }
    }

    async function onClear() {
        await window.ai.clearKey(elProvider.value);
        elKey.value = '';
        setMsg(T('已清除这一家的 Key。'), 'ok');
        await refresh();
    }

    async function refresh() {
        const st = await window.ai.status();
        state.mode = st.mode;
        state.hasKey = st.hasKey;
        state.source = st.source;

        // proxy 模式：用户什么都不用配，界面上一根线都不该多出来
        if (state.mode === 'proxy') {
            fab.style.display = 'none';
            panel.classList.remove('show');
            return;
        }

        fab.style.display = '';

        // 厂商列表只取一次
        if (!state.providers.length) {
            try {
                state.providers = await window.ai.providers();
            } catch (e) {
                console.warn('[ai-panel] 厂商列表加载失败：', e.message);
                state.providers = [];
            }

            // 拿不到列表也不能让下拉框空着——空的可选框比没有更让人困惑，
            // 而且后面的 elProvider.value 会变成空串，保存直接失效
            if (!state.providers.length) {
                state.providers = [{
                    id: 'zhipu', name: '智谱 GLM',
                    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
                    models: ['glm-4-flash'], defaultModel: 'glm-4-flash',
                    needsKey: true, keyHint: '',
                }];
                setMsg(T('厂商列表没加载出来，先按智谱 GLM 兜底。重启应用可恢复。'), 'err');
            }

            elProvider.innerHTML = state.providers
                .map((p) => `<option value="${p.id}">${T(p.name)}${p.needsKey ? '' : T('（无需 Key）')}</option>`)
                .join('');
        }

        elProvider.value = st.providerId;
        applyProvider(st.providerId, { keepModel: true, keepUrl: true });
        elModel.value = st.model || '';
        if (st.providerId === 'custom') elUrl.value = st.baseUrl || '';

        // 状态灯：有可用 Key 就绿，没有就红
        if (state.hasKey) {
            fab.classList.remove('is-warn');
        } else {
            fab.classList.add('is-warn');
        }

        if (state.mode === 'local') {
            elDesc.textContent = T('当前使用内置的 AI 服务。也可以换成你自己的账号，填一次就覆盖。');
            return;
        }

        const preset = currentPreset();
        if (state.hasKey) {
            elDesc.textContent = T('已连接 {provider} · {model}。', { provider: T(st.providerName), model: st.model });
            elKey.placeholder = T('粘贴新的 Key 可覆盖旧的');
        } else if (preset && preset.needsKey === false) {
            elDesc.textContent = T('使用本地模型 {model}，不联网、不需要 Key。', { model: st.model });
        } else {
            elDesc.textContent = T('AI 功能需要一个 API Key。{go}不填也能用计时和统计。', {
                go: preset ? T('去 {name} 申请，', { name: preset.name }) : '',
            });
            elKey.placeholder = T('粘贴你的 API Key');
        }
    }

    // 等 DOM 就绪再挂载，避免 body 还不存在
    function start() {
        injectStyle();
        build();
        refresh().catch((e) => console.warn('[ai-panel] 初始化失败：', e));
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
