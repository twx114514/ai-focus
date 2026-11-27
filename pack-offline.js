// ===========================================================================
// 离线打包：不联网，直接用 node_modules 里已解压的 Electron 运行时组装
//
// 为什么不用 npm run pack：
//   electron-packager 会去 GitHub 拉 SHASUMS256.txt 校验缓存，
//   这台机器的代理返回 502，直连也不通 —— 它拿不到校验文件就判定缓存不可信，
//   然后转去重新下载 158MB，同样失败。缓存其实是好的。
//
// 这个脚本做的事和 packager 等价：
//   1. 把源码打成一个 app.asar
//   2. 放进已有的 resources/
//   3. 用 resedit 把 exe 的图标换成 build/icon.ico
// ===========================================================================

const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');
const ResEdit = require('resedit');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'dist', 'AI-Focus-win32-x64');
const STAGE = path.join(ROOT, '.stage-app-' + Date.now());
const EXE = path.join(OUT, 'AI-Focus.exe');
const ICO = path.join(ROOT, 'build', 'icon.ico');

// 进包的东西只有这些。白名单而不是黑名单——
// 黑名单漏一条就会把 config.local.json 或 .verify 的 20MB 截图带进去
// build/ 必须带上：窗口图标和页面 favicon 都指向 build/icon.png，
// 少了它，打包版的左上角会退回 Electron 默认图标
const INCLUDES = ['index.html', 'main.js', 'preload.js', 'package.json', 'js', 'css', 'lib', 'vendor', 'build'];

function log(step, msg) { console.log(`[${step}] ${msg}`); }

// 暂存目录用完就清。原来每打一次包就留一个 .stage-app-<时间戳>（1.4MB），
// 打十次就有十份源码副本躺在项目根目录里，容易误当源码看
function cleanStage() {
    try {
        for (const d of fs.readdirSync(ROOT)) {
            if (!/^\.stage-app/.test(d)) continue;
            fs.rmSync(path.join(ROOT, d), { recursive: true, force: true });
        }
    } catch (e) {
        log('清理', '暂存目录删不掉（' + (e.code || e.message) + '），可手动删 .stage-app-*');
    }
}

// --- 0. 前置检查 ---------------------------------------------------------
if (!fs.existsSync(EXE)) {
    console.error('找不到 ' + EXE + '，需要先有一份 Electron 运行时骨架');
    process.exit(1);
}
if (!fs.existsSync(ICO)) {
    console.error('找不到图标 ' + ICO);
    process.exit(1);
}

// --- 1. 暂存源码 ---------------------------------------------------------
cleanStage();   // 顺手清掉上次留下的 .stage-app-*
fs.mkdirSync(STAGE, { recursive: true });
for (const item of INCLUDES) {
    const src = path.join(ROOT, item);
    if (!fs.existsSync(src)) { log('跳过', item + '（不存在）'); continue; }
    fs.cpSync(src, path.join(STAGE, item), {
        recursive: true,
        force: true,
        filter: (s) => !/config\.local\.json$/.test(s) && !/[\\/]node_modules[\\/]/.test(s),
    });
    log('复制', item);
}

// 死代码不带走：engines/ 和 utils/ 里是没被 index.html 引用的旧模块
for (const dead of ['js/engines', 'js/utils']) {
    const p = path.join(STAGE, dead);
    if (fs.existsSync(p)) {
        for (const f of fs.readdirSync(p)) fs.unlinkSync(path.join(p, f));
        fs.rmdirSync(p);
        log('剔除', dead + '（未被引用）');
    }
}

// --- 2. 打 asar ----------------------------------------------------------
const asarPath = path.join(OUT, 'resources', 'app.asar');
// 不先删旧包：这台机器上 dist 里的删除会走安全删除策略被拦（unlinkSync → tryTrash 抛错）。
// asar 写入会就地覆盖，没必要多这一步
asar.createPackageWithOptions(STAGE, asarPath, {})
    .then(() => {
        log('打包', 'app.asar ' + (fs.statSync(asarPath).size / 1024).toFixed(0) + ' KB');
        cleanStage();

        // --- 3. 换图标 ---------------------------------------------------
        // 这一步要独占写 exe。应用开着的时候句柄放不掉（Stop-Process 之后也要
        // 等 5 秒以上），此时 asar 其实已经写好了，不该因为图标失败就判定整次打包失败。
        // 图标文件没变的话，沿用上一次写进去的完全等价。
        let iconOk = true;
        try {
            const exeBuf = fs.readFileSync(EXE);
            const exe = ResEdit.NtExecutable.from(exeBuf, { ignoreCert: true });
            const res = ResEdit.NtExecutableResource.from(exe);
            const icoFile = ResEdit.Data.IconFile.from(fs.readFileSync(ICO));
            ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
                res.entries, 1, 1033, icoFile.icons.map((i) => i.data)
            );
            res.outputResource(exe);
            fs.writeFileSync(EXE, Buffer.from(exe.generate()));
            log('图标', '已写入 ' + icoFile.icons.length + ' 种尺寸');
        } catch (e) {
            iconOk = false;
            log('图标', '跳过（exe 被占用：' + e.code + '）—— asar 已更新，图标沿用上一次写入的');
        }

        // --- 4. 自检 -----------------------------------------------------
        const list = asar.listPackage(asarPath).map((f) => f.replace(/\\/g, '/'));
        const must = ['/main.js', '/index.html', '/lib/keyStore.js', '/js/store.js', '/js/audio.js'];
        const miss = must.filter((m) => !list.includes(m));
        const hasSecret = list.some((f) => /config\.local\.json$/.test(f));
        console.log('');
        console.log('包内文件数：' + list.length);
        console.log('关键文件：' + (miss.length ? '缺失 ' + miss.join(',') : '齐全'));
        console.log('泄露检查：' + (hasSecret ? '【警告】config.local.json 被打进去了' : '未包含 config.local.json'));
        console.log('exe 大小：' + (fs.statSync(EXE).size / 1024 / 1024).toFixed(1) + ' MB');

        // --- 5. 扩展放到产物目录 -----------------------------------------
        // 扩展不能进 asar：浏览器要能直接读一个真实目录来"加载已解压的扩展程序"。
        // 不复制的话，把 dist 整个拷给别人，对方手里只有 exe，没有扩展可装，
        // 网页哨兵那一整块就是空的
        const extSrc = path.join(ROOT, 'extension');
        const extDst = path.join(OUT, 'extension');
        if (fs.existsSync(extSrc)) {
            fs.cpSync(extSrc, extDst, { recursive: true, force: true });
            const files = fs.readdirSync(extDst);
            log('扩展', '已复制到 extension/（' + files.length + ' 个文件：' + files.join(', ') + '）');
        } else {
            console.log('[扩展] 源目录不存在，跳过');
        }

        console.log('');
        console.log(miss.length === 0 && !hasSecret ? '完成' : '有问题，见上面');
    })
    .catch((e) => {
        console.error('打包失败：', e.message);
        cleanStage();
        process.exit(1);
    });
