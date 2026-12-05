// ===========================================================================
// 网页哨兵 —— 后台服务worker
//
// 它只做三件事：
//   1. 记住"什么时候开始看哪个网页"
//   2. 切走时算出看了多少秒，分类，发给本机的专注助手
//   3. 如果开了拦截且连续看娱乐站超过 90 秒，把标签页重定向到提示页
//
// 隐私边界（重要，别改）：
//   - 只读 tab.url 的域名 和 tab.title
//   - 不注入内容脚本，不读 DOM，不读输入框，不读 cookie
//   - 只发到 127.0.0.1，外网拿不到
//
// MV3 的一个坑：service worker 空闲 30 秒就被杀掉，setInterval 一定失效。
// 所以下面全部是事件驱动 —— 状态存 chrome.storage.session，不用定时器。
//
// ---------------------------------------------------------------------------
// 计时模型（2026-12-04 重写）
//
// 原来是「since 一个时间戳，结算时 now - since」。问题在于**结算点太密**：
// 浏览器一失焦就 flush 一条，切标签也 flush，站内跳转也 flush。看五分钟
// B 站会变成五条「5 秒 / 6 秒 / 15 秒」，用户看到的就是「时间记录很奇怪」。
//
// 现在改成秒表的模型：
//   acc   已经累计的有效秒数（暂停过的时间不算）
//   since 当前这一段从什么时候开始走；0 表示暂停中
//
//   · 浏览器失焦 → pause()：acc += now - since，since = 0。**不结算**
//   · 回到浏览器 → resume()：since = now，接着走
//   · 站内换标签/换视频（host 相同）→ 只更新标题，计时不断
//   · 换到别的站 → flush()：结算 acc + 本段，然后 begin 新站
//   · 累计满 60 秒 → 主动上报一条并重置 acc，避免长时间观看全靠最后那一下
//     （浏览器崩了会全丢），也避免一条记录长得离谱
//
// 这样最小粒度是 60 秒，桌面端再把相邻的同站记录合起来，卡片上就是
// 「一次 12 分钟」，而不是十二行「60 秒」。
// ===========================================================================

const ENDPOINT = 'http://127.0.0.1:47823/report';
const BLOCK_PAGE = 'blocked.html';

// 娱乐站：命中即判"娱乐"，不看标题
const PLAY_HOSTS = [
  'bilibili.com', 'douyin.com', 'kuaishou.com', 'ixigua.com', 'huya.com',
  'douyu.com', 'yy.com', 'weibo.com', 'xiaohongshu.com', 'zhihu.com',
  'tieba.baidu.com', 'douban.com', 'iqiyi.com', 'youku.com', 'v.qq.com',
  'mgtv.com', 'netflix.com', 'twitch.tv', 'youtube.com', 'steamcommunity.com',
  'pvp.qq.com', 'honorofkings.com', 'netease.com', '4399.com', '7k7k.com',
];

// 学习/工作站：命中即放行，哪怕标题里有"视频"
const WORK_HOSTS = [
  'github.com', 'gitlab.com', 'stackoverflow.com', 'developer.mozilla.org',
  'juejin.cn', 'segmentfault.com', 'csdn.net', 'cnblogs.com', 'leetcode.cn',
  'luogu.com.cn', 'arxiv.org', 'scholar.google.com', 'cnki.net', 'wanfangdata.com.cn',
  'docs.qq.com', 'notion.so', 'feishu.cn', 'yuque.com', 'overleaf.com',
  'coursera.org', 'icourse163.org', 'xuetangx.com', 'chaoxing.com',
  'open.bigmodel.cn', 'bigmodel.cn', 'npmjs.com', 'electronjs.org',
];

// 标题里出现这些词，即使域名不在名单里，也倾向判娱乐
const PLAY_WORDS = ['短视频', '直播', '游戏', '综艺', '电视剧', '动漫', '追剧', '热搜', '八卦'];
// 标题里出现这些词，倾向判学习
const WORK_WORDS = ['文档', '教程', '论文', '课程', '题库', '题解', 'API', '源码', '报错'];

function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

function matchList(host, list) {
  return list.some((d) => host === d || host.endsWith('.' + d));
}

/**
 * 分类。默认给 neutral，不是给 play —— 误判一个 GitHub 的代价，
 * 比误放行十个抖音大得多（用户会当场卸载）。
 */
function classify(host, title) {
  if (!host) return { category: 'neutral', reason: '非网页' };
  if (matchList(host, WORK_HOSTS)) return { category: 'work', reason: '学习站白名单' };
  if (matchList(host, PLAY_HOSTS)) return { category: 'play', reason: '娱乐站黑名单' };

  const t = (title || '').toLowerCase();
  const playHit = PLAY_WORDS.filter((w) => t.includes(w));
  const workHit = WORK_WORDS.filter((w) => t.includes(w.toLowerCase()));

  if (workHit.length > playHit.length) return { category: 'work', reason: '标题含：' + workHit[0] };
  if (playHit.length > workHit.length) return { category: 'play', reason: '标题含：' + playHit[0] };
  return { category: 'neutral', reason: '无法判断' };
}

// ---------------------------------------------------------------------------
// 计时状态：{ host, title, since, acc, category, reason, tabId }
// 存 session storage，SW 重启后还在
//
// since = 0 表示「暂停中」（浏览器不在前台）。恢复时不要拿 now - since，
// 那样会把离开的时间也算进去
// ---------------------------------------------------------------------------
async function getState() {
  const r = await chrome.storage.session.get('cur');
  return r.cur || null;
}

async function setState(v) {
  if (!v) await chrome.storage.session.remove('cur');
  else await chrome.storage.session.set({ cur: v });
}

/** 这条停留累计了多少秒（含正在走的这一段）。上报用：每次上报后清零 */
function elapsed(st) {
  if (!st) return 0;
  const run = st.since ? Date.now() - st.since : 0;
  return Math.round(((st.acc || 0) + run) / 1000);
}

/**
 * 从打开这个站到现在一共多少秒（含正在走的这一段）。拦截用。
 *
 * 和 elapsed 必须分开：elapsed 每满 60 秒上报一次就清零，而「连续看娱乐站
 * 超过 90 秒才拦」要的是从进站起的总时长。共用一个计数器的话，60 秒那次
 * 上报一清零，后面每 30 秒的 alarm 永远只看到 30 秒——拦截再也触发不了。
 * 这是 2026-12-04 改计时模型时踩到的，check-extension 抓出来的
 */
function elapsedTotal(st) {
  if (!st) return 0;
  const run = st.since ? Date.now() - st.since : 0;
  return Math.round(((st.total || 0) + run) / 1000);
}

/**
 * 浏览器失焦：停表，不结算。回来接着走，中间那段不算。
 *
 * 「连续刷」那条计时也要一起停。原来只停了停留计时，连续刷还在按墙上时间走——
 * 用户把 B 站挂在后台去干活，15 分钟后收到一条「连续刷 B 站 15 分钟」。
 * 他自己没看，凭什么算他刷了
 */
async function pause() {
  const st = await getState();
  if (st && st.since) {
    const d = Date.now() - st.since;
    st.acc = (st.acc || 0) + d;
    st.total = (st.total || 0) + d;
    st.since = 0;
    await setState(st);
  }

  const b = await getBinge();
  if (b && b.since) {
    b.acc = (b.acc || 0) + (Date.now() - b.since);
    b.since = 0;
    await setBinge(b);
  }
}

/** 回到浏览器：继续走表 */
async function resume() {
  const st = await getState();
  if (st && !st.since) {
    st.since = Date.now();
    await setState(st);
  }

  const b = await getBinge();
  if (b && !b.since) {
    b.since = Date.now();
    await setBinge(b);
  }
}

// ---------------------------------------------------------------------------
// 连续刷检测
//
// 和"单页停留 90 秒"不是一回事：B 站连看十条视频，每条都只停 3 分钟，
// 单条永远到不了阈值，但人已经在那儿泡了一小时。要抓的是这个。
//
// 判定：同一个娱乐站点连续待满 15 分钟。中间只要切到非娱乐站就清零。
// 只报一次（reported 标记），否则每 30 秒的 alarm 会把它刷屏。
// ---------------------------------------------------------------------------
const BINGE_MS = 15 * 60 * 1000;

async function getBinge() {
  const r = await chrome.storage.session.get('binge');
  return r.binge || null;
}

async function setBinge(v) {
  if (!v) await chrome.storage.session.remove('binge');
  else await chrome.storage.session.set({ binge: v });
}

/** 在 begin() 里同步这条"连续记录" */
async function trackBinge(host, category, title) {
  if (category !== 'play') {
    await setBinge(null);   // 切到非娱乐站，连续计时中断
    return;
  }
  const b = await getBinge();
  if (b && b.host === host) {
    // 同一站内换视频只更新标题，计时起点不动
    if (title && title !== b.title) {
      b.title = title;
      await setBinge(b);
    }
    return;
  }
  await setBinge({ host, title: title || host, since: Date.now(), acc: 0, reported: false });
}

/** 这条「连续刷」累计了多久（含正在走的那一段，暂停时不走） */
function bingeMs(b) {
  if (!b) return 0;
  return (b.acc || 0) + (b.since ? Date.now() - b.since : 0);
}

async function checkBinge() {
  const b = await getBinge();
  if (!b || b.reported) return;

  const total = bingeMs(b);
  if (total < BINGE_MS) return;
  const minutes = Math.round(total / 60000);

  const cfg = await getConfig();
  if (!cfg.enabled) return;

  b.reported = true;
  await setBinge(b);

  await send({
    kind: 'binge',
    host: b.host,
    title: b.title,
    category: 'play',
    reason: '连续停留 ' + minutes + ' 分钟',
    minutes,
    seconds: minutes * 60,
    at: new Date().toISOString(),
  }).catch(() => { });
}

// ---------------------------------------------------------------------------
// 当前页面心跳（30 秒一条）
//
// 为什么必须有它：flush() 只在「切走」时结算。也就是说你正在看 B 站的时候，
// 应用那边一条数据都收不到，等切回来才知道「刚才在 bilibili 待了 8 分钟」。
// 结果就是专注助手只能写「打开 Edge」，写不出「在 Edge 看 B 站」——
// 而后者才是它要记的东西。
//
// 心跳只描述「此刻这个标签页是什么」，不带停留时长，应用那边也只进内存。
// 应用没在入定时会回 focus:false，照发也没关系（几十字节的本机请求）。
// ---------------------------------------------------------------------------
async function checkPresence() {
  const st = await getState();
  if (!st || !st.host) return;

  const cfg = await getConfig();
  if (!cfg.enabled) return;

  await send({
    kind: 'presence',
    host: st.host,
    title: st.title,
    category: st.category,
    reason: st.reason,
  }).catch(() => { });
}

async function getConfig() {
  const r = await chrome.storage.local.get({ enabled: true, block: false });
  return r;
}

/** 把当前这条停留结算掉并发出去 */
// 同一时刻只允许一次结算。
//
// 三个事件（切标签、切窗口、标题变）可能在同一毫秒里都决定「该结算了」，
// 而 getState() 是异步的：三个回调各自读到同一份状态，各自 setState(null)，
// 于是同一段观看被 POST 三遍。文件里就出现三条一模一样的记录，
// 桌面端合并后显示 126 秒——用户看到的是「时长翻了三倍」。
// 后到的直接复用前一次的结果，等锁释放再走
let flushJob = null;

function flush() {
  if (flushJob) return flushJob;
  flushJob = doFlush().finally(() => { flushJob = null; });
  return flushJob;
}

async function doFlush() {
  const st = await getState();
  await setState(null);
  if (!st) return;

  const seconds = elapsed(st);
  // 少于 3 秒的切换不计。抖一下标签页不该被记成"看了 3 秒抖音"
  if (seconds < 3) return;

  const cfg = await getConfig();
  if (!cfg.enabled) return;

  await send({
    host: st.host,
    title: st.title,
    category: st.category,
    reason: st.reason,
    seconds,
    at: new Date().toISOString(),
  }).catch(() => { });   // 应用没开就静默丢弃，不弹错
}

// 连续观看每满这么久就上报一条，并从这里重新累计。
//
// 为什么不等到切走再报：看一小时 B 站，浏览器崩了/进程被结束，那一小时
// 就全丢了。60 秒一条，最坏也只丢最后不到一分钟。
// 也不能更密——一条 5 秒的记录既没信息量，又会让桌面端的列表变成流水账
const REPORT_MIN = 60;

async function reportLongRun() {
  const st = await getState();
  if (!st || !st.since) return;          // 暂停中不上报
  const sec = elapsed(st);
  if (sec < REPORT_MIN) return;

  const cfg = await getConfig();
  if (!cfg.enabled) return;

  await send({
    host: st.host,
    title: st.title,
    category: st.category,
    reason: st.reason,
    seconds: sec,
    at: new Date().toISOString(),
  }).catch(() => { });

  // 计时不断：从零重新累计，since 接着走。
  // total 要把刚上报的这一段吃进去——它是「进站以来的总时长」，
  // 不能跟着 since 一起重置，否则拦截的 90 秒永远差一截
  st.total = (st.total || 0) + (Date.now() - st.since);
  st.acc = 0;
  st.since = Date.now();
  await setState(st);
}

/**
 * 拦截检查。
 *
 * 原来这段写在 flush() 里，即"离开页面时才判断有没有超 90 秒" —— 那等于
 * 永远拦不住：你走的那一刻才跳转，跳给谁看？现在改成靠 alarm 定期检查，
 * 人还在页面上就会被换掉。
 *
 * MV3 的 service worker 空闲 30 秒被杀，setInterval 必然失效，所以只能用
 * chrome.alarms。最小周期是 30 秒，所以实际会在第 90~120 秒之间跳转。
 */
async function checkBlock() {
  const st = await getState();
  if (!st || st.category !== 'play' || st.tabId == null) return;

  const cfg = await getConfig();
  if (!cfg.enabled || !cfg.block) return;

  // 用进站以来的总时长，不是 elapsed——elapsed 每次上报都清零，
  // 拿它判「连续看 90 秒」永远到不了
  if (elapsedTotal(st) < 90) return;

  try {
    await chrome.tabs.update(st.tabId, { url: chrome.runtime.getURL(BLOCK_PAGE) });
    await setState(null);   // 清掉状态，不然下一个 tick 会再跳一次
  } catch (e) { /* 标签页已关 */ }
}

async function send(payload) {
  // 加超时：127.0.0.1 上一旦有人占着端口却不回应，fetch 会挂很久，
  // 而 MV3 的 worker 等不起。3 秒还拿不到响应就当没人接
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 3000);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
    return res.ok;
  } finally {
    clearTimeout(timer);
  }
}

/** 开始记录一个新页面 */
async function begin(tab) {
  if (!tab || !tab.url) return;
  const host = hostOf(tab.url);
  if (!host) { await setState(null); return; }

  const c = classify(host, tab.title);
  await setState({
    tabId: tab.id,
    host,
    title: tab.title || host,
    category: c.category,
    reason: c.reason,
    since: Date.now(),
    acc: 0,
    total: 0,
  });

  await trackBinge(host, c.category, tab.title);

  // 立刻报一次「现在是什么」。不报的话，切过去之后要等下一个 30 秒 alarm，
  // 而分心阈值是 15 秒——那 15 秒里应用只知道「Edge 在前台」，
  // 分心记录又会写成「打开 Edge」
  await checkPresence().catch(() => { });
}

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------
chrome.tabs.onActivated.addListener(async (info) => {
  let tab;
  try {
    tab = await chrome.tabs.get(info.tabId);
  } catch (e) { return; }   // 标签页已关闭

  const host = hostOf(tab.url || '');
  const st = await getState();

  // 同一个站内换标签（B 站开两个标签、知乎开两个回答）—— 接着算，不结算。
  // 原来无条件 flush + begin，每切一次标签就断一段，五分钟能断成十条
  if (st && host && st.host === host) {
    st.tabId = tab.id;
    st.title = tab.title || st.title;
    if (!st.since) st.since = Date.now();   // 从暂停状态恢复
    await setState(st);
    await checkPresence().catch(() => { });
    return;
  }

  await flush();
  await begin(tab);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // 只在"换地址"或"标题变"时处理，页内滚动不算
  if (!changeInfo.url && !changeInfo.title) return;
  if (!tab.active) return;

  const host = hostOf(tab.url || '');
  const st = await getState();

  // 站还是同一个 —— 只更新标题和 tabId，计时不断。
  //
  // 原来这里无条件 flush + begin，后果很严重：标题每变一次就结算一次，
  // 而结算出来的秒数通常不足 3 秒，被 flush 里的 <3 秒规则丢弃，然后重新
  // 从 0 开始计时。于是"标题一直在变"的页面永远攒不到 3 秒 —— 一条都记不上。
  // B 站切视频、知乎开回答、几乎所有单页应用都是这个特征。
  //
  // 2026-12-04 又把「URL 变但站没变」也并进这条：B 站点一个视频就换一次
  // URL（?p=2、/video/BVxxx），原来是 flush + begin，于是每个视频一条记录
  if (st && host && st.host === host) {
    st.title = tab.title || st.title;
    st.tabId = tab.id;
    await setState(st);
    return;
  }

  await flush();
  await begin(tab);
});

// 关标签页时结算。但只能在自己那一条被关时结算 ——
// 原来是关任何标签页都 flush，你在看 A 页、顺手关掉一个后台标签，
// A 页的计时会被提前结算（多半不足 3 秒被丢弃），之后 state 是空的，
// 一直要等到下次切标签页才重新开始记。那段时间就白丢了。
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const st = await getState();
  if (!st || st.tabId !== tabId) return;
  await flush();
});

chrome.windows.onFocusChanged.addListener(async (winId) => {
  // 失焦：停表，不结算。
  //
  // 这里原来是 flush()——用户切到专注应用看一眼时间，回来就是一条「6 秒」。
  // 一次连续观看因此被切成五条。现在只暂停：acc 记住已经看了多久，
  // since 置 0；回来 resume 接着走，中间离开的那段不算
  if (winId === chrome.windows.WINDOW_ID_NONE) {
    await pause();
    return;
  }

  await resume();

  // 回到的是哪个浏览器窗口、那个窗口现在停在哪个站。
  //
  // 不能只管 resume 就完事：Chrome 开两个窗口、一个 B 站一个知乎时，
  // 在窗口之间切换不会触发 tabs.onActivated（每个窗口有自己的活动标签），
  // 只有这个事件。不看一眼新窗口的活动标签，计时会一直记在旧站头上
  let tab = null;
  try {
    const [t] = await chrome.tabs.query({ active: true, windowId: winId });
    tab = t || null;
  } catch (e) { }
  if (!tab) return;

  const host = hostOf(tab.url || '');
  const st = await getState();
  if (!st) {
    await begin(tab);
    return;
  }

  if (host && st.host === host) {
    st.tabId = tab.id;
    st.title = tab.title || st.title;
    await setState(st);
    // 回到同一个站也要补一条心跳。
    //
    // 原来这里直接 return：用户从专注应用切回浏览器时，桌面端手里还是
    // 上一次的心跳（可能已经过期）。过期的结果是它认不出「这是 B 站」，
    // 只能按「用途不明的浏览器」记——而纸面模式会把这类整条丢掉。
    // 用户看到的就是「扩展有时长、应用什么都不记」
    await checkPresence().catch(() => { });
    return;
  }

  await flush();
  await begin(tab);
});

// ---------------------------------------------------------------------------
// 定期检查拦截。必须用 alarm 而不是 setInterval（SW 30 秒就被回收）
//
// 注意不能在顶层无脑 chrome.alarms.create：SW 每次被唤醒都会重跑顶层代码，
// 重复 create 会不停重置倒计时，结果 alarm 永远等不到触发。所以先 get 再建。
// ---------------------------------------------------------------------------
async function ensureAlarm() {
  const a = await chrome.alarms.get('guard');
  if (!a) await chrome.alarms.create('guard', { periodInMinutes: 0.5 });
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== 'guard') return;
  checkBlock();
  checkBinge();
  checkPresence();
  // 连续看到 60 秒就上报一条并重置累计。浏览器崩了最多丢一分钟，
  // 也不至于让一条记录长到离谱
  reportLongRun();
});

ensureAlarm();

// 点图标会弹出 popup.html 的开关面板，所以这里不需要 onClicked。
// 面板里切换开关后，用消息通知这里立即结算一次，避免"关了还在计数"。
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === 'flush') {
    flush().then(() => reply({ ok: true })).catch(() => reply({ ok: false }));
    return true;   // 异步回复，必须 return true
  }
  return false;
});

// 首装时把开关写成默认开
chrome.runtime.onInstalled.addListener(async () => {
  const r = await chrome.storage.local.get(['enabled', 'block']);
  if (r.enabled === undefined) await chrome.storage.local.set({ enabled: true, block: false });
  await ensureAlarm();
});
