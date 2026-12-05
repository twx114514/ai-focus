'use strict';

// ===========================================================================
// 密钥仓库 —— 让同一份安装包服务不同用户，并且同时记住多家厂商的 Key
//
// 三种来源的优先级：用户填的 > 内置的。这样团队里谁想用自己的额度，
// 填一次就覆盖，不用改代码也不用重新打包。
//
// 2026-11 改造：原本只存一个 Key（写死智谱），现在支持多厂商共存。
//   ai-keys.bin     加密的 JSON，形如 {"zhipu":"xxx","deepseek":"sk-xxx"}
//   ai-settings.json 明文，只有"用哪家、哪个模型"，不含任何密钥
//
// 之所以要把"选哪家"单独存：主进程在发请求时才知道该拼哪个 URL，
// 如果放在渲染进程的 localStorage 里，主进程就得每次调用都等前端传参。
// ===========================================================================

const { app, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const providers = require('./providers');

const KEYS_FILE = 'ai-keys.bin';
const LEGACY_KEY_FILE = 'ai-key.bin';   // 旧版单 Key 文件，读到就迁移
const SETTINGS_FILE = 'ai-settings.json';

class KeyStore {
    /**
     * @param {object} opts
     * @param {string} [opts.builtinKey] 开发/演示用的内置 Key，来自 config.local.json（仅对智谱生效）
     * @param {string} [opts.proxyUrl]   后端代理地址，一旦填写就走 proxy 模式
     * @param {string} [opts.model]      config 里的默认模型名
     */
    constructor({ builtinKey = '', proxyUrl = '', model = '' } = {}) {
        this.builtinKey = builtinKey;
        this.proxyUrl = proxyUrl;
        this.configModel = model;

        this._keys = undefined;      // undefined = 还没读过盘
        this._settings = undefined;

        // mode 决定前端显示什么界面：
        //   local → 什么都不显示，打开就能用
        //   byok  → 显示"填入你的 API Key"输入框
        //   proxy → 显示"登录"，用户完全不知道有 Key 这回事
        this.mode = proxyUrl ? 'proxy' : (builtinKey ? 'local' : 'byok');
    }

    // 路径延迟计算：app.getPath 在 app ready 之前调用可能拿不到最终用户目录
    get keysPath() { return path.join(app.getPath('userData'), KEYS_FILE); }
    get legacyPath() { return path.join(app.getPath('userData'), LEGACY_KEY_FILE); }
    get settingsPath() { return path.join(app.getPath('userData'), SETTINGS_FILE); }

    // -----------------------------------------------------------------------
    // 设置：用哪家、哪个模型
    // -----------------------------------------------------------------------
    getSettings() {
        if (this._settings) return this._settings;

        const fallback = { providerId: providers.DEFAULT_ID, model: this.configModel || '', baseUrl: '' };
        try {
            if (fs.existsSync(this.settingsPath)) {
                const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
                // 存进去的 provider 可能已经被删掉了（版本升级），回退到默认
                if (!providers.get(raw.providerId)) raw.providerId = providers.DEFAULT_ID;
                this._settings = {
                    providerId: raw.providerId,
                    model: raw.model || '',
                    baseUrl: raw.baseUrl || '',
                };
                return this._settings;
            }
        } catch (e) {
            console.warn('[focus] 读取 ai-settings.json 失败，用默认值：', e.message);
        }
        this._settings = fallback;
        return this._settings;
    }

    /**
     * 切换厂商 / 模型
     * @returns {{ok:boolean, code?:string, message?:string}}
     */
    setProvider(id, model, baseUrl) {
        const preset = providers.get(id);
        if (!preset) return { ok: false, code: 'BAD_PROVIDER', message: '未知的模型厂商：' + id };

        const url = String(baseUrl || '').trim();
        if (preset.id === 'custom' && !/^https?:\/\//i.test(url)) {
            return { ok: false, code: 'BAD_URL', message: '自定义厂商需要填完整地址，以 http:// 或 https:// 开头' };
        }

        const next = {
            providerId: id,
            model: String(model || '').trim() || preset.defaultModel,
            baseUrl: url,
        };

        try {
            fs.writeFileSync(this.settingsPath, JSON.stringify(next, null, 2), 'utf8');
        } catch (e) {
            return { ok: false, code: 'WRITE_FAIL', message: '无法保存设置：' + e.message };
        }
        this._settings = next;

        // 明文 http 会把 Key 直接暴露在网络上。本机服务（Ollama）例外，那本来就不出网
        let warning = '';
        try {
            const u = new URL(url || preset.baseUrl || '');
            const local = /^(localhost|127\.0\.0\.1|::1|0\.0\.0\.0)$/.test(u.hostname);
            if (u.protocol === 'http:' && !local) {
                warning = '这个地址是 http 明文，API Key 会以明文经过网络，同网段的人可以抓包看到。'
                    + '除非是你自己局域网里的服务，否则请换成 https。';
            }
        } catch (e) { /* 地址解析失败留给调用方报 BAD_URL */ }

        return { ok: true, warning };
    }

    // -----------------------------------------------------------------------
    // Key：按厂商分别存
    // -----------------------------------------------------------------------
    _loadKeys() {
        if (this._keys !== undefined) return this._keys;

        this._keys = {};

        // 解出明文。旧版存的是裸 Key 字符串，新版存的是 JSON，所以这里不解析
        const readRaw = (p) => {
            try {
                return safeStorage.decryptString(fs.readFileSync(p));
            } catch (e) {
                // 换过 Windows 账户、或重装系统后解不开，属于正常情况：当作没填过
                console.warn('[focus] 已保存的 Key 无法解密，请重新填写：', e.message);
                return null;
            }
        };

        const readKeys = (p) => {
            const raw = readRaw(p);
            if (!raw) return null;
            try {
                const obj = JSON.parse(raw);
                return obj && typeof obj === 'object' ? obj : null;
            } catch (e) {
                return null;
            }
        };

        if (fs.existsSync(this.keysPath)) {
            this._keys = readKeys(this.keysPath) || {};
            return this._keys;
        }

        // 旧版只有一个 Key，且一定是智谱的。迁移到新结构，旧文件不动
        if (fs.existsSync(this.legacyPath)) {
            const legacy = readRaw(this.legacyPath);
            if (legacy) {
                this._keys = { zhipu: String(legacy).trim() };
                try { this._persistKeys(); } catch (e) { /* 写失败也能在内存里用 */ }
            }
        }
        return this._keys;
    }

    _persistKeys() {
        if (!safeStorage.isEncryptionAvailable()) {
            throw new Error('NO_ENCRYPT: 当前系统不支持安全存储');
        }
        fs.writeFileSync(this.keysPath, safeStorage.encryptString(JSON.stringify(this._keys)));
    }

    getUserKey(id) {
        const keys = this._loadKeys();
        return keys[id || this.getSettings().providerId] || null;
    }

    /**
     * 真正发请求时用的 Key。不需要 Key 的厂商（Ollama）返回空串。
     * 抛出的错误带前缀，前端能据此显示不同提示
     */
    resolveKey(id) {
        if (this.mode === 'proxy') {
            throw new Error('PROXY: 该模式由服务端持有密钥，不应在客户端取 Key');
        }

        const pid = id || this.getSettings().providerId;
        const preset = providers.get(pid);

        if (preset && preset.needsKey === false) return '';   // 本地模型

        const userKey = this.getUserKey(pid);
        if (userKey) return userKey;

        // 内置 Key 只对智谱有效——config.local.json 里那个就是智谱的
        if (this.builtinKey && pid === 'zhipu') return this.builtinKey;

        throw new Error('NO_KEY: ' + (preset ? preset.name : pid) + ' 还没有可用的 API Key');
    }

    /**
     * @returns {{url:string, key:string, model:string, providerId:string, providerName:string}}
     */
    getChatTarget() {
        const s = this.getSettings();
        const preset = providers.get(s.providerId) || providers.get(providers.DEFAULT_ID);
        const baseUrl = s.baseUrl || preset.baseUrl;
        if (!baseUrl) {
            throw new Error('BAD_URL: 还没有填接口地址');
        }
        return {
            url: providers.chatUrl(baseUrl),
            key: this.resolveKey(preset.id),
            model: s.model || preset.defaultModel || this.configModel,
            providerId: preset.id,
            providerName: preset.name,
        };
    }

    saveUserKey(raw, id) {
        const pid = id || this.getSettings().providerId;
        const preset = providers.get(pid);
        const key = String(raw || '').trim();

        if (!key) throw new Error('EMPTY: Key 不能为空');

        // 只有智谱有固定格式。别家的 Key 前缀五花八门，硬校验只会误杀
        if (preset && preset.keyPattern) {
            if (!new RegExp(preset.keyPattern).test(key)) {
                throw new Error('FORMAT: ' + (preset.keyHint || 'Key 格式不对'));
            }
        } else if (key.length < 8) {
            throw new Error('FORMAT: Key 太短了，请检查是否复制完整');
        }

        if (!safeStorage.isEncryptionAvailable()) {
            // 宁可不存，也不明文落盘。Windows 上基本不会走到这里，
            // 走到这里说明运行环境异常，直接告诉用户原因
            throw new Error('NO_ENCRYPT: 当前系统不支持安全存储，Key 只能本次会话临时使用');
        }

        this._loadKeys();
        this._keys[pid] = key;
        this._persistKeys();
        return true;
    }

    clearUserKey(id) {
        const pid = id || this.getSettings().providerId;
        this._loadKeys();
        if (this._keys[pid]) {
            delete this._keys[pid];
            try { this._persistKeys(); } catch (e) { console.warn('[focus] 清除 Key 失败：', e.message); }
        }
        return true;
    }

    // -----------------------------------------------------------------------
    // 给界面看的状态。注意：永远不返回 Key 本身，只返回"有没有"
    // -----------------------------------------------------------------------
    status() {
        const s = this.getSettings();
        const preset = providers.get(s.providerId) || providers.get(providers.DEFAULT_ID);
        const userKey = this.getUserKey(preset.id);
        const noKeyNeeded = preset.needsKey === false;

        return {
            mode: this.mode,
            providerId: preset.id,
            providerName: preset.name,
            baseUrl: s.baseUrl || preset.baseUrl,
            model: s.model || preset.defaultModel,
            hasKey: noKeyNeeded || Boolean(userKey || (this.builtinKey && preset.id === 'zhipu')),
            source: noKeyNeeded ? 'local-model'
                : userKey ? 'user'
                    : (this.builtinKey && preset.id === 'zhipu') ? 'builtin' : 'none',
            canEncrypt: safeStorage.isEncryptionAvailable(),
        };
    }
}

module.exports = { KeyStore };
