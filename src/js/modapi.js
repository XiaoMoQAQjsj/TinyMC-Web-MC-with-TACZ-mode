'use strict';

// ---------------------------------------------------------------------------
// TinyMC 模组接口 (the mod SDK's API, 2026-11-09): a stable surface for mods made outside this project - by other
// people's or other models' agents with the SDK package (tools/modsdk) - so they never touch the game's own globals.
//   - data side, TinyMC.data(id, def): blocks, items, recipes, ores, textures. Runs in the page and in the terrain /
//     mesh workers (their data.js), so it only adds data: ids come from the installer (tools/modsdk/install_mod.js
//     writes them before the mod's own data.js, TinyMC._prelude), textures are the mod's textures/*.png
//   - code side, TinyMC.code(id, fn): events (tick, breaking, placing, using, attacking, the HUD ...), commands, keys,
//     the world, the player, a per-world store, simple menus. Page only, single player only (rooms are vanilla).
// Every handler of a mod runs guarded: its error is logged as [模组 id] and told once in the chat, the game goes on.
// The built-in mods (tconstruct, veinminer, nightvision) don't use it; it doesn't change anything for them.
// ---------------------------------------------------------------------------
(function () {
  const S = self,
    inPage = typeof window !== 'undefined' && typeof document !== 'undefined';
  const MOD_ID = /^[a-z][a-z0-9_]{1,31}$/;
  // 模组包的存储键（全小写）；改名前用过的旧键在下面并进来
  const MOD_KEY = 'tinymc-usermods', LEGACY_MOD_KEYS = ['yymc-usermods', 'TinyMC-usermods'];
  const O = S.TinyMC = S.TinyMC || {};
  // ---- 模组音效播放器：WebAudio 预解码 + 声部上限，失败时回退到预加载的 <audio> 池 ----
  // 之前每次 new Audio(url).play()：首帧没预加载容易丢音；全自动连发堆很多长尾音；切枪后上一把枪的长尾
  // 还会盖到新枪的枪声上（听起来像沙鹰用了 AK 的声音）。这里统一预加载 + 限制同文件并发 + 切枪 stopAll。
  const MOD_SND = (() => {
    let ctx = null, unlocked = false;
    const bufs = {}, loads = {}, voices = {}, htmlPool = {}, htmlActive = [];
    const MAX_VOICES = 4;
    function getCtx() {
      if (ctx || !inPage) return ctx;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        ctx.onstatechange = () => { if (ctx && ctx.state === 'running') unlocked = true; };
        const unlock = () => { try { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); } catch (e) {} };
        window.addEventListener('pointerdown', unlock, true);
        window.addEventListener('touchstart', unlock, true);
        window.addEventListener('keydown', unlock, true);
        window.addEventListener('mousedown', unlock, true);
      } catch (e) { ctx = null; }
      return ctx;
    }
    function volOf(v) {
      const sv = (typeof Sound !== 'undefined' && Sound && Sound.volume != null) ? Sound.volume : 1;
      const x = (v == null ? 1 : v) * (isFinite(sv) ? sv : 1);
      return x < 0 ? 0 : x > 1 ? 1 : x;
    }
    function loadBuffer(url) {
      if (!url || bufs[url] || loads[url]) return loads[url] || null;
      if (!inPage) return null;
      const c = getCtx(); if (!c || typeof fetch !== 'function' || !c.decodeAudioData) return null;
      loads[url] = fetch(url).then(r => {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.arrayBuffer();
      }).then(ab => new Promise((res, rej) => {
        // 老 Safari 的 decodeAudioData 回调式；Chrome 同时支持 Promise
        let done = false;
        const ok = b => { if (done) return; done = true; bufs[url] = b; res(b); };
        const bad = e => { if (done) return; done = true; rej(e || new Error('decode')); };
        try {
          const p = c.decodeAudioData(ab, ok, bad);
          if (p && typeof p.then === 'function') p.then(ok, bad);
        } catch (e) { bad(e); }
      })).catch(() => { delete loads[url]; return null; });
      return loads[url];
    }
    function ensureHtml(url) {
      if (!inPage || htmlPool[url]) return;
      try {
        const a = new Audio(url);
        a.preload = 'auto';
        try { a.load(); } catch (e) {}
        htmlPool[url] = [a];
      } catch (e) {}
    }
    function stopSource(src) { try { src.stop(); } catch (e) {} try { src.disconnect(); } catch (e) {} }
    function playBuffer(url, vol, rate) {
      const c = getCtx(); const buf = bufs[url];
      if (!c || !buf) return false;
      if (c.state !== 'running') { try { c.resume().catch(() => {}); } catch (e) {} }
      const list = voices[url] || (voices[url] = []);
      while (list.length >= MAX_VOICES) { const old = list.shift(); stopSource(old); }
      try {
        const src = c.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate;
        const g = c.createGain();
        g.gain.value = vol;
        src.connect(g); g.connect(c.destination);
        src.onended = () => { try { g.disconnect(); } catch (e) {} const i = list.indexOf(src); if (i >= 0) list.splice(i, 1); };
        list.push(src);
        src.start(0);
        return true;
      } catch (e) { const i = list.indexOf(null); return false; }
    }
    function playHtml(url, vol, rate) {
      try {
        ensureHtml(url);
        const pool = htmlPool[url]; if (!pool || !pool.length) return false;
        let a = null;
        for (let i = 0; i < pool.length; i++) if (pool[i].paused || pool[i].ended) { a = pool[i]; break; }
        if (!a) {
          const base = pool[0];
          try { a = base.cloneNode(true); } catch (e) { a = base; }
          pool.push(a);
          if (pool.length > MAX_VOICES) pool.splice(1, 1);
        }
        a.volume = vol;
        try { a.preservesPitch = false; a.mozPreservesPitch = false; a.webkitPreservesPitch = false; } catch (e) {}
        a.playbackRate = rate;
        try { a.currentTime = 0; } catch (e) {}
        const pr = a.play();
        if (pr && pr.catch) pr.catch(() => {});
        htmlActive.push(a);
        while (htmlActive.length > 16) { const x = htmlActive.shift(); try { x.pause(); } catch (e) {} }
        return true;
      } catch (e) { return false; }
    }
    function play(url, volume, pitch) {
      if (!url) return;
      const vol = volOf(volume);
      let rate = pitch ? +pitch : 1;
      if (!isFinite(rate)) rate = 1;
      rate = Math.max(0.5, Math.min(2, rate));
      if (playBuffer(url, vol, rate)) return;
      ensureHtml(url);
      if (!loads[url]) loadBuffer(url);
      playHtml(url, vol, rate);
    }
    function preload(url) {
      if (!url) return;
      ensureHtml(url);
      loadBuffer(url);
    }
    function stopAll() {
      for (const k in voices) { const l = voices[k]; while (l.length) stopSource(l.shift()); }
      for (const k in htmlPool) for (const a of htmlPool[k]) { try { a.pause(); a.currentTime = 0; } catch (e) {} }
      htmlActive.length = 0;
    }
    function debug() {
      let active = 0;
      for (const k in voices) active += voices[k].length;
      return {
        ctx: ctx ? ctx.state : 'none',
        loading: Object.keys(loads).length,
        ready: Object.keys(bufs).length,
        failed: Object.keys(loads).filter(k => !bufs[k]).length,
        active,
        urls: Object.keys(bufs)
      };
    }
    return { play, preload, stopAll, debug, volOf };
  })();
  O._soundDebug = MOD_SND.debug;
  O.version = 1;
  O.mods = O.mods || {}; // id -> { id, files, ids, textures, def, tiles, blocks:[keys], items:[keys], code }
  O.errors = O.errors || []; // [{ mod, where, message, stack, at }] (agents read it: TinyMC.errors)
  O._tpHandlers = O._tpHandlers || []; // 模组接管第三人称手持物的绘制：fn(am, stack, e, lt, env, r, left) 返回 true 表示已画
  // 旧键里的模组（更早的 yymc-usermods、上一版的 TinyMC-usermods；导入框现在只写 tinymc-usermods）：并进来，
  // 旧键留着不动
  if (inPage) try {
    const seen = new Set();
    for (const k of LEGACY_MOD_KEYS) {
      const list = JSON.parse(localStorage.getItem(k) || '[]') || [];
      for (const m of list) if (m && m.id && !seen.has(m.id)) {
        seen.add(m.id);
        (O.legacy = O.legacy || []).push(m);
      }
    }
  } catch (e) {}
  // 页面外壳里内联的模组加载器读这个键（W._savedGetItem 与 localStorage 一起）：默认只有自己导入的模组
  O.userMods = function () {
    if (!inPage) return [];
    let own = [];
    try {
      own = JSON.parse(localStorage.getItem(MOD_KEY) || '[]') || [];
    } catch (e) {}
    const seen = new Set(own.map(m => m && m.id));
    return own.concat((O.legacy || []).filter(m => !seen.has(m.id)));
  };
  const mod = id => O.mods[id] || (O.mods[id] = {
    id,
    blocks: [],
    items: [],
    handlers: {},
    commands: [],
    keys: []
  });
  const fail = (id, where, e) => {
    const msg = String(e && e.message || e),
      last = O.errors[O.errors.length - 1];
    // (the same error again - a tick handler's, 20 a second - is counted, not listed again)
    if (last && last.mod === id && last.where === where && last.message === msg) {
      last.count++;
      last.at = Date.now();
      return;
    }
    O.errors.push({
      mod: id,
      where,
      message: msg,
      stack: e && e.stack ? String(e.stack) : '',
      at: Date.now(),
      count: 1
    });
    if (O.errors.length > 200) O.errors.shift();
    try {
      console.error('[模组 ' + id + '] ' + where + '：' + msg, e);
    } catch (x) {}
    fail.tell(id, where, msg);
  };
  // (told once per mod and place in the chat, so a broken tick handler doesn't flood it; before a world is open -
  // a mod's code starting - it waits for one)
  fail.told = new Set();
  fail.waiting = [];
  fail.tell = (id, where, msg) => {
    const g = S.game,
      k = id + '|' + where;
    if (!inPage || fail.told.has(k)) return;
    if (!(g && g.ui && g.ui.message && g.world && g.state === 'play')) {
      if (!fail.waiting.some(w => w[0] === id && w[1] === where)) fail.waiting.push([id, where, msg]);
      return;
    }
    fail.told.add(k);
    g.ui.message('[模组 ' + id + '] ' + where + ' 出错：' + msg.slice(0, 120), '#FF5555');
  };
  O._fail = fail;
  const guard = (id, where, fn, ...a) => {
    try {
      return fn(...a);
    } catch (e) {
      fail(id, where, e);
      return undefined;
    }
  };

  // ---- the installer's part: ids and texture files (tools/modsdk/install_mod.js puts it first in data.js) ----
  O._prelude = function (id, p) {
    const m = mod(id);
    m.ids = p.ids || {
      blocks: {},
      items: {}
    };
    m.textures = p.textures || [];
    m.version = p.version || '';
    m.name = p.name || id;
  };

  // ---- data side ---------------------------------------------------------------------------------------------
  const FACE_NAMES = ['west', 'east', 'down', 'up', 'north', 'south']; // (the game's face order; BLOCK_DATA tex is in it)
  const BLOCK_DISPLAY = {
    gui: {
      r: [30, 225, 0],
      t: [0, 0, 0],
      s: [0.625, 0.625, 0.625]
    },
    ground: {
      r: [0, 0, 0],
      t: [0, 3, 0],
      s: [0.25, 0.25, 0.25]
    },
    fixed: {
      r: [0, 0, 0],
      t: [0, 0, 0],
      s: [0.5, 0.5, 0.5]
    },
    firstperson_righthand: {
      r: [0, 45, 0],
      t: [0, 0, 0],
      s: [0.4, 0.4, 0.4]
    },
    firstperson_lefthand: {
      r: [0, 225, 0],
      t: [0, 0, 0],
      s: [0.4, 0.4, 0.4]
    },
    thirdperson_righthand: {
      r: [75, 45, 0],
      t: [0, 2.5, 0],
      s: [0.375, 0.375, 0.375]
    }
  };
  const ITEM_DISPLAY = {
    ground: {
      r: [0, 0, 0],
      t: [0, 2, 0],
      s: [0.5, 0.5, 0.5]
    },
    fixed: {
      r: [0, 180, 0],
      t: [0, 0, 0],
      s: [1, 1, 1]
    },
    firstperson_righthand: {
      r: [0, -90, 25],
      t: [1.13, 3.2, 1.13],
      s: [0.68, 0.68, 0.68]
    },
    thirdperson_righthand: {
      r: [0, 0, 0],
      t: [0, 3, 1],
      s: [0.55, 0.55, 0.55]
    },
    head: {
      r: [0, 180, 0],
      t: [0, 13, 7],
      s: [1, 1, 1]
    }
  };
  // (vanilla block / handheld write their own left hand - the game mirrors the right one where a model has none)
  const HANDHELD_DISPLAY = Object.assign({}, ITEM_DISPLAY, {
    firstperson_righthand: {
      r: [0, -90, 25],
      t: [1.13, 3.2, 1.13],
      s: [0.68, 0.68, 0.68]
    },
    thirdperson_righthand: {
      r: [0, -90, 55],
      t: [0, 4, 0.5],
      s: [0.85, 0.85, 0.85]
    },
    firstperson_lefthand: {
      r: [0, 90, -25],
      t: [1.13, 3.2, 1.13],
      s: [0.68, 0.68, 0.68]
    },
    thirdperson_lefthand: {
      r: [0, 90, -55],
      t: [0, 4, 0.5],
      s: [0.85, 0.85, 0.85]
    }
  });
  const TOOL_TYPES = ['pickaxe', 'axe', 'shovel', 'hoe', 'sword'];
  const ARMOR_SLOTS = {
    head: 0,
    chest: 1,
    legs: 2,
    feet: 3
  };
  const dataImpl = function (id, def) {
    var _r$xp, _r$time;
    if (!MOD_ID.test(id)) throw new Error('模组 id 不合规：' + id + '（小写字母开头，2-32 个小写字母 / 数字 / 下划线）');
    const m = mod(id);
    if (m.def) return; // (a page reloading the same script: once)
    m.def = def = def || {};
    if (!m.ids) throw new Error('模组 ' + id + ' 没有经过安装（缺少编号）：运行 node tools/install_mod.js');
    const own = k => k === id || k.startsWith(id + '_');
    const chk = (k, what) => {
      if (typeof k !== 'string' || !/^[a-z0-9_.-]+$/.test(k) || !own(k)) throw new Error(what + '「' + k + '」的名字要以「' + id + '_」开头，只用小写字母、数字、下划线、点或连字符');
    };
    // textures: the mod's textures/*.png in the installer's order, tiles from the next whole row of the texture strip
    // (the same in the page and the mesh worker: both run the vanilla assets and the mods in the same order)
    const texKey = n => id + ':' + n;
    m.tiles = {};
    if (S.ASSETS) {
      const A = S.ASSETS,
        at = Math.ceil(A.count / A.cols) * A.cols;
      m.textures.forEach((n, i) => {
        A.tiles[texKey(n)] = at + i;
        m.tiles[n] = at + i;
      });
      A.count = at + m.textures.length;
      if (m.textures.length) (A.extra || (A.extra = [])).push({
        files: m.textures.map(n => 'mods/' + id + '/textures/' + n + '.png'),
        at
      });
    }
    const tex = (n, where) => {
      if (n == null) return undefined;
      if (typeof n !== 'string') throw new Error(where + '：贴图名要是字符串');
      if (n.startsWith('minecraft:')) return n.slice(10); // (a vanilla tile by its name)
      if (!m.textures.includes(n)) throw new Error(where + '：没有贴图 textures/' + n + '.png');
      return texKey(n);
    };
    const models = {
      models: [],
      blocks: {},
      items: {}
    };
    const addModel = mdl => {
      models.models.push(mdl);
      return models.models.length - 1;
    };
    const variant = mi => ({
      variants: [[{}, [{
        m: mi,
        x: 0,
        y: 0,
        uvlock: false,
        w: 1
      }]]]
    });
    const face = (t, uv, cull) => ({
      uv: uv || [0, 0, 16, 16],
      tex: t,
      cull: cull || null,
      tint: -1,
      rot: 0
    });

    // ---- blocks ----
    const blocks = def.blocks || {};
    for (const k in blocks) {
      var _b$hardness, _b$needsTool;
      const b = blocks[k],
        where = '方块 ' + k;
      chk(k, '方块');
      const bid = m.ids.blocks[k];
      if (bid === undefined) throw new Error(where + ' 没有编号：改了方块以后要重新运行安装（node tools/install_mod.js）');
      const shape = b.shape || 'cube';
      const d = {
        key: k,
        id: bid,
        cn: String(b.name || k),
        hardness: (_b$hardness = b.hardness) !== null && _b$hardness !== void 0 ? _b$hardness : 1.5,
        sound: typeof b.sound === 'string' && /^[a-z_]+$/.test(b.sound) ? b.sound : 'stone'
      }; // (an unknown group sounds like a similar material - audio.js)
      if (b.tool) {
        if (!TOOL_TYPES.includes(b.tool)) throw new Error(where + '：tool 只能是 ' + TOOL_TYPES.join(' / '));
        d.tool = b.tool;
      }
      if (b.level) d.level = b.level | 0;
      if ((_b$needsTool = b.needsTool) !== null && _b$needsTool !== void 0 ? _b$needsTool : !!b.tool) d.needsTool = true;
      if (b.light) d.light = Math.max(0, Math.min(15, b.light | 0));
      if (b.slipperiness) d.slip = +b.slipperiness;
      if (b.climbable) d.climbable = true;
      if (b.fuel) d.fuel = b.fuel | 0;
      if (b.xp) d.xp = Array.isArray(b.xp) ? b.xp : [b.xp, b.xp];
      if (b.replaceable) d.replaceable = true;
      // drops: none, an item, or an item with a count range (like an ore)
      if (b.drops === 'none' || b.drops === null) d.drop = 'none';else if (typeof b.drops === 'string') d.drop = b.drops;else if (b.drops && b.drops.item) {
        var _b$drops$min, _ref, _b$drops$max;
        d.ore = b.drops.item;
        d.oreCount = [(_b$drops$min = b.drops.min) !== null && _b$drops$min !== void 0 ? _b$drops$min : 1, (_ref = (_b$drops$max = b.drops.max) !== null && _b$drops$max !== void 0 ? _b$drops$max : b.drops.min) !== null && _ref !== void 0 ? _ref : 1];
      }
      const textures = b.textures || {},
        all = tex(b.texture || textures.all, where);
      const faceTex = FACE_NAMES.map(f => tex(textures[f] || (f === 'up' ? textures.top : f === 'down' ? textures.bottom : textures.side) || b.texture || textures.all, where + ' 的 ' + f + ' 面'));
      if (shape === 'cube') {
        if (faceTex.some(t => !t)) throw new Error(where + '：方块要有 texture，或者 textures 里的 all / top / bottom / side / 各个面');
        d.kind = 'cube';
        d.tex = faceTex;
        d.particle = all || faceTex[0];
        if (b.transparent === 'cutout') d.cutout = true;else if (b.transparent) d.translucent = true;
        const mi = addModel({
          name: id + ':block/' + k,
          ao: true,
          gen: false,
          light: 'side',
          display: BLOCK_DISPLAY,
          elements: [{
            from: [0, 0, 0],
            to: [16, 16, 16],
            shade: true,
            faces: Object.fromEntries(FACE_NAMES.map((f, i) => [f, face(faceTex[i], null, f)]))
          }]
        });
        models.blocks[k] = variant(mi);
        models.items[k] = {
          m: mi
        };
      } else if (shape === 'cross') {
        if (!all) throw new Error(where + '：cross 形状要有 texture');
        d.kind = 'model';
        d.states = [{}];
        d.particle = all;
        d.nonsolid = true;
        if (b.plant !== false) d.plant = true;
        const pl = (from, to, fs) => ({
          from,
          to,
          shade: false,
          rot: {
            origin: [8, 8, 8],
            axis: 'y',
            angle: 45,
            rescale: true
          },
          faces: Object.fromEntries(fs.map(f => [f, face(all)]))
        });
        const mi = addModel({
          name: id + ':block/' + k,
          ao: false,
          gen: false,
          light: 'side',
          display: {},
          elements: [pl([0.8, 0, 8], [15.2, 16, 8], ['north', 'south']), pl([8, 0, 0.8], [8, 16, 15.2], ['west', 'east'])]
        });
        models.blocks[k] = variant(mi);
        models.items[k] = {
          m: addModel({
            name: id + ':item/' + k,
            ao: true,
            gen: true,
            light: 'front',
            display: ITEM_DISPLAY,
            layers: [all]
          })
        };
      } else if (shape === 'model') {
        // Minecraft-style elements: from / to in pixels (0-16), faces { north|south|east|west|up|down: { texture, uv, cullface, rotation } },
        // an element's rotation { origin, axis, angle (-45..45, steps of 22.5), rescale }
        const els = b.model && b.model.elements || [];
        const rawQuads = b.model && b.model.quads || [];
        if (!els.length && !rawQuads.length) throw new Error(where + '：model 形状要有 model.elements 或 model.quads');
        const quads = rawQuads.map((q, i) => {
          const qw = where + ' 第 ' + (i + 1) + ' 个网格面';
          if (!q || !Array.isArray(q.p) || q.p.length !== 4 || !Array.isArray(q.uv) || q.uv.length !== 4) throw new Error(qw + '：要有 4 个 p 和 4 个 uv');
          const p = q.p.map(pt => {
            if (!Array.isArray(pt) || pt.length !== 3 || pt.some(v => typeof v !== 'number' || !isFinite(v))) throw new Error(qw + '：p 要是 4 个 [x,y,z] 数字');
            return [+pt[0], +pt[1], +pt[2]];
          });
          const uv = q.uv.map(t => {
            if (!Array.isArray(t) || t.length !== 2 || t.some(v => typeof v !== 'number' || !isFinite(v))) throw new Error(qw + '：uv 要是 4 个 [u,v] 数字');
            if (t[0] < -1e-4 || t[0] > 1.0001 || t[1] < -1e-4 || t[1] > 1.0001) throw new Error(qw + '：uv 要在 0..1 内');
            return [+t[0], +t[1]];
          });
          return { p, uv, tex: tex(q.texture, qw), fullbright: !!q.fullbright };
        });
        const elements = els.map((e, i) => {
          const faces = {};
          for (const f in e.faces || {}) {
            const fd = e.faces[f],
              fn = f === 'bottom' ? 'down' : f === 'top' ? 'up' : f;
            if (!FACE_NAMES.includes(fn)) throw new Error(where + ' 第 ' + (i + 1) + ' 个元件：面名 ' + f + ' 不对');
            faces[fn] = {
              uv: fd.uv || null,
              tex: fd.texture ? tex(fd.texture, where + ' 第 ' + (i + 1) + ' 个元件的 ' + f + ' 面') : all,
              cull: fd.cullface || null,
              tint: -1,
              rot: fd.rotation || 0
            };
            if (!faces[fn].uv) {
              // (vanilla's default uv: the element's own bounds on that face)
              const [x0, y0, z0] = e.from,
                [x1, y1, z1] = e.to;
              faces[fn].uv = fn === 'up' || fn === 'down' ? [x0, z0, x1, z1] : fn === 'north' || fn === 'south' ? [x0, 16 - y1, x1, 16 - y0] : [z0, 16 - y1, z1, 16 - y0];
            }
          }
          const r = e.rotation ? {
            origin: e.rotation.origin || [8, 8, 8],
            axis: e.rotation.axis || 'y',
            angle: e.rotation.angle || 0,
            rescale: !!e.rescale || !!e.rotation.rescale
          } : undefined;
          return Object.assign({
            from: e.from,
            to: e.to,
            shade: e.shade !== false,
            faces
          }, r ? {
            rot: r
          } : {});
        });
        d.kind = 'model';
        d.states = [{}];
        d.particle = all || (elements.length ? elements[0].faces[Object.keys(elements[0].faces)[0]].tex : quads[0].tex);
        if (b.solid === false) d.nonsolid = true;
        if (b.transparent === true) d.translucent = true;
        const mi = addModel({
          name: id + ':block/' + k,
          ao: b.ambientOcclusion !== false,
          gen: false,
          light: 'side',
          display: BLOCK_DISPLAY,
          elements,
          quads
        });
        models.blocks[k] = variant(mi);
        models.items[k] = {
          m: mi
        };
      } else throw new Error(where + '：shape 只能是 cube / cross / model');
      if (S.BLOCK_DATA) S.BLOCK_DATA.push(d);
      m.blocks.push(k);
      // its item (a block always has one, unless noItem)
      if (!b.noItem && S.ITEM_DATA) S.ITEM_DATA.push({
        key: k,
        stack: b.stack || 64,
        tab: id
      });
      m.blockOpts = m.blockOpts || {};
      m.blockOpts[k] = b;
    }

    // ---- items ----
    const items = def.items || {};
    for (const k in items) {
      const it = items[k],
        where = '物品 ' + k;
      chk(k, '物品');
      if (blocks[k]) throw new Error(where + '：和方块同名（方块已经自带物品）');
      const iid = m.ids.items[k];
      if (iid === undefined) throw new Error(where + ' 没有编号：改了物品以后要重新运行安装（node tools/install_mod.js）');
      const t = tex(it.texture, where);
      if (!t) throw new Error(where + '：要有 texture');
      const d = {
        key: k,
        id: iid,
        cn: String(it.name || k),
        stack: it.durability || it.tool || it.armor ? 1 : Math.max(1, Math.min(64, it.stack || 64)),
        tab: id,
        tex: t
      };
      if (it.durability) d.dur = it.durability | 0;
      if (it.places) d.places = it.places;
      if (it.glint) d.glint = true;
      if (it.rarity) d.rar = it.rarity;
      if (it.food) d.food = Array.isArray(it.food) ? it.food : [it.food.hunger || 1, it.food.saturation || 0];
      if (it.attack) {
        d.atk = +it.attack;
        d.aspd = +(it.attackSpeed || 1.6);
      }
      if (S.ITEM_DATA) S.ITEM_DATA.push(d);
      m.items.push(k);
      models.items[k] = {
        m: addModel({
          name: id + ':item/' + k,
          ao: true,
          gen: true,
          light: 'front',
          display: it.tool ? HANDHELD_DISPLAY : ITEM_DISPLAY,
          layers: [t]
        })
      };
      m.itemOpts = m.itemOpts || {};
      m.itemOpts[k] = it;
    }
    (S.MOD_VMODELS || (S.MOD_VMODELS = [])).push(models);
    if (S.Mods && S.Mods.register) S.Mods.register(id, {
      name: m.name,
      blocks: m.blocks.length,
      items: m.items.length,
      tiles: m.textures.length
    });

    // ---- recipes ----
    if (S.RECIPE_DATA) {
      const R = S.RECIPE_DATA,
        ing = v => typeof v === 'string' ? v.replace(/^minecraft:/, '') : Array.isArray(v) ? v.map(ing) : v;
      for (const [i, r] of (def.recipes || []).entries()) {
        const where = '第 ' + (i + 1) + ' 个配方',
          res = r.result && String(r.result).replace(/^minecraft:/, '');
        if (!res) throw new Error(where + '：要有 result');
        switch (r.type) {
          case 'shaped':
            {
              if (!Array.isArray(r.pattern) || !r.pattern.length || r.pattern.length > 3 || r.pattern.some(row => typeof row !== 'string' || row.length > 3 || row.length !== r.pattern[0].length)) throw new Error(where + '：pattern 是 1-3 行、每行一样长（1-3 个字符）');
              const keys = {};
              for (const c in r.key || {}) keys[c] = ing(r.key[c]);
              R.crafting.push(['s', res, r.count || 1, r.pattern, keys]);
              break;
            }
          case 'shapeless':
            {
              const list = (r.ingredients || []).map(ing);
              if (!list.length || list.length > 9) throw new Error(where + '：ingredients 要有 1-9 个');
              R.crafting.push(['l', res, r.count || 1, list]);
              break;
            }
          case 'smelting':
          case 'blasting':
          case 'smoking':
          case 'campfire_cooking':
            R.cooking.push([r.type, ing(r.input), res, (_r$xp = r.xp) !== null && _r$xp !== void 0 ? _r$xp : 0.1, (_r$time = r.time) !== null && _r$time !== void 0 ? _r$time : r.type === 'smelting' ? 200 : r.type === 'campfire_cooking' ? 600 : 100]);
            break;
          case 'stonecutting':
            R.stonecutting.push([ing(r.input), res, r.count || 1]);
            break;
          default:
            throw new Error(where + '：type 只能是 shaped / shapeless / smelting / blasting / smoking / campfire_cooking / stonecutting');
        }
      }
      // tags: an item joins vanilla's tag of that name (planks, logs ...) - recipes taking '#tag' take it too
      for (const t in def.tags || {}) {
        const n = t.replace(/^minecraft:/, '');
        R.tags[n] = [...new Set([...(R.tags[n] || []), ...def.tags[t]])];
      }
    }

    // ---- ores (vanilla's ore feature; the worldgen worker and the page both run this) ----
    if (S.WG_DATA && def.ores && def.ores.length && !S.WG_DATA['mod:' + id]) {
      const W = S.WG_DATA;
      W['mod:' + id] = true;
      const NETHER = ['nether_wastes', 'soul_sand_valley', 'crimson_forest', 'warped_forest', 'basalt_deltas'],
        END = ['the_end', 'end_highlands', 'end_midlands', 'small_end_islands', 'end_barrens'];
      const ALL = Object.keys(W.biome);
      def.ores.forEach((o, i) => {
        var _o$airExposure, _o$minY, _o$maxY;
        const where = '第 ' + (i + 1) + ' 种矿',
          dim = o.dimension || 'overworld';
        if (!o.block || !blocks[o.block]) throw new Error(where + '：block 要是这个模组自己的方块');
        const targets = dim === 'nether' ? [{
          state: {
            Name: o.block
          },
          target: {
            predicate_type: 'minecraft:tag_match',
            tag: 'minecraft:base_stone_nether'
          }
        }] : dim === 'end' ? [{
          state: {
            Name: o.block
          },
          target: {
            predicate_type: 'minecraft:block_match',
            block: 'minecraft:end_stone'
          }
        }] : [{
          state: {
            Name: o.block
          },
          target: {
            predicate_type: 'minecraft:tag_match',
            tag: 'minecraft:stone_ore_replaceables'
          }
        }, ...(o.deepslateBlock ? [{
          state: {
            Name: o.deepslateBlock
          },
          target: {
            predicate_type: 'minecraft:tag_match',
            tag: 'minecraft:deepslate_ore_replaceables'
          }
        }] : [])];
        const name = id + ':ore_' + i;
        W.configured_feature[name] = {
          type: 'minecraft:ore',
          config: {
            discard_chance_on_air_exposure: (_o$airExposure = o.airExposure) !== null && _o$airExposure !== void 0 ? _o$airExposure : 0,
            size: Math.max(1, Math.min(64, o.size || 8)),
            targets
          }
        };
        W.placed_feature[name] = {
          feature: name,
          placement: [{
            type: 'minecraft:count',
            count: Math.max(1, Math.min(64, o.perChunk || 8))
          }, {
            type: 'minecraft:in_square'
          }, {
            type: 'minecraft:height_range',
            height: {
              type: o.distribution === 'triangle' ? 'minecraft:trapezoid' : 'minecraft:uniform',
              min_inclusive: {
                absolute: (_o$minY = o.minY) !== null && _o$minY !== void 0 ? _o$minY : -64
              },
              max_inclusive: {
                absolute: (_o$maxY = o.maxY) !== null && _o$maxY !== void 0 ? _o$maxY : 64
              }
            }
          }, {
            type: 'minecraft:biome'
          }]
        };
        const biomes = o.biomes ? o.biomes.map(b => b.replace(/^minecraft:/, '')) : dim === 'nether' ? NETHER : dim === 'end' ? END : ALL.filter(b => !NETHER.includes(b) && !END.includes(b) && b !== 'the_void');
        for (const b of biomes) {
          const bf = W.biome[b] && W.biome[b].features;
          if (!bf) continue;
          while (bf.length <= 6) bf.push([]); // (6: underground_ores)
          if (!bf[6].includes(name)) bf[6].push(name);
        }
      });
    }
  };
  // (an error in a mod's data is recorded, not thrown: thrown in a worker's importScripts it would stop the terrain)
  O.data = function (id, def) {
    try {
      dataImpl(id, def);
    } catch (e) {
      fail(id, '数据（data.js）', e);
    }
  };

  // ---- the page, once the vanilla blocks and items exist (mods_code.js calls it before the mods' code.js) ----
  O._finish = function () {
    if (O._finished) return;
    O._finished = true;
    for (const id in O.mods) {
      const m = O.mods[id];
      if (!m.def) continue;
      guard(id, '加载', () => {
        for (const k of m.blocks) {
          const b = m.blockOpts[k],
            B = BLOCKS[BID[k]];
          if (!B) continue;
          if (b.gravity) B.gravity = true;
        }
        for (const k of m.items) {
          const it = m.itemOpts[k],
            I = ITEMS[ITEM_KEY[k]];
          if (!I) continue;
          if (it.tool) {
            var _it$tool$level, _it$tool$speed;
            const ty = it.tool.type || it.tool;
            if (!TOOL_TYPES.includes(ty)) throw new Error('物品 ' + k + '：tool.type 只能是 ' + TOOL_TYPES.join(' / '));
            I.tool = {
              type: ty,
              level: (_it$tool$level = it.tool.level) !== null && _it$tool$level !== void 0 ? _it$tool$level : 2,
              speed: (_it$tool$speed = it.tool.speed) !== null && _it$tool$speed !== void 0 ? _it$tool$speed : 6
            };
            if (ty === 'sword') I.tool.speed = 1.5;
          }
          if (it.attack) {
            I.attack = +it.attack;
            I.attackSpeed = +(it.attackSpeed || 1.6);
          }
          if (it.durability) I.durability = it.durability | 0;
          if (it.food) I.food = Array.isArray(it.food) ? it.food : [it.food.hunger || 1, it.food.saturation || 0];
          if (it.alwaysEdible && typeof ALWAYS_EDIBLE !== 'undefined') ALWAYS_EDIBLE.add(k);
          if (it.fuel) I.fuel = it.fuel | 0;
          if (it.armor) {
            const slot = ARMOR_SLOTS[it.armor.slot];
            if (slot === undefined) throw new Error('物品 ' + k + '：armor.slot 只能是 head / chest / legs / feet');
            I.armor = {
              slot,
              points: it.armor.points || 0,
              tough: it.armor.toughness || 0,
              mat: it.armor.mat || 'iron'
            };
          }
          if (it.enchantability) I.enchantability = it.enchantability;
          if (it.repairWith) I.repair = it.repairWith;
        }
        // its creative tab (after vanilla's and the other mods')
        const tabDef = m.def.tab || {},
          all = [...m.blocks, ...m.items],
          customTabs = Array.isArray(m.def.creativeTabs) ? m.def.creativeTabs : null;
        if (customTabs && customTabs.length) {
          if (typeof CREATIVE_TABS !== 'undefined') for (const ct of customTabs) {
            if (!ct || !Array.isArray(ct.items)) continue;
            const tid = id + ':' + (ct.id || ct.name || 'tab');
            if (CREATIVE_TABS.some(t => t.id === tid)) continue;
            const list = ct.items.filter(k => ITEM_KEY[k] !== undefined);
            if (!list.length) continue;
            CREATIVE_TABS.push({
              id: tid,
              name: ct.name || m.name || id,
              icon: ct.icon && ITEM_KEY[ct.icon] !== undefined ? ct.icon : list[0],
              newPage: !!ct.newPage,
              get items() {
                return list;
              }
            });
          }
        } else if (all.length && typeof CREATIVE_TABS !== 'undefined' && !CREATIVE_TABS.some(t => t.id === id)) CREATIVE_TABS.push({
          id,
          name: tabDef.name || m.name || id,
          icon: tabDef.icon && ITEM_KEY[tabDef.icon] !== undefined ? tabDef.icon : all[0],
          get items() {
            return creativeTabItems(id);
          }
        });
      });
    }
    O._hook();
  };

  // ---- code side ---------------------------------------------------------------------------------------------
  // (y in the api is vanilla's - what F3 and commands show; inside, the world's y starts at 0: world.minY apart)
  const oy = g => g && g.world && g.world.minY || 0;
  const live = () => {
    const g = S.game;
    if (!g || !g.world || g.state !== 'play' || g.net) return null;
    // 本地房间的客人也要跑模组 tick/hud/按键：否则 TACZ 这类纯客户端表现模组在客机上整个失效
    // （枪不开火、不消耗备弹、不播动画）。世界写入仍由本机 p2p 层转发/校正。
    if (g.p2pGuest && g.p2pGuest.state !== 'joined') return null;
    return g;
  };
  const keyAt = (g, x, y, z) => {
    const id = g.world.getBlock(x, y, z);
    return id ? BLOCKS[id] ? BLOCKS[id].key : 'unknown' : 'air';
  };
  const stackInfo = st => st && ITEMS[st.id] ? {
    item: ITEMS[st.id].key,
    count: st.count,
    damage: st.dmg || 0
  } : null;
  const blockId = k => {
    const id = BID[String(k).replace(/^minecraft:/, '')];
    if (id === undefined) throw new Error('没有这个方块：' + k);
    return id;
  };
  const itemId = k => {
    const id = ITEM_KEY[String(k).replace(/^minecraft:/, '')];
    if (id === undefined) throw new Error('没有这个物品：' + k);
    return id;
  };
  // the events every mod can listen to: { name: [ [mod id, fn], ... ] }
  const H = {};
  const emit = (name, ev) => {
    const list = H[name];
    if (!list) return ev;
    for (const [id, fn] of list) {
      guard(id, name + ' 事件', fn, ev);
      if (ev.cancelled) break;
    }
    return ev;
  };
  const make = o => {
    o.cancelled = false;
    o.cancel = () => {
      o.cancelled = true;
    };
    return o;
  };
  O._hook = function () {
    if (!inPage || O._hooked) return;
    O._hooked = true;
    const G = Game.prototype;
    // tick (20 a second, playing a single-player world, not paused)
    const tk = G.tick;
    G.tick = function () {
      const r = tk.apply(this, arguments);
      if (live() === this && !(this.ui.screen && this.ui.screen.pauses)) {
        emit('tick', {
          tick: this.tickCount
        });
        for (const t of O._timers) if (this.tickCount % t.every === 0) guard(t.mod, '定时器', t.fn);
        for (const k of O._keys) {
          const d = typeof bindDown === 'function' && !this.ui.screen && bindDown(this, k.bind);
          if (d && !k.was) guard(k.mod, '按键 ' + k.name, k.down);
          if (!d && k.was && k.up) guard(k.mod, '按键 ' + k.name, k.up);
          k.was = d;
        }
      }
      return r;
    };
    // breaking a block by the player (before: cancel keeps it; after: blockBroken)
    const bb = G.breakBlock;
    G.breakBlock = function (x, y, z, natural, silent) {
      if (natural || live() !== this || !(H.blockBreak || H.blockBroken)) return bb.apply(this, arguments);
      const id = this.world.getBlock(x, y, z);
      if (!id) return bb.apply(this, arguments);
      const ev = emit('blockBreak', make({
        x,
        y: y + oy(this),
        z,
        block: keyAt(this, x, y, z),
        held: stackInfo(this.player.inv.held)
      }));
      if (ev.cancelled) return;
      const r = bb.apply(this, arguments);
      if (!this.world.getBlock(x, y, z)) emit('blockBroken', {
        x,
        y: y + oy(this),
        z,
        block: ev.block
      });
      return r;
    };
    // a block placed by the player
    const pa = G.placeAt;
    G.placeAt = function (x, y, z, id) {
      const r = pa.apply(this, arguments);
      if (live() === this && H.blockPlace) emit('blockPlace', {
        x,
        y: y + oy(this),
        z,
        block: BLOCKS[id] ? BLOCKS[id].key : 'unknown'
      });
      return r;
    };
    // right click: a mod's block (useBlock), a mod's item (useItem), then the generic 'use' event, then vanilla
    const us = G.use;
    G.use = function () {
      if (live() !== this) return us.apply(this, arguments);
      const p = this.player,
        t = this.target,
        held = p.inv.held,
        hk = held && ITEMS[held.id] ? ITEMS[held.id].key : null;
      const swing = () => {
        p.swing();
        this.useCd = 4;
      };
      if (t && !p.sneaking && !this.targetEntity) {
        const k = BLOCKS[t.id] && BLOCKS[t.id].key,
          f = O._useBlock[k];
        if (f) {
          const ev = make({
            x: t.pos[0],
            y: t.pos[1] + oy(this),
            z: t.pos[2],
            face: FACE_NAMES[t.face],
            block: k,
            held: stackInfo(held)
          });
          guard(f.mod, '使用方块 ' + k, f.fn, ev);
          if (!ev.cancelled) {
            swing();
            return;
          }
        }
      }
      if (hk && O._useItem[hk]) {
        const f = O._useItem[hk],
          ev = make({
            item: hk,
            held: stackInfo(held),
            target: t && !this.targetEntity ? {
              x: t.pos[0],
              y: t.pos[1] + oy(this),
              z: t.pos[2],
              face: FACE_NAMES[t.face],
              block: BLOCKS[t.id] && BLOCKS[t.id].key
            } : null,
            entity: this.targetEntity ? entInfo(this.targetEntity) : null
          });
        guard(f.mod, '使用物品 ' + hk, f.fn, ev);
        if (!ev.cancelled) {
          swing();
          return;
        }
      }
      if (H.use) {
        const ev = emit('use', make({
          held: stackInfo(held),
          target: t && !this.targetEntity ? {
            x: t.pos[0],
            y: t.pos[1] + oy(this),
            z: t.pos[2],
            face: FACE_NAMES[t.face],
            block: BLOCKS[t.id] && BLOCKS[t.id].key
          } : null,
          entity: this.targetEntity ? entInfo(this.targetEntity) : null
        }));
        if (ev.handled || ev.cancelled) {
          swing();
          return;
        }
      }
      return us.apply(this, arguments);
    };
    // the player hitting an entity (cancel: no hit)
    const at = G.attack;
    G.attack = function (e) {
      if (live() !== this || !H.attack) return at.apply(this, arguments);
      const ev = emit('attack', make({
        entity: entInfo(e),
        held: stackInfo(this.player.inv.held)
      }));
      if (ev.cancelled) return;
      return at.apply(this, arguments);
    };
    // a mob's death (any cause; byPlayer: killed by the player)
    if (typeof Mob !== 'undefined') {
      const md = Mob.prototype.die;
      // (also called by deaths that skip Mob.die, like a villager a zombie turns)
      const dv = Mob.modDeath = function (m, src) {
        const g = m.game;
        if (H.entityDeath && live() === g && !m._modDead) {
          m._modDead = true;
          emit('entityDeath', {
            entity: entInfo(m),
            byPlayer: !!(src && (src.attacker === g.player || src.player))
          });
        }
      };
      Mob.prototype.die = function (src) {
        const r = md.apply(this, arguments);
        dv(this, src);
        return r;
      };
    }
    // the player's death
    const pd = G.onPlayerDeath;
    if (pd) G.onPlayerDeath = function () {
      if (live() === this) emit('playerDeath', {});
      return pd.apply(this, arguments);
    };
    // a world opened (single player): worldLoad
    const lw = G.loadWorld;
    G.loadWorld = async function () {
      const r = await lw.apply(this, arguments);
      const g = this,
        wait = () => {
          if (live() === g) {
            for (const w of fail.waiting.splice(0)) fail.tell(...w);
            emit('worldLoad', {
              name: g.worldMeta && g.worldMeta.name,
              seed: g.worldMeta && g.worldMeta.seed
            });
          } else if (g.state !== 'title') setTimeout(wait, 200);
        };
      setTimeout(wait, 0);
      return r;
    };
    // the HUD: draw(ctx, width, height) after the game's own (ctx: a 2D canvas, the GUI's scaled pixels)
    if (typeof UI !== 'undefined' && UI.prototype.drawHUD) {
      const dh = UI.prototype.drawHUD;
      UI.prototype.drawHUD = function () {
        const r = dh.apply(this, arguments),
          g = this.game;
        if (H.hud && live() === g && !this.hideHud) for (const [id, fn] of H.hud) {
          this.ctx.save();
          guard(id, 'hud 绘制', fn, {
            ctx: this.ctx,
            width: this.w,
            height: this.h,
            text: (s, x, y, col) => Font.draw(this.ctx, String(s), x, y, col || '#FFFFFF'),
            textWidth: s => Font.width(String(s)),
            centerText: (s, x, y, col) => Font.center(this.ctx, String(s), x, y, col || '#FFFFFF')
          });
          this.ctx.restore();
        }
        return r;
      };
    }
  };
  O._timers = [];
  O._keys = [];
  O._useBlock = {};
  O._useItem = {};
  // ---- 模组设置页 + 可自定义按钮布局（模组设置 / 原版触屏布局编辑器接入） ----
  O._settingsEntries = {};
  O._touchSpecs = {};
  O._touchSpecOrder = [];
  const modSettingsEntry = function (id) {
    let e = O._settingsEntries[id];
    if (!e) {
      const m = mod(id);
      e = O._settingsEntries[id] = {
        id: id,
        title: (m.name || id),
        brief: '',
        lines: [],
        sliders: [],
        buttons: [],
        subpages: []
      };
    }
    return e;
  };
  O.modSettingsList = function () {
    const out = [];
    if (!O._settingsEntries) return out;
    for (const k in O._settingsEntries) {
      const e = O._settingsEntries[k];
      if (!e) continue;
      if (!e.title) e.title = mod(k).name || k;
      out.push(e);
    }
    return out;
  };
  const entInfo = e => e ? {
    type: e.type || (e === (S.game && S.game.player) ? 'player' : e.constructor && e.constructor.name),
    x: e.pos[0],
    y: e.pos[1] + oy(S.game),
    z: e.pos[2],
    health: e.health,
    _e: e
  } : null;

  // the api a mod's code gets (TinyMC.code(id, (api) => { ... }))
  function makeApi(id) {
    const m = mod(id);
    const g = () => S.game;
    const need = () => {
      const x = live();
      if (!x) throw new Error('现在不在单人世界里');
      return x;
    };
    const api = {
      id,
      // ---- events ----
      on(name, fn) {
        const ok = ['tick', 'blockBreak', 'blockBroken', 'blockPlace', 'use', 'attack', 'entityDeath', 'playerDeath', 'worldLoad', 'hud'];
        if (!ok.includes(name)) throw new Error('没有这个事件：' + name + '（可以用：' + ok.join(', ') + '）');
        (H[name] || (H[name] = [])).push([id, fn]);
        return api;
      },
      every(ticks, fn) {
        O._timers.push({
          mod: id,
          every: Math.max(1, ticks | 0),
          fn
        });
        return api;
      },
      onUseBlock(key, fn) {
        if (BID[key] === undefined) throw new Error('没有这个方块：' + key);
        O._useBlock[key] = {
          mod: id,
          fn
        };
        return api;
      },
      onUseItem(key, fn) {
        if (ITEM_KEY[key] === undefined) throw new Error('没有这个物品：' + key);
        O._useItem[key] = {
          mod: id,
          fn
        };
        return api;
      },
      // 物品栏界面内对槽位右键点击时的模组钩子（例如手持弹药盒右键弹药/空格存取弹药）
      onInventoryItemUse(fn) {
        if (typeof fn !== 'function') return api;
        if (!Array.isArray(O._invUseHandlers)) O._invUseHandlers = [];
        O._invUseHandlers = O._invUseHandlers.filter(h => h && h.mod !== id);
        O._invUseHandlers.push({ mod: id, fn });
        return api;
      },
      // ---- commands and keys ----
      command(name, opts, fn) {
        if (typeof opts === 'function') {
          fn = opts;
          opts = {};
        }
        if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('命令名只用小写字母、数字、下划线：' + name);
        if (typeof CMD_RUN === 'undefined') return api;
        if (CMD_RUN[name]) throw new Error('命令 /' + name + ' 已经有了');
        CMD_RUN[name] = function (ctx, args) {
          const r = guard(id, '命令 /' + name, fn, args, {
            say: (t, col) => this.ui.message(String(t), col || '#FFFFFF'),
            x: ctx.pos[0],
            y: ctx.pos[1] + oy(this),
            z: ctx.pos[2]
          });
          if (typeof r === 'string') this.ui.message(r, '#FFFFFF');
        };
        if (typeof CMDS_LOCAL !== 'undefined') CMDS_LOCAL.push([name, opts.usage || '/' + name, opts.description || '[' + (m.name || id) + ']', opts.suggest || []]);
        if (!opts.cheats) (S.CMD_FREE || (S.CMD_FREE = new Set())).add(name);
        return api;
      },
      key(name, label, defaultKey, down, up) {
        if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('按键名只用小写字母、数字、下划线：' + name);
        const bind = id + '.' + name;
        if (typeof KEYBIND_CATS !== 'undefined' && !KEY_DEFAULT[bind]) {
          let cat = KEYBIND_CATS.find(c => c[0] === (m.name || id));
          if (!cat) KEYBIND_CATS.push(cat = [m.name || id, []]);
          cat[1].push([bind, label, defaultKey || '']);
          KEY_DEFAULT[bind] = defaultKey || '';
          KEY_CN[bind] = label;
        }
        O._keys.push({
          mod: id,
          name,
          bind,
          down: down || (() => {}),
          up,
          was: false
        });
        return api;
      },
      // ---- talking to the player ----
      message(text, color) {
        const x = g();
        if (x && x.ui) x.ui.message(String(text), color || '#FFFFFF');
      },
      toast(title, sub, iconItem) {
        const x = g();
        if (x && x.ui) x.ui.toast(String(title), String(sub || ''), iconItem && ITEM_KEY[iconItem] !== undefined ? ITEM_KEY[iconItem] : undefined);
      },
      // a simple menu: { title, lines: [text ...], buttons: [{ label, onClick }] } (Esc closes it); returns close()
      menu(o) {
        const x = need();
        class ModMenu extends MenuScreen {
          constructor() {
            super(x, String(o.title || ''));
            this.titleY = 30;
          }
          layout() {
            const u = x.ui,
              cx = u.w / 2,
              bs = o.buttons || [],
              top = Math.max(60, Math.floor(u.h / 2 - 10));
            this.widgets = bs.map((b, i) => ({
              x: cx - 100,
              y: top + 24 * i + (o.lines || []).length * 0,
              w: 200,
              h: 20,
              label: String(b.label),
              onClick: () => guard(id, '菜单按钮', b.onClick || (() => api.closeMenu()))
            }));
            this.top = top;
          }
          drawExtra(ui) {
            (o.lines || []).forEach((t, i) => Font.center(ui.ctx, String(t), ui.w / 2, 50 + i * 11, '#FFFFFF'));
          }
          onEsc() {
            x.ui.close();
          }
        }
        x.ui.open(new ModMenu());
        return () => api.closeMenu();
      },
      closeMenu() {
        const x = g();
        if (x && x.ui.screen) x.ui.close();
      },
      // any command, as a command block would run it: '/summon zombie ~ ~ ~', 'effect give @s speed 10 1' ...
      run(cmd) {
        const x = need();
        let ok = true,
          out = [];
        const src = {
          pos: [...x.player.pos],
          rot: [x.player.yaw, x.player.pitch],
          entity: x.player,
          name: m.name || id,
          say: t => out.push(String(t)),
          fail: t => {
            ok = false;
            out.push(String(t));
          }
        };
        ok = cmdExec(x, String(cmd), src) !== false && ok;
        return {
          ok,
          output: out
        };
      },
      // ---- the mod's own files (its assets/ folder) ----
      assetUrl(file) { const f = String(file).replace(/^\/+/, ''); const k = 'mods/' + id + '/assets/' + f; const cu = window.__TACZ_CACHE_URLS; if (cu) { const u = cu['assets/' + f] || cu[f] || cu[k]; if (u) return u; } return (window.__MODFILES && window.__MODFILES[k]) || k; },
      // a sound file of its own (assets/xxx.ogg / .mp3 / .m4a - Safari plays no ogg), at the game's sound volume
      playSound(file, volume, pitch) {
        try { MOD_SND.play(api.assetUrl(file), volume, pitch); } catch (e) {}
      },
      // 预加载音效（WebAudio 解码 + HTMLAudio 回退），避免第一次开火/换弹丢音
      preloadSound(file) {
        try { MOD_SND.preload(api.assetUrl(file)); } catch (e) {}
      },
      // 停掉本模组/全部模组正在播的音效（切枪、退出世界时防止上一把枪的长尾串到下一把）
      stopAllSounds() {
        try { MOD_SND.stopAll(); } catch (e) {}
      },
      // an image of its own (assets/xxx.png), for the HUD: null until it has loaded
      image(file) {
        const c = m.images || (m.images = {});
        if (!c[file]) {
          const im = new Image();
          im.src = api.assetUrl(file);
          c[file] = im;
        }
        return c[file].complete && c[file].naturalWidth ? c[file] : null;
      },
      // ---- the world ----
      world: {
        getBlock(x, y, z) {
          const G = need();
          return keyAt(G, Math.floor(x), Math.floor(y) - oy(G), Math.floor(z));
        },
        getState(x, y, z) {
          const G = need();
          return G.world.getMeta(Math.floor(x), Math.floor(y) - oy(G), Math.floor(z));
        },
        setBlock(x, y, z, key, state) {
          const G = need();
          x = Math.floor(x);
          y = Math.floor(y) - oy(G);
          z = Math.floor(z);
          G.world.setBlock(x, y, z, key === 'air' ? 0 : blockId(key), state | 0);
          G.flushMesh && G.flushMesh();
        },
        isLoaded(x, z) {
          const G = need();
          return G.world.isLoaded(Math.floor(x), Math.floor(z));
        },
        surfaceY(x, z) {
          const G = need();
          return G.world.surfaceY(Math.floor(x), Math.floor(z)) + oy(G);
        },
        get time() {
          const G = need();
          return G.worldTime;
        },
        set time(v) {
          const G = need();
          G.worldTime = +v;
        },
        get dimension() {
          const G = need();
          return G.dim;
        },
        dropItem(x, y, z, key, count) {
          const G = need();
          G.dropItem(x, y - oy(G), z, makeStack(itemId(key), count || 1));
        },
        explode(x, y, z, power, opts) {
          const G = need();
          G.explode(x, y - oy(G), z, Math.max(0.5, Math.min(10, +power || 3)), undefined, false, false, undefined, opts || null);
        },
        lightning(x, y, z) {
          const G = need();
          G.strikeLightning(x, y - oy(G), z);
        },
        // entities near a point: [{ type, x, y, z, health }]
        entities(x, y, z, r) {
          const G = need(),
            r2 = (r || 16) ** 2;
          y -= oy(G);
          return G.entities.filter(e => e && e.pos && (e.pos[0] - x) ** 2 + (e.pos[1] - y) ** 2 + (e.pos[2] - z) ** 2 <= r2).map(entInfo);
        },
        damage(entity, amount) {
          const G = need();
          const e = entity && entity._e;
          if (e && e.hurt) e.hurt(+amount || 1, {
            type: 'mod',
            attacker: G.player
          });
        },
        particle(type, x, y, z, count) {
          return api.run(`particle ${type} ${x} ${y} ${z} 0.3 0.3 0.3 0.05 ${count || 8}`);
        },
        sound(event, x, y, z, volume, pitch) {
          if (typeof Sound !== 'undefined') Sound.ev(String(event), [x, y - oy(S.game), z], volume !== null && volume !== void 0 ? volume : 1, pitch !== null && pitch !== void 0 ? pitch : 1);
        }
      },
      // ---- the player ----
      player: {
        get x() {
          return need().player.pos[0];
        },
        get y() {
          const G = need();
          return G.player.pos[1] + oy(G);
        },
        get z() {
          return need().player.pos[2];
        },
        get yaw() {
          return need().player.yaw;
        },
        get pitch() {
          return need().player.pitch;
        },
        get health() {
          return need().player.health;
        },
        set health(v) {
          const p = need().player;
          p.health = Math.max(0, Math.min(p.maxHealth, +v));
        },
        get maxHealth() {
          return need().player.maxHealth;
        },
        get food() {
          return need().player.food;
        },
        set food(v) {
          need().player.food = Math.max(0, Math.min(20, v | 0));
        },
        get mode() {
          return need().mode;
        },
        get sneaking() {
          return !!need().player.sneaking;
        },
        get onGround() {
          return !!need().player.onGround;
        },
        get held() {
          return stackInfo(need().player.inv.held);
        },
        // what the crosshair is on: { x, y, z, face, block } or null
        get target() {
          const G = need(),
            t = G.target;
          return t && !G.targetEntity ? {
            x: t.pos[0],
            y: t.pos[1] + oy(G),
            z: t.pos[2],
            face: FACE_NAMES[t.face],
            block: BLOCKS[t.id] && BLOCKS[t.id].key
          } : null;
        },
        teleport(x, y, z) {
          const G = need(),
            p = G.player;
          p.pos[0] = x;
          p.pos[1] = y - oy(G);
          p.pos[2] = z;
          p.vel[0] = p.vel[1] = p.vel[2] = 0;
          if (p.savePrev) p.savePrev();
        },
        setVelocity(vx, vy, vz) {
          const p = need().player;
          p.vel[0] = vx;
          p.vel[1] = vy;
          p.vel[2] = vz;
        },
        give(key, count) {
          const G = need(),
            st = makeStack(itemId(key), count || 1);
          const left = G.player.inv.add(st);
          if (left) G.dropFromPlayer ? G.dropFromPlayer({
            ...st,
            count: left
          }) : null;
        },
        // take n of an item from the inventory; false if there aren't that many (nothing taken then)
        take(key, count) {
          const p = need().player,
            id = itemId(key);
          let n = count || 1;
          if (p.inv.slots.reduce((s, x) => s + (x && x.id === id ? x.count : 0), 0) < n) return false;
          for (let i = 0; i < p.inv.slots.length && n > 0; i++) {
            const s = p.inv.slots[i];
            if (s && s.id === id) {
              const k = Math.min(n, s.count);
              s.count -= k;
              n -= k;
              if (!s.count) p.inv.slots[i] = null;
            }
          }
          return true;
        },
        count(key) {
          const p = need().player,
            id = itemId(key);
          return p.inv.slots.reduce((s, x) => s + (x && x.id === id ? x.count : 0), 0);
        },
        // damage the held item (tools); it breaks at its durability
        damageHeld(n) {
          const G = need();
          if (G.damageHeld) G.damageHeld(n || 1);
        },
        consumeHeld(n) {
          const G = need(),
            p = G.player,
            h = p.inv.held;
          if (!h || G.mode === 'creative') return;
          h.count -= n || 1;
          if (h.count <= 0) p.inv.slots[p.inv.sel] = null;
        },
        addEffect(effect, seconds, level) {
          const p = need().player;
          p.addEffect(String(effect), Math.max(0, (level || 1) - 1), Math.round((seconds || 10) * 20));
        },
        addXp(n) {
          need().addXp(n | 0);
        }
      },
      // ---- 模组设置：暂停菜单 → 选项 → 模组设置 里给模组一个分类页 ----
      modSettings(def) {
        const m = mod(id);
        const e = modSettingsEntry(id);
        def = def || {};
        if (def.title) e.title = String(def.title);
        else if (!e.title) e.title = m.name || id;
        if (def.brief) e.brief = String(def.brief);
        else if (def.description && !e.brief) e.brief = String(def.description);
        const addLines = (dst, lines) => {
          if (!Array.isArray(dst.lines)) dst.lines = [];
          if (Array.isArray(lines)) for (const t of lines) dst.lines.push(String(t));
        };
        const addSliders = (dst, arr) => {
          if (!Array.isArray(dst.sliders)) dst.sliders = [];
          if (!Array.isArray(arr)) return;
          for (const sl of arr) {
            if (!sl) continue;
            const lo = isFinite(+sl.min) ? +sl.min : 0, hi = isFinite(+sl.max) ? +sl.max : 1;
            const mn = Math.min(lo, hi), mx = Math.max(lo, hi), st = (+sl.step > 0 ? +sl.step : 0);
            const getV = () => {
              let v;
              try { v = typeof sl.value === 'function' ? +sl.value() : +sl.value; } catch (err) { v = mn; }
              if (!isFinite(v)) v = mn;
              return Math.max(mn, Math.min(mx, v));
            };
            const fn = typeof sl.onChange === 'function' ? sl.onChange : () => {};
            dst.sliders.push({
              label: typeof sl.label === 'function' ? () => String(sl.label()) : String(sl.label || ''),
              description: sl.description ? String(sl.description) : '',
              min: mn, max: mx, step: st,
              value: getV,
              onChange: v => {
                let x = +v; if (!isFinite(x)) x = mn;
                x = Math.max(mn, Math.min(mx, x));
                if (st > 0) x = mn + Math.round((x - mn) / st) * st;
                x = Math.max(mn, Math.min(mx, x));
                guard(id, '模组设置滑块', () => fn(x));
              }
            });
          }
        };
        const addButtons = (dst, arr) => {
          if (!Array.isArray(dst.buttons)) dst.buttons = [];
          if (!Array.isArray(arr)) return;
          for (const b of arr) {
            if (!b || b.label == null) continue;
            const fn = typeof b.onClick === 'function' ? b.onClick : () => {};
            dst.buttons.push({
              label: typeof b.label === 'function' ? () => String(b.label()) : String(b.label),
              description: b.description ? String(b.description) : '',
              onClick: ctx => guard(id, '模组设置按钮', () => fn(ctx || {}))
            });
          }
        };
        addLines(e, def.lines);
        addSliders(e, def.sliders);
        addButtons(e, def.buttons);
        if (!Array.isArray(e.subpages)) e.subpages = [];
        if (Array.isArray(def.subpages)) for (const sp of def.subpages) {
          if (!sp || sp.id == null) continue;
          const pid = String(sp.id);
          if (!/^[a-z0-9_]+$/i.test(pid)) continue;
          let pg = null;
          for (const x of e.subpages) if (x && x.id === pid) { pg = x; break; }
          if (!pg) {
            pg = { id: pid, title: '', brief: '', lines: [], sliders: [], buttons: [] };
            e.subpages.push(pg);
          }
          if (sp.title) pg.title = String(sp.title);
          else if (!pg.title) pg.title = pid;
          if (sp.brief) pg.brief = String(sp.brief);
          addLines(pg, sp.lines);
          addSliders(pg, sp.sliders);
          addButtons(pg, sp.buttons);
        }
        return api;
      },
      // ---- 模组按钮布局：把模组自己的 HUD/触屏按钮接入原版按钮布局编辑器 ----
      // def: { id?, name?, buttonLabel?, buttonDescription?, settings?: false,
      //        buttons: [{ id, label, shape?: 'circle'|'rect', base(W,H) => {x,y,r} 或 {x,y,w,h} }] }
      // 返回控制器：rects(W,H)、open(parent)、resetAll()、offsetOf/scaleOf 等；布局和缩放存在存档设置里。
      touchButtons(def) {
        def = def || {};
        const m = mod(id);
        const rawId = String(def.id == null ? 'main' : def.id);
        const specId = /^[a-z0-9_]+$/.test(rawId) ? rawId : 'main';
        const layoutKey = id + ':' + specId;
        if (O._touchSpecs[layoutKey]) return O._touchSpecs[layoutKey];
        const specName = String(def.name || ((m.name || id) + ' 按钮'));
        const buttons = [];
        const src = Array.isArray(def.buttons) ? def.buttons : [];
        for (let i = 0; i < src.length; i++) {
          const b = src[i] || {};
          let bid = String(b.id == null ? ('btn' + i) : b.id);
          if (!/^[a-z0-9_]+$/.test(bid)) bid = 'btn' + i;
          if (buttons.some(x => x.id === bid)) continue;
          const base = b.base;
          const shape = b.shape === 'circle' || b.shape === 'rect' ? b.shape :
            (base && typeof base === 'object' && base.r != null && base.w == null ? 'circle' : 'rect');
          buttons.push({
            id: bid,
            label: String(b.label || bid),
            shape: shape,
            base: typeof base === 'function' ? base : (base && typeof base === 'object' ? Object.assign({}, base) : null)
          });
        }
        const keyOf = bid => 'mod:' + id + ':' + specId + ':' + bid;
        const num = (v, d) => { v = +v; return isFinite(v) ? v : d; };
        const btnOf = bid => {
          for (let i = 0; i < buttons.length; i++) if (buttons[i].id === bid) return buttons[i];
          return null;
        };
        const settingsObj = () => (S.game && S.game.settings) || null;
        const layoutMap = () => {
          const st = settingsObj();
          if (!st) return {};
          if (!st.modTouchLayout || typeof st.modTouchLayout !== 'object' || Array.isArray(st.modTouchLayout)) st.modTouchLayout = {};
          return st.modTouchLayout;
        };
        const scaleMap = () => {
          const st = settingsObj();
          if (!st) return {};
          if (!st.modTouchScale || typeof st.modTouchScale !== 'object' || Array.isArray(st.modTouchScale)) st.modTouchScale = {};
          return st.modTouchScale;
        };
        const opacityMap = () => {
          const st = settingsObj();
          if (!st) return {};
          if (!st.modTouchOpacity || typeof st.modTouchOpacity !== 'object' || Array.isArray(st.modTouchOpacity)) st.modTouchOpacity = {};
          return st.modTouchOpacity;
        };
        const hiddenMap = () => {
          const st = settingsObj();
          if (!st) return {};
          if (!st.modTouchHidden || typeof st.modTouchHidden !== 'object' || Array.isArray(st.modTouchHidden)) st.modTouchHidden = {};
          return st.modTouchHidden;
        };
        const ctrl = {
          modId: id,
          id: specId,
          name: specName,
          buttonIds: buttons.map(x => x.id),
          labelOf(bid) { const b = btnOf(bid); return b ? b.label : String(bid); },
          shapeOf(bid) { const b = btnOf(bid); return b ? b.shape : 'rect'; },
          baseOf(bid, W, H) {
            const b = btnOf(bid);
            if (!b) return null;
            let o = b.base;
            try { if (typeof b.base === 'function') o = b.base(W, H); } catch (e) { o = null; }
            let x = o && typeof o === 'object' ? num(o.x, 0) : 0;
            let y = o && typeof o === 'object' ? num(o.y, 0) : 0;
            let w, h;
            if (o && typeof o === 'object' && o.w != null) {
              w = Math.max(4, num(o.w, 40));
              h = Math.max(4, num(o.h != null ? o.h : o.w, w));
            } else {
              const r = Math.max(2, num(o && typeof o === 'object' && o.r != null ? o.r : 20, 20));
              w = h = r * 2;
              x -= r; y -= r;
            }
            return { x: x, y: y, w: w, h: h, shape: b.shape };
          },
          rects(W, H) {
            W = num(W, 0); H = num(H, 0);
            if (!(W > 0)) W = 640;
            if (!(H > 0)) H = 360;
            const L = layoutMap(), Sc = scaleMap(), out = {};
            for (let i = 0; i < buttons.length; i++) {
              const b = buttons[i];
              const key = keyOf(b.id);
              const base = ctrl.baseOf(b.id, W, H) || { x: 0, y: 0, w: 20, h: 20 };
              const off = Array.isArray(L[key]) ? L[key] : null;
              const ox = off ? num(off[0], 0) : 0;
              const oy = off ? num(off[1], 0) : 0;
              let k = num(Sc[key], 1);
              if (k < 0.5) k = 0.5;
              if (k > 4) k = 4;
              let w = Math.min(W, Math.max(4, Math.round(base.w * k)));
              let h = Math.min(H, Math.max(4, Math.round(base.h * k)));
              const cx = base.x + base.w / 2 + ox;
              const cy = base.y + base.h / 2 + oy;
              const x = Math.round(Math.max(0, Math.min(W - w, cx - w / 2)));
              const y = Math.round(Math.max(0, Math.min(H - h, cy - h / 2)));
              out[b.id] = {
                id: b.id, x: x, y: y, w: w, h: h, cx: x + w / 2, cy: y + h / 2,
                r: b.shape === 'circle' ? Math.min(w, h) / 2 : 0,
                shape: b.shape, label: b.label
              };
            }
            return out;
          },
          offsetOf(bid) {
            const o = layoutMap()[keyOf(bid)];
            return Array.isArray(o) ? [num(o[0], 0), num(o[1], 0)] : [0, 0];
          },
          setOffset(bid, dx, dy) {
            if (!btnOf(bid)) return;
            dx = num(dx, 0); dy = num(dy, 0);
            dx = Math.round(Math.max(-100000, Math.min(100000, dx)));
            dy = Math.round(Math.max(-100000, Math.min(100000, dy)));
            layoutMap()[keyOf(bid)] = [dx, dy];
          },
          scaleOf(bid) {
            let k = num(scaleMap()[keyOf(bid)], 1);
            if (k < 0.5) k = 0.5;
            if (k > 4) k = 4;
            return k;
          },
          setScale(bid, k) {
            if (!btnOf(bid)) return;
            k = num(k, 1);
            k = Math.max(0.5, Math.min(4, Math.round(k * 100) / 100));
            scaleMap()[keyOf(bid)] = k;
          },
          // 单个按钮的透明度（0..1，允许 0；缺省 1，兼容旧版配置）
          opacityOf(bid) {
            if (!btnOf(bid)) return 1;
            const v = num(opacityMap()[keyOf(bid)], 1);
            return Math.max(0, Math.min(1, Math.round(v * 100) / 100));
          },
          setOpacity(bid, v) {
            if (!btnOf(bid)) return;
            v = num(v, 1);
            v = Math.max(0, Math.min(1, Math.round(v * 100) / 100));
            opacityMap()[keyOf(bid)] = v;
          },
          // 单个按钮：隐藏并禁用（不绘制、不参与触摸命中；缺省 false，兼容旧版配置）
          hiddenOf(bid) {
            if (!btnOf(bid)) return false;
            return hiddenMap()[keyOf(bid)] === true;
          },
          setHidden(bid, h) {
            if (!btnOf(bid)) return;
            hiddenMap()[keyOf(bid)] = !!h;
          },
          resetAll() {
            const prefix = 'mod:' + id + ':' + specId + ':';
            const maps = [layoutMap(), scaleMap(), opacityMap(), hiddenMap()];
            for (let mi = 0; mi < maps.length; mi++) for (const key of Object.keys(maps[mi])) {
              if (key.indexOf(prefix) === 0) delete maps[mi][key];
            }
          },
          open(parent) {
            const gg = S.game;
            if (!gg || !gg.ui) return false;
            if (typeof TouchLayoutScreen === 'undefined') return false;
            gg.ui.open(new TouchLayoutScreen(gg, parent || gg.ui.screen, null, ctrl));
            return true;
          }
        };
        O._touchSpecs[layoutKey] = ctrl;
        O._touchSpecOrder.push(layoutKey);
        const e = modSettingsEntry(id);
        if (def.settings !== false) {
          const label = String(def.buttonLabel || ('自定义' + (m.name || id) + '按钮'));
          e.buttons.push({
            label: label,
            description: String(def.buttonDescription || '拖动按钮换位置，点一个按钮用 － / ＋ 调大小'),
            onClick: () => ctrl.open(S.game && S.game.ui && S.game.ui.screen)
          });
        }
        return ctrl;
      },
      openTouchButtons(specId) {
        const ctrl = O._touchSpecs[id + ':' + (specId == null ? 'main' : String(specId))];
        return ctrl ? ctrl.open(S.game && S.game.ui && S.game.ui.screen) : false;
      },
      // ---- a store of its own, kept with the world (JSON values only) ----
      get store() {
        const G = need(),
          M = G.worldMeta,
          all = M.modData || (M.modData = {});
        return all[id] || (all[id] = {});
      },
      // 第三人称手持物：模组可注册回调接管某件物品的模型绘制（drawn in hand, in player model space）
      // fn(am, stack, e, lt, env, r, left) - 返回 true 表示已绘制，原版图标/平面物品不再画
      thirdPersonItem(fn) {
        if (typeof fn !== 'function') return;
        if (!O._tpHandlers.some(h => h.id === id && h.fn === fn)) O._tpHandlers.push({ id: id, fn: fn });
      },
      // 视角灵敏度乘数钩子：持枪/开镜时由模组按当前瞄具倍率返回乘数（x=水平 yaw，y=垂直 pitch），返回 1 表示不改变
      lookScale(fn) {
        if (typeof fn !== 'function') return;
        if (!Array.isArray(O._lookScaleHandlers)) O._lookScaleHandlers = [];
        O._lookScaleHandlers = O._lookScaleHandlers.filter(h => h && h.id !== id);
        O._lookScaleHandlers.push({ id: id, fn: fn });
      },
      // the game itself, for what this api doesn't cover (unstable: it may change with any update)
      get raw() {
        return {
          game: g(),
          BLOCKS,
          ITEMS,
          BID,
          ITEM_KEY
        };
      }
    };
    api.settings = api.modSettings;
    api.buttonLayout = api.touchButtons;
    return api;
  }

  // 物品栏槽位右键钩子（ui.js ContainerScreen.mouseDown 调用）：任一处理器返回 true 表示已消费此次点击
  O._invItemUse = function (screen, slot, ui, button, shift) {
    const hs = O._invUseHandlers;
    if (!Array.isArray(hs) || !hs.length) return false;
    for (let i = 0; i < hs.length; i++) {
      const h = hs[i];
      if (!h || typeof h.fn !== 'function') continue;
      try {
        if (h.fn(screen, slot, ui, button, shift)) return true;
      } catch (err) {
        if (typeof console !== 'undefined') console.warn('[TinyMC 模组] 物品栏右键钩子失败：', err);
      }
    }
    return false;
  };
  // 视角灵敏度乘数（main.js 鼠标 / touch.js 触屏视角调用）：所有注册模组的乘数连乘，异常/非法值一律按 1
  O._lookScale = function (game, axis) {
    if (!Array.isArray(O._lookScaleHandlers) || !O._lookScaleHandlers.length) return 1;
    let m = 1;
    for (let i = 0; i < O._lookScaleHandlers.length; i++) {
      const h = O._lookScaleHandlers[i];
      if (!h || typeof h.fn !== 'function') continue;
      try {
        const v = +h.fn(game, axis === 'y' ? 'y' : 'x');
        if (isFinite(v) && v >= 0) m *= v;
      } catch (err) {
        if (typeof console !== 'undefined') console.warn('[TinyMC 模组] 视角灵敏度乘数失败：', err);
      }
    }
    return isFinite(m) ? Math.max(0, m) : 1;
  };
  // 第三人称手持物分派（equip.js drawHeldItem 调用）：任何模组返回 true 即接管
  O._drawThirdPersonItem = function (game, am, stack, e, lt, env, r, left) {
    if (!stack || !O._tpHandlers || !O._tpHandlers.length) return false;
    for (let i = 0; i < O._tpHandlers.length; i++) {
      try { if (O._tpHandlers[i].fn.call(game, am, stack, e, lt, env, r, left)) return true; }
      catch (err) { if (typeof console !== 'undefined') console.warn('[TinyMC 模组] 第三人称手持物绘制失败：', err); }
    }
    return false;
  };
  // a mod's code: TinyMC.code('rubymod', (api) => { ... }) - run once, in the page, after every mod's data
  O.code = function (id, fn) {
    if (!inPage) return;
    const m = mod(id);
    if (m.code) return;
    m.code = true;
    if (!O._finished) O._finish();
    guard(id, '启动', fn, makeApi(id));
  };

  // 兼容：改名前排队的旧模组仍用旧命名空间，让它继续可用（新模组请写 TinyMC.*）
  S.OpusMC = O;
})();
;try{window.__SRCS=window.__SRCS||{};window.__SRCS["js/modapi.js"]=document.currentScript.textContent;}catch(e){}
