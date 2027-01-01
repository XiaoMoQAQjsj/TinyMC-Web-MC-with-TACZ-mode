'use strict';
// ---------------------------------------------------------------------------
// TinyMC i18n（多语言）
// - 语言包放在项目根目录的 Languages/ 里：xxx.lang（同 .properties 语法）或 xxx.properties
// - 语言包一行的格式：键=值。键是「英文原文」（和原版 Java 的 en_us 完全一致），值是目标语言。
//   例：Language...=语言…
// - 内置 Languages/en_us.lang 是「中文原文=原版英文」的对照表（桥表 + 英文显示），
//   Languages/zh_cn.lang 是中文包（原文即中文，可留空）。
// - 切换语言立即生效，并写进 mcjs-settings（和存档一样永久保存）。
// ---------------------------------------------------------------------------
const I18N = {
  code: 'en_us',
  en: Object.create(null),      // 中文原文 -> 原版英文
  packs: Object.create(null),   // code -> { 英文原文 -> 目标语言 }
  langs: [],                    // [{ code, name, file }]
  loaded: Object.create(null),
  ready: false,
  failed: [],
  cache: new Map(),          // 原文 -> 译文（含模板结果），切换语言时清空
  tplList: null,             // 带 {0} 的整句模板（长的先试）

  // ---- 工具 ----
  settings() {
    try { return JSON.parse(localStorage.getItem('mcjs-settings') || '{}') || {}; } catch (e) { return {}; }
  },
  saveSettings(patch) {
    let s = this.settings();
    Object.assign(s, patch || {});
    try { localStorage.setItem('mcjs-settings', JSON.stringify(s)); } catch (e) {}
    const g = typeof game !== 'undefined' ? game : null;
    if (g && g.settings) { for (const k in patch || {}) g.settings[k] = patch[k]; }
    if (g && typeof g.saveSettings === 'function') { try { g.saveSettings(); } catch (e) {} }
  },
  normalize(code) {
    code = String(code || '').trim().toLowerCase().replace(/-/g, '_');
    if (!/^[a-z0-9_]+$/.test(code)) return '';
    return code;
  },
  prettyName(code) {
    const N = {
      en_us: 'English (US)', zh_cn: '简体中文', zh_tw: '繁體中文', ja_jp: '日本語', ko_kr: '한국어',
      fr_fr: 'Français', de_de: 'Deutsch', es_es: 'Español', es_mx: 'Español (México)', pt_br: 'Português (Brasil)',
      ru_ru: 'Русский', it_it: 'Italiano', pl_pl: 'Polski', tr_tr: 'Türkçe', nl_nl: 'Nederlands',
      uk_ua: 'Українська', cs_cz: 'Čeština', sv_se: 'Svenska', vi_vn: 'Tiếng Việt', th_th: 'ไทย',
      id_id: 'Bahasa Indonesia', ar_sa: 'العربية', he_il: 'עברית', hi_in: 'हिन्दी'
    };
    return N[code] || code;
  },

  // ---- 解析 .lang / .properties ----
  parse(text, out) {
    out = out || Object.create(null);
    if (!text) return out;
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const lines = String(text).split(/\r?\n/);
    for (let raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line[0] === '#' || line[0] === '!' || line.startsWith('//')) continue;
      // 分隔符只认「=」（键里可能有中文冒号、甚至 = 号，写文件时会转义成 \=）；
      // 没有 = 时才退回 Java properties 的「:」写法
      let i = -1;
      for (let k = 0; k < line.length; k++) {
        const ch = line[k];
        if (ch === '\\') { k++; continue; }
        if (ch === '=') { i = k; break; }
      }
      if (i < 0) {
        for (let k = 0; k < line.length; k++) {
          const ch = line[k];
          if (ch === '\\') { k++; continue; }
          if (ch === ':') { i = k; break; }
        }
      }
      if (i < 0) continue;
      let key = line.slice(0, i).trim();
      let val = line.slice(i + 1).trim();
      const unesc = s => s.replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\=/g, '=').replace(/\\\\/g, '\\');
      // 键里的反斜杠只还原 \\ 和 \=，不把字面量「\n」变成真换行（内置模组的文案里就有这种键）
      const unescKey = s => s.replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\=/g, '=').replace(/\\\\/g, '\\');
      key = unescKey(key); val = unesc(val);
      if (!key) continue;
      out[key] = val;
    }
    return out;
  },

  async fetchText(url) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) return null;
      return await r.text();
    } catch (e) { return null; }
  },

  async listLangs() {
    const found = new Map();
    found.set('en_us', { code: 'en_us', name: this.prettyName('en_us'), file: 'Languages/en_us.lang' });
    found.set('zh_cn', { code: 'zh_cn', name: this.prettyName('zh_cn'), file: '' });
    // 1) 语言列表：静态站点先读 Languages/languages.json（GitHub Pages 等没有 /api/languages），本地启动器再走接口
    let list = null;
    for (const url of ['Languages/languages.json', 'api/languages', '/api/languages']) {
      const txt = await this.fetchText(url);
      if (!txt) continue;
      try {
        const j = JSON.parse(txt);
        list = Array.isArray(j) ? j : (j.files || j.languages || null);
        if (list) break;
      } catch (e) { /* 不是 JSON，跳过 */ }
    }
    if (Array.isArray(list)) {
      for (const it of list) {
        const f = typeof it === 'string' ? it : (it.file || it.name || '');
        if (!/\.(lang|properties)$/i.test(f)) continue;
        const code = this.normalize(typeof it === 'object' && it.code ? it.code : f.replace(/^.*\//, '').replace(/\.(lang|properties)$/i, ''));
        if (!code || code === 'template') continue;
        const name = (typeof it === 'object' && it.name) || this.prettyName(code);
        found.set(code, { code, name, file: /^Languages\//.test(f) ? f : 'Languages/' + f.replace(/^.*\//, '') });
      }
    }
    // 2) 常见语言代码兜底探测（没有目录列表时才探测；静态站点有 languages.json 就不再请求一堆不存在的文件）
    const common = list ? [] : ['zh_tw', 'ja_jp', 'ko_kr', 'fr_fr', 'de_de', 'es_es', 'pt_br', 'ru_ru', 'it_it', 'pl_pl', 'tr_tr', 'nl_nl', 'uk_ua', 'vi_vn', 'th_th', 'id_id'];
    await Promise.all(common.map(async c => {
      if (found.has(c)) return;
      for (const ext of ['lang', 'properties']) {
        const url = 'Languages/' + c + '.' + ext;
        const t = await this.fetchText(url);
        if (t) { found.set(c, { code: c, name: this.prettyName(c), file: url }); return; }
      }
    }));
    for (const r of await this.imported()) {
      found.set(r.code, { code: r.code, name: r.name || this.prettyName(r.code), file: '', local: true });
    }
    this.langs = [...found.values()].sort((a, b) => (a.code === 'en_us' ? -1 : b.code === 'en_us' ? 1 : a.code.localeCompare(b.code)));
    return this.langs;
  },


  // ---- 导入的语言包：存在浏览器缓存里（IndexedDB），不进资源文件夹 ----
  idb() {
    if (this._idb) return this._idb;
    this._idb = new Promise((res, rej) => {
      try {
        const r = indexedDB.open('tinymc-lang', 1);
        r.onupgradeneeded = () => { try { r.result.createObjectStore('packs', { keyPath: 'code' }); } catch (e) {} };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
    return this._idb;
  },
  async imported() {
    try {
      const db = await this.idb();
      return await new Promise((res, rej) => {
        const q = db.transaction('packs', 'readonly').objectStore('packs').getAll();
        q.onsuccess = () => res(q.result || []);
        q.onerror = () => rej(q.error);
      });
    } catch (e) { return []; }
  },
  async saveImported(rec) {
    const db = await this.idb();
    await new Promise((res, rej) => {
      const t = db.transaction('packs', 'readwrite');
      t.objectStore('packs').put(rec);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
  },
  async removeImported(code) {
    try {
      const db = await this.idb();
      await new Promise((res, rej) => {
        const t = db.transaction('packs', 'readwrite');
        t.objectStore('packs').delete(code);
        t.oncomplete = res;
        t.onerror = () => rej(t.error);
      });
      delete this.loaded[code];
      delete this.packs[code];
    } catch (e) {}
  },
  // 读一个 .lang / .properties 文件，存进浏览器缓存并切过去
  async importFile(file) {
    const text = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result || ''));
      fr.onerror = () => rej(fr.error);
      fr.readAsText(file, 'utf-8');
    });
    let code = this.normalize(String(file.name || '').replace(/\.[^.]+$/, '')) || 'custom';
    let name = this.prettyName(code);
    const m = /^\s*#\s*name\s*:\s*(.+)$/im.exec(text);
    if (m) name = m[1].trim();
    if (!/^[a-z0-9_]+$/.test(code)) code = 'custom';
    const map = this.parse(text);
    if (!Object.keys(map).length) throw new Error('empty');
    await this.saveImported({ code, name, text, file: file.name, at: Date.now() });
    await this.listLangs();
    await this.setLang(code);
    return { code, name, n: Object.keys(map).length };
  },

  async loadPack(code) {
    if (code === 'zh_cn') return Object.create(null);
    const imp = (await this.imported()).find(r => r.code === code);
    if (imp) { const m2 = this.parse(imp.text); this.packs[code] = m2; this.loaded[code] = true; return m2; }
    if (this.loaded[code]) return this.packs[code] || Object.create(null);
    this.loaded[code] = true;
    const ent = this.langs.find(l => l.code === code);
    const file = (ent && ent.file) || ('Languages/' + code + '.lang');
    let txt = await this.fetchText(file);
    if (!txt && /\.lang$/i.test(file)) txt = await this.fetchText(file.replace(/\.lang$/i, '.properties'));
    if (!txt) { this.failed.push(code); return Object.create(null); }
    const map = this.parse(txt);
    this.packs[code] = map;
    return map;
  },

  async init() {
    const s = this.settings();
    const code = this.normalize(s.lang || localStorage.getItem('tinymc.lang') || 'en_us') || 'en_us';
    await this.listLangs();
    // 桥表：中文 -> 原版英文
    const enText = await this.fetchText('Languages/en_us.lang');
    if (enText) this.en = this.parse(enText);
    this.code = code;
    if (code !== 'en_us' && code !== 'zh_cn') await this.loadPack(code);
    if (code !== 'en_us') this.en.__ready = 1;
    this.ready = true;
    this.buildTemplates();
    if (typeof Font !== 'undefined' && Font.cache) Font.cache.clear();
    return { code: this.code, langs: this.langs.length, bridge: Object.keys(this.en).length };
  },

  buildTemplates() {
    this.tplList = [];
    for (const k of Object.keys(this.en)) {
      if (k.indexOf('{') < 0) continue;
      const names = [];
      const rx = k.split(/(\{\d+\})/).map(part => {
        const m = part.match(/^\{(\d+)\}$/);
        if (m) { names.push(+m[1]); return '(.+?)'; }
        return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('');
      try { this.tplList.push({ rx: new RegExp('^' + rx + '$'), names, key: k }); } catch (e) {}
    }
    this.tplList.sort((a, b) => b.key.length - a.key.length);
    // 组词表：纯中文、2~6 字，用于「英文+中文」混排串的兜底替换
    this.tokens = Object.keys(this.en).filter(k => k.length >= 2 && k.length <= 6 && /^[\u4e00-\u9fff]+$/.test(k) && this.en[k] && !/[\u4e00-\u9fff]/.test(this.en[k]))
      .sort((a, b) => b.length - a.length);
    this.cache.clear();
  },

  // 混排兜底：把串里的中文词逐个换成英文（长的先换）
  mix(str) {
    let out = str;
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (const k of this.tokens || []) {
        if (out.indexOf(k) < 0) continue;
        out = out.split(k).join(this.en[k]);
        changed = true;
      }
      if (!changed || !/[\u4e00-\u9fff]/.test(out)) break;
    }
    return out;
  },

  // ---- 翻译 ----
  t(str) {
    if (str == null) return str;
    if (typeof str !== 'string') return str;
    if (!this.ready || this.code === 'zh_cn') return str;
    if (!/[\u4e00-\u9fff]/.test(str)) return str;
    const hit = this.cache.get(str);
    if (hit !== undefined) return hit;
    const put = (v) => {
      if (this.cache.size > 4000) this.cache.clear();
      this.cache.set(str, v);
      return v;
    };
    const finish = (en) => {
      if (this.code === 'en_us') return en;
      const pack = this.packs[this.code] || (this.packs[this.code] = Object.create(null));
      return pack[en] !== undefined ? pack[en] : en;
    };
    // 带数字的固定句式
    let mm = /^已选 (\d+) 个 · 只在单人游戏里生效$/.exec(str);
    if (mm) return put('Selected ' + mm[1] + ' · singleplayer only');
    mm = /^去掉 (.+) 后，世界里它的方块和物品会消失$/.exec(str);
    if (mm) return put('Removing ' + this.t(mm[1]) + ' takes its blocks and items out of this world');
    // 纯数字拼出来的，优先级高于词典（词典里可能收了机器翻译的坏条目）
    let r0;
    if ((r0 = /^第\s*(\d+)\s*天$/.exec(str))) return put('Day ' + r0[1]);
    let en = this.en[str];
    // 有些内置模组的文案把换行写成字面量「\n」；语言包解析后是真换行，这里互换再查一次
    if (en === undefined && str.indexOf('\\n') >= 0) {
      const alt = str.replace(/\\n/g, '\n'), v = this.en[alt];
      if (v !== undefined) en = v.replace(/\n/g, '\\n');
    }
    if (typeof en === 'string' && str.indexOf('\\n') >= 0) en = en.replace(/\n/g, '\\n');
    if (en === undefined && str !== str.trim()) {
      // 「 和 」这种带空格的拼接件：按去掉空格的键查，翻完把空格补回去
      const k = str.trim(), v = this.en[k];
      if (v !== undefined) return put(str.replace(k, finish(v)));
    }
    if (en === undefined) {
      // 整句模板（`已导入 ${n} 个区块` 这种，键里带 {0} {1}）
      for (const tp of this.tplList || []) {
        const m = tp.rx.exec(str);
        if (!m) continue;
        let out = finish(this.en[tp.key]);
        for (let i = 0; i < tp.names.length; i++) out = out.split('{' + tp.names[i] + '}').join(this.t(m[i + 1]));
        return put(out);
      }
      // 数字 / 拼接句式（界面里是字符串拼出来的，整句查不到）
      let r;
      if ((r = /^第\s*(\d+)\s*天$/.exec(str))) return put('Day ' + r[1]);
      if ((r = /^(\d+)个区块$/.exec(str))) return put(r[1] + ' chunks');
      if ((r = /^屏幕刷新率 (\d+) Hz$/.exec(str))) return put('Screen refresh rate ' + r[1] + ' Hz');
      if ((r = /^版本 (.+)$/.exec(str))) return put('Version ' + r[1]);
      if ((r = /^(\d+) 款(静态|动态)披风$/.exec(str))) return put(r[1] + (r[2] === '静态' ? ' static capes' : ' animated capes'));
      if ((r = /^感谢 (\d+) 位股东$/.exec(str))) return put('Thanks to ' + r[1] + ' supporters');
      if ((r = /^已完成 (\d+) \/ (\d+)$/.exec(str))) return put('Completed ' + r[1] + ' / ' + r[2]);
      if ((r = /^(\d+) 个物品$/.exec(str))) return put(r[1] + ' items');
      if ((r = /^基本操作\s+\((\d+)\/(\d+)\)$/.exec(str))) return put('Basic Controls (' + r[1] + '/' + r[2] + ')');
      if ((r = /^PVP：(.+)$/.exec(str))) return put('PVP: ' + this.t(r[1]));
      if ((r = /^最多 (\d+) 字$/.exec(str))) return put('up to ' + r[1] + ' characters');
      if ((r = /^(.+) 的世界$/.exec(str))) return put(this.t(r[1]) + "'s world");
      if ((r = /^(.+)个物品$/.exec(str))) return put(this.t(r[1]) + ' items');
      // 顿号列表：逐项翻
      if (str.indexOf('、') > 0) {
        const parts = str.split('、').map(x => this.t(x));
        if (parts.some((x, i) => x !== str.split('、')[i])) return put(parts.join(', '));
      }
      // 「标签：值」这种拼接串：标签和值都翻
      const i = str.indexOf('：');
      if (i > 0) {
        const head = str.slice(0, i), rest = str.slice(i + 1);
        const h = this.t(head);
        if (h !== head) return put(h + ': ' + this.t(rest));
      }
      const k2 = str.indexOf(' · ');
      if (k2 > 0) {
        const a = str.slice(0, k2), b = str.slice(k2 + 3);
        const ta = this.t(a), tb = this.t(b);
        if (ta !== a || tb !== b) return put(ta + ' · ' + tb);
      }
      let ru = /^未知的物品：(.+)$/.exec(str);
      if (ru) return put('Unknown item: ' + ru[1]);
      // 标题 + 页码：「物品栏操作  (2/16)」
      let rp = /^(.+?)\s+\((\d+)\/(\d+)\)$/.exec(str);
      if (rp) {
        const tt = this.t(rp[1]);
        if (tt !== rp[1]) return put(tt + '  (' + rp[2] + '/' + rp[3] + ')');
      }
      // 半角括号里的补充说明
      let rq = /^(.+?)\s*\((.+)\)$/.exec(str);
      if (rq) {
        const a = this.t(rq[1]), b2 = this.t(rq[2]);
        if (a !== rq[1] || b2 !== rq[2]) return put(a + ' (' + b2 + ')');
      }
      // 方括号里的名字
      let rb = /^(.*)\[([^\]]+)\](.*)$/.exec(str);
      if (rb) {
        const mid = this.t(rb[2]);
        if (mid !== rb[2]) return put(rb[1] + '[' + mid + ']' + this.t(rb[3]));
      }
      const j = str.indexOf('（');
      if (j > 0 && str.endsWith('）')) {
        const head = str.slice(0, j), rest = str.slice(j + 1, -1);
        const h = this.t(head);
        if (h !== head) return put(h + ' (' + this.t(rest) + ')');
      }
      const mx = this.mix(str);
      if (mx !== str && !/[\u4e00-\u9fff]/.test(mx)) return put(mx);
      return put(str);
    }
    return put(finish(en));
  },

  async setLang(code) {
    code = this.normalize(code) || 'en_us';
    this.code = code;
    if (code !== 'en_us' && code !== 'zh_cn') await this.loadPack(code);
    this.saveSettings({ lang: code });
    try { localStorage.setItem('tinymc.lang', code); } catch (e) {}
    this.cache.clear();
    if (typeof Font !== 'undefined' && Font.cache) Font.cache.clear();
    this.refreshUI();
    return code;
  },

  refreshUI() {
    const g = typeof game !== 'undefined' ? game : null;
    if (!g || !g.ui) return;
    const scr = g.ui.screen;
    if (!scr) return;
    try {
      if (typeof scr.layout === 'function') { scr.layout(); }
    } catch (e) {}
  },

  snapshot() {
    return { code: this.code, langs: this.langs.map(l => l.code + ':' + l.name), failed: this.failed.slice(), bridge: Object.keys(this.en).length };
  }
};

// ---------------------------------------------------------------------------
// 语言选择界面（原版「语言…」界面）
// ---------------------------------------------------------------------------
function makeLanguageScreen(game, parent) {
  class LanguageScreen extends MenuScreen {
    constructor() {
      super(game, '语言');
      this.parent = parent;
      this.page = 0;
      this.cols = 2;
      this.rows = 7;
      this.titleY = 12;
    }
    perPage() { return this.cols * this.rows; }
    pages() { return Math.max(1, Math.ceil(I18N.langs.length / this.perPage())); }
    layout() {
      const u = game.ui, cx = u.w / 2;
      const list = I18N.langs;
      const per = this.perPage();
      if (this.page >= this.pages()) this.page = this.pages() - 1;
      const start = this.page * per;
      this.widgets = [];
      const top = 40, w = 150, h = 20, gap = 4;
      for (let i = 0; i < per && start + i < list.length; i++) {
        const l = list[start + i];
        const col = i % this.cols, row = Math.floor(i / this.cols);
        const cur = l.code === I18N.code;
        this.widgets.push({
          x: cx - 155 + col * 160,
          y: top + row * 24,
          w, h,
          label: (cur ? '✓ ' : '') + l.name + (cur ? '' : ''),
          enabled: !cur,
          tip: cur ? ['当前语言'] : [l.code],
          onClick: async () => {
            await I18N.setLang(l.code);
            if (this.parent) game.ui.open(makeLanguageScreen(game, this.parent));
            else this.layout();
          }
        });
      }
      this.widgets.push({ x: cx - 155, y: u.h - 30, w: 100, h: 20, label: '← ' + (this.page > 0 ? '上一页' : ''), enabled: this.page > 0, onClick: () => { this.page = Math.max(0, this.page - 1); this.layout(); } });
      this.widgets.push({ x: cx + 55, y: u.h - 30, w: 100, h: 20, label: (this.page + 1 < this.pages() ? '下一页 ' : '') + '→', enabled: this.page + 1 < this.pages(), onClick: () => { this.page = Math.min(this.pages() - 1, this.page + 1); this.layout(); } });
      const bw = 150;
      this.widgets.push({ x: cx - bw / 2, y: u.h - 56, w: bw, h: 20, label: '完成', onClick: () => this.back() });
      this.widgets.push({ x: cx - bw / 2, y: u.h - 82, w: bw, h: 20, label: '导入语言包…', onClick: () => this.pickFile() });
    }
    pickFile() {
      let inp = document.getElementById('tm-lang-file');
      if (!inp) {
        inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.lang,.properties,text/plain';
        inp.id = 'tm-lang-file';
        inp.style.display = 'none';
        document.body.appendChild(inp);
      }
      inp.value = '';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        try {
          const r = await I18N.importFile(f);
          this.notice = '已导入 ' + r.name + '（' + r.n + ' 条）';
        } catch (e) {
          this.notice = '导入失败：文件里没有「键=值」';
        }
        game.ui.open(makeLanguageScreen(game, this.parent));
      };
      inp.click();
    }
    back() { if (this.parent) game.ui.open(this.parent); else game.ui.close(); }
    onEsc() { this.back(); }
    mouseDown(ui, mx, my, b) { super.mouseDown(ui, mx, my, b); }
  }
  return new LanguageScreen();
}

// 覆盖 Font 的测量与绘制：所有 UI 文本都从这里过，翻译一处即可全局生效
(function hookFont() {
  if (typeof Font === 'undefined') return;
  const w0 = Font.width, d0 = Font.drawRaw;
  Font.width = function (s) { return w0.call(this, typeof I18N !== 'undefined' ? I18N.t(s) : s); };
  Font.drawRaw = function (ctx, s, x, y, c) { return d0.call(this, ctx, typeof I18N !== 'undefined' ? I18N.t(s) : s, x, y, c); };
  if (typeof window !== 'undefined') window.I18N = I18N;
})();

// 语言被切换后，已打开的界面文字也要立刻变（交给 setLang 的 refreshUI）

// 启动即加载语言（默认英文；存档里改过就用存档的语言）
if (typeof window !== 'undefined') { setTimeout(() => { I18N.init().catch(() => {}); }, 0); }
