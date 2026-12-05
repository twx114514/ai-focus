'use strict';

// ===========================================================================
// 读本地文件 → 纯文本 / 图片 dataURL
//
// 「长文速读」原来只收粘贴的文字。这个模块负责把磁盘上的文件变成能喂给
// 模型的东西，分三类：
//   text  —— .txt .md .csv .json .srt 等，读出来直接是文本
//   docx  —— 解压 zip 取 word/document.xml，正则剥标签（不引第三方包）
//   pdf   —— 用 vendor/pdfjs 抽文字层（需要 pdf.js，5.x 只出 ESM，动态 import）
//   image —— 缩放后转 jpeg dataURL，交给视觉模型
//
// 三条克制：
//   1. 只读。任何情况下不写、不改、不移动用户文件
//   2. 大小上限写死。一个 200MB 的 PDF 拖进来，宁可说「太大」也不让进程卡死
//   3. 老 .doc / .ppt / .xls（二进制格式）不猜，直接说读不了
// ===========================================================================

const fs = require('fs');
const path = require('path');
const url = require('url');
const zlib = require('zlib');

const LIMIT = {
    text: 4 * 1024 * 1024,
    docx: 20 * 1024 * 1024,
    pdf: 40 * 1024 * 1024,
    image: 12 * 1024 * 1024,
};

const TEXT_EXT = ['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.srt', '.log', '.html', '.htm', '.xml', '.yml', '.yaml', '.tex', '.c', '.cpp', '.py', '.js', '.java'];
const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'];

// 图片送进模型前统一压到这个宽度。800 够看清正文小字，也让 token 降一个量级；
// 再大对 glm-4v 这类模型没有额外收益（它自己也会缩放）
const IMAGE_MAX_W = 1100;

// 提示里的 MB 数从 LIMIT 算，不写死。原来图片那条写着「8 MB」而上限是 12，
// 改常量的人不会记得回来改文案
const mb = (n) => Math.round(n / 1048576);

function extOf(p) {
    return path.extname(String(p || '')).toLowerCase();
}

// ---------------------------------------------------------------------------
// zip（docx 只是带目录的 zip）
//
// 不用第三方包的原因：读 docx 只需要「解压一个已知文件」，node 自带 zlib
// 就能做。为此引一个 20MB 的库，进包和审计都不划算。
// ---------------------------------------------------------------------------
function findEOCD(buf) {
    const least = Math.max(0, buf.length - 66000);
    for (let i = buf.length - 22; i >= least; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) return i;
    }
    return -1;
}

function zipEntries(buf) {
    const eocd = findEOCD(buf);
    if (eocd < 0) throw new Error('不是有效的 docx（找不到 zip 目录）');

    const count = buf.readUInt16LE(eocd + 10);
    let off = buf.readUInt32LE(eocd + 16);
    const map = new Map();

    for (let i = 0; i < count; i++) {
        if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
        const method = buf.readUInt16LE(off + 10);
        const compSize = buf.readUInt32LE(off + 20);
        const nameLen = buf.readUInt16LE(off + 28);
        const extraLen = buf.readUInt16LE(off + 30);
        const cmtLen = buf.readUInt16LE(off + 32);
        const localOff = buf.readUInt32LE(off + 42);
        // zip 规范里分隔符是正斜杠，Word / WPS / LibreOffice 都守规矩。
        // 但 PowerShell 的 Compress-Archive、以及一些老的打包工具会写反斜杠，
        // 那种包 Word 能打开、我们按 'word/document.xml' 找就找不到。
        // 这一行是拿真实样本换来的，不是防御性编程的洁癖
        const raw = buf.toString('utf8', off + 46, off + 46 + nameLen);
        const name = raw.replace(/\\/g, '/');
        map.set(name, { method, compSize, localOff });
        off += 46 + nameLen + extraLen + cmtLen;
    }
    return map;
}

function unzip(buf, entry) {
    const lo = entry.localOff;
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== 0x04034b50) {
        throw new Error('docx 内部结构损坏');
    }
    const nameLen = buf.readUInt16LE(lo + 26);
    const extraLen = buf.readUInt16LE(lo + 28);
    const start = lo + 30 + nameLen + extraLen;
    const raw = buf.subarray(start, start + entry.compSize);
    if (entry.method === 0) return raw;
    if (entry.method === 8) return zlib.inflateRawSync(raw);
    throw new Error('docx 用了不支持的压缩方式（' + entry.method + '）');
}

function unescapeXml(s) {
    return s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
        .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/&amp;/g, '&');
}

function docxText(buf) {
    const entries = zipEntries(buf);
    const target = entries.get('word/document.xml');
    if (!target) throw new Error('这个 docx 里没有正文（可能是旧 .doc 改了后缀）');

    const xml = unzip(buf, target).toString('utf8');
    // 先处理结构性标签，再一次性剥掉所有标签：
    // 顺序反了会先把 <w:p> 剥掉，段落边界就没了
    const text = xml
        .replace(/<w:br\s*\/?>/g, '\n')
        .replace(/<w:tab\s*\/?>/g, '\t')
        // 单元格里最后一段的 </w:p> 紧挨着 </w:tc>。先吃掉这一对，
        // 否则顺序反过来会「先换行、再补 tab」，行尾多一个孤零零的制表符
        .replace(/<\/w:p>\s*(?=<\/w:tc>)/g, '')
        .replace(/<\/w:tc>/g, '\t')
        .replace(/<\/w:tr>/g, '\n')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, '');

    return unescapeXml(text)
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// ---------------------------------------------------------------------------
// 纯文本：中文 txt 有一大半是 GBK，直接按 utf8 读会得到一堆问号
// ---------------------------------------------------------------------------
function decodeText(buf) {
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
        return buf.toString('utf8', 3);
    }
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(buf.subarray(2));
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(buf.subarray(2));
    }
    try {
        // fatal 让非法字节直接抛错，而不是静默替换成 \uFFFD
        return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch (e) {
        try {
            return new TextDecoder('gbk').decode(buf);
        } catch (e2) {
            return buf.toString('utf8');
        }
    }
}

// ---------------------------------------------------------------------------
// PDF：pdf.js 5.x 只有 ESM，只能动态 import
// ---------------------------------------------------------------------------

// pdf.js 是给浏览器写的，默认 DOMMatrix / Path2D / ImageData 这三个全局存在。
// 在 Electron 主进程里它们都是 undefined —— pdf.js 自己会在 node 环境下试着从
// `@napi-rs/canvas` 补，没装这个包就只打一句 warn 然后继续跑。
//
// 抽文字一般走不到这些对象（文字坐标用的是纯数组 Util.transform），但有几条
// 真实路径会走到：
//   · 文字渲染模式 4~7（带裁剪的标题/水印）→ CanvasGraphics 里 `new DOMMatrix`
//   · JBIG2 图像解码 → `(new DOMMatrix).scaleSelf().translateSelf()`
//   · Pattern / Shading 里的变换
// 2026-11-26 真出过一次：用户拖《如何查询自己的 Z Code》那份 PDF，
// 界面报「PDF 解析失败：DOMMatrix is not defined」。同一份文件在本机复现不出来，
// 说明它跟 PDF 内部结构、worker 起没起来都有关，属于"某些文件某些时候才炸"。
// 与其赌它不炸，不如把这三个全局补上 —— 补的是"别抛异常"，不是"画得对"。
function installPdfGlobals() {
    const g = globalThis;
    if (g.DOMMatrix && g.Path2D && g.ImageData) return;

    // 2D 仿射矩阵，[a b c d e f] 对应
    //   | a c e |
    //   | b d f |
    //   | 0 0 1 |
    class MiniMatrix {
        constructor(init) {
            this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0;
            if (!init) return;
            if (typeof init === 'string') return;            // 'none' / 'matrix(...)' 不解析，当单位阵
            if (Array.isArray(init)) {
                if (init.length >= 6) {
                    const n = init.map((v) => (typeof v === 'number' && isFinite(v) ? v : 0));
                    if (n.length === 16) {
                        // 4×4 按列主序：m11 m12 m21 m22 m41 m42
                        this.a = n[0]; this.b = n[1]; this.c = n[4];
                        this.d = n[5]; this.e = n[12]; this.f = n[13];
                    } else {
                        this.a = n[0]; this.b = n[1]; this.c = n[2];
                        this.d = n[3]; this.e = n[4]; this.f = n[5];
                    }
                }
                return;
            }
            if (typeof init === 'object') {
                for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) {
                    if (typeof init[k] === 'number') this[k] = init[k];
                }
            }
        }

        /** this × m */
        multiplySelf(m) {
            const a = this.a, b = this.b, c = this.c, d = this.d, e = this.e, f = this.f;
            this.a = a * m.a + c * m.b;
            this.b = b * m.a + d * m.b;
            this.c = a * m.c + c * m.d;
            this.d = b * m.c + d * m.d;
            this.e = a * m.e + c * m.f + e;
            this.f = b * m.e + d * m.f + f;
            return this;
        }

        multiply(m) { return new MiniMatrix(this).multiplySelf(m); }

        /** m × this */
        preMultiplySelf(m) {
            const a = this.a, b = this.b, c = this.c, d = this.d, e = this.e, f = this.f;
            this.a = m.a * a + m.c * b;
            this.b = m.b * a + m.d * b;
            this.c = m.a * c + m.c * d;
            this.d = m.b * c + m.d * d;
            this.e = m.a * e + m.c * f + m.e;
            this.f = m.b * e + m.d * f + m.f;
            return this;
        }

        translateSelf(tx = 0, ty = 0) {
            return this.multiplySelf(new MiniMatrix([1, 0, 0, 1, +tx || 0, +ty || 0]));
        }

        translate(tx = 0, ty = 0) { return new MiniMatrix(this).translateSelf(tx, ty); }

        scaleSelf(sx = 1, sy = sx) {
            return this.multiplySelf(new MiniMatrix([+sx || 0, 0, 0, +sy || 0, 0, 0]));
        }

        scale(sx = 1, sy = sx) { return new MiniMatrix(this).scaleSelf(sx, sy); }

        invertSelf() {
            const det = this.a * this.d - this.b * this.c;
            if (!det || !isFinite(det)) {
                // 奇异矩阵求不了逆。给单位阵而不是抛错：调用方拿到一个可用的矩阵，
                // 比整个 PDF 读失败强
                this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0;
                return this;
            }
            const a = this.a, b = this.b, c = this.c, d = this.d, e = this.e, f = this.f;
            this.a = d / det;
            this.b = -b / det;
            this.c = -c / det;
            this.d = a / det;
            this.e = (c * f - d * e) / det;
            this.f = (b * e - a * f) / det;
            return this;
        }

        inverse() { return new MiniMatrix(this).invertSelf(); }

        get isIdentity() {
            return this.a === 1 && this.b === 0 && this.c === 0
                && this.d === 1 && this.e === 0 && this.f === 0;
        }
    }

    // Path2D：只记录"画过什么"没有意义（我们不渲染），方法全都返回 undefined 即可
    class MiniPath2D {
        constructor(_init) { /* 接受字符串或另一个 Path2D，这里不需要内容 */ }
        addPath() {}
        rect() {}
        moveTo() {}
        lineTo() {}
        bezierCurveTo() {}
        quadraticCurveTo() {}
        arc() {}
        arcTo() {}
        ellipse() {}
        closePath() {}
    }

    class MiniImageData {
        constructor(a, b, c) {
            if (a && typeof a === 'object' && a.data) {
                this.data = a.data; this.width = a.width; this.height = a.height;
            } else {
                this.width = a | 0; this.height = b | 0;
                this.data = new Uint8ClampedArray((this.width * this.height) * 4);
            }
            if (typeof c === 'number') this.height = c | 0;
        }
    }

    g.DOMMatrix = g.DOMMatrix || MiniMatrix;
    g.Path2D = g.Path2D || MiniPath2D;
    g.ImageData = g.ImageData || MiniImageData;
}

let pdfjsCache = null;

async function loadPdfjs(vendorDir) {
    if (!pdfjsCache) {
        const entry = path.join(vendorDir, 'pdf.min.mjs');
        if (!fs.existsSync(entry)) {
            throw new Error('缺少 PDF 解析组件（vendor/pdfjs/pdf.min.mjs）');
        }
        // 必须在 import 之前补：pdf.js 顶层就有一句
        //   globalThis.DOMMatrix ||= (... @napi-rs/canvas ...)
        // import 之后再补，那句 warn 已经打过了
        installPdfGlobals();
        pdfjsCache = await import(url.pathToFileURL(entry).href);
        pdfjsCache.GlobalWorkerOptions.workerSrc =
            url.pathToFileURL(path.join(vendorDir, 'pdf.worker.min.mjs')).href;
    }
    return pdfjsCache;
}

function dirUrl(p) {
    return url.pathToFileURL(p).href.replace(/\/?$/, '/');
}

async function pdfText(buf, vendorDir) {
    const pdfjs = await loadPdfjs(vendorDir);
    const doc = await pdfjs.getDocument({
        data: new Uint8Array(buf),
        cMapUrl: dirUrl(path.join(vendorDir, 'cmaps')),
        cMapPacked: true,
        standardFontDataUrl: dirUrl(path.join(vendorDir, 'standard_fonts')),
        useWorkerFetch: false,
        isEvalSupported: false,
    }).promise;

    try {
        let out = '';
        for (let i = 1; i <= doc.numPages; i++) {
            const page = await doc.getPage(i);
            const tc = await page.getTextContent();
            // hasEOL 是 pdf.js 给的行尾标记，用它换行比全部拼成一坨可读得多
            for (const it of tc.items) {
                out += it.str + (it.hasEOL ? '\n' : '');
            }
            out += '\n';
        }
        return { text: out.replace(/\n{3,}/g, '\n\n').trim(), pages: doc.numPages };
    } finally {
        // 不 destroy 的话，连续读几个 PDF 会一直占着内存
        try { await doc.destroy(); } catch (e) { /* 忽略 */ }
    }
}

// ---------------------------------------------------------------------------
// 图片：缩到 1100 宽、转 jpeg 再 base64
// ---------------------------------------------------------------------------
function imageDataUrl(buf, ext) {
    let nativeImage = null;
    try { nativeImage = require('electron').nativeImage; } catch (e) { /* 纯 node 测试环境 */ }

    if (!nativeImage) {
        const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
        return { dataUrl: `data:${mime};base64,${buf.toString('base64')}`, width: 0, height: 0 };
    }

    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) throw new Error('这张图打不开（格式损坏或不是图片）');

    const size = img.getSize();
    const out = size.width > IMAGE_MAX_W
        ? img.resize({ width: IMAGE_MAX_W, quality: 'good' })
        : img;

    const jpeg = out.toJPEG(82);
    return {
        dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
        width: out.getSize().width,
        height: out.getSize().height,
    };
}

// ---------------------------------------------------------------------------
// 统一入口
// ---------------------------------------------------------------------------

/**
 * @param {string} filePath
 * @param {{vendorDir:string}} opts
 * @returns {Promise<{ok:boolean, kind:string, name:string, size:number,
 *                    text?:string, dataUrl?:string, pages?:number,
 *                    width?:number, height?:number, warning?:string, message?:string}>}
 */
async function readFile(filePath, opts = {}) {
    const vendorDir = opts.vendorDir || path.join(__dirname, '..', 'vendor', 'pdfjs');
    const p = String(filePath || '');
    const name = path.basename(p);
    const ext = extOf(p);

    let stat;
    try {
        stat = fs.statSync(p);
    } catch (e) {
        return { ok: false, kind: 'error', name, size: 0, message: '找不到这个文件（可能被移动或删除了）' };
    }
    if (!stat.isFile()) {
        return { ok: false, kind: 'error', name, size: 0, message: '这是个文件夹，选一个文件' };
    }
    const size = stat.size;

    // --- 图片 ---
    if (IMAGE_EXT.includes(ext)) {
        if (size > LIMIT.image) {
            return { ok: false, kind: 'error', name, size, message: `图片太大（${(size / 1048576).toFixed(1)} MB），压缩到 ${mb(LIMIT.image)} MB 以内再试` };
        }
        try {
            const buf = fs.readFileSync(p);
            const img = imageDataUrl(buf, ext);
            return { ok: true, kind: 'image', name, size, ...img };
        } catch (e) {
            return { ok: false, kind: 'error', name, size, message: e.message };
        }
    }

    // --- docx ---
    if (ext === '.docx') {
        if (size > LIMIT.docx) {
            return { ok: false, kind: 'error', name, size, message: `这个 docx 有 ${(size / 1048576).toFixed(1)} MB，超过上限 ${mb(LIMIT.docx)} MB` };
        }
        try {
            const text = docxText(fs.readFileSync(p));
            if (!text) return { ok: false, kind: 'error', name, size, message: '这个 docx 里没有文字（可能是空文档，或内容全在图片里）' };
            return { ok: true, kind: 'docx', name, size, text };
        } catch (e) {
            return { ok: false, kind: 'error', name, size, message: e.message };
        }
    }

    // --- pdf ---
    if (ext === '.pdf') {
        if (size > LIMIT.pdf) {
            return { ok: false, kind: 'error', name, size, message: `这个 PDF 有 ${(size / 1048576).toFixed(1)} MB，超过上限 ${mb(LIMIT.pdf)} MB，先拆一半再读` };
        }
        try {
            const r = await pdfText(fs.readFileSync(p), vendorDir);
            const cn = (r.text.match(/[\u4e00-\u9fa5]/g) || []).length;
            if (!r.text || (cn < 20 && r.text.length < 200)) {
                // 抽不出字 = 扫描件。这时候不该假装成功，也不能悄悄给一段空白
                return {
                    ok: false, kind: 'error', name, size,
                    message: '这份 PDF 没有文字层（扫描件或纯图片），读不出文字。把关键页截图，用图片方式读。',
                };
            }
            return { ok: true, kind: 'pdf', name, size, text: r.text, pages: r.pages };
        } catch (e) {
            return { ok: false, kind: 'error', name, size, message: 'PDF 解析失败：' + e.message };
        }
    }

    // --- 纯文本 ---
    // 只认白名单扩展名。不放开「没有扩展名」是有意的：
    // .ssh/id_rsa 这类私钥恰好没有扩展名，而正常要读的材料几乎都有
    if (TEXT_EXT.includes(ext)) {
        if (size > LIMIT.text) {
            return { ok: false, kind: 'error', name, size, message: `这个文件有 ${(size / 1048576).toFixed(1)} MB，一次读不完` };
        }
        try {
            const text = decodeText(fs.readFileSync(p));
            return { ok: true, kind: 'text', name, size, text };
        } catch (e) {
            return { ok: false, kind: 'error', name, size, message: e.message };
        }
    }

    // --- 明确读不了的 ---
    const old = { '.doc': 'Word 97-2003', '.ppt': 'PowerPoint 97-2003', '.xls': 'Excel 97-2003' }[ext];
    if (old) {
        return {
            ok: false, kind: 'error', name, size,
            message: `这是旧版 ${old} 格式（二进制），读不了。用 Office/WPS 另存为 .docx 再试。`,
        };
    }
    return {
        ok: false, kind: 'error', name, size,
        message: `暂不支持 ${ext || '这种'} 格式。能读的是 PDF、docx、图片，以及 txt/md/csv 这类纯文本。`,
    };
}

module.exports = {
    readFile,
    // 下面几个导出只为验收脚本能单独测，界面别直接用
    docxText, zipEntries, unzip, decodeText, unescapeXml,
    IMAGE_MAX_W, LIMIT, TEXT_EXT, IMAGE_EXT, installPdfGlobals,
};
