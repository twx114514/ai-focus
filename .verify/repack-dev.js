// 改完代码想直接看效果，又不想重新打 112 MB 的安装包时用这个：
// 按 package.json 的 build.files 规则重新生成 app.asar，替换掉
// release-dev/win-unpacked/resources/app.asar，然后双击那个 exe 就是新代码。
//
// 用法：node .verify/repack-dev.js
//   会先把旧的 app.asar 改名成 app.asar.bak-<时间戳>，不覆盖。
//   跑之前把应用关掉——asar 被占用时替换会失败。
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');

const ROOT = path.join(__dirname, '..');
const RES = path.join(ROOT, 'release-dev/win-unpacked/resources');
const OUT = path.join(RES, 'app.asar.new');
const TMP = path.join(ROOT, '.asar-src-tmp');

// 跟 package.json 的 build.files 保持一致。asar 没有 ignore 参数，
// 只能先按白名单拷到临时目录，再整目录打包
const FILES = ['index.html', 'main.js', 'preload.js', 'package.json'];
const DIRS = ['js', 'css', 'lib', 'vendor', 'build'];
const EXCLUDE_DIRS = ['js/engines', 'js/utils'];

function log(s) { console.log('  ' + s); }

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

for (const f of FILES) fs.cpSync(path.join(ROOT, f), path.join(TMP, f), { recursive: true });
for (const d of DIRS) fs.cpSync(path.join(ROOT, d), path.join(TMP, d), { recursive: true });
for (const d of EXCLUDE_DIRS) fs.rmSync(path.join(TMP, d), { recursive: true, force: true });
log('已按白名单拷出源码');

let maps = 0;
(function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.map')) { fs.rmSync(p); maps++; }
    }
})(TMP);
log('去掉 sourcemap ' + maps + ' 个');

asar.createPackage(TMP, OUT).then(() => {
    const list = asar.listPackage(OUT);
    log('新 asar ' + list.length + ' 个文件，' + (fs.statSync(OUT).size / 1024 / 1024).toFixed(1) + ' MB');

    const cur = path.join(RES, 'app.asar');
    if (fs.existsSync(cur)) {
        const bak = cur + '.bak-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        fs.renameSync(cur, bak);
        log('旧 asar 已备份为 ' + path.basename(bak));
    }
    fs.renameSync(OUT, cur);
    fs.rmSync(TMP, { recursive: true, force: true });
    log('替换完成。双击 release-dev/win-unpacked/AI-Focus.exe 即是新代码');
}).catch((e) => {
    fs.rmSync(TMP, { recursive: true, force: true });
    console.error('失败：' + e.message);
    process.exit(1);
});
