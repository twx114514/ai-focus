// 第 9 轮：「全部课程」列表里每行的「改 / 删除」按钮到底在不在可视区
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

const CSV = `高等数学B1,1,1,2,2区5-113,贺振亚,3-4
高等数学B1,1,1,2,2区5-113,贺振亚,6-17
身边的材料学,1,11,13,2区5-409,肖文凯,3-4
军事理论与技能,2,1,2,2区5-213,徐志凌,3-4
习近平新时代中国特色社会主义思想概论,2,3,4,2区A410,黄丹阳,3-4
高等数学B1,3,3,5,2区5-113,贺振亚,3-4
大学生心理健康,3,6,7,2区A409,章吉,3-4
素质体育1,5,6,7,松园操场田径场,张葳,3-4`;

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shot9-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (c) => win.webContents.executeJavaScript(c);

    await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        Store.setTermStart('2026-09-07');
        document.getElementById('tt-paste').value = ${JSON.stringify(CSV)};
        previewTimetableText();
        confirmTtImport();
        renderTimetable();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 500));

    const geo = await js(`(function(){
        const list = document.getElementById('tt-list');
        const box = list.getBoundingClientRect();
        const rows = [...list.querySelectorAll('.log-row')];
        return {
            listW: Math.round(box.width),
            listScrollW: list.scrollWidth,
            listH: Math.round(box.height),
            rows: rows.length,
            detail: rows.slice(0, 3).map(r => {
                const btns = [...r.querySelectorAll('button')];
                return {
                    rowW: Math.round(r.getBoundingClientRect().width),
                    spans: [...r.querySelectorAll('span')].map(s => Math.round(s.getBoundingClientRect().width)),
                    btns: btns.map(b => ({
                        t: b.textContent.trim(),
                        right: Math.round(b.getBoundingClientRect().right),
                        visibleInList: b.getBoundingClientRect().right <= box.right + 1,
                    })),
                };
            }),
        };
    })()`);
    console.log('GEO', JSON.stringify(geo, null, 1));

    await js(`document.getElementById('tt-list').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 400));
    let img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '90-tt-list-day.png'), img.toPNG());

    // 点「改」，看编辑态排不排得下
    const edit = await js(`(function(){
        const b = [...document.querySelectorAll('#tt-list button')].find(x => /改节次/.test(x.textContent));
        if (!b) return { noBtn: true };
        b.click();
        const f = document.getElementById('tt-edit-from');
        const t = document.getElementById('tt-edit-to');
        const w = (el) => el ? {
            rect: Math.round(el.getBoundingClientRect().width),
            css: getComputedStyle(el).width,
            flex: getComputedStyle(el).flex,
        } : null;
        return { clicked: true, hasInput: !!f, from: w(f), to: w(t) };
    })()`);
    console.log('EDIT', JSON.stringify(edit));
    await new Promise((r) => setTimeout(r, 300));
    await js(`document.getElementById('tt-list').scrollIntoView({ block: 'center' }); 1`);
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '91-tt-list-edit.png'), img.toPNG());

    console.log('shots done');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(0);
});
