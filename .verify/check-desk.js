// ===========================================================================
// 桌面层验收：托盘常驻 + 网页上报门控
//
// 对应 2026-11-25 用户提的四条里的前两条：
//   1. 装了扩展，没开始入定也在记录网址
//   2. 关掉程序应该收进托盘，托盘里能开关和结束入定
//
// 这两件事都发生在主进程，起一个真窗口测不到。所以把判断抽成
// lib/webfilter.js 与 lib/traymenu.js，在这里直接跑，再对主进程做静态核对——
// 抽出来的逻辑错了是隐私问题，不能只靠"看起来对"。
//
// 用法：node .verify/check-desk.js
// ===========================================================================
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const out = [];
let pass = 0;
let fail = 0;
const log = (s) => out.push(s);
const ok = (name, cond, extra) => {
    if (cond) { pass += 1; log(`PASS  ${name}${extra ? '  ' + extra : ''}`); }
    else { fail += 1; log(`FAIL  ${name}${extra ? '  ' + extra : ''}`); }
};

const webfilter = require(path.join(ROOT, 'lib', 'webfilter'));
const traymenu = require(path.join(ROOT, 'lib', 'traymenu'));

// ---------------------------------------------------------------------------
// 一、网页上报门控
// ---------------------------------------------------------------------------
log('---- 一、没开始入定就不收网页 ----');

ok('没在入定：普通停留直接丢',
    webfilter.decide({ focusOn: false, kind: 'visit' }) === 'drop');
ok('没在入定：连续刷也丢',
    webfilter.decide({ focusOn: false, kind: 'binge' }) === 'drop');
ok('没在入定：心跳也丢',
    webfilter.decide({ focusOn: false, kind: 'presence' }) === 'drop');
ok('没在入定：连 kind 都没有的包也丢',
    webfilter.decide({ focusOn: false }) === 'drop');

ok('入定中：普通停留正常入库',
    webfilter.decide({ focusOn: true, kind: 'visit' }) === 'store');
ok('入定中：连续刷正常入库',
    webfilter.decide({ focusOn: true, kind: 'binge' }) === 'store');
ok('入定中：心跳只进内存（不进列表、不落盘）',
    webfilter.decide({ focusOn: true, kind: 'presence' }) === 'presence');
ok('入定中：老版本扩展不传 kind，按停留处理',
    webfilter.decide({ focusOn: true }) === 'store');

// ---------------------------------------------------------------------------
// 二、托盘菜单
// ---------------------------------------------------------------------------
log('---- 二、托盘菜单 ----');

const acts = { show() { }, toggle() { }, end() { }, quit() { } };

ok('未开始：首行写「未开始入定」', traymenu.statusText({}) === '未开始入定');
ok('专注中：首行带任务名和剩余时间',
    traymenu.statusText({ focusing: true, task: '高等数学', left: '12:34' }) === '专注中 · 高等数学 · 剩 12:34');
ok('暂停：首行写「已暂停」',
    traymenu.statusText({ focusing: true, paused: true, task: '高数' }) === '已暂停 · 高数');

let t = traymenu.template({}, acts);
ok('未开始：第二个可点项是「开始入定」',
    t.some((i) => i.label === '开始入定' && typeof i.click === 'function'), JSON.stringify(t.map((i) => i.label)));
ok('未开始：首行是灰的（不能点）', t[0].enabled === false);
ok('未开始：「结束本场入定」是灰的',
    (t.find((i) => i.label === '结束本场入定') || {}).enabled === false);
ok('有「显示主窗口」和「退出」',
    t.some((i) => i.label === '显示主窗口') && t.some((i) => i.label === '退出'));

t = traymenu.template({ focusing: true, paused: false, task: '高数', left: '10:00' }, acts);
ok('专注中：切换项变成「暂停」', t.some((i) => i.label === '暂停'));
ok('专注中：「结束本场入定」可点',
    (t.find((i) => i.label === '结束本场入定') || {}).enabled === true);

t = traymenu.template({ focusing: true, paused: true }, acts);
ok('暂停中：切换项变成「继续」', t.some((i) => i.label === '继续'));
ok('暂停中：仍然能结束',
    (t.find((i) => i.label === '结束本场入定') || {}).enabled === true);

ok('任务名太长会被截断（菜单不会撑出屏幕）',
    traymenu.statusText({ focusing: true, task: '很长的任务名'.repeat(10) }).length <= 80);
ok('没有任务名时不留一个空「·」',
    !/ ·\s*$/.test(traymenu.statusText({ focusing: true, left: '01:00' })));

// ---------------------------------------------------------------------------
// 三、主进程接线（静态）
// ---------------------------------------------------------------------------
log('---- 三、主进程接线 ----');

const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
ok('引入了 Tray / Menu / nativeImage', /Tray, Menu, nativeImage/.test(mainSrc));
ok('启动时创建托盘', /createTray\(\);/.test(mainSrc));
ok('托盘用菜单模板，而不是手写数组', /traymenu\.template\(/.test(mainSrc));

ok('点 × 拦下来改成 hide',
    /win\.on\('close'/.test(mainSrc) && /e\.preventDefault\(\)/.test(mainSrc) && /win\.hide\(\)/.test(mainSrc));
ok('只有「真退出」才放行',
    /if \(isQuitting\) return;/.test(mainSrc) && /function quitApp\(\)[\s\S]{0,80}isQuitting = true/.test(mainSrc));
ok('window-all-closed 不再无条件退出（托盘还在就留着）',
    /if \(!tray\)/.test(mainSrc));
ok('托盘没建起来时不隐藏窗口（藏了就再也叫不出来）',
    /if \(!tray\) \{ isQuitting = true; return; \}/.test(mainSrc));
ok('第二次启动会把已隐藏的窗口 show 出来',
    /mainWindow\.show\(\)/.test(mainSrc));
ok('第一次收进托盘会说一声', /hintTrayOnce/.test(mainSrc));

ok('专注状态由渲染层报上来', /ipcMain\.handle\('host:focus-state'/.test(mainSrc));
ok('剩余时间变了不重建菜单（只更新 tooltip）',
    /structural/.test(mainSrc) && /setToolTip/.test(mainSrc));

ok('有 web:focus 开关', /ipcMain\.handle\('web:focus'/.test(mainSrc));
ok('上报是否入库由 webfilter 判断', /webfilter\.decide\(/.test(mainSrc));
ok('关掉采集时清掉上一场的心跳', /if \(!next\) webPresence = null/.test(mainSrc));

// ---------------------------------------------------------------------------
// 四、页面与预加载接线（静态）
// ---------------------------------------------------------------------------
log('---- 四、页面 / 预加载 / 扩展 ----');

const preSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
ok('preload 暴露 setFocusState', /setFocusState:/.test(preSrc));
ok('preload 暴露 onTrayToggle / onTrayEnd',
    /onTrayToggle:/.test(preSrc) && /onTrayEnd:/.test(preSrc));
ok('preload 暴露 setFocus（网页采集开关）', /setFocus: \(on\)/.test(preSrc));
ok('preload 暴露 onPresence（当前站点心跳）', /onPresence:/.test(preSrc));

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
ok('渲染层接托盘事件', /onTrayToggle\(onHotkeyFocus\)/.test(appSrc) && /onTrayEnd\(onTrayEndFocus\)/.test(appSrc));
ok('开始入定时才开网页采集', /syncWebWatch\(true\)/.test(appSrc));
ok('暂停 / 结束时关掉网页采集', /syncWebWatch\(false\)/.test(appSrc));
ok('有分心提示音', /Sound\.alert\(\)/.test(appSrc));
ok('提示音有独立音量', /onAlertVolumeChange/.test(appSrc));
// 后台点 × 时要先把窗口叫到前面，否则选择框弹在后台，用户看到的是「没反应」
ok('点 × 时先把窗口叫到前面',
    /isMinimized\(\)\) win\.restore\(\)[\s\S]{0,200}win\.focus\(\)/.test(mainSrc));
ok('回来条和系统通知都写具体站点', /ev\.site/.test(appSrc));

const audioSrc = fs.readFileSync(path.join(ROOT, 'js', 'audio.js'), 'utf8');
ok('Sound 有 alert()', /alert\(\) \{/.test(audioSrc));

const webSrc = fs.readFileSync(path.join(ROOT, 'js', 'webreport.js'), 'utf8');
ok('网页数据提供 latest() 给判定器', /function latest\(nowMs\)/.test(webSrc));
ok('心跳有 90 秒有效期', /PRESENCE_TTL = 90000/.test(webSrc));

const extSrc = fs.readFileSync(path.join(ROOT, 'extension', 'background.js'), 'utf8');
ok('扩展有 presence 心跳', /async function checkPresence/.test(extSrc) && /kind: 'presence'/.test(extSrc));
ok('心跳挂在 alarm 上（SW 被回收也能跑）', /checkPresence\(\);/.test(extSrc));
// 2026-12-04：扩展的计时改成秒表模型（acc + since），失焦只暂停不结算。
// 原来失焦就 flush，看五分钟 B 站会切成五条几秒的记录
ok('扩展用累计秒数计时（acc），不是 now - since',
    /function elapsed\(st\)/.test(extSrc) && /st\.acc = \(st\.acc \|\| 0\) \+/.test(extSrc));
ok('失焦只暂停，不结算',
    /onFocusChanged[\s\S]{0,500}await pause\(\)/.test(extSrc)
    && !/onFocusChanged[\s\S]{0,500}await flush\(\)/.test(extSrc));
ok('站内换标签/换视频不结算（按 host 比）',
    (extSrc.match(/st\.host === host/g) || []).length >= 3);
ok('连续满 60 秒主动上报一条',
    /const REPORT_MIN = 60/.test(extSrc) && /reportLongRun\(\);/.test(extSrc));
// 拦截要的是「进站以来总时长」，不能拿每 60 秒清零的 elapsed——
// 共用一个计数器的话，60 秒那次上报一清零，90 秒永远到不了
ok('拦截判定用进站总时长（elapsedTotal），不是每 60 秒清零的 elapsed',
    /elapsedTotal\(st\) < 90/.test(extSrc) && /function elapsedTotal\(st\)/.test(extSrc));
ok('扩展版本升到 1.1.1',
    /"version":\s*"1\.1\.1"/.test(fs.readFileSync(path.join(ROOT, 'extension', 'manifest.json'), 'utf8')));
ok('切页时立刻报一次（不用等 30 秒）', /await checkPresence\(\)\.catch/.test(extSrc));

const storeSrc = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
ok('设置里有三条音量，各自默认值', /soundVolume: 0\.6/.test(storeSrc) && /alertVolume: 0\.7/.test(storeSrc) && /ttsVolume: 0\.7/.test(storeSrc));
ok('分心记录能存 site 字段', /site: String\(site/.test(storeSrc));

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ok('设置页有提示音音量滑块', /id="set-alert-vol"/.test(html));
ok('网页卡片写明只在专注期间记录', /只在专注期间记录/.test(html));

log('');
log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
fs.writeFileSync(path.join(__dirname, 'check-desk.log'), out.join('\n'), 'utf8');
console.log(out.join('\n'));
process.exit(fail === 0 ? 0 : 1);
