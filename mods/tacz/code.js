// v52：页面缓存导入模式先预加载浏览器缓存中的素材（blob URL 映射），再启动 TACZ
(function () {
  function __taczStart__ () {
// TACZ 移植（试验）—— 行为：四把枪的射击 / 换弹 / 检视 / 改枪界面 / 触屏按钮 / 原版高模渲染
// 渲染数据（几何/UV/贴图/动画/枪口火光）来自 TACZ 1.20.1 原版资源烘焙：data.js 的 self.__TACZ3D
TinyMC.code('tacz', function (api) {
  'use strict';

  // v52：分发包不含 TACZ 美术素材；未检测到文件夹或页面缓存素材时，模组设置只保留一个「导入官方jar」按钮
  var __hasArt = false;
  try { __hasArt = !!(self.__TACZ_FS_ART__ || (self.__TACZ_CACHE_META__ && self.__TACZ_CACHE_META__.baseSource === 'cache')); } catch (eHA) {}
  if (!__hasArt) {
    api.modSettings({
      title: 'TACZ 枪械（试验）',
      brief: '尚未导入官方 TaCZ 美术素材',
      lines: ['当前未检测到 TaCZ 美术素材（模型、贴图、音效等）。', '请点击下方按钮，导入你合法拥有的官方 TaCZ 1.20.1 jar（推荐 1.2.0-hotfix2）。导入后素材保存在浏览器缓存，后续直接加载；页面导入模式下为保证资源相同，不支持局域网联机。'],
      buttons: [{ label: '导入官方jar', description: '选择官方 TaCZ 1.20.1 jar 文件（.jar）导入美术素材', onClick: function () { try { if (window.__TACZ_IMPORT__) window.__TACZ_IMPORT__.open('official'); } catch (e0) {} } }]
    });
    return;
  }

  // ---------- TACZ 提示/字幕：原版 HUD 提示区（物品栏上方 actionBar），单条原位覆盖不堆叠；模组设置可关闭（默认开启） ----------
  function hudMsgOn(gg) {
    var v = true;
    try {
      var g = gg || (api.raw && api.raw.game);
      var s = g && g.settings;
      if (s && s.taczHudMessage !== undefined && s.taczHudMessage !== null) {
        var x = s.taczHudMessage;
        v = !(x === false || x === 0 || x === '0' || x === 'off' || x === 'false');
      }
    } catch (e) {}
    return v;
  }
  function setHudMsg(v) {
    try {
      var gg = api.raw && api.raw.game;
      if (gg) {
        if (!gg.settings) gg.settings = {};
        gg.settings.taczHudMessage = !!v;
        if (typeof gg.saveSettings === 'function') gg.saveSettings();
      }
    } catch (e) {}
    return !!v;
  }
  function taczMsg(text, color) {
    if (!hudMsgOn()) return;
    try {
      var gg = api.raw && api.raw.game;
      var u = gg && gg.ui;
      if (u) {
        u.actionBar = { text: String(text == null ? '' : text), color: color || '#FFFFFF',
          t: (self.performance && performance.now) ? performance.now() : Date.now() };
      }
    } catch (e) {}
  }

  // 第一人称根矩阵：按原版 TACZ FirstPersonRenderGunEvent 的
  //   T(0,1.5,0) * Rz(180°) * T(0,1.5,0) * idleViewInverse * T(0,-1.5,0) 计算，再转到本渲染器 +Z 前向视空间
  //   （z 取反后为左手系，因此背面剔除条件与常规相反）；fov 用原版 display 的 model_fov=60。
  var GUNS = {
    tacz_ak47: {
      name: 'AK-47', view: 'view/ak47.png', icon: 'ak47', model: 'ak47',
      root: { m: [-0.999048363, 0.043616159, 0, 0.123389187, -0.043616159, -0.999048363, 0, 0.756101297, 0, 0, -1, 0.92188], fov: 60 },
      // 原版开镜参考点：iron_view 骨骼（与 idle_view 同一套 fp_matrix 计算）；开镜时用铁瞄视图并对准屏幕中心
      aimM: [-1, 0, 0, 0, 0, -1, 0, 0.81953, 0, 0, -1, 0.78125], aimFov: 45, ironZoom: 1.33, adsPreset: 'renew',
      rpm: 600, mag: 30, dmg: 9, bullet: 'rifle',
      reload: 2.4, reloadEmpty: 3.05, draw: 0.85,
      spread: 1.9, recoilPitch: 1.15, recoilYaw: 0.42, auto: true
    },
    tacz_deagle: {
      name: '沙漠之鹰', view: 'view/deagle.png', icon: 'deagle', model: 'deagle',
      root: { m: [-1, 0, 0, 0.125, 0, -1, 0, 1.0, 0, 0, -1, 1.15625], fov: 60 },
      aimM: [-1, 0, 0, 0, 0, -1, 0, 1.07422, 0, 0, -1, 1.1875], aimFov: 45, ironZoom: 1.2, adsPreset: 'renew',
      rpm: 300, mag: 7, dmg: 16, bullet: 'pistol',
      reload: 2.0333, reloadEmpty: 2.4333, draw: 0.6333,
      spread: 1.1, recoilPitch: 2.6, recoilYaw: 0.7, auto: false
    },
    tacz_awm: {
      name: 'AWM', view: 'view/awm.png', icon: 'awm', model: 'ai_awp',
      root: { m: [-1, 0, 0, 0.18952, 0, -1, 0, 0.86062, 0, 0, -1, 0.93928], fov: 60 },
      aimM: [-1, 0, 0, 0, 0, -1, 0, 0.8789, 0, 0, -1, 0.90625], aimFov: 35, ironZoom: 1.5, adsPreset: 'renew',
      rpm: 171, mag: 5, dmg: 50, bullet: 'sniper',
      reload: 2.05, reloadEmpty: 2.85, draw: 1.0,
      spread: 5.0, recoilPitch: 3.5, recoilYaw: 0.75, auto: false, bolt: true, boltTime: 0.9
    },
    tacz_glock18: {
      name: 'Glock 18', view: 'view/glock18.png', icon: 'glock18', model: 'g18c',
      // 原版 g18c_display 未设置 model_fov / zoom_model_fov → 默认 70；未设置 ads_preset → 原版 easeInExpo 曲线
      root: { m: [-0.99619, 0.08716, 0, -0.09128, -0.08716, -0.99619, 0, 0.87607, 0, 0, -1, 0.875], fov: 70 },
      aimM: [-1, 0, 0, 0, 0, -1, 0, 1.125, 0, 0, -1, 0.92188], aimFov: 70, ironZoom: 1.2,
      rpm: 800, mag: 20, dmg: 6, bullet: 'pistol',
      reload: 1.05, reloadEmpty: 1.63, draw: 0.7083,
      spread: 2.0, recoilPitch: 1.2, recoilYaw: 0.25, auto: true
    }
  };

  // ---------- v26：弹药 / 配件（原版 TACZ 数据，由 data.js 的 __TACZ_ATT 注入） ----------
  var AMMO_ITEM = { tacz_ak47: 'tacz_ammo_762x39', tacz_deagle: 'tacz_ammo_50ae', tacz_awm: 'tacz_ammo_338', tacz_glock18: 'tacz_ammo_9mm' };
  var AMMO_STACK = { tacz_ammo_762x39: 60, tacz_ammo_50ae: 48, tacz_ammo_338: 30, tacz_ammo_9mm: 60 };
  // 原版默认包全量枪（由 tools/convert_tacz.py 生成到 data.js 的 __TACZ_GUN_META / __TACZ_GUN_ITEMS）
  var GUN_META = self.__TACZ_GUN_META || {};
  var GUN_ITEMS = self.__TACZ_GUN_ITEMS || {};
  var AMMO_ITEMS = self.__TACZ_AMMO_ITEMS || {};
  var AMMO_STACKS = self.__TACZ_AMMO_STACK || {};
  var RELOAD_FEED_DYN = {};
  for (var _ai in AMMO_ITEMS) { AMMO_STACK[AMMO_ITEMS[_ai]] = AMMO_STACKS[_ai] || 60; }
  function _finite(v, d, lo, hi) { v = +v; if (!isFinite(v)) v = d; if (lo != null && v < lo) v = lo; if (hi != null && v > hi) v = hi; return v; }
  function _firstRange(meta) {
    var da = meta.damageAdjust;
    if (da && da.length) { var d0 = da[0][0]; return d0 > 0 ? d0 : 30; }
    return 30;
  }
  function initGunDefs() {
    GUNS.tacz_ak47.hud = 'guns/hud/ak47.png'; GUNS.tacz_ak47.ammoCountStyle = 'NORMAL';
    GUNS.tacz_deagle.hud = 'guns/hud/deagle.png'; GUNS.tacz_deagle.ammoCountStyle = 'NORMAL';
    GUNS.tacz_awm.hud = 'guns/hud/ai_awp.png'; GUNS.tacz_awm.ammoCountStyle = 'NORMAL';
    GUNS.tacz_glock18.hud = 'guns/hud/g18c.png'; GUNS.tacz_glock18.ammoCountStyle = 'NORMAL';
    // 旧四枪补齐原版实际枪械数据（配件/距离伤害衰减/弹丸/开火模式），并补原版散射字段
    var _oldPairs = [['tacz_ak47', 'ak47', 5], ['tacz_deagle', 'deagle', 4.5], ['tacz_awm', 'ai_awp', 5.5], ['tacz_glock18', 'g18c', 2.5]];
    for (var _oi = 0; _oi < _oldPairs.length; _oi++) {
      var _o = _oldPairs[_oi], _oid = _o[0], _omm = GUN_META[_o[1]] || {};
      BASE_STATS[_oid].moveInacc = _finite(_omm.moveInacc, _o[2], 0, 180);
      BASE_STATS[_oid].lieInacc = _finite(_omm.lie, _finite(BASE_STATS[_oid].sneak, 2) * 0.6, 0, 180);
      if (_omm.damageAdjust && _omm.damageAdjust.length) GUNS[_oid].damageAdjust = _omm.damageAdjust;
      if (_omm.pellets) GUNS[_oid].pellets = Math.max(1, Math.min(32, _omm.pellets | 0));
      if (_omm.fireModes && _omm.fireModes.length) { GUNS[_oid].fireModes = _omm.fireModes.slice(); GUNS[_oid].defaultMode = _omm.defaultMode || _omm.fireModes[0]; }
      else { GUNS[_oid].fireModes = GUNS[_oid].auto ? ['auto', 'semi'] : ['semi']; GUNS[_oid].defaultMode = GUNS[_oid].fireModes[0]; }
      if (_omm.burst) GUNS[_oid].burst = _omm.burst;
      if (_omm.explosion) GUNS[_oid].explosion = _omm.explosion;
    }
    for (var itemId in GUN_ITEMS) {
      var model = GUN_ITEMS[itemId], meta = GUN_META[model];
      if (!meta || GUNS[itemId]) continue;
      var modes = (meta.fireModes && meta.fireModes.length) ? meta.fireModes.slice() : (meta.auto ? ['auto', 'semi'] : ['semi']);
      var def = {
        name: meta.name || model, icon: meta.icon || 'ak47', model: model,
        root: { m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], fov: _finite(meta.modelFov, 60, 10, 120) },
        aimM: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], aimFov: _finite(meta.zoomFov, 45, 5, 120),
        ironZoom: _finite(meta.ironZoom, 1.2, 1, 10), adsPreset: meta.adsPreset || 'renew',
        rpm: Math.max(1, Math.round(_finite(meta.rpm, 300, 1, 12000))), mag: Math.max(1, Math.round(_finite(meta.mag, 1, 1, 9999))),
        dmg: (meta.damageAdjust && meta.damageAdjust.length && meta.damageAdjust[0][0] > 0) ? _finite(meta.damageAdjust[0][1], _finite(meta.dmg, 5, 0.01, 100000), 0.01, 100000) : _finite(meta.dmg, 5, 0.01, 100000), bullet: 'rifle',
        reload: _finite(meta.reloadCoolT, 2, 0.05, 120), reloadEmpty: _finite(meta.reloadCoolE, 2.4, 0.05, 120),
        draw: _finite(meta.draw, 0.4, 0.01, 30),
        spread: Math.max(0.25, _finite(meta.stand, 3, 0, 180) * 0.42),
        recoilPitch: _finite(meta.recoilPitch, 1, 0.01, 100), recoilYaw: _finite(meta.recoilYaw, 0.3, 0.01, 100),
        auto: modes.indexOf('auto') >= 0, fireModes: modes,
        defaultMode: (meta.fireModes && meta.fireModes[0]) || modes[0],
        burst: meta.burst || { continuous: false, count: 3, bpm: 900, minInterval: 0.3 },
        bolt: meta.bolt === 'manual_action', boltTime: 0.9,
        pellets: Math.max(1, Math.min(32, Math.round(_finite(meta.pellets, 1, 1, 100)))),
        damageAdjust: meta.damageAdjust || [], explosion: meta.explosion || null, igniteEntity: !!meta.igniteEntity, igniteTime: _finite(meta.igniteTime, 2, 0, 600),
        projLife: _finite(meta.life, 10, 0.05, 120), projGravity: _finite(meta.gravity, 0, 0, 10), projFriction: _finite(meta.friction, 0.01, 0, 10), roundKnockback: _finite(meta.knockback, 0, 0, 100),
        silence: false, metaRef: meta,
        hud: meta.hud || '', ammoCountStyle: meta.ammoCountStyle || 'NORMAL',
        shellReload: /m870|m1014|kar98|m1866|m1897|spas_12|taurus943/.test((meta.script || '') + '|' + model) || !!(meta.scriptParam && meta.scriptParam.intro_empty != null)
      };
      GUNS[itemId] = def;
      BASE_STATS[itemId] = {
        mag: def.mag, extMag: (meta.extMag && meta.extMag.length === 3) ? meta.extMag.slice() : [def.mag + 1, def.mag + 2, def.mag + 3],
        dmg: def.dmg, rpm: def.rpm, range: _firstRange(meta), aimInacc: _finite(meta.aimInacc, 0.2, 0, 180),
        hip: _finite(meta.stand, 3, 0, 180), moveInacc: _finite(meta.moveInacc, _finite(meta.stand, 3, 0, 180) * 1.15, 0, 180),
        sneak: _finite(meta.sneak, 2, 0, 180), lieInacc: _finite(meta.lie, 2.5, 0, 180), pitch: def.recoilPitch, yaw: def.recoilYaw,
        ads: _finite(meta.aim, 0.22, 0.01, 10), sprint: _finite(meta.sprint, 0.15, 0.01, 10), weight: _finite(meta.weight, 3, 0, 200),
        moveAim: _finite(meta.moveAim, -0.1, -0.9, 10), moveReload: _finite(meta.moveReload, 0, -0.9, 10), moveBase: _finite(meta.moveBase, 0, -0.9, 10),
        armorIgnore: _finite(meta.armorIgnore, 0, 0, 1), headShot: _finite(meta.headShot, 1, 0.01, 100),
        ammoSpeed: _finite(meta.speed, 250, 0.1, 100000), pierce: Math.max(0, Math.round(_finite(meta.pierce, 1, 0, 100)))
      };
      var aid = meta.ammoId ? 'tacz_ammo_' + meta.ammoId : '';
      if (aid) AMMO_ITEM[itemId] = aid;
      var xm = meta.xmag || {};
      RELOAD_FEED_DYN[itemId] = {
        empty: _finite(meta.reloadFeedE, def.reloadEmpty * 0.8, 0, 120), tac: _finite(meta.reloadFeedT, def.reload * 0.8, 0, 120),
        xEmpty: xm['1'] ? _finite(xm['1'].ef, meta.reloadFeedE, 0, 120) : undefined,
        xTac: xm['1'] ? _finite(xm['1'].tf, meta.reloadFeedT, 0, 120) : undefined,
        xm: xm
      };
    }
  }
  // 原版剑数据（用于改枪属性面板与配件效果）
  var BASE_STATS = {
    tacz_ak47: { mag: 30, extMag: [34, 37, 40], dmg: 9, rpm: 600, range: 30, aimInacc: 0.15, hip: 4.5, sneak: 2.5, pitch: 1.4, yaw: 0.23, ads: 0.22, sprint: 0.2, weight: 3.5, moveAim: -0.2, moveReload: -0.15, moveBase: 0, armorIgnore: 0.25, headShot: 1.5, ammoSpeed: 250, pierce: 0 },
    tacz_deagle: { mag: 7, extMag: [8, 10, 12], dmg: 16, rpm: 300, range: 15, aimInacc: 0.10, hip: 4.0, sneak: 2.25, pitch: 0.95, yaw: 0.30, ads: 0.2, sprint: 0.1, weight: 2.0, moveAim: -0.1, moveReload: 0, moveBase: 0, armorIgnore: 0.25, headShot: 1.75, ammoSpeed: 170, pierce: 0 },
    tacz_awm: { mag: 5, extMag: [6, 7, 8], dmg: 50, rpm: 171, range: 80, aimInacc: 0.05, hip: 5.0, sneak: 3.0, pitch: 3.5, yaw: 0.75, ads: 0.33, sprint: 0.4, weight: 6.9, moveAim: -0.4, moveReload: -0.2, moveBase: 0, armorIgnore: 0.6, headShot: 2.0, ammoSpeed: 575, pierce: 4 },
    tacz_glock18: { mag: 20, extMag: [30, 40, 50], dmg: 6, rpm: 800, range: 20, aimInacc: 0.20, hip: 2.0, sneak: 1.5, pitch: 0.55, yaw: 0.20, ads: 0.16, sprint: 0.05, weight: 1.0, moveAim: 0, moveReload: 0.1, moveBase: 0, armorIgnore: 0.0, headShot: 1.5, ammoSpeed: 150, pierce: 1 }
  };
  initGunDefs();
  // ---------- v45：Knifes pack from cs2（Shidzuko Melee Pack）近战武器注册 ----------
  // 原版是 lrtactical:melee 的刀；这里用同一套 TACZ 渲染/物品/工作台管线，GUNS 标记 melee 走近战分支。
  var MELEE_META = self.__TACZ_MELEE || [];
  var MELEE_BY_ITEM = {};
  for (var _mi = 0; _mi < MELEE_META.length; _mi++) {
    var _mk = MELEE_META[_mi];
    var _mc = _mk.left || {};
    GUNS[_mk.item] = {
      melee: true, meleeData: _mk, name: _mk.cn || _mk.name, icon: _mk.icon || ('knife_' + _mk.id), model: _mk.model,
      root: { m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], fov: 70 },
      aimM: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], aimFov: 70, ironZoom: 1, adsPreset: 'renew',
      rpm: 60, mag: 1, dmg: _mk.dmg || 6, bullet: 'none', reload: 1, reloadEmpty: 1,
      draw: Math.max(0.05, (_mk.drawT || 20) / 20), spread: 0.1, recoilPitch: 0.01, recoilYaw: 0.01, auto: false,
      fireModes: ['semi'], defaultMode: 'semi', hud: '', ammoCountStyle: 'NORMAL'
    };
    BASE_STATS[_mk.item] = {
      mag: 1, extMag: [1, 1, 1], dmg: _mk.dmg || 6, rpm: 60, range: _mc.range || 3, aimInacc: 0.05, hip: 0.05,
      moveInacc: 0.05, sneak: 0.05, lieInacc: 0.05, pitch: 0.01, yaw: 0.01, ads: 0.2, sprint: 0.15, weight: 1,
      moveAim: 0, moveReload: 0, moveBase: 0, armorIgnore: 0, headShot: 1, ammoSpeed: 100, pierce: 1
    };
    MELEE_BY_ITEM[_mk.item] = _mk;
  }
  // 原版 GunRefitScreen 的 AttachmentType 顺序（槽位从右往左排）
  var ATT_ORDER = ['scope', 'muzzle', 'stock', 'grip', 'laser', 'extended_mag'];
  var ATT_LABEL = { scope: '瞄具', muzzle: '枪口', stock: '枪托', grip: '握把', laser: '战术', extended_mag: '弹匣' };
  var ATT_ICON_OFF = { grip: 0, laser: 32, muzzle: 64, scope: 96, stock: 128, extended_mag: 160 };
  // 原版 TACZ display 配置：laser_compact length=2 width=0.008；laser_nightstick length=50 width=0.008(默认)
  // 原版 BeamRenderer 路径：laser_beam 无父骨骼。BedrockModel.convertPivot 将其转为 (0, 24-pivotY, pivotZ)/16，
  // 根骨骼的 +24/16 被 AttachmentRender.renderAttachment 的 translate(0,-1.5,0) 抵消，故实际发射点偏移 = (0, -pivotY/16, pivotZ/16)。
  // laser_compact: pivot [0,0.79688,-1] -> (0,-0.049805,-0.0625)；laser_nightstick: pivot [0,1.8125,0] -> (0,-0.11328125,0)。
  var LASER_CFG = {
    laser_compact: { len: 2, width: 0.008, bx: 0, by: -0.049805, bz: -0.0625, color: '#00FF00' },
    laser_lopro: { len: 2, width: 0.008, bx: -0.03515625, by: -0.03222656, bz: -0.0390625, color: '#00FF00' },
    laser_ngal: { len: 2, width: 0.008, bx: -0.04551563, by: -0.0458825, bz: -0.06311, color: '#00FF00' },
    laser_nightstick: { len: 50, width: 0.008, bx: 0, by: -0.11328125, bz: 0, color: '#00FF00' },
    laser_peq15: { len: 2, width: 0.008, bx: 0.06875, by: -0.0328125, bz: -0.1875, color: '#00FF00' }
  };
  var ATT = self.__TACZ_ATT || {};
  // 仅真正的激光配件绘制光束：oem_side_cover 等 builtin 空占位配件（类型为 laser 但实为护木片）不能发光束
  function isRealLaser(id) { var a = ATT[id]; return !!(a && a.type === 'laser' && !a.builtin_attachment); }
  var ATT3D_META = self.__TACZ_ATT3D_META || {};
  var ADAPTERS = self.__TACZ_ADAPTERS || {};
  var ATT_GUNS = self.__TACZ_ATT_GUNS || { ak47: [], deagle: [] };
  var SCOPE_AIM = self.__TACZ_SCOPE_AIM || {};
  var SLOT_BONE = { scope: 'scope_pos', muzzle: 'muzzle_pos', stock: 'stock_pos', grip: 'grip_pos', laser: 'laser_pos', extended_mag: 'extended_mag_pos' };
  var ATT_LIST_CACHE = {};
  function gunKey(id) { return (id && GUNS[id] && GUNS[id].model) || ''; }
  function gunMetaOf(id) { return GUN_META[gunKey(id)] || (GUNS[id] && GUNS[id].metaRef) || {}; }
  function gunDefaults(id) { var b = gunMetaOf(id).builtin; return (b && typeof b === 'object' && !Array.isArray(b)) ? b : {}; }
  function effectiveAtts(id) {
    ensure(id);
    var cur = st.att[id] || {}, off = st.attOff[id] || {}, defs = gunDefaults(id), out = {};
    for (var i = 0; i < ATT_ORDER.length; i++) {
      var t = ATT_ORDER[i], v = cur[t];
      out[t] = v ? v : (off[t] ? null : (defs[t] || null));
    }
    return out;
  }
  function slotAdaptersForGun(id) {
    var av = gunMetaOf(id).slotAdapters;
    if (!Array.isArray(av)) return [];
    return av.filter(function (a) { return a && ADAPTERS[a]; });
  }
  function activeSlotAdapter(id, type) {
    if (!id || !type) return null;
    var sel = (st.slotAdapters[id] || {})[type];
    if (!sel) return null;
    var ad = ADAPTERS[sel];
    if (!ad || ad.slot !== type) return null;
    if (slotAdaptersForGun(id).indexOf(sel) < 0) return null;
    return ad;
  }
  function effectiveSlotAdapter(id, type, aid) {
    if (!aid || !type) return '';
    var ad = activeSlotAdapter(id, type);
    if (!ad) return '';
    var al = ad.allowed || [];
    if (al.length && al.indexOf(aid) < 0) return '';
    return ad.id;
  }
  function slotAdapterOffset(id, type, aid) {
    var sid = effectiveSlotAdapter(id, type, aid);
    if (!sid) return null;
    var m = ADAPTERS[sid].mount;
    if (!m || m.length < 3) return [0, 0, 0];
    return [Number(m[0]) / 16 || 0, -(Number(m[1]) / 16) || 0, Number(m[2]) / 16 || 0];
  }

  function isVirtualOemForGun(id, aid, type) {
    if (!aid || !type) return false;
    var bc = gunMetaOf(id).builtinCandidates;
    if (bc && typeof bc === 'object') return !!(Array.isArray(bc[type]) && bc[type].indexOf(aid) >= 0);
    return !!(ATT[aid] && ATT[aid].builtin_attachment);
  }
  function setGunSlotAdapter(id, type, aid) {
    ensure(id);
    aid = aid || '';
    var av = slotAdaptersForGun(id).filter(function (a) { return ADAPTERS[a].slot === type; });
    if (aid && (av.indexOf(aid) < 0 || ADAPTERS[aid].slot !== type)) return { ok: false, msg: '此枪不支持该导轨适配器' };
    var cur = effectiveAtts(id)[type];
    if (cur) {
      if (aid) {
        var al = ADAPTERS[aid].allowed || [];
        if (al.length && al.indexOf(cur) < 0) return { ok: false, msg: '请先卸下当前瞄具再切换适配器' };
      } else if (!attAllowedBase(id, type, cur)) {
        return { ok: false, msg: '当前配件依赖导轨适配器，请先卸下配件' };
      }
    }
    var obj = st.slotAdapters[id] || (st.slotAdapters[id] = {});
    if (aid) obj[type] = aid; else delete obj[type];
    ATT_LIST_CACHE[id + '|' + type] = null;
    STAT_CACHE[id] = null;
    syncHeld(id); saveHeldState(id);
    return { ok: true };
  }
  function attAllowedBase(id, type, aid) {
    if (!aid || !ATT[aid] || ATT[aid].type !== type) return false;
    var list = ATT_GUNS[gunKey(id)] || [];
    return list.indexOf(aid) >= 0;
  }
  // 原版槽位适配器（如手枪增高座）会解锁其 allowed_attachments（如 #tacz:pistol_sight）
  // 原版 SlotAdapterHelper.allowsAttachment：一旦该槽位选了适配器，只按适配器的 allowed_attachments 判定，
  // 不再并入枪本身的直接用允许列表（否则选了手枪增高座还能装 ACOG、装了也不生效）。
  function attAllowed(id, type, aid) {
    if (!aid || !ATT[aid] || ATT[aid].type !== type) return false;
    var ad = type === 'scope' ? activeSlotAdapter(id, type) : null;
    if (ad) return (ad.allowed || []).indexOf(aid) >= 0;
    return attAllowedBase(id, type, aid);
  }
  function attItems(id, type) {
    var k = id + '|' + type;
    if (ATT_LIST_CACHE[k]) return ATT_LIST_CACHE[k];
    var list = ATT_GUNS[gunKey(id)] || [], out = [], seen = {};
    var ad = type === 'scope' ? activeSlotAdapter(id, type) : null;
    // 选中导轨适配器时，原版列表只显示该适配器 allowed_attachments 里的配件；未选适配器才显示枪直接支持的配件。
    if (ad) list = ad.allowed || [];
    for (var i = 0; i < list.length; i++) { var a = ATT[list[i]]; if (a && a.type === type && !seen[a.id]) { seen[a.id] = 1; out.push(a); } }
    out.sort(function (x, y) { return (x.sort || 0) - (y.sort || 0) || (x.id < y.id ? -1 : 1); });
    ATT_LIST_CACHE[k] = out; return out;
  }
  // 瞄具开镜矩阵：原版第一人称定位会把槽位适配器的 mount_offset 插在 scope_pos 与其 view 之间，
  // 因此带增高座的组合要用转换器生成的「gun|scope|adapter」专用矩阵（普通安装回退到 gun|scope）。
  function zoomListOf(aid) {
    var meta = ATT3D_META[aid], z = meta && meta.zoom;
    if (!Array.isArray(z) || !z.length) return [1.2];
    var out = [];
    for (var i = 0; i < z.length; i++) {
      var v = +z[i];
      if (isFinite(v) && v >= 1) out.push(v);
    }
    return out.length ? out : [1.2];
  }
  function zoomIndexFor(id, aid) {
    var n = zoomListOf(aid).length;
    if (n <= 1) return 0;
    var map = st.zoomNums && st.zoomNums[id];
    var idx = map && map[aid] != null ? Math.floor(+map[aid]) : 0;
    if (!isFinite(idx) || idx < 0) idx = 0;
    return idx % n;
  }
  function attAimInfo(id, aid) {
    if (!id || !aid) return null;
    var gk = gunKey(id), ad = effectiveSlotAdapter(id, 'scope', aid), base = null;
    if (ad) {
      var mk = SCOPE_AIM[gk + '|' + aid + '|' + ad];
      if (mk) base = mk;
    }
    if (!base) base = SCOPE_AIM[gk + '|' + aid];
    if (!base) return null;
    if (Array.isArray(base.vars) && base.vars.length > 1) {
      if (!base.__vars) {
        var arr = [];
        for (var i = 0; i < base.vars.length; i++) {
          var v = base.vars[i] || {};
          arr.push({ m: v.m, zoom: v.zoom, fov: v.fov, scope: !!base.scope, sight: !!base.sight });
        }
        base.__vars = arr;
      }
      return base.__vars[zoomIndexFor(id, aid) % base.__vars.length] || base;
    }
    return base;
  }
  // 原版 ZoomKey：仅在开镜状态下按 V，把瞄具的 zoom 数组切到下一档（多档倍镜：ELCAN/HAMR/VUDU/XM157）
  function zoomKeyAction() {
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    if (!gg || gg.state !== 'play') return false;
    try { if (gg.ui && gg.ui.screen) return false; } catch (e0) {}
    var id = gun(); if (!id || !GUNS[id]) return false;
    var aimingNow = !!(st.aiming || st.aimToggle);
    if (!aimingNow) return false;
    var sid = ''; try { sid = effectiveAtts(id).scope || ''; } catch (e1) {}
    if (!sid) return false;
    var zlist = zoomListOf(sid);
    if (zlist.length <= 1) { try { taczMsg('该瞄具不支持切换倍率'); } catch (e2) {} return false; }
    if (!st.zoomNums || typeof st.zoomNums !== 'object' || Array.isArray(st.zoomNums)) st.zoomNums = {};
    var map = st.zoomNums[id]; if (!map || typeof map !== 'object' || Array.isArray(map)) map = st.zoomNums[id] = {};
    var cur = zoomIndexFor(id, sid), next = (cur + 1) % zlist.length;
    map[sid] = next;
    saveHeldState(id);
    try { taczMsg('倍镜倍率：' + (Math.round(zlist[next] * 100) / 100) + 'x（' + (next + 1) + '/' + zlist.length + '）'); } catch (e3) {}
    return true;
  }
  self.__TACZ_ZOOM = function () { return zoomKeyAction(); };
  self.__TACZ_SCOPE_ZOOM_INFO = function () {
    var id = gun(); if (!id || !GUNS[id]) return null;
    var sid = ''; try { sid = effectiveAtts(id).scope || ''; } catch (e) {}
    if (!sid) return { gun: id, scope: '', list: [], index: 0, zoom: 1 };
    var list = zoomListOf(sid), idx = zoomIndexFor(id, sid);
    var si = attAimInfo(id, sid);
    return { gun: id, scope: sid, list: list, index: idx, zoom: list[idx], aimZoom: si && si.zoom, fov: si && si.fov,
             aimed: !!(st.aiming || st.aimToggle), adsZoomNow: st.adsZoomNow, viewM: st.viewM ? Array.prototype.slice.call(st.viewM) : null,
             vars: (function () { var gk = gunKey(id), ad = effectiveSlotAdapter(id, 'scope', sid); var b = (ad && SCOPE_AIM[gk + '|' + sid + '|' + ad]) || SCOPE_AIM[gk + '|' + sid]; return b && b.vars ? b.vars.length : 1; })() };
  };
  function magSize(id, att) {
    var b = BASE_STATS[id]; if (!b) return 1;
    var a = att && att.extended_mag;
    var lvl = a && ATT[a] ? Math.max(0, Math.min(3, (ATT[a].mods && ATT[a].mods.extended_mag_level) | 0)) : 0;
    return lvl ? b.extMag[lvl - 1] : b.mag;
  }
  function modVal(cur, m) {
    if (m == null) return cur;
    if (typeof m === 'number') return cur + m;
    if (typeof m === 'object') {
      if (typeof m.multiplier === 'number') cur *= m.multiplier;
      if (typeof m.addend === 'number') cur += m.addend;
      if (typeof m.function === 'string') {
        var f = m.function;
        if (f.indexOf('x > 0.5') >= 0) cur = cur > 0.5 ? cur * 1.5 : cur * 1.75;
        else if (f.indexOf('x > 2') >= 0) cur = cur > 2 ? cur + 2 : cur;
        else if (f.match(/^\s*y\s*=\s*1\s*$/)) cur = 1;
      }
    }
    return cur;
  }
  var STAT_CACHE = {};
  function statsOf(id) {
    ensure(id);
    var att = st.att[id] || {};
    var sig = id + '|' + JSON.stringify(att);
    if (STAT_CACHE[id] && STAT_CACHE[id].sig === sig) return STAT_CACHE[id].v;
    var g = GUNS[id], b = BASE_STATS[id], out = {
      mag: magSize(id, att), dmg: b.dmg, rpm: b.rpm, range: b.range, aimInacc: b.aimInacc, hip: b.hip,
      moveInacc: b.moveInacc != null ? b.moveInacc : b.hip,
      sneak: b.sneak, lieInacc: b.lieInacc != null ? b.lieInacc : b.sneak * 0.6,
      pitch: b.pitch, yaw: b.yaw, ads: b.ads, sprint: b.sprint, weight: b.weight,
      moveAim: b.moveAim || 0, moveReload: b.moveReload || 0, moveBase: b.moveBase || 0,
      armorIgnore: b.armorIgnore, headShot: b.headShot, ammoSpeed: b.ammoSpeed, pierce: b.pierce,
      silence: false, extMagLevel: 0, damageAdjust: null
    };
    var dmgMods = [];
    for (var i = 0; i < ATT_ORDER.length; i++) {
      var aid = att[ATT_ORDER[i]]; if (!aid || !ATT[aid] || !attAllowed(id, ATT_ORDER[i], aid)) continue;
      var m = ATT[aid].mods || {};
      if (m.damage != null) { out.dmg = modVal(out.dmg, m.damage); dmgMods.push(m.damage); }
      if (m.rpm != null) out.rpm = modVal(out.rpm, m.rpm);
      if (m.recoil && m.recoil.pitch != null) out.pitch = modVal(out.pitch, m.recoil.pitch);
      if (m.recoil && m.recoil.yaw != null) out.yaw = modVal(out.yaw, m.recoil.yaw);
      // 原版 InaccuracyModifier：inaccuracy 影响 stand/move/lie（不影响 aim/sneak）；
      // aim_inaccuracy 只影响 aim；sneak_inaccuracy 只影响 sneak；lie_inaccuracy 只影响 lie
      if (m.inaccuracy != null) {
        out.hip = modVal(out.hip, m.inaccuracy);
        out.moveInacc = modVal(out.moveInacc, m.inaccuracy);
        out.lieInacc = modVal(out.lieInacc, m.inaccuracy);
      } else if (typeof m.inaccuracy_addend === 'number') {
        out.hip += m.inaccuracy_addend; out.moveInacc += m.inaccuracy_addend; out.lieInacc += m.inaccuracy_addend;
      }
      if (m.aim_inaccuracy != null) out.aimInacc = modVal(out.aimInacc, m.aim_inaccuracy);
      if (m.sneak_inaccuracy != null) out.sneak = modVal(out.sneak, m.sneak_inaccuracy);
      if (m.lie_inaccuracy != null) out.lieInacc = modVal(out.lieInacc, m.lie_inaccuracy);
      if (m.effective_range != null) out.range = modVal(out.range, m.effective_range);
      if (m.armor_ignore != null) out.armorIgnore = modVal(out.armorIgnore, m.armor_ignore);
      if (m.head_shot != null) out.headShot = modVal(out.headShot, m.head_shot);
      if (m.ammo_speed != null) out.ammoSpeed = modVal(out.ammoSpeed, m.ammo_speed);
      if (m.pierce != null) out.pierce = modVal(out.pierce, m.pierce);
      if (m.ads != null) out.ads = modVal(out.ads, m.ads);
      if (typeof m.ads_addend === 'number') out.ads += m.ads_addend;
      if (typeof m.weight === 'number') out.weight += m.weight;
      if (m.silence && m.silence.use_silence_sound) out.silence = true;
      if (ATT_ORDER[i] === 'extended_mag' && typeof m.extended_mag_level === 'number') out.extMagLevel = m.extended_mag_level | 0;
    }
    // 原版 DamageModifier.eval：伤害倍率/加成对 damage_adjust 每一段距离伤害都生效
    if (g && g.damageAdjust && g.damageAdjust.length) {
      out.damageAdjust = [];
      for (var di = 0; di < g.damageAdjust.length; di++) {
        var pair = g.damageAdjust[di], pd = pair[0], pv = +pair[1];
        if (!isFinite(pv)) pv = b.dmg;
        var v = pv;
        for (var dm = 0; dm < dmgMods.length; dm++) v = modVal(v, dmgMods[dm]);
        // 原版 EntityKineticBullet.getDamage：第一段距离使用配件修正后的 EFFECTIVE_RANGE
        out.damageAdjust.push([di === 0 ? out.range : pd, Math.max(0, v)]);
      }
      out.dmg = out.damageAdjust[0][1];
    } else {
      out.dmg = Math.max(0, out.dmg);
    }
    out.mag = magSize(id, att);
    out.dmg = Math.max(0.01, Math.round(out.dmg * 100) / 100);
    out.rpm = Math.max(60, Math.round(out.rpm));
    out.ads = Math.max(0.02, Math.round(out.ads * 1000) / 1000);
    out.weight = Math.max(0.1, Math.round(out.weight * 100) / 100);
    out.range = Math.max(0.1, Math.round(out.range * 100) / 100);
    out.pierce = Math.max(1, Math.round(out.pierce || 1));
    STAT_CACHE[id] = { sig: sig, v: out };
    return out;
  }
  var HELD_REF = { stk: null };
  function heldStack() {
    try { var h = api.raw.game && api.raw.game.player && api.raw.game.player.inv; return h && h.slots ? h.slots[h.sel] || null : null; } catch (e) { return null; }
  }
  function syncHeld(id) {
    if (gun() !== id) return;
    var stk = heldStack(); if (!stk) return;
    if (stk !== HELD_REF.stk) {
      HELD_REF.stk = stk;
      var d = stk._tacz;
      if (!d || typeof d !== 'object' || d.gun !== id) {
        d = stk._tacz = { gun: id, ammo: BASE_STATS[id].mag, mode: GUNS[id].auto ? 'auto' : 'semi', att: {}, adapters: {}, off: {}, zoomNums: {} };
      }
      if (!d.att || typeof d.att !== 'object' || Array.isArray(d.att)) d.att = {};
      if (!d.adapters || typeof d.adapters !== 'object' || Array.isArray(d.adapters)) d.adapters = {};
      if (!d.off || typeof d.off !== 'object' || Array.isArray(d.off)) d.off = {};
      if (!d.zoomNums || typeof d.zoomNums !== 'object' || Array.isArray(d.zoomNums)) d.zoomNums = {};
      st.slotAdapters[id] = d.adapters; st.attOff[id] = d.off; st.zoomNums[id] = d.zoomNums;
      for (var t in d.att) { if (ATT_ORDER.indexOf(t) < 0 || !attAllowed(id, t, d.att[t])) d.att[t] = null; }
      for (var k = 0; k < ATT_ORDER.length; k++) if (d.att[ATT_ORDER[k]] === undefined) d.att[ATT_ORDER[k]] = null;
      ATT_LIST_CACHE[id + '|scope'] = null;
      var ammo = Math.floor(+d.ammo);
      if (!isFinite(ammo) || ammo < 0) ammo = 0;
      ammo = Math.min(magSize(id, d.att), ammo);
      var _gm = GUNS[id].fireModes || ['semi'];
      if (_gm.indexOf(d.mode) < 0) d.mode = GUNS[id].defaultMode || _gm[0] || 'semi';
      d.ammo = ammo;
      st.ammo[id] = d.ammo; st.mode[id] = d.mode; st.att[id] = d.att;
      st.persistSig = '';
    }
  }
  function saveHeldState(id) {
    if (!id || gun() !== id) return;
    var stk = heldStack(); if (!stk) return;
    stk._tacz = { gun: id, ammo: st.ammo[id], mode: st.mode[id], att: st.att[id], adapters: st.slotAdapters[id] || {}, off: st.attOff[id] || {}, zoomNums: st.zoomNums[id] || {} };
    HELD_REF.stk = stk;
  }
  function isCreative() {
    try { return api.player.mode === 'creative' || api.raw.game.mode === 'creative'; } catch (e) { return false; }
  }
  // ---------- 弹药盒 ammo_box / 弹药库 ammo_storage（原版机制移植） ----------
  var AMMO_BOXES = self.__TACZ_AMMO_BOX || {};
  var STORAGE_META = self.__TACZ_AMMO_STORAGE || {};
  for (var _bxk in AMMO_BOXES) { try { AMMO_BOXES[_bxk].tier = _bxk; } catch (eBX) {} }
  var AMMO_ID_BY_ITEM = {};
  for (var _aidk in AMMO_ITEMS) { if (typeof AMMO_ITEMS[_aidk] === 'string') AMMO_ID_BY_ITEM[AMMO_ITEMS[_aidk]] = _aidk; }
  AMMO_ID_BY_ITEM['tacz_ammo_762x39'] = AMMO_ID_BY_ITEM['tacz_ammo_762x39'] || '762x39';
  AMMO_ID_BY_ITEM['tacz_ammo_50ae'] = AMMO_ID_BY_ITEM['tacz_ammo_50ae'] || '50ae';
  AMMO_ID_BY_ITEM['tacz_ammo_338'] = AMMO_ID_BY_ITEM['tacz_ammo_338'] || '338';
  AMMO_ID_BY_ITEM['tacz_ammo_9mm'] = AMMO_ID_BY_ITEM['tacz_ammo_9mm'] || '9mm';
  function stackKeyOf(stk) {
    if (!stk) return '';
    try { var it = api.raw.ITEMS[stk.id]; return (it && it.key) || ''; } catch (e) { return ''; }
  }
  function ammoItemKeyOf(aid) {
    if (AMMO_ITEMS[aid]) return AMMO_ITEMS[aid];
    if (AMMO_ITEM[aid]) return AMMO_ITEM[aid];
    return 'tacz_ammo_' + aid;
  }
  function ammoStackSizeOfItem(ik) { return (AMMO_STACK && AMMO_STACK[ik]) || 60; }
  function boxDefOfStack(stk) {
    var key = stackKeyOf(stk); if (!key) return null;
    for (var t in AMMO_BOXES) if (AMMO_BOXES[t].item === key) return AMMO_BOXES[t];
    return null;
  }
  function boxDataOf(stk, bd) {
    if (!stk || !bd) return null;
    var b = stk._taczBox;
    if (!b || typeof b !== 'object') b = stk._taczBox = { ammoId: '', count: 0 };
    if (typeof b.ammoId !== 'string') b.ammoId = '';
    b.count = Math.max(0, Math.floor(+b.count || 0));
    return b;
  }
  function boxMaxRounds(bd, itemKey) { return ammoStackSizeOfItem(itemKey) * 3 * (bd.mult || 1); }
  function boxSuppliesAmmo(stk, gunItemKey) {
    var bd = boxDefOfStack(stk); if (!bd) return false;
    var b = boxDataOf(stk, bd);
    if (bd.allType) return true;
    var aid = AMMO_ID_BY_ITEM[gunItemKey] || '';
    if (bd.creative) return !!b.ammoId && b.ammoId === aid;
    return b.ammoId === aid && b.count > 0;
  }
  function invSlotsRaw() {
    try { return api.raw.game.player.inv.slots || []; } catch (e) { return []; }
  }
  // 供弹源枚举：HUD 显示的“可用备弹”必须与实际能扣掉的完全一致，
  // 否则会出现“打了半天不消耗”（列表里算得到、扣的时候找不到）的诡异状态。
  function ammoSources(id) {
    var ik = AMMO_ITEM[id]; if (!ik) return [];
    var slots = invSlotsRaw(), out = [], aid = AMMO_ID_BY_ITEM[ik] || '';
    for (var i = 0; i < slots.length; i++) {
      var stk = slots[i]; if (!stk) continue;
      var key = stackKeyOf(stk);
      if (key === ik) { out.push({ slot: i, kind: 'item', n: Math.max(0, stk.count | 0) }); continue; }
      var bd = boxDefOfStack(stk); if (!bd) continue;
      var b = boxDataOf(stk, bd);
      if (bd.allType) { out.push({ slot: i, kind: 'inf', def: bd, box: b, n: 99999, infinite: true }); continue; }
      if (bd.creative) {
        if (b.ammoId === aid) out.push({ slot: i, kind: 'inf', def: bd, box: b, n: 99999, infinite: true });
        continue;
      }
      if (b.ammoId === aid && b.count > 0) out.push({ slot: i, kind: 'box', def: bd, box: b, n: b.count | 0 });
    }
    return out;
  }
  function invAmmoCount(id) {
    var list = ammoSources(id), n = 0;
    for (var i = 0; i < list.length; i++) n += list[i].infinite ? 99999 : list[i].n;
    return n;
  }
  function hasInfiniteAmmoSource(id) {
    var list = ammoSources(id);
    for (var i = 0; i < list.length; i++) if (list[i].infinite) return true;
    return false;
  }
  function consumeInvRound(id) {
    var list = ammoSources(id), i, slots = invSlotsRaw();
    // 1) 先扣真实弹药物品（按格堆叠）
    for (i = 0; i < list.length; i++) {
      var it = list[i]; if (it.kind !== 'item' || it.n <= 0) continue;
      var stk = slots[it.slot]; if (!stk) continue;
      stk.count = (stk.count | 0) - 1;
      if (stk.count <= 0) slots[it.slot] = null;
      return true;
    }
    // 2) 再扣普通弹药盒里的数量
    for (i = 0; i < list.length; i++) {
      var bx = list[i]; if (bx.kind !== 'box' || !bx.box || bx.box.count <= 0) continue;
      bx.box.count -= 1;
      if (bx.box.count <= 0) { bx.box.count = 0; bx.box.ammoId = ''; }
      return true;
    }
    // 3) 创造弹药盒 / 全类型创造盒：按原版就是无限供弹，不扣数
    for (i = 0; i < list.length; i++) if (list[i].infinite) return true;
    return false;
  }
  // 干火提示：明确告诉玩家“这把枪要哪种弹、背包/弹药盒里各有多少、包里放的是哪种弹”
  function ammoNameOfItem(ik) {
    try { var n = (self.__TACZ_AMMO_NAME || {})[ik]; if (n) return n; } catch (e) {}
    return ik || '弹药';
  }
  function ammoBagScan(id) {
    var need = AMMO_ITEM[id] || '', slots = invSlotsRaw();
    var itemN = 0, boxN = 0, infN = 0, other = {};
    for (var i = 0; i < slots.length; i++) {
      var stk = slots[i]; if (!stk) continue;
      var key = stackKeyOf(stk);
      if (key === need) { itemN += stk.count | 0; continue; }
      var bd = boxDefOfStack(stk);
      if (bd) {
        var b = boxDataOf(stk, bd), aid = AMMO_ID_BY_ITEM[need] || '';
        if (bd.allType || (bd.creative && b.ammoId === aid)) infN++;
        else if (b.ammoId === aid && b.count > 0) boxN += b.count | 0;
        continue;
      }
      if (/^tacz_ammo_/.test(key)) other[key] = (other[key] || 0) + (stk.count | 0);
    }
    return { need: need, itemN: itemN, boxN: boxN, infN: infN, other: other };
  }
  function dryAmmoMsg(id) {
    var sc = ammoBagScan(id), nm = ammoNameOfItem(sc.need), gname = (GUNS[id] && GUNS[id].name) || '这把枪';
    var tx = gname + ' 需要 ' + nm + '：背包 ' + sc.itemN + ' 发、弹药盒 ' + sc.boxN + ' 发';
    if (sc.infN > 0) tx += '（有创造弹药盒，可直接无限供弹）';
    var keys = [];
    for (var k in sc.other) keys.push(k);
    if (keys.length) {
      var parts = [];
      for (var i = 0; i < keys.length && i < 2; i++) parts.push(ammoNameOfItem(keys[i]) + ' x' + sc.other[keys[i]]);
      tx += '；背包里放的是 ' + parts.join('、') + '（弹种不对）';
    }
    return tx;
  }
  function isInvReloadGun(id) {
    var g = GUNS[id]; return !!(g && g.metaRef && g.metaRef.reloadType === 'inventory');
  }
  function storageMetaOfLevel(lvl) {
    var k = 'tacz_ammo_storage' + (lvl === 1 ? '_gold' : lvl === 2 ? '_diamond' : '');
    return STORAGE_META[k] || { name: '弹药库', level: lvl || 0, capacityStacks: (lvl === 1 ? 432 : lvl === 2 ? 864 : 216) };
  }
  function storageByPos(pk, lvl) {
    var all = api.store.ammoStorages;
    if (!all || typeof all !== 'object') all = api.store.ammoStorages = {};
    var s = all[pk];
    if (!s || typeof s !== 'object') s = all[pk] = { level: lvl | 0, inv: {} };
    if (!s.inv || typeof s.inv !== 'object') s.inv = {};
    s.level = lvl | 0;
    return s;
  }
  function storageUsedStacks(s) {
    var u = 0;
    for (var aid in s.inv) {
      var c = s.inv[aid] | 0; if (c <= 0) continue;
      u += Math.ceil(c / ammoStackSizeOfItem(ammoItemKeyOf(aid)));
    }
    return u;
  }
  function storageTypeCount(s) { var n = 0; for (var k in s.inv) if ((s.inv[k] | 0) > 0) n++; return n; }
  function storageFreeFor(s, aid) {
    var meta = storageMetaOfLevel(s.level), cap = meta.capacityStacks || 216;
    var itemKey = ammoItemKeyOf(aid), ss = ammoStackSizeOfItem(itemKey);
    var cur = Math.max(0, s.inv[aid] | 0);
    if (cur <= 0 && storageTypeCount(s) >= 27) return 0;
    var curStacks = Math.ceil(cur / ss), total = storageUsedStacks(s);
    var other = Math.max(0, total - curStacks);
    var maxCount = Math.max(0, cap - other) * ss;
    return Math.max(0, maxCount - cur);
  }
  function storageInsert(s, aid, n) {
    if (!s || !s.inv || !aid) return 0;
    n = +n; if (!isFinite(n) || n <= 0) return 0;
    n = Math.floor(n); if (!n) return 0;
    var got = Math.min(n, storageFreeFor(s, aid)); if (!(got > 0) || !isFinite(got)) return 0;
    s.inv[aid] = Math.max(0, s.inv[aid] | 0) + got;
    return got;
  }
  function storageExtract(s, aid, n) {
    if (!s || !s.inv || !aid) return 0;
    var cur = Math.max(0, s.inv[aid] | 0);
    n = +n; if (!isFinite(n) || n <= 0 || cur <= 0) return 0;
    var got = Math.min(cur, Math.floor(n));
    if (!(got > 0)) return 0;
    cur -= got; if (cur <= 0) delete s.inv[aid]; else s.inv[aid] = cur;
    return got;
  }
  // 弹药盒在物品栏内右键：光标是弹药盒时，右键弹药→存入；右键空格→取出（原版 AmmoBoxItem.overrideOtherStackedOnMe）
  api.onInventoryItemUse(function (screen, slot, ui, button, shift) {
    if (button !== 2 || !ui || !ui.cursor) return false;
    var cur = ui.cursor, bd = boxDefOfStack(cur); if (!bd) return false;
    var b = boxDataOf(cur, bd), st = slot.get(), sk = stackKeyOf(st);
    var aid2 = sk ? (AMMO_ID_BY_ITEM[sk] || '') : '';
    if (st && aid2) {
      if (bd.creative) {
        b.ammoId = aid2; b.count = ammoStackSizeOfItem(sk);
        taczMsg((AMMO_NAME_SAFE(sk)) + '：已指定为创造弹药盒弹种', '#9CFF9C'); return true;
      }
      if (b.count > 0 && b.ammoId && b.ammoId !== aid2) { taczMsg('弹药盒内已有其他弹药，先用空或取出', '#FF6B6B'); return true; }
      var maxR = boxMaxRounds(bd, sk), room = maxR - b.count;
      if (room <= 0) { taczMsg('弹药盒已满（' + maxR + ' 发）', '#FF6B6B'); return true; }
      var takeN = Math.min(room, st.count | 0);
      b.ammoId = aid2; b.count += takeN;
      st.count -= takeN; if (st.count <= 0) slot.set(null);
      taczMsg('已存入 ' + AMMO_NAME_SAFE(sk) + ' x' + takeN + '（' + b.count + '/' + maxR + '）', '#9CFF9C');
      return true;
    }
    if (!st) {
      if (bd.allType) { taczMsg('全类型创造弹药盒：无需指定弹种，可直接供弹', '#9CFF9C'); return true; }
      if (!b.ammoId) { taczMsg('请在弹药盒放入一种弹药进行指定', '#FF6B6B'); return true; }
      var ik2 = ammoItemKeyOf(b.ammoId), ss2 = ammoStackSizeOfItem(ik2);
      if (bd.creative) {
        slot.set(makeStack(ik2, ss2));
        taczMsg('创造弹药盒：取出 ' + AMMO_NAME_SAFE(ik2) + ' x' + ss2, '#9CFF9C'); return true;
      }
      if (b.count <= 0) { taczMsg('弹药盒是空的', '#FF6B6B'); return true; }
      var outN = Math.min(ss2, b.count);
      slot.set(makeStack(ik2, outN));
      b.count -= outN;
      if (b.count <= 0) { b.count = 0; b.ammoId = ''; }
      taczMsg('已取出 ' + AMMO_NAME_SAFE(ik2) + ' x' + outN, '#9CFF9C');
      return true;
    }
    return false;
  });
  function AMMO_NAME_SAFE(ik) {
    try { var nm = (self.__TACZ_AMMO_NAME || {})[ik]; return nm || ik; } catch (e) { return ik; }
  }
  function fillBoxFromStorage(stk, bd, s) {
    var b = boxDataOf(stk, bd);
    if (bd.allType) { taczMsg('全类型创造弹药盒无需补充', '#9CFF9C'); return; }
    if (!b.ammoId) { taczMsg('请在弹药盒放入一种弹药进行指定', '#FF6B6B'); return; }
    if (bd.creative) { b.count = ammoStackSizeOfItem(ammoItemKeyOf(b.ammoId)); taczMsg('创造弹药盒：已补满（无限供应）', '#9CFF9C'); return; }
    var ik = ammoItemKeyOf(b.ammoId), maxR = boxMaxRounds(bd, ik), need = Math.max(0, maxR - b.count);
    if (need <= 0) { taczMsg('弹药盒已满', '#AAAAAA'); return; }
    var got = storageExtract(s, b.ammoId, need);
    if (got <= 0) { taczMsg('补充失败，无该种类库存', '#FF6B6B'); return; }
    b.count += got;
    taczMsg('已拾取 ' + AMMO_NAME_SAFE(ik) + ' x' + got + '（' + b.count + '/' + maxR + '）', '#9CFF9C');
  }
  function unloadBoxToStorage(stk, bd, s) {
    var b = boxDataOf(stk, bd);
    if (bd.creative || bd.allType) { taczMsg('创造弹药盒不能退回弹药库', '#FF6B6B'); return; }
    if (!b.ammoId || b.count <= 0) { taczMsg('弹药盒是空的', '#FF6B6B'); return; }
    var nmU = AMMO_NAME_SAFE(ammoItemKeyOf(b.ammoId));
    var got = storageInsert(s, b.ammoId, b.count);
    if (got <= 0) { taczMsg('弹药库已满或类型已达上限', '#FF6B6B'); return; }
    b.count -= got; if (b.count <= 0) { b.count = 0; b.ammoId = ''; }
    taczMsg('已卸载 ' + nmU + ' x' + got + ' 至弹药库', '#9CFF9C');
  }
  function reserveCount(id) {
    if (isInvReloadGun(id)) return invAmmoCount(id);
    var it = AMMO_ITEM[id]; if (!it) return 0;
    try { return api.player.count(it) | 0; } catch (e) { return 0; }
  }

  // 原版脚本参数（deagle/ak47 为 xmag_reload_logic.lua 的 feed；其余枪取 data reload.feed）
  var RELOAD_FEED = {
    tacz_deagle: { empty: 1.67, tac: 1.2, xEmpty: 1.93, xTac: 1.53 },
    tacz_ak47: { empty: 2.25, tac: 1.55, xEmpty: 2.5, xTac: 1.54 },
    tacz_awm: { empty: 2.85, tac: 2.05 },
    tacz_glock18: { empty: 1.63, tac: 1.05 }
  };
  var st = {
    ammo: {}, chamber: {}, mode: {}, att: {}, slotAdapters: {}, attOff: {}, zoomNums: {}, viewM: null, viewSig: '', camQuat: [0, 0, 0, 1], t: 0, cd: 0, reloadT: 0, reloadDur: 0, reloadEmpty: false, reloadFeed: 0, reloadFed: false,
    drawT: 0, drawDur: 0, switchT: 0, switchDur: 0, switchKey: '',
    inspectT: 0, inspectDur: 0, shootT: 0, shootDur: 0, bloom: 0, firing: false,
    aimT: 0, aiming: false, aimToggle: false, pcLeft: false, pcAim: false, hudNow: 0, sprintT: 0,
    shots: 0, parts: [], lastGun: null, animName: 'static_idle', animT: 0,
    resPct: 100, ss: 1, nativeSs: 1, rootFov: 60, firstPerson: true, bobActive: false, bobX: 0, bobY: 0,
    lastDrawOrder: '', tpGun: null, hudFrames: 0, inspectAnim: 'inspect', reloadAnim: 'reload_tactical', inspectEmpty: false, persistSig: '',
    projectiles: [], projAcc: 0, lastExplosion: null, projExpired: 0
  };

  self.__TACZ_STATE = st;   // 调试/自测用

  // ===== v37 镜内放大（PiP）+ 原版 ScopeLens 效果 =====
  // 原版 TACZ 的 ScopeLensRenderer 是在主世界帧缓冲后做屏幕空间镜片 pass；这里同样把镜内画面单独渲染，
  // 镜外保持 1x 主视野，再用原版 scope_lens.fsh 的畸变/色散/边缘暗角/染色/夜视逻辑合成到镜片圆内。
  var PIP = { tried: false, ok: true, active: false, req: null, cfgCache: {}, cropFrac: 0.55, lensAid: '', drawnSeq: -1, draws: 0, lastAid: '', latched: false, latchAt: 0 };
  var PIP_LATCH_AIM = 0.86, PIP_ZOOM_IN_MS = 90;
  function pipOn(gg) {
    var v = true;
    try {
      var g = gg || (api.raw && api.raw.game);
      var s = g && g.settings;
      if (s && s.taczScopePip !== undefined && s.taczScopePip !== null) {
        var x = s.taczScopePip;
        v = !(x === false || x === 0 || x === '0' || x === 'off' || x === 'false');
      }
    } catch (e) {}
    return v;
  }
  function setPip(v) {
    try {
      var gg = api.raw && api.raw.game;
      if (gg) {
        if (!gg.settings) gg.settings = {};
        gg.settings.taczScopePip = !!v;
        if (typeof gg.saveSettings === 'function') gg.saveSettings();
      }
    } catch (e) {}
    return !!v;
  }
  function ensurePip() { PIP.tried = true; PIP.ok = true; return true; }
  function lensCfgOf(aid) {
    aid = aid || '';
    if (PIP.cfgCache[aid]) return PIP.cfgCache[aid];
    var raw = {};
    try { raw = (ATT3D_META[aid] && ATT3D_META[aid].scope_lens) || {}; } catch (e) {}
    function cl(v, fb, lo, hi) { return (typeof v === 'number' && isFinite(v)) ? Math.max(lo, Math.min(hi, v)) : fb; }
    var hex = (typeof raw.tint === 'string' && raw.tint) ? raw.tint : '#70AEE8';
    var hx = hex.replace('#', '').trim();
    if (hx.length === 3) hx = hx.charAt(0) + hx.charAt(0) + hx.charAt(1) + hx.charAt(1) + hx.charAt(2) + hx.charAt(2);
    var tr = parseInt(hx.slice(0, 2), 16), tg = parseInt(hx.slice(2, 4), 16), tb = parseInt(hx.slice(4, 6), 16);
    if (!isFinite(tr)) tr = 0x70; if (!isFinite(tg)) tg = 0xAE; if (!isFinite(tb)) tb = 0xE8;
    var stg = cl(raw.tint_strength, 0.2, 0, 1);
    var modes = { NORMAL: 0, NIGHT_VISION_GREEN: 1, NIGHT_VISION_WHITE: 2, THERMAL_WHITE_HOT: 3, THERMAL_BLACK_HOT: 4, THERMAL_IRONBOW: 5 };
    var mv = modes[String(raw.vision_mode || 'NORMAL').toUpperCase()]; if (mv == null) mv = 0;
    var cfg = {
      distortion: cl(raw.distortion, 0.05, 0, 0.2),
      aberration: cl(raw.aberration, 0.007, 0, 0.03),
      edgeWidth: cl(raw.edge_width, 0.35, 0, 2),
      vignetteStrength: cl(raw.vignette_strength, 1, 0, 1),
      vignetteWidth: cl(raw.vignette_width, 0.35, 0, 2),
      tint: [1 + (tr / 255 - 1) * stg, 1 + (tg / 255 - 1) * stg, 1 + (tb / 255 - 1) * stg],
      visionMode: mv,
      visionGain: cl(raw.vision_gain, 3, 1,12),
      visionNoise: cl(raw.vision_noise, 0.025, 0, 0.2)
    };
    PIP.cfgCache[aid] = cfg;
    return cfg;
  }
  function baseFovFor(gg, a) {
    var f = 70;
    try { f = +((gg.settings && gg.settings.fov) || 70); } catch (e0) {}
    try {
      var aa = (a != null) ? a : (gg.frameA != null ? gg.frameA : 1);
      var om = gg.oFovMod != null ? gg.oFovMod : 1, fm = gg.fovMod != null ? gg.fovMod : 1;
      var eff = (gg.settings && gg.settings.fovEffects != null) ? gg.settings.fovEffects : 1;
      f *= 1 + ((om * (1 - aa) + fm * aa) - 1) * eff;
      if (gg.headInWater) f *= 6 / 7;
    } catch (e1) {}
    if (!(f > 1) || !isFinite(f)) f = 70;
    return f;
  }
  function pipZoomNow() {
    var z = Math.max(1, +(st.adsZoomNow || 1));
    if (!PIP.latched) return 1;
    try {
      var nowP = (self.performance && performance.now) ? performance.now() : Date.now();
      var k = Math.max(0, Math.min(1, (nowP - (PIP.latchAt || 0)) / PIP_ZOOM_IN_MS));
      if (PIP.latchAt) k = k * k * (3 - 2 * k);
      else k = 1;
      z = 1 + (z - 1) * k;
    } catch (eK) {}
    return Math.max(1, z);
  }
  function pipLensFov(gg, a) {
    var base = baseFovFor(gg, a);
    var z = pipZoomNow();
    return Math.atan(Math.tan(base * Math.PI / 360) / z) * 360 / Math.PI;
  }
  function pipScopeAid(id) {
    try {
      var sid = effectiveAtts(id).scope;
      if (!sid) return null;
      var meta = ATT3D_META[sid];
      if (!meta || !meta.scope) return null;
      var si = attAimInfo(id, sid);
      if (si && si.scope === false) return null;
      return sid;
    } catch (e) { return null; }
  }
  function pipCapable(id, gg) {
    if (!pipOn(gg)) return false;
    if (gg && gg.__modLensOk === false) return false;
    if (!ensurePip()) return false;
    return !!pipScopeAid(id);
  }
  function modLensPrepare(gg, a) {
    PIP.active = false;
    try {
      if (!gg || (gg.perspective || 0) !== 0) return null;
      if (!pipOn(gg) || gg.__modLensOk === false || !ensurePip()) return null;
      var id = gun();
      if (!id || !GUNS[id]) return null;
      var sid = pipScopeAid(id);
      if (!sid) return null;
      // 抬枪阶段先不渲染第二视图（镜片透出 1x 主世界，与原版抬枪观感一致），接近贴眼(86%)后才切入 PiP 并短促拉近
      var aimingNow = !!st.aiming;
      if (!PIP.latched) {
        if (aimingNow && (st.aimT || 0) >= PIP_LATCH_AIM) {
          PIP.latched = true;
          try { PIP.latchAt = (self.performance && performance.now) ? performance.now() : Date.now(); } catch (eK0) { PIP.latchAt = 0; }
        } else return null;
      } else if (!aimingNow && (st.aimT || 0) <= 0.02) {
        PIP.latched = false; PIP.latchAt = 0; return null;
      }
      if (!(st.aimT > 0.01) || !(st.adsZoomNow > 1.0001)) return null;
      var norm = st.scopeLensNorm;
      if (!norm || !(norm.r > 0.004) || !isFinite(norm.x) || !isFinite(norm.y)) return null;
      var cf = Math.max(0.16, Math.min(0.95, norm.r * 2.5));
      var req = PIP.req || (PIP.req = {});
      req.fov = pipLensFov(gg, a);
      if (!(req.fov > 0.1)) return null;
      req.cropFrac = cf; req.got = false; req.lensAid = sid;
      PIP.cropFrac = cf; PIP.lensAid = sid; PIP.active = true;
      return req;
    } catch (e) { PIP.active = false; return null; }
  }


  self.__TACZ_PIP_INFO = function () {
    var rq = PIP.req || {};
    return {
      ok: !!PIP.ok, active: !!PIP.active, seq: rq.seq || 0, drawnSeq: rq.drawnSeq || -1,
      got: !!rq.got, cropFrac: PIP.cropFrac, lensAid: PIP.lensAid, lastAid: rq.lastAid || PIP.lastAid,
      draws: rq.draws || 0, glSize: (function () { try { return api.raw.game.renderer.__lensGL ? api.raw.game.renderer.__lensGL.size : 0; } catch (e) { return 0; } })(), rawW: (function () { try { return api.raw.game.renderer.__lensGL ? api.raw.game.renderer.__lensGL.size : 0; } catch (e) { return 0; } })(), coreLensOk: (function () { try { return api.raw.game.__modLensOk !== false; } catch (e) { return true; } })(),
      buffered: !!rq.got, latched: !!PIP.latched, minAim: PIP_LATCH_AIM, resPct: pipResPct(),
      cropSide: (function(){ try { var c=api.raw.game.renderer&&api.raw.game.renderer.canvas; var cf=Math.max(0.08,Math.min(1,PIP.cropFrac||0.55)); return c?Math.max(8,Math.min(Math.round(c.height*cf),Math.min(c.width,c.height))):0; } catch(e){return 0;} })(),
      mask: st.lensMask ? { x: st.lensMask.x, y: st.lensMask.y, w: st.lensMask.w, h: st.lensMask.h, wpx: st.lensMask.wpx, hpx: st.lensMask.hpx, empty: !!st.lensMask.empty, pixels: st.lensMask.pixels || 0, maxR: st.lensMask.maxR || 0 } : null
    };
  };
  self.__TACZ_PIP_CFG = function (aid) { return lensCfgOf(aid); };
  self.__TACZ_PIP_RAW = function () { return null; };

  // 六个 HUD/触屏按钮的默认位置（都可由原版按钮布局编辑器拖拽、缩放；PC 模式下整组隐藏）
  var BTN_IDS = ['fire', 'reload', 'inspect', 'mode', 'mod', 'aim', 'interact', 'zoom'];
  function btnBase(W, H) {
    var R = Math.max(18, Math.min(30, W * 0.042));
    var fx = W - R - 78, fy = H - R - 30;
    return {
      fire: { x: fx, y: fy, r: R },
      reload: { x: fx - R * 2.1, y: fy + R * 0.25, r: R * 0.72 },
      inspect: { x: fx - R * 0.3, y: fy - R * 2.0, r: R * 0.66 },
      mode: { x: fx - R * 2.25, y: fy - R * 1.85, r: R * 0.6 },
      mod: { x: fx - R * 3.7, y: fy + R * 0.2, r: R * 0.55 },
      aim: { x: fx - R * 4.5, y: fy - R * 1.15, r: R * 0.66 },
      interact: { x: fx - R * 3.7, y: fy - R * 1.6, r: R * 0.58 },
      zoom: { x: fx - R * 5.8, y: fy - R * 1.15, r: R * 0.6 }
    };
  }
  // 右下角弹药 HUD 的默认包围盒（逻辑坐标）；可在模组设置 → 自定义 TACZ 按钮/弹药显示 里拖动、缩放
  function ammoHudRect(W, H) { return { x: W - 118, y: H - 47, w: 92, h: 30 }; }
  // ---------- 枪械渲染分辨率（默认 100% = 跟随屏幕实际像素；固定不自动升降；滑块 15%~100%） ----------
  var RES_MIN = 15, RES_MAX = 100;
  function cleanRes(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return 100;
    v = +v; if (!isFinite(v)) return 100;
    if (v < RES_MIN) v = RES_MIN; if (v > RES_MAX) v = RES_MAX;
    return Math.round(v);
  }
  function resPct() {
    var v = 100;
    try { var gg = api.raw.game; v = gg && gg.settings && gg.settings.taczGunResolution; } catch (e) {}
    return cleanRes(v);
  }
  function setResPct(v) {
    v = cleanRes(v);
    try {
      var gg = api.raw.game;
      if (gg) { if (!gg.settings) gg.settings = {}; gg.settings.taczGunResolution = v; if (typeof gg.saveSettings === 'function') gg.saveSettings(); }
    } catch (e) {}
    return v;
  }
  // ---------- 镜内放大分辨率（默认 100% = 跟随屏幕裁剪区域实际像素；滑块 25%~200%） ----------
  var PIPRES_MIN = 25, PIPRES_MAX = 200;
  function cleanPipRes(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return 100;
    v = +v; if (!isFinite(v)) return 100;
    if (v < PIPRES_MIN) v = PIPRES_MIN; if (v > PIPRES_MAX) v = PIPRES_MAX;
    return Math.round(v);
  }
  function pipResPct() {
    var v = 100;
    try { var gg = api.raw.game; v = gg && gg.settings && gg.settings.taczPipResolution; } catch (e) {}
    return cleanPipRes(v);
  }
  function setPipResPct(v) {
    v = cleanPipRes(v);
    try {
      var gg = api.raw.game;
      if (gg) { if (!gg.settings) gg.settings = {}; gg.settings.taczPipResolution = v; if (typeof gg.saveSettings === 'function') gg.saveSettings(); }
    } catch (e) {}
    return v;
  }
  self.__TACZ_PIP_RES = function (v) {
    if (arguments.length === 0) return pipResPct();
    return setPipResPct(v);
  };
  // ---------- v40 分倍镜灵敏度：参考 Sharpsharp Gunplay Overhaul 的分倍镜滑条设计 + 原版 TACZ MouseHandlerMixin 公式 ----------
  // 100% = 原版 TACZ 倍镜灵敏度（MDV133 距离系数 1.33，随 FOV 缩小自动降低）；滑块是在此基础上的独立倍率（0%~200%）。
  var SCOPE_SENS_MIN = 0, SCOPE_SENS_MAX = 200, SCOPE_SENS_DEF = 100;
  var SCOPE_SENS_KEYS = ['iron', 'reddot', 'z2', 'z3', 'z4', 'z6', 'z8', 'z10'];
  var SCOPE_SENS_ZOOMS = [2, 3, 4, 6, 8, 10];
  var SCOPE_SENS_LABELS = {
    iron: '机瞄（无瞄具）灵敏度', reddot: '红点 / 全息灵敏度',
    z2: '2 倍镜灵敏度', z3: '3 倍镜灵敏度', z4: '4 倍镜灵敏度',
    z6: '6 倍镜灵敏度', z8: '8 倍镜灵敏度', z10: '10 倍镜灵敏度'
  };
  var SCOPE_SENS_DESCS = {
    iron: '未安装任何瞄具、使用枪械自带机械瞄具时的开镜灵敏度',
    reddot: '红点、全息、反射式瞄具等低倍无放大瞄具共用此项（含 UH-1、APM4s、ACRO 等）',
    z2: '2 倍镜基准档（2x~3x 之间按倍率线性混合到 3 倍档）',
    z3: '3 倍镜基准档（3x~4x 之间按倍率线性混合到 4 倍档）',
    z4: '4 倍镜基准档（4x~6x 之间按倍率线性混合到 6 倍档）',
    z6: '6 倍镜基准档（6x~8x 之间按倍率线性混合到 8 倍档）',
    z8: '8 倍镜基准档（8x 以上按倍率线性混合到 10 倍档）',
    z10: '10 倍及以上倍镜档位'
  };
  function cleanScopeSens(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return SCOPE_SENS_DEF;
    v = +v; if (!isFinite(v)) return SCOPE_SENS_DEF;
    if (v < SCOPE_SENS_MIN) v = SCOPE_SENS_MIN;
    if (v > SCOPE_SENS_MAX) v = SCOPE_SENS_MAX;
    return Math.round(v);
  }
  function scopeSensStore(create) {
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    if (!gg) return null;
    if (!gg.settings) { if (!create) return null; gg.settings = {}; }
    var obj = gg.settings.taczScopeSens;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      if (!create) return null;
      obj = gg.settings.taczScopeSens = {};
    }
    return obj;
  }
  function scopeSensOf(key) {
    if (SCOPE_SENS_KEYS.indexOf(key) < 0) return SCOPE_SENS_DEF;
    var obj = scopeSensStore(false);
    return cleanScopeSens(obj ? obj[key] : undefined);
  }
  function setScopeSens(key, v) {
    if (SCOPE_SENS_KEYS.indexOf(key) < 0) return SCOPE_SENS_DEF;
    v = cleanScopeSens(v);
    var obj = scopeSensStore(true);
    if (obj) obj[key] = v;
    try { var gg = api.raw.game; if (gg && typeof gg.saveSettings === 'function') gg.saveSettings(); } catch (e) {}
    return v;
  }
  function resetScopeSens() {
    var obj = scopeSensStore(true);
    if (obj) for (var i = 0; i < SCOPE_SENS_KEYS.length; i++) obj[SCOPE_SENS_KEYS[i]] = SCOPE_SENS_DEF;
    try { var gg = api.raw.game; if (gg && typeof gg.saveSettings === 'function') gg.saveSettings(); } catch (e) {}
    return SCOPE_SENS_DEF;
  }
  // 按倍率取滑块倍率：2x/3x/4x/6x/8x/10x 线性插值（与 Sharpsharp 的 valueAtZoom 一致）；超出 10x 取 10x 档
  function scopeSensMulAtZoom(zoom) {
    zoom = +zoom;
    if (!isFinite(zoom) || zoom <= 2) return cleanScopeSens(scopeSensOf('z2')) / 100;
    var prevZ = 2, prevV = scopeSensOf('z2');
    for (var i = 0; i < SCOPE_SENS_ZOOMS.length; i++) {
      var bz = SCOPE_SENS_ZOOMS[i], bv = scopeSensOf('z' + bz);
      if (zoom <= bz) {
        if (bz === prevZ) return bv / 100;
        return (prevV + (bv - prevV) * (zoom - prevZ) / (bz - prevZ)) / 100;
      }
      prevZ = bz; prevV = bv;
    }
    return prevV / 100;
  }
  // 当前武器的瞄具档位：机瞄 / 红点全息 / 按倍率插值；与 updateAdsAdvance 使用同一份 st.att[id].scope 与 SCOPE_AIM
  function scopeSensInfoOf(id) {
    if (!id || !GUNS[id]) return { kind: 'iron', zoom: 1, mul: 1 };
    var sAid = null;
    try { sAid = effectiveAtts(id).scope; } catch (e) {}
    var si = sAid ? attAimInfo(id, sAid) : null;
    if (si) {
      var z = +si.zoom; if (!(z > 0) || !isFinite(z)) z = 1;
      if (String(sAid).indexOf('sight_') === 0 || z <= 2.001) return { kind: 'reddot', zoom: z, mul: cleanScopeSens(scopeSensOf('reddot')) / 100 };
      return { kind: 'zoom', zoom: z, mul: scopeSensMulAtZoom(z) };
    }
    return { kind: 'iron', zoom: +(GUNS[id].ironZoom || 1), mul: cleanScopeSens(scopeSensOf('iron')) / 100 };
  }
  // 原版 MathUtil：magnificationToFov + zoomSensitivityRatio（MDV133，coeff=1.33）；zoomNow 为当前实际渲染倍率
  var SCOPE_SENS_COEFF = 1.33;
  function scopeSensCalc(zoomNow, aimT, fovDeg, targetMul) {
    zoomNow = +zoomNow; aimT = +aimT; fovDeg = +fovDeg; targetMul = +targetMul;
    if (!isFinite(zoomNow) || zoomNow < 1) zoomNow = 1;
    if (!isFinite(aimT)) aimT = 0; aimT = Math.max(0, Math.min(1, aimT));
    if (!isFinite(fovDeg) || fovDeg < 10 || fovDeg > 150) fovDeg = 70;
    if (!isFinite(targetMul) || targetMul < 0) targetMul = 1;
    if (aimT <= 0.0001) return 1;
    var origHalf = fovDeg * Math.PI / 360;
    var curHalf = Math.atan(Math.tan(origHalf) / zoomNow);
    var ratio = Math.atan(Math.tan(curHalf) * SCOPE_SENS_COEFF) / Math.max(1e-9, Math.atan(Math.tan(origHalf) * SCOPE_SENS_COEFF));
    var userMul = 1 + (targetMul - 1) * aimT; // 开镜过程中从 1 平滑过渡到该倍镜滑块倍率
    var out = ratio * userMul;
    if (!isFinite(out) || out < 0) return 1;
    return Math.max(0, Math.min(4, out));
  }
  // 视角灵敏度乘数（TinyMC 核心鼠标/触屏视角输入会调用 api.lookScale 注册的回调）
  function scopeSensLookScale(gg) {
    try {
      if (!gg || gg.state !== 'play' || (gg.ui && gg.ui.screen)) return 1;
      var id = gun();
      if (!id || !GUNS[id]) return 1;
      var aimT = +st.aimT || 0;
      if (aimT <= 0.0001) return 1;
      var fov = (gg.settings && gg.settings.fov != null) ? +gg.settings.fov : 70;
      var info = scopeSensInfoOf(id);
      return scopeSensCalc(st.adsZoomNow != null ? st.adsZoomNow : 1, aimT, fov, info.mul);
    } catch (e) { return 1; }
  }
  api.lookScale(function (gg, axis) { return scopeSensLookScale(gg); });
  self.__TACZ_SCOPE_SENS = function (key, v) {
    if (arguments.length === 0) {
      var out = {}; for (var i = 0; i < SCOPE_SENS_KEYS.length; i++) out[SCOPE_SENS_KEYS[i]] = scopeSensOf(SCOPE_SENS_KEYS[i]);
      return out;
    }
    if (typeof key === 'number') return scopeSensMulAtZoom(key);
    if (arguments.length === 1) return scopeSensOf(String(key));
    return setScopeSens(String(key), v);
  };
  self.__TACZ_SENS_CALC = function (zoomNow, aimT, fovDeg, targetMul) { return scopeSensCalc(zoomNow, aimT, fovDeg, targetMul); };
  self.__TACZ_SENS_DEBUG = function () {
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    var id = gun();
    return { gun: id, aimT: st.aimT || 0, zoomNow: st.adsZoomNow || 1, info: id ? scopeSensInfoOf(id) : null, scale: scopeSensLookScale(gg), fov: gg && gg.settings && gg.settings.fov };
  };
  api.modSettings({
    title: 'TACZ 枪械（试验）',
    brief: '枪械模组设置 · 渲染分辨率 / 按钮布局 / 开镜等',
    lines: ['TACZ 枪械模组的设置。', '触屏按钮（开火/装填/检视/开火模式/改枪/开镜/交互/调倍）和右下角弹药显示（弹匣数/备弹/枪械图标/开火模式）可以在下面自定义位置和大小；PC 模式下虚拟按钮会自动隐藏，弹药显示在 PC 与触屏均生效。'],
    sliders: [{
      label: function () { var v = resPct(); return '枪械渲染分辨率：' + v + '%' + (v === 100 ? '（跟随屏幕）' : ''); },
      description: '拖动滑块调整 15%~100%；100% 按屏幕实际像素渲染（默认），固定不自动变化',
      min: RES_MIN, max: RES_MAX, step: 1,
      value: function () { return resPct(); },
      onChange: function (v) { setResPct(v); }
    }, {
      label: function () { var v = pipResPct(); return '镜内放大分辨率：' + v + '%' + (v === 100 ? '（跟随屏幕）' : ''); },
      description: '拖动滑块调整 25%~200%；100%（默认）按屏幕放大区域实际像素渲染；调低更快、调高更清晰',
      min: PIPRES_MIN, max: PIPRES_MAX, step: 5,
      value: function () { return pipResPct(); },
      onChange: function (v) { setPipResPct(v); }
    }],
    buttons: [
      { label: '重新导入 TaCZ（官方 jar）',
        description: '重新选择官方 TaCZ 1.20.1 jar 并重建浏览器缓存的模型/贴图/音效（会清空旧缓存，已导入的拓展包需要时请重新导入）',
        onClick: function (ev) {
          try {
            if (window.__TACZ_IMPORT__) {
              try { if (api.closeMenu) api.closeMenu(); } catch (eCM) {}
              window.__TACZ_IMPORT__.open('official');
              return;
            }
          } catch (eRI) {}
          try { api.menu({ title: '重新导入 TaCZ', lines: ['当前页面不支持在设置里直接重新导入，请使用页面导入入口或启动器导入脚本。'],
            buttons: [{ label: '关闭', onClick: function () { try { if (api.closeMenu) api.closeMenu(); } catch (eRC) {} } }] }); } catch (eRM) {}
        } },
      { label: function () { return 'HUD 提示/字幕：' + (hudMsgOn(api.raw.game) ? '开启' : '关闭'); },
        description: '在物品栏上方原位显示 TACZ 提示/字幕（默认开启，单条覆盖不堆叠）；关闭后不再显示这些提示。点击切换。',
        onClick: function (ev) { setHudMsg(!hudMsgOn(api.raw.game)); try { if (ev && ev.screen && ev.screen.layout) ev.screen.layout(); } catch (eSL2) {} } },
      { label: function () { return '镜内放大：' + (pipOn(api.raw.game) ? '开启' : '关闭'); },
        description: '倍镜开镜时只放大镜片内画面、镜外保持正常视野（兼容光影）；关闭则回退整屏 FOV 放大。点击切换，旧配置默认开启。',
        onClick: function (ev) { setPip(!pipOn(api.raw.game)); try { if (ev && ev.screen && ev.screen.layout) ev.screen.layout(); } catch (eSL) {} } },
      { label: '音频自检（原版时间轴）', description: '逐项检查原版音效预加载、时间轴 cue 数量与失败文件，并在日志里输出完整明细', onClick: function () { showSndCheck(); } },
      { label: '查看最近音频日志', description: '显示最近 40 条音频播放/时间轴/预加载日志（同时输出到浏览器控制台 [TACZ音频]）', onClick: function () { showSndLog(); } },
      { label: '导入拓展包', description: '选择 TaCZ 拓展包/枪包（.jar 或 .zip）导入；导入后素材保存在浏览器缓存，刷新页面生效', onClick: function () { try { if (window.__TACZ_IMPORT__) window.__TACZ_IMPORT__.open('addon'); } catch (ePK) {} } }
    ],
    subpages: [{
      id: 'scope_sensitivity',
      title: '设置倍镜灵敏度',
      brief: '分倍镜独立灵敏度（机瞄 / 红点全息 / 2x~10x）；100% = 原版 TACZ 默认',
      lines: [
        '100% 为原版 TACZ 的倍镜灵敏度：开镜后仍按原版公式（MDV133，距离系数 1.33）随视野缩小自动降低视角速度；下面的滑块在此基础上的按倍率单独放大或缩小（0%~200%）。',
        '倍率介于两档之间时按线性混合（例如 4.25x 取 4x 与 6x 之间的值，8.25x 取 8x 与 10x 之间的值）；红点、全息等反射式瞄具共用「红点 / 全息」一项。',
        '触屏视角拖动与 PC 鼠标视角共用同一套倍镜灵敏度；修改后立即生效并自动保存。'
      ],
      sliders: SCOPE_SENS_KEYS.map(function (key) {
        return {
          label: function () { return SCOPE_SENS_LABELS[key] + '：' + scopeSensOf(key) + '%'; },
          description: SCOPE_SENS_DESCS[key],
          min: SCOPE_SENS_MIN, max: SCOPE_SENS_MAX, step: 1,
          value: function () { return scopeSensOf(key); },
          onChange: function (v) { setScopeSens(key, v); }
        };
      }),
      buttons: [
        { label: '恢复默认倍镜灵敏度（全部 100%）', description: '把所有倍镜、红点和机瞄灵敏度恢复为原版 TACZ 默认的 100%', onClick: function () { resetScopeSens(); } }
      ]
    }]
  });

  var BTN_LAYOUT = api.touchButtons({
    id: 'buttons',
    name: 'TACZ 按钮与弹药显示',
    buttonLabel: '自定义 TACZ 按钮/弹药显示',
    buttonDescription: '拖动 TACZ 按钮或弹药显示框换位置；点一个后用 － / ＋ 调大小（弹药显示也可调透明度/隐藏）；保存后立即生效，弹药显示在 PC 与触屏均生效',
    buttons: BTN_IDS.map(function (bid) {
      var labels = { fire: '开火', reload: '装填', inspect: '检视', mode: '开火模式', mod: '改枪', aim: '开镜', interact: '交互', zoom: '调倍' };
      return { id: bid, label: labels[bid], shape: 'circle', base: function (W, H) { return btnBase(W, H)[bid]; } };
    }).concat([{ id: 'ammo', label: '弹药显示', shape: 'rect', base: ammoHudRect }])
  });
  self.__TACZ_BTN_LAYOUT = BTN_LAYOUT;
  self.__TACZ_BTN_EDITOR = function () { return BTN_LAYOUT.open(api.raw.game && api.raw.game.ui && api.raw.game.ui.screen); };

  var AIM_ROOT = { m: new Array(12), fov: 60 };
  var CAM_ROOT = { m: new Float32Array(12), fov: 60 };
  var BOB_ROOT = { m: new Array(12), fov: 60 };
  // 行走晃动：沿用 TinyMC/原版第一人称手部的 bob 值（p.bob/bobAmt），把平移和轻微横滚/俯仰作用在枪+手根矩阵上
  function bobbedRoot(base, gg) {
    var p = gg && gg.player;
    var on = !!(gg && gg.settings && gg.settings.bobbing);
    var a = (gg && gg.frameA != null) ? gg.frameA : 1;
    var bob = 0, amt = 0;
    if (on && p) {
      bob = ((p.prevBob == null ? (p.bob || 0) : p.prevBob) * (1 - a) + (p.bob || 0) * a) * Math.PI * 0.6;
      amt = (p.prevBobAmt == null ? 0 : p.prevBobAmt) * (1 - a) + (p.bobAmt || 0) * a;
    }
    if (!on || !(amt > 0.0015)) {
      st.bobActive = false; st.bobX = 0; st.bobY = 0; st.bobRx = 0; st.bobRz = 0;
      return base;
    }
    var damp = 1 - 0.4 * (st.aimT || 0);
    var bx = Math.sin(bob) * amt * 0.5 * damp;
    var by = -Math.abs(Math.cos(bob) * amt) * damp;
    var rz = Math.sin(bob) * amt * 0.32 * damp;
    var rx = Math.cos(bob - 0.2) * amt * 0.30 * damp;
    var cz = Math.cos(rz), sz = Math.sin(rz), cx = Math.cos(rx), sx = Math.sin(rx);
    // R = Rz(rz) * Rx(rx)
    var r00 = cz, r01 = -sz * cx, r02 = sz * sx;
    var r10 = sz, r11 = cz * cx, r12 = -cz * sx;
    var r20 = 0, r21 = sx, r22 = cx;
    var src = base.m, out = BOB_ROOT.m;
    for (var i = 0; i < 3; i++) {
      var q0 = i * 3, o = i * 4;
      var a0 = i === 0 ? r00 : i === 1 ? r10 : r20;
      var a1 = i === 0 ? r01 : i === 1 ? r11 : r21;
      var a2 = i === 0 ? r02 : i === 1 ? r12 : r22;
      out[o] = a0 * src[0] + a1 * src[4] + a2 * src[8];
      out[o + 1] = a0 * src[1] + a1 * src[5] + a2 * src[9];
      out[o + 2] = a0 * src[2] + a1 * src[6] + a2 * src[10];
      out[o + 3] = a0 * src[3] + a1 * src[7] + a2 * src[11] + (i === 0 ? bx : i === 1 ? by : 0);
    }
    BOB_ROOT.fov = base.fov;
    st.bobActive = true; st.bobX = bx; st.bobY = by; st.bobRx = rx; st.bobRz = rz;
    return BOB_ROOT;
  }
  var ui = null;          // 最近一次 HUD 回调
  var cvs = null;
  var bound = false;

  function heldKey() {
    try { var h = api.player.held; return h && (h.item || h.key) || null; } catch (e) { return null; }
  }

  function gun() { var k = heldKey(); return GUNS[k] ? k : null; }

  function ensure(id) {
    if (!id || !GUNS[id] || !BASE_STATS[id]) return 0;
    if (gun() === id) syncHeld(id);
    if (st.ammo[id] === undefined) st.ammo[id] = BASE_STATS[id].mag;
    if (st.mode[id] === undefined) { var _gmd = GUNS[id].fireModes || ['semi']; st.mode[id] = GUNS[id].defaultMode || _gmd[0] || 'semi'; }
    if (!st.att[id] || typeof st.att[id] !== 'object') st.att[id] = {};
    var ms = magSize(id, st.att[id]);
    if (typeof st.ammo[id] !== 'number' || !isFinite(st.ammo[id])) st.ammo[id] = isInvReloadGun(id) ? Math.min(ms, invAmmoCount(id)) : ms;
    st.ammo[id] = Math.max(0, Math.min(ms, Math.floor(st.ammo[id])));
    if (st.chamber[id] === undefined) st.chamber[id] = st.ammo[id] > 0;
    return st.ammo[id];
  }

  function animOf(md, name) { return md && md.raw.anims[name]; }
  // 拓展包自定义状态机常用 shoot_1..N / shoot2_1 / shoot_base_1 等名字，
  // 原版由 Lua 状态机 runAnimation 触发；这里按原版命名规律挑选主射击动画并轮换。
  // 没有 shoot 时才回退到变体，原有单 shoot 枪械行为不变。
  var _SHOOT_CYC = {};
  function shootVariantRank(k) {
    if (!/^shoot/i.test(k)) return -1;
    if (k === 'shoot_last' || k === 'last_shoot') return -1;
    if (/sway|smoke|cam|shell|eject|randomizer|levitate|whasap|remain/i.test(k)) return -1;
    if (/^shoot_\d+$/.test(k)) return 100;
    if (/^shoot2_\d+$/.test(k)) return 90;
    if (/^shoot_base_\d+$/.test(k)) return 80;
    if (/^shoot_neutral\d+$/.test(k)) return 75;
    if (/^shoot_\d+[a-z]$/.test(k)) return 70;
    return -1;
  }
  function shootPrimaryList(md) {
    if (!md) return [];
    if (md._shootList) return md._shootList;
    var anims = (md.raw && md.raw.anims) || {}, list = [];
    if (anims.shoot) list = ['shoot'];
    else {
      var groups = {}, best = -1, i, k;
      for (k in anims) {
        var r = shootVariantRank(k);
        if (r < 0) continue;
        var base = k.replace(/_\d+[a-z]?$/, '');
        if (!groups[base]) groups[base] = { rank: r, keys: [] };
        if (r > groups[base].rank) groups[base].rank = r;
        groups[base].keys.push(k);
        if (r > best) best = r;
      }
      var chosen = null;
      for (var gk in groups) {
        if (groups[gk].rank !== best) continue;
        if (!chosen || groups[gk].keys.length > chosen.keys.length) chosen = groups[gk];
      }
      if (chosen) {
        list = chosen.keys.slice().sort(function (a, b) {
          var ma = /(\d+)/.exec(a), mb = /(\d+)/.exec(b);
          var na = ma ? parseInt(ma[1], 10) : 0, nb = mb ? parseInt(mb[1], 10) : 0;
          return na !== nb ? na - nb : (a < b ? -1 : a > b ? 1 : 0);
        });
      } else {
        for (k in anims) {
          if (/^shoot/i.test(k) && k !== 'shoot_last' && k !== 'last_shoot' && !/sway|smoke|cam|shell|remain/i.test(k)) list.push(k);
        }
        list.sort();
      }
    }
    md._shootList = list;
    return list;
  }
  function pickShootAnim(md, isLast) {
    var anims = (md && md.raw && md.raw.anims) || {};
    if (isLast && anims.shoot_last) return 'shoot_last';
    if (anims.shoot) return 'shoot';
    var list = shootPrimaryList(md);
    if (!list.length) {
      if (isLast && anims.last_shoot) return 'last_shoot';
      return 'shoot';
    }
    var key = md.name || md.raw && md.raw.tex || 'gun';
    var idx = _SHOOT_CYC[key] || 0;
    _SHOOT_CYC[key] = (idx + 1) % list.length;
    return list[idx % list.length];
  }
  function resolveVariantAnim(md, name) {
    var anims = (md && md.raw && md.raw.anims) || {};
    if (anims[name]) return name;
    if (name === 'draw') {
      if (anims.draw_1) return 'draw_1';
      if (anims.draw2) return 'draw2';
    } else if (name === 'put_away') {
      if (anims.put_away_1) return 'put_away_1';
    } else if (name === 'static_idle') {
      if (anims.idle) return 'idle';
    } else if (name === 'shoot') {
      return pickShootAnim(md, false);
    }
    return name;
  }

  // ---------- 射击 ----------
  function lookVec(yaw, pitch) {
    if (yaw == null) yaw = api.player.yaw;
    if (pitch == null) pitch = api.player.pitch;
    var cp = Math.cos(pitch);
    return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  }

  function rayBoxHit(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1, maxT) {
    var tmin = 0, tmax = maxT;
    var os = [ox, oy, oz], ds = [dx, dy, dz], mn = [x0, y0, z0], mx = [x1, y1, z1];
    for (var a = 0; a < 3; a++) {
      var o = os[a], d = ds[a];
      if (Math.abs(d) < 1e-9) { if (o < mn[a] || o > mx[a]) return -1; continue; }
      var t1 = (mn[a] - o) / d, t2 = (mx[a] - o) / d;
      if (t1 > t2) { var tt = t1; t1 = t2; t2 = tt; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
    return tmin >= 0 && tmin <= maxT ? tmin : -1;
  }


  // 原版 TACZ 靶子方块：DDA 体素步进判断弹道命中 tacz_target（用于散射/部位测试）
  function rayTargetBlockHit(ox, oy, oz, dx, dy, dz, maxD) {
    var bx = Math.floor(ox), by = Math.floor(oy), bz = Math.floor(oz);
    var sx = dx > 0 ? 1 : dx < 0 ? -1 : 0, sy = dy > 0 ? 1 : dy < 0 ? -1 : 0, sz = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    var idx = sx !== 0 ? Math.abs(1 / dx) : Infinity, idy = sy !== 0 ? Math.abs(1 / dy) : Infinity, idz = sz !== 0 ? Math.abs(1 / dz) : Infinity;
    var tx = sx > 0 ? (bx + 1 - ox) * idx : sx < 0 ? (ox - bx) * idx : Infinity;
    var ty = sy > 0 ? (by + 1 - oy) * idy : sy < 0 ? (oy - by) * idy : Infinity;
    var tz = sz > 0 ? (bz + 1 - oz) * idz : sz < 0 ? (oz - bz) * idz : Infinity;
    var t = 0;
    for (var step = 0; step < 260 && t <= maxD; step++) {
      try { if (api.world.getBlock(bx + 0.5, by + 0.5, bz + 0.5) === 'tacz_target') return t; } catch (e) {}
      if (tx < ty && tx < tz) { t = tx; bx += sx; tx += idx; }
      else if (ty < tz) { t = ty; by += sy; ty += idy; }
      else { t = tz; bz += sz; tz += idz; }
      if (!isFinite(t)) break;
    }
    return -1;
  }

  function gunDamageAtDist(g, stt, dist) {
    var da = (stt && stt.damageAdjust) ? stt.damageAdjust : (g && g.damageAdjust);
    if (da && da.length) {
      for (var i = 0; i < da.length; i++) {
        var dd = da[i] && da[i][0], dv = da[i] && da[i][1];
        if (dd != null && dd >= 0 && dist <= dd) return Math.max(0, +dv || 0);
        if (dd != null && dd < 0) return Math.max(0, +dv || 0);
      }
      return Math.max(0, +(da[da.length - 1][1]) || 0);
    }
    return Math.max(0, +stt.dmg || 0);
  }
  // 原版 InaccuracyType.getInaccuracyType：
  // 空中(USE_HIP_FIRE_INACCURACY_WHILE_AIRBORNE 默认 true) → 移动?MOVE:STAND；否则满瞄准进度(==1.0)优先 AIM；
  // 趴下 LIE；潜行 SNEAK；移动(玩家速度>0.05) MOVE；否则 STAND。
  function inaccuracyTypeNow() {
    var pl = null; try { pl = api.raw.game.player; } catch (e) {}
    var moving = false, sneaking = false, airborne = false;
    if (pl) {
      try { var v = pl.vel || [0, 0, 0]; moving = Math.hypot(+v[0] || 0, +v[2] || 0) > 0.05; } catch (e1) {}
      sneaking = !!pl.sneaking;
      airborne = (pl.onGround === false);
    }
    if (airborne) return moving ? 'move' : 'stand';
    if (st.aimT >= 0.999) return 'aim';
    if (sneaking) return 'sneak';
    if (moving) return 'move';
    return 'stand';
  }
  function inaccuracyOf(id, stt) {
    var typ = inaccuracyTypeNow();
    var v = typ === 'aim' ? stt.aimInacc : typ === 'sneak' ? stt.sneak : typ === 'move' ? stt.moveInacc : stt.hip;
    return Math.max(0, isFinite(+v) ? +v : 0);
  }
  // 原版 java.util.Random.nextGaussian()（Marsaglia 极坐标法）：Projectile.shoot 的散射是高斯分布，
  // 不是均匀分布；均匀分布缺少大偏移弹道，远距离移动腰射显得“散布不够/总能打中”。
  var _gaussSpare = null;
  function _gaussRand() {
    if (_gaussSpare !== null) { var sp = _gaussSpare; _gaussSpare = null; return sp; }
    var u = 0, v = 0, r = 0;
    do { u = Math.random() * 2 - 1; v = Math.random() * 2 - 1; r = u * u + v * v; } while (r >= 1 || r === 0);
    var f = Math.sqrt(-2 * Math.log(r) / r);
    _gaussSpare = v * f;
    return u * f;
  }
  function headshotOf(e, eh, hitY) {
    var le = e._e || {};
    var eye = (le.eyeH != null && isFinite(+le.eyeH)) ? +le.eyeH : (le.T && le.T.eye != null && isFinite(+le.T.eye) ? +le.T.eye : eh * 0.85);
    var ly = hitY - e.y;
    // 原版默认 HeadShotAABB：眼睛高度 ±0.25 格（而不是按实体总高度 78% 一刀切）
    return ly >= 0 && ly <= eh && Math.abs(ly - eye) <= 0.25;
  }
  function damageAt(id, g, stt, aimYaw, aimPitch) {
    var px = api.player.x, py = api.player.y + 1.62, pz = api.player.z;
    // 原版 ModernKineticGunScriptAPI.shootOnce：先取射击前 pitch/yaw，再 applyRecoilPush；子弹方向不受本次后坐力影响
    var d = lookVec(aimYaw, aimPitch);
    if (!stt) stt = statsOf(id);
    // 原版 doBulletSpread：Projectile.shootFromRotation 把单位方向三分量各加 nextGaussian()*0.0075*inaccuracy 再归一化
    var inacc = inaccuracyOf(id, stt);
    var inaccType = inaccuracyTypeNow();
    var pellets = Math.max(1, Math.min(32, g.pellets || 1));
    // 原版 applyShotgunDamageSpread：多弹丸时每颗伤害除以弹丸数量（全中合计等于单发伤害）
    var totalHit = 0, lastBest = null, lastDist = 0, lastHead = false;
    for (var pi = 0; pi < pellets; pi++) {
      var jit = 0.0075 * inacc;
      var dx = d[0] + _gaussRand() * jit;
      var dy = d[1] + _gaussRand() * jit;
      var dz = d[2] + _gaussRand() * jit;
      var len = Math.hypot(dx, dy, dz) || 1; dx /= len; dy /= len; dz /= len;
      var list = api.world.entities(px, py, pz, 110), hits = [];
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        if (!e || !e._e || typeof e._e.hurt !== 'function') continue;
        if (e.type === 'player' && !(e._e.p2pMirror || e._e.remote)) continue;
        if (e._e.dead || !(e.health > 0)) continue;
        var ew = Math.max(0.2, +e._e.w || 0.6), eh = Math.max(0.4, +e._e.h || 1.8);
        var t = rayBoxHit(px, py, pz, dx, dy, dz,
          e.x - ew * 0.5, e.y, e.z - ew * 0.5,
          e.x + ew * 0.5, e.y + eh, e.z + ew * 0.5, 110);
        if (t >= 0.4) hits.push({ e: e, t: t, eh: eh });
      }
      hits.sort(function (a, b) { return a.t - b.t; });
      var maxPierce = Math.max(1, Math.min(64, Math.round(stt.pierce || 1)));
      var hitOne = false;
      var tgtT = rayTargetBlockHit(px, py, pz, dx, dy, dz, 110);
      if (tgtT >= 0.4 && (!hits.length || tgtT < hits[0].t)) {
        hitOne = true;
        var tDmg = gunDamageAtDist(g, stt, tgtT) / pellets;
        st.targetHits = (st.targetHits || 0) + 1;
        st.lastTargetHit = { t: st.t, dist: Math.round(tgtT * 100) / 100, x: px + dx * tgtT, y: py + dy * tgtT, z: pz + dz * tgtT, dx: dx, dy: dy, dz: dz, dmg: Math.round(tDmg * 100) / 100, inaccuracy: inacc, state: inaccType, pellet: pi };
        try { api.world.particle('crit', px + dx * tgtT, py + dy * tgtT, pz + dz * tgtT, 4); } catch (eT) {}
        snd('', 'hit', 0.6, 1.15);
        taczMsg('靶子命中  - ' + Math.round(tDmg * 100) / 100, '#FFD479');
        continue;
      }
      for (var hi = 0; hi < hits.length && hi < maxPierce; hi++) {
        var ht = hits[hi], hitY = py + dy * ht.t;
        var dmg = gunDamageAtDist(g, stt, ht.t) / pellets;
        // 原版 EntityKineticBullet：命中头部 hitbox（眼睛高度 ±0.25）时乘以 headshot_multiplier
        var _hs = headshotOf(ht.e, ht.eh, hitY);
        if (_hs) { dmg *= Math.max(0, stt.headShot || 1); lastHead = true; }
        dmg = Math.max(0, dmg);
        totalHit += dmg; hitOne = true; lastBest = ht.e; lastDist = ht.t;
        // 原版 EntityKineticBullet.hurtEntity 每次命中前把目标 invulnerableTime 清零：
        // 否则霰弹多发弹丸在同一 tick 内后面的全被受击无敌挡掉，只扣第一颗（HUD 合计 30、实际 3，20 血怪不死）
        try { if (ht.e._e) { ht.e._e.invuln = 0; ht.e._e.lastDamage = 0; } } catch (eI) {}
        try { api.world.damage(ht.e, dmg); } catch (e3) {}
        try { api.world.particle('crit', ht.e.x, ht.e.y + Math.min(1.2, (ht.e._e.h || 1.8) * 0.65), ht.e.z, 6); } catch (e4) {}
      }
      if (!hitOne) {
        try { api.world.particle('smoke', px + dx * 40, py + dy * 40, pz + dz * 40, 1); } catch (e5) {}
      }
    }
    if (lastBest) {
      snd('', 'hit', 0.7, 1);
      var totalR = Math.round(totalHit * 100) / 100;
      st.lastHit = { type: lastBest.type, dmg: totalR, dist: Math.round(lastDist * 10) / 10, t: st.t, inaccuracy: inacc, state: inaccType, head: !!lastHead };
      taczMsg('命中 ' + lastBest.type + '  - ' + totalR, '#FFD479');
    } else st.lastHit = null;
  }

  // ---------- 原版弹道实体（EntityKineticBullet / ProjectileExplosion 移植：RPG-7 等爆炸类弹药） ----------
  var _PROJ_SEQ = 0;
  var _PROJ_LOG = [];
  function _projLog(o) { try { _PROJ_LOG.push(o); if (_PROJ_LOG.length > 80) _PROJ_LOG.shift(); } catch (e) {} }
  function _projPassableKey(k) {
    if (!k || k === 'air' || k === 'cave_air' || k === 'void_air') return true;
    return /(water|lava|fire|seagrass|kelp|grass|fern|bush|dandelion|poppy|orchid|allium|tulip|sapling|vine|snow|torch|carpet|button|lever|rail|wire|sign|banner|flower|lily_pad|moss_carpet|hanging_roots|glow_lichen|sculk_vein|frogspawn|tripwire|string)/.test(String(k));
  }
  function _projBlockAt(x, y, z) {
    try { return api.world.getBlock(x, y, z); } catch (e) { return 'air'; }
  }
  // 原版 BlockRayTrace.rayTraceBlocks(ClipContext.Block.COLLIDER)：体素 DDA，返回最近命中 {t, dist, x, y, z, point}
  function segBlockRay(x0, y0, z0, x1, y1, z1) {
    var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-9) || !isFinite(len)) return null;
    var ux = dx / len, uy = dy / len, uz = dz / len;
    var bx = Math.floor(x0), by = Math.floor(y0), bz = Math.floor(z0);
    if (!_projPassableKey(_projBlockAt(bx, by, bz))) return { t: 0, dist: 0, x: bx, y: by, z: bz, point: [x0, y0, z0] };
    var stepX = ux > 0 ? 1 : (ux < 0 ? -1 : 0), stepY = uy > 0 ? 1 : (uy < 0 ? -1 : 0), stepZ = uz > 0 ? 1 : (uz < 0 ? -1 : 0);
    var tMaxX = stepX ? (stepX > 0 ? (bx + 1 - x0) / ux : (bx - x0) / ux) : Infinity;
    var tMaxY = stepY ? (stepY > 0 ? (by + 1 - y0) / uy : (by - y0) / uy) : Infinity;
    var tMaxZ = stepZ ? (stepZ > 0 ? (bz + 1 - z0) / uz : (bz - z0) / uz) : Infinity;
    var tDeltaX = stepX ? Math.abs(1 / ux) : Infinity, tDeltaY = stepY ? Math.abs(1 / uy) : Infinity, tDeltaZ = stepZ ? Math.abs(1 / uz) : Infinity;
    var dist = 0, guard = 0;
    while (guard++ < 1024) {
      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) { dist = tMaxX; bx += stepX; tMaxX += tDeltaX; }
      else if (tMaxY <= tMaxZ) { dist = tMaxY; by += stepY; tMaxY += tDeltaY; }
      else { dist = tMaxZ; bz += stepZ; tMaxZ += tDeltaZ; }
      if (!(dist <= len + 1e-7)) return null;
      var k = _projBlockAt(bx, by, bz);
      if (!_projPassableKey(k)) {
        var d = Math.max(0, Math.min(len, dist));
        return { t: d / len, dist: d, x: bx, y: by, z: bz, point: [x0 + ux * d, y0 + uy * d, z0 + uz * d], block: String(k) };
      }
    }
    return null;
  }
  function _rayBlockedFrom(ex, ey, ez, tx, ty, tz) {
    var len = Math.hypot(tx - ex, ty - ey, tz - ez);
    if (!(len > 1e-5)) return false;
    var h = segBlockRay(ex, ey, ez, tx, ty, tz);
    // 爆炸点贴在方块表面时（如 RPG 命中墙面），朝墙内方向的射线 DDA 在 dist=0 就进入实体方块：这也算被墙挡住
    return !!h;
  }
  // 原版 EntityUtil.findEntityOnPath（爆炸类只取最近 1 个实体，且排除射手本人）
  function _projFindEntity(x0, y0, z0, x1, y1, z1, owner) {
    var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-9)) return null;
    var ux = dx / len, uy = dy / len, uz = dz / len;
    var list = [];
    try { list = api.world.entities((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, len / 2 + 8) || []; } catch (e) { list = []; }
    var best = null;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || e.type === 'player' || !e._e || typeof e._e.hurt !== 'function') continue;
      if (owner && e._e === owner) continue;
      if (e._e.dead || !(e.health > 0)) continue;
      var ew = Math.max(0.2, +e._e.w || 0.6) + 0.25, eh = Math.max(0.4, +e._e.h || 1.8) + 0.25;
      var t = rayBoxHit(x0, y0, z0, ux, uy, uz,
        e.x - ew * 0.5, e.y - 0.125, e.z - ew * 0.5,
        e.x + ew * 0.5, e.y + eh, e.z + ew * 0.5, len);
      if (t >= 0 && t <= len && (!best || t < best.dist)) {
        best = { e: e, dist: t, t: t / len, point: [x0 + ux * t, y0 + uy * t, z0 + uz * t], eh: Math.max(0.4, +e._e.h || 1.8) };
      }
    }
    return best;
  }
  // 原版 ProjectileExplosion.explode：半径衰减伤害 + 可开关的击退 + 可破坏方块；不伤及方块后方的实体（15 点视线采样）
  function taczProjectileExplode(x, y, z, ex, srcProj, directHit) {
    ex = ex || {};
    var power = _finite(ex.damage, 0, 0, 100000), radius = _finite(ex.radius, 3, 0, 64);
    if (!(radius > 0) || !(power > 0)) return null;
    var rec = {
      t: st.t, x: x, y: y, z: z, power: power, radius: radius, knockback: !!ex.knockback, destroyBlock: !!ex.destroy_block,
      gun: srcProj ? srcProj.gunKey : '', directHit: !!directHit, hits: [], damaged: 0, selfDamaged: 0, knock: 0
    };
    // 先按 TACZ ProjectileExplosion 公式结算实体（此时方块尚未被炸毁，墙后实体会被 15 点视线采样挡住），
    // 再调用原版爆炸结算方块破坏/声音/粒子/镜头震动（noEntity 关闭原版 TNT 伤害公式，避免二次伤害）
    var maxR = radius * 2;
    var mult = power * maxR / 500; // 原版：power * radius(已×2) / 500 → RPG-7 = 120*6/500 = 1.44
    function applyOne(tx, ty, tz, tw, th, hurtFn, velObj, label) {
      var x0 = tx - tw * 0.5, x1 = tx + tw * 0.5, y0 = ty, y1 = ty + th, z0 = tz - tw * 0.5, z1 = tz + tw * 0.5;
      var cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5;
      var pts = [
        [x0, y0, z0], [x0, y0, z1], [x0, y1, z0], [x1, y0, z0], [x0, y1, z1], [x1, y0, z1], [x1, y1, z0], [x1, y1, z1],
        [x0, cy, cz], [x1, cy, cz], [cx, y0, cz], [cx, y1, cz], [cx, cy, z0], [cx, cy, z1], [cx, cy, cz]
      ];
      var minDist = maxR;
      for (var si = 0; si < pts.length; si++) {
        var ptx = pts[si][0], pty = pts[si][1], ptz = pts[si][2];
        var dd = Math.hypot(ptx - x, pty - y, ptz - z);
        if (dd < minDist && !_rayBlockedFrom(x, y, z, ptx, pty, ptz)) minDist = dd;
      }
      var strength = minDist * 2 / maxR;
      if (strength > 1) return;
      var vx = cx - x, vy = cy - y, vz = cz - z, vlen = Math.hypot(vx, vy, vz);
      if (vlen > 1e-9) { vx /= vlen; vy /= vlen; vz /= vlen; }
      var frac = 1 - strength, dmg = frac * power;
      if (dmg <= 0) return;
      var ok = false;
      try { ok = hurtFn(dmg) !== false; } catch (eH) { ok = false; }
      var kv = ex.knockback ? frac * mult : 0;
      if (kv > 0 && velObj) {
        try { velObj[0] += vx * kv; velObj[1] += vy * kv; velObj[2] += vz * kv; rec.knock++; } catch (eV) {}
      }
      rec.hits.push({ target: label, dmg: Math.round(dmg * 100) / 100, frac: Math.round(frac * 1000) / 1000, minDist: Math.round(minDist * 1000) / 1000, hurt: ok, knock: Math.round(kv * 1000) / 1000 });
      if (ok) rec.damaged++;
    }
    // 生物
    var list = [];
    try { list = api.world.entities(x, y, z, maxR + 2) || []; } catch (e1) { list = []; }
    var pl = null; try { pl = api.raw.game && api.raw.game.player; } catch (e2) {}
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || !e._e || e._e === pl) continue;
      if (e._e.dead || !(e.health > 0)) continue;
      (function (ent) {
        applyOne(ent.x, ent.y, ent.z, Math.max(0.2, +ent._e.w || 0.6), Math.max(0.4, +ent._e.h || 1.8), function (dmg) {
          try { ent._e.invuln = 0; } catch (eI) {}
          if (typeof ent._e.hurt === 'function') return ent._e.hurt(dmg, { type: 'explosion', knockFrom: [x, y, z], knock: 0 });
          try { api.world.damage(ent, dmg); return true; } catch (eD) { return false; }
        }, ent._e.vel, String(ent.type || 'mob'));
      })(e);
    }
    // 玩家本人（原版 ProjectileExplosion 只排除子弹实体本身，不排除 shooter：贴脸自爆会伤到自己）
    if (pl && !pl.dead && !pl.spectator && typeof pl.hurt === 'function') {
      (function (p) {
        var py = api.player.y;
        applyOne(api.player.x, py, api.player.z, 0.6, 1.8, function (dmg) {
          try { p.invuln = 0; } catch (eI) {}
          return p.hurt(dmg, { type: 'explosion', knockFrom: [x, y, z], knock: 0 });
        }, p.vel, 'player');
      })(pl);
    }
    rec.selfDamaged = rec.hits.filter(function (h) { return h.target === 'player' && h.hurt; }).length;
    try { api.world.explode(x, y, z, radius, { noEntity: true, noBlocks: !ex.destroy_block }); } catch (e0) {}
    st.lastExplosion = rec;
    self.__TACZ_LAST_EXPLOSION = rec;
    _projLog({ kind: 'explode', gun: rec.gun, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, z: Math.round(z * 100) / 100, damaged: rec.damaged, directHit: rec.directHit });
    return rec;
  }
  function spawnTaczProjectile(id, g, stt, aimYaw, aimPitch) {
    var px = api.player.x, py = api.player.y + 1.62, pz = api.player.z;
    var d = lookVec(aimYaw, aimPitch);
    var inacc = inaccuracyOf(id, stt);
    var pellets = Math.max(1, Math.min(16, g.pellets || 1));
    var speed = _finite(stt.ammoSpeed, _finite(g.ammoSpeed, 80, 0.1, 100000), 0, 100000) / 20;
    if (!(speed > 0)) speed = 0.1;
    var ex = g.explosion || {};
    var expDef = {
      explode: true, damage: _finite(ex.damage, 0, 0, 100000), radius: _finite(ex.radius, 3, 0, 64),
      knockback: !!ex.knockback, destroy_block: !!ex.destroy_block, delay: _finite(ex.delay, 0, 0, 3600)
    };
    var pl = null; try { pl = api.raw.game && api.raw.game.player; } catch (e) {}
    if (!st.projectiles) st.projectiles = [];
    for (var pi = 0; pi < pellets; pi++) {
      var jit = 0.0075 * inacc;
      var dx = d[0] + _gaussRand() * jit, dy = d[1] + _gaussRand() * jit, dz = d[2] + _gaussRand() * jit;
      var len = Math.hypot(dx, dy, dz) || 1; dx /= len; dy /= len; dz /= len;
      var p = {
        uid: ++_PROJ_SEQ, gun: id, gunKey: gunKey(id), ammoId: AMMO_ITEM[id] || '', owner: pl, age: 0, tickCount: 0,
        x: px, y: py, z: pz, vx: dx * speed, vy: dy * speed, vz: dz * speed,
        lifeTicks: Math.max(1, Math.floor(_finite(g.projLife, 10, 0.05, 120) * 20)),
        delayTicks: Math.max(1, Math.floor(_finite(expDef.delay, 0, 0, 3600) * 20)),
        gravity: _finite(g.projGravity, 0, 0, 10), friction: _finite(g.projFriction, 0.01, 0, 10),
        power: _finite(expDef.damage, 0, 0, 100000), radius: _finite(expDef.radius, 3, 0, 64),
        explosion: expDef, damage: _finite(stt.dmg, 0, 0, 100000), headShot: _finite(stt.headShot, 1, 0.01, 100), knockback: _finite(g.roundKnockback, 0, 0, 100),
        dead: false, exploded: false, trail: 0
      };
      st.projectiles.push(p);
      _projLog({ kind: 'launch', uid: p.uid, gun: p.gunKey, speed: Math.round(speed * 1000) / 1000, v: [Math.round(p.vx * 1000) / 1000, Math.round(p.vy * 1000) / 1000, Math.round(p.vz * 1000) / 1000], lifeTicks: p.lifeTicks, gravity: p.gravity, friction: p.friction });
    }
    st.lastProjectileLaunch = { t: st.t, gun: gunKey(id), count: pellets, speed: speed, inaccuracy: inacc };
  }
  function _spawnRocketTrail(p, x0, y0, z0, x1, y1, z1) {
    var G = null; try { G = api.raw.game; } catch (e) {}
    if (!G || !G.particles || typeof G.particles.spawn !== 'function') return;
    var oy0 = (G.world && G.world.minY) || 0;
    for (var i = 1; i <= 4; i++) {
      var t = i / 4, tx = x0 + (x1 - x0) * t, ty = y0 + (y1 - y0) * t, tz = z0 + (z1 - z0) * t;
      try { G.particles.spawn('smoke', tx, ty - oy0, tz, (Math.random() - 0.5) * 0.12, 0.02, (Math.random() - 0.5) * 0.12); } catch (eS) {}
      if (i >= 3) { try { G.particles.spawn('flame', tx, ty - oy0, tz, 0, 0, 0); } catch (eF) {} }
    }
    p.trail++;
  }
  function _projStepOne(p) {
    if (!p || p.dead) return;
    if (p.explosion && p.explosion.explode) {
      if (p.delayTicks > 0) p.delayTicks--;
      else {
        p.exploded = true; p.dead = true;
        taczProjectileExplode(p.x, p.y, p.z, p.explosion, p, false);
        return;
      }
    }
    var x0 = p.x, y0 = p.y, z0 = p.z, x1 = x0 + p.vx, y1 = y0 + p.vy, z1 = z0 + p.vz;
    var bhit = segBlockRay(x0, y0, z0, x1, y1, z1);
    var ehit = null;
    if (bhit && bhit.dist <= 1e-6) ehit = _projFindEntity(x0, y0, z0, x0, y0, z0, p.owner);
    else if (bhit) ehit = _projFindEntity(x0, y0, z0, bhit.point[0], bhit.point[1], bhit.point[2], p.owner);
    else ehit = _projFindEntity(x0, y0, z0, x1, y1, z1, p.owner);
    if (ehit && (!bhit || ehit.dist <= bhit.dist + 1e-6)) {
      var hp = ehit.point, ent = ehit.e;
      // 直击伤害：原版 bullet.damage（RPG-7 = 20），爆头按 headshot_multiplier
      var dmg = gunDamageAtDist(GUNS[p.gun] || { damageAdjust: null }, { damageAdjust: null, dmg: p.damage }, ehit.dist);
      var hitY = hp[1];
      if (hitY >= ent.y + ehit.eh * 0.78) dmg *= p.headShot;
      dmg = Math.max(0, dmg);
      try { ent._e.invuln = 0; } catch (eI) {}
      try {
        if (typeof ent._e.hurt === 'function') ent._e.hurt(dmg, { type: 'bullet', attacker: p.owner, knockFrom: [x0, y0, z0], knock: p.knockback });
        else api.world.damage(ent, dmg);
      } catch (eH) {}
      try { api.world.particle('crit', hp[0], hp[1], hp[2], 6); } catch (eP) {}
      st.lastProjectileHit = { gun: p.gunKey, target: String(ent.type || 'mob'), dmg: Math.round(dmg * 100) / 100, x: hp[0], y: hp[1], z: hp[2], tick: p.tickCount };
      p.dead = true; p.exploded = true;
      taczProjectileExplode(hp[0], hp[1], hp[2], p.explosion, p, true);
      return;
    }
    if (bhit) {
      p.x = bhit.point[0]; p.y = bhit.point[1]; p.z = bhit.point[2];
      p.dead = true; p.exploded = true;
      taczProjectileExplode(bhit.point[0], bhit.point[1], bhit.point[2], p.explosion, p, false);
      return;
    }
    _spawnRocketTrail(p, x0, y0, z0, x1, y1, z1);
    p.x = x1; p.y = y1; p.z = z1;
    // 原版 EntityKineticBullet.tick：入水 friction=0.4、gravity*=0.6；然后 v *= (1 - friction)，v.y -= gravity
    var f = p.friction, gr = p.gravity;
    var inW = false;
    try { inW = /water/.test(String(api.world.getBlock(x1, y1, z1))); } catch (eW) {}
    if (inW) { f = 0.4; gr *= 0.6; }
    var keep = Math.max(0, 1 - f);
    p.vx *= keep; p.vy *= keep; p.vz *= keep; p.vy -= gr;
    p.tickCount++; p.age += 0.05; p.lifeTicks--;
    if (p.lifeTicks <= 0) {
      p.dead = true; st.projExpired = (st.projExpired || 0) + 1;
      _projLog({ kind: 'expire', uid: p.uid, gun: p.gunKey, x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, z: Math.round(p.z * 100) / 100, ticks: p.tickCount });
    }
  }
  function stepTaczProjectiles() {
    if (!st.projectiles || !st.projectiles.length) return 0;
    var list = st.projectiles.slice();
    for (var i = 0; i < list.length; i++) {
      try { _projStepOne(list[i]); } catch (eP) { try { list[i].dead = true; list[i].error = String(eP && eP.message || eP); } catch (eX) {} }
    }
    st.projectiles = st.projectiles.filter(function (p) { return p && !p.dead; });
    return list.length;
  }
  function tickTaczProjectiles(dt) {
    if (!st.projectiles || !st.projectiles.length) { st.projAcc = 0; return; }
    dt = +dt; if (!isFinite(dt) || dt <= 0) dt = 1 / 20; if (dt > 0.25) dt = 0.25;
    st.projAcc = (st.projAcc || 0) + dt;
    var steps = 0;
    while (st.projAcc >= 1 / 20 - 1e-9 && steps < 8) { st.projAcc -= 1 / 20; steps++; stepTaczProjectiles(); if (!st.projectiles.length) { st.projAcc = 0; break; } }
    if (st.projAcc > 0.25) st.projAcc = 0;
  }
  self.__TACZ_PROJECTILE_INFO = function () {
    return {
      count: st.projectiles ? st.projectiles.length : 0, projAcc: st.projAcc || 0, expired: st.projExpired || 0,
      list: (st.projectiles || []).map(function (p) { return { uid: p.uid, gun: p.gunKey, x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, tickCount: p.tickCount, lifeTicks: p.lifeTicks, delayTicks: p.delayTicks, gravity: p.gravity, friction: p.friction, power: p.power, radius: p.radius, trail: p.trail }; }),
      launch: st.lastProjectileLaunch || null, hit: st.lastProjectileHit || null, lastExplosion: st.lastExplosion || null, log: _PROJ_LOG.slice(-30)
    };
  };
  self.__TACZ_STEP_PROJECTILES = function (n) { n = Math.max(0, Math.min(600, Math.floor(+n || 1))); for (var i = 0; i < n; i++) stepTaczProjectiles(); return self.__TACZ_PROJECTILE_INFO(); };
  self.__TACZ_CLEAR_PROJECTILES = function () { st.projectiles = []; st.projAcc = 0; return true; };
  self.__TACZ_PROJECTILE_CONST = function () { return { rpg7: GUNS.tacz_rpg7 ? { speed: statsOf('tacz_rpg7').ammoSpeed, projLife: GUNS.tacz_rpg7.projLife, projGravity: GUNS.tacz_rpg7.projGravity, projFriction: GUNS.tacz_rpg7.projFriction, roundKnockback: GUNS.tacz_rpg7.roundKnockback, explosion: GUNS.tacz_rpg7.explosion, damage: statsOf('tacz_rpg7').dmg } : null }; };
  self.__TACZ_TEST_EXPLODE = function (x, y, z, ex) { try { return taczProjectileExplode(+x || 0, +y || 0, +z || 0, ex, null, false); } catch (e) { return { error: String(e && e.message || e) }; } };

  // ---------- 原版音效（全部取自 TACZ 原版 .ogg；开火/拔枪按原版 display.sounds，换弹/检视按原版动画 sound_effects 时间轴） ----------
  var SND_LOG = [], SND_SEQ = 0;
  var SND_TL = self.__TACZ_SND_TL || {};
  var SND_TL_RUN = { token: 0, timers: [], pending: 0, fired: 0, gun: '', anim: '' };
  function sndLog(o) {
    o.seq = ++SND_SEQ;
    o.t = Math.round((self.performance && performance.now ? performance.now() : Date.now()) * 10) / 10;
    SND_LOG.push(o); if (SND_LOG.length > 400) SND_LOG.shift();
    try { console.info('[TACZ音频]', o); } catch (e) {}
  }
  // 独立 WebAudio 音效引擎（不走 TinyMC MOD_SND 的 HTMLAudio 池：预加载 133 个音频时若同时建 133 个
  // <audio>，切枪 stopAll 会重置 currentTime 引发上百个媒体请求占满 6 条连接，导致配件 fetch 全部卡死）
  var SND_ENG = { ctx: null, master: null, masterCtx: null, bufs: {}, fetching: {}, queue: [], qhead: 0, inflight: 0, ready: 0, failed: 0, voices: [], active: 0, htmlPool: {} };
  function sndUrlOf(path) {
    try { return api.assetUrl(path); } catch (e) { return 'mods/tacz/assets/' + path; }
  }
  function sndCtx() {
    if (SND_ENG.ctx) return SND_ENG.ctx;
    try {
      var AC = self.AudioContext || self.webkitAudioContext;
      if (!AC) return null;
      SND_ENG.ctx = new AC();
      return SND_ENG.ctx;
    } catch (e) { return null; }
  }
  function sndDebug() {
    var c = SND_ENG.ctx;
    return { ctx: c ? c.state : 'none', loading: Math.max(0, SND_ENG.queue.length - SND_ENG.qhead + SND_ENG.inflight), ready: SND_ENG.ready, failed: SND_ENG.failed, active: SND_ENG.active, urls: Object.keys(SND_ENG.bufs) };
  }
  function sndDecodeDone(path, buf) {
    if (buf) { SND_ENG.bufs[path] = buf; SND_ENG.ready++; } else { SND_ENG.failed++; }
    var w = SND_ENG.fetching[path];
    delete SND_ENG.fetching[path];
    if (w) { for (var i = 0; i < w.length; i++) { try { w[i](buf || null); } catch (e) {} } }
  }
  function sndFetch(path, cb) {
    if (SND_ENG.bufs[path]) { if (cb) cb(SND_ENG.bufs[path]); return; }
    if (SND_ENG.fetching[path]) { if (cb) SND_ENG.fetching[path].push(cb); return; }
    var ctx = sndCtx();
    if (!ctx) { if (cb) cb(null); return; }
    SND_ENG.fetching[path] = cb ? [cb] : [];
    SND_ENG.inflight++;
    var url = sndUrlOf(path);
    var done = false;
    var finish = function (buf) { if (done) return; done = true; SND_ENG.inflight = Math.max(0, SND_ENG.inflight - 1); sndDecodeDone(path, buf); sndPumpPreload(); };
    var started = false;
    try {
      fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(function (ab) {
        started = true;
        var ok = function (b) { finish(b || null); };
        var bad = function () { finish(null); };
        try {
          var pr = ctx.decodeAudioData(ab, ok, bad);
          if (pr && pr.then) pr.then(ok, bad);
        } catch (e) { finish(null); }
      }).catch(function (e) { finish(null); });
    } catch (e) { finish(null); }
  }
  function sndPumpPreload() {
    while (SND_ENG.inflight < 4 && SND_ENG.qhead < SND_ENG.queue.length) {
      var path = SND_ENG.queue[SND_ENG.qhead++];
      if (SND_ENG.bufs[path] || SND_ENG.fetching[path]) { continue; }
      sndFetch(path, null);
    }
  }
  function sndPreload(file) {
    var path = file.indexOf('audio/') === 0 ? file : 'audio/' + file;
    if (SND_ENG.queue.indexOf(path) >= 0) return;
    SND_ENG.queue.push(path);
    sndPumpPreload();
  }
  // 游戏设置里的「总音量」：TACZ 用自己的 AudioContext，必须单独跟主音量对齐
  function taczMasterVol() {
    try {
      var S = self.Sound;
      if (S && typeof S.volume === 'number') return Math.max(0, Math.min(1, S.volume));
    } catch (e0) {}
    try {
      var g = api.raw.game;
      if (g && g.settings && typeof g.settings.volume === 'number') return Math.max(0, Math.min(1, g.settings.volume));
    } catch (e1) {}
    return 1;
  }
  function sndMaster(ctx) {
    if (SND_ENG.master && SND_ENG.masterCtx === ctx) return SND_ENG.master;
    try {
      SND_ENG.master = ctx.createGain();
      SND_ENG.master.gain.value = taczMasterVol();
      SND_ENG.master.connect(ctx.destination);
      SND_ENG.masterCtx = ctx;
      return SND_ENG.master;
    } catch (e) { return null; }
  }
  function sndPlayBuf(buf, vol, pitch, tag) {
    var c = sndCtx(); if (!c || !buf) return false;
    if (c.state !== 'running') { try { c.resume().catch(function () {}); } catch (e) {} }
    try {
      var src = c.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = Math.max(0.5, Math.min(2, pitch || 1));
      var g = c.createGain();
      var mv = taczMasterVol();   // 只由总线统一乘主音量，避免平方衰减
      g.gain.value = Math.max(0, Math.min(1, vol == null ? 0.8 : vol));
      src.connect(g);
      var bus = sndMaster(c);
      if (bus) { try { bus.gain.value = mv; } catch (eB) {} g.connect(bus); } else g.connect(c.destination);
      var rec = { src: src, gain: g, tag: tag || null };
      SND_ENG.voices.push(rec); SND_ENG.active++;
      src.onended = function () {
        try { g.disconnect(); } catch (e) {}
        var i = SND_ENG.voices.indexOf(rec); if (i >= 0) SND_ENG.voices.splice(i, 1);
        SND_ENG.active = Math.max(0, SND_ENG.active - 1);
      };
      src.start(0);
      return true;
    } catch (e) { return false; }
  }
  function sndPlayHtml(path, vol, pitch) {
    try {
      var a = new Audio(sndUrlOf(path));
      a.volume = Math.max(0, Math.min(1, (vol == null ? 0.8 : vol) * taczMasterVol()));
      try { a.preservesPitch = false; } catch (e) {}
      a.playbackRate = Math.max(0.5, Math.min(2, pitch || 1));
      var pr = a.play(); if (pr && pr.catch) pr.catch(function () {});
      return true;
    } catch (e) { return false; }
  }
  function rawPlay(file, vol, pitch, reason, extra, tag, tokenGuard) {
    var path = file.indexOf('audio/') === 0 ? file : 'audio/' + file;
    var ok = true, err = '', queued = false;
    var v = vol == null ? 0.8 : vol, pt = pitch || 1;
    var ctx = sndCtx();
    if (ctx) {
      if (ctx.state !== 'running') { try { ctx.resume().catch(function () {}); } catch (e) {} }
      if (SND_ENG.bufs[path]) ok = sndPlayBuf(SND_ENG.bufs[path], v, pt, tag);
      else {
        queued = true;
        sndFetch(path, function (buf) { if (buf && (!tokenGuard || tokenGuard())) sndPlayBuf(buf, v, pt, tag); });
      }
    } else {
      ok = sndPlayHtml(path, v, pt);
      if (!ok) err = '无可用的 WebAudio/HTMLAudio';
    }
    var o = { kind: reason || 'play', file: path, vol: Math.round(v * 100) / 100, pitch: Math.round(pt * 1000) / 1000, ok: ok };
    if (queued) o.queued = true;
    if (extra) for (var k in extra) o[k] = extra[k];
    if (err) o.err = err;
    sndLog(o);
    return ok;
  }
  function cancelTimeline(reason) {
    var pending = SND_TL_RUN.pending;
    var tag = (SND_TL_RUN.gun && SND_TL_RUN.anim) ? SND_TL_RUN.gun + '|' + SND_TL_RUN.anim : null;
    for (var i = 0; i < SND_TL_RUN.timers.length; i++) clearTimeout(SND_TL_RUN.timers[i]);
    SND_TL_RUN.timers = []; SND_TL_RUN.pending = 0; SND_TL_RUN.fired = 0; SND_TL_RUN.token++;
    var stoppedV = 0;
    // 检视/换弹/拉栓被开火等动作打断时，立即停掉该时间轴已经发声的 WebAudio voice（原版 SoundPlayManager.stopSound）
    if (tag) {
      for (var vi = SND_ENG.voices.length - 1; vi >= 0; vi--) {
        var vv = SND_ENG.voices[vi];
        if (vv.tag === tag) {
          try { vv.src.stop(); } catch (e) {}
          try { vv.gain.disconnect(); } catch (e2) {}
          SND_ENG.voices.splice(vi, 1); SND_ENG.active = Math.max(0, SND_ENG.active - 1); stoppedV++;
        }
      }
    }
    if ((pending || stoppedV) && reason) sndLog({ kind: 'timeline_cancel', gun: SND_TL_RUN.gun, anim: SND_TL_RUN.anim, pending: pending, stoppedVoices: stoppedV, reason: reason });
  }
  function playTimeline(id, anim, vol, reason) {
    cancelTimeline(reason || 'replaced');
    var gk = gunKey(id), list = (SND_TL[gk] && SND_TL[gk][anim]) || [];
    var token = ++SND_TL_RUN.token;
    SND_TL_RUN.gun = gk; SND_TL_RUN.anim = anim; SND_TL_RUN.fired = 0; SND_TL_RUN.timers = []; SND_TL_RUN.pending = 0;
    sndLog({ kind: 'timeline_start', gun: gk, anim: anim, cues: list.length, vol: vol == null ? 0.68 : vol, source: 'TACZ animation.sound_effects' });
    for (var i = 0; i < list.length; i++) {
      (function (idx, cue) {
        var delay = Math.max(0, Math.floor(cue[0] * 1000));
        var run = function () {
          if (token !== SND_TL_RUN.token) return;
          SND_TL_RUN.fired++;
          rawPlay(cue[1], (vol == null ? 0.68 : vol) * (cue[2] == null ? 1 : cue[2]), 1, 'timeline_cue', { gun: gk, anim: anim, cue: idx, tSec: cue[0], delayMs: delay }, gk + '|' + anim, function () { return token === SND_TL_RUN.token; });
        };
        if (delay <= 1) run(); else {
          SND_TL_RUN.pending++;
          SND_TL_RUN.timers.push(setTimeout(function () { SND_TL_RUN.pending = Math.max(0, SND_TL_RUN.pending - 1); run(); }, delay));
        }
      })(i + 1, list[i]);
    }
  }
  function soundFor(id, kind, stt) {
    var gk = gunKey(id), g = id ? GUNS[id] : null;
    if (!gk || !g) return kind === 'dry' ? 'dry_fire.ogg' : kind === 'select' ? 'fire_select.ogg' : kind === 'hit' ? 'flesh_hit.ogg' : kind === 'kill' ? 'kill.ogg' : '';
    var defs = (self.__TACZ_SND_MAP || {})[gk] || {};
    if (kind === 'shoot') {
      var sil = stt && stt.silence;
      if (sil && defs.silence) return defs.silence;
      return defs.shoot || '';
    }
    if (kind === 'draw') return defs.draw || '';
    if (kind === 'put_away') return defs.put_away || defs.draw || '';
    if (kind === 'bolt') return defs.bolt || '';
    if (kind === 'inspect') return defs.inspect || defs.inspect_empty || '';
    if (kind === 'inspect_empty') return defs.inspect_empty || defs.inspect || '';
    if (kind === 'reload_tactical') return defs.reload_tactical || defs.reload || '';
    if (kind === 'reload_empty') return defs.reload_empty || defs.reload_tactical || defs.reload || '';
    if (kind === 'dry') return 'dry_fire.ogg';
    if (kind === 'select') return 'fire_select.ogg';
    if (kind === 'hit') return 'flesh_hit.ogg';
    if (kind === 'kill') return 'kill.ogg';
    return '';
  }
  function snd(id, kind, vol, pitch) {
    var gk = gunKey(id);
    if (kind === 'reload') return false;
    var file = soundFor(id, kind, id ? statsOf(id) : null);
    if (!file) return false;
    return rawPlay(file, vol == null ? 0.8 : vol, pitch || 1, kind === 'shoot' && id && statsOf(id).silence ? 'shoot_silenced' : kind, { gun: gk || null });
  }
  function stopAllGunSounds(reason) {
    cancelTimeline(reason || 'stop');
    var vs = SND_ENG.voices.slice(); SND_ENG.voices.length = 0; SND_ENG.active = 0;
    for (var i = 0; i < vs.length; i++) { try { vs[i].src.stop(); } catch (e) {} try { vs[i].gain.disconnect(); } catch (e2) {} }
    sndLog({ kind: 'stop_all', reason: reason || 'stop', stopped: vs.length });
  }
  var SND_PRELOAD = [], _seenSnd = {}, _preloadedGuns = {};
  function addPreload(f) { if (!f) return; if (f.indexOf('audio/') === 0) f = f.slice(6); if (!_seenSnd[f]) { _seenSnd[f] = 1; SND_PRELOAD.push(f); } }
  // 全量 70 枪音效上千个，不能启动时一次全预加载（会占满浏览器连接导致卡死）；只预加载公共音效 + 当前持有枪械。
  function preloadGunSounds(gk) {
    if (!gk || _preloadedGuns[gk]) return;
    _preloadedGuns[gk] = 1;
    var added = [];
    function addG(f) { if (!f) return; if (f.indexOf('audio/') === 0) f = f.slice(6); if (!_seenSnd[f]) { _seenSnd[f] = 1; SND_PRELOAD.push(f); added.push(f); } }
    try { var sm = (self.__TACZ_SND_MAP || {})[gk] || {}; for (var k in sm) addG(sm[k]); } catch (eSM) {}
    var tlg = SND_TL[gk] || {}; for (var a in tlg) { var sc = tlg[a] || []; for (var i = 0; i < sc.length; i++) addG(sc[i][1]); }
    try { for (var j = 0; j < added.length; j++) sndPreload(added[j]); sndLog({ kind: 'preload_gun', gun: gk, files: added.length }); } catch (e) {}
  }
  self.__TACZ_PRELOAD_GUN = preloadGunSounds;
  ['dry_fire.ogg', 'fire_select.ogg', 'flesh_hit.ogg', 'head_hit.ogg', 'kill.ogg'].forEach(addPreload);
  try {
    sndCtx();
    for (var sfi = 0; sfi < SND_PRELOAD.length; sfi++) sndPreload(SND_PRELOAD[sfi]);
    sndLog({ kind: 'preload_batch', files: SND_PRELOAD.length, list: SND_PRELOAD.slice() });
  } catch (e) { sndLog({ kind: 'preload_error', err: String(e) }); }
  setTimeout(function () { try { sndLog({ kind: 'preload_status', debug: sndDebug() }); } catch (e) {} }, 1800);
  self.__TACZ_SND_LOG = function (n) { return SND_LOG.slice(-(n || 50)); };
  self.__TACZ_SND_DEBUG = function () {
    return {
      mv: taczMasterVol(),
      master: SND_ENG.master ? +SND_ENG.master.gain.value.toFixed(4) : null,
      voices: SND_ENG.voices.map(function (v) { return { tag: v.tag, gain: +v.gain.gain.value.toFixed(4) }; }).slice(-6),
      ready: SND_ENG.ready
    };
  };
  self.__TACZ_SND_CLEAR_LOG = function () { SND_LOG.length = 0; SND_SEQ = 0; return true; };
  self.__TACZ_SND_CHECK = function () {
    var db = sndDebug();
    var urls = (db && db.urls) || [], unmatched = [];
    for (var i = 0; i < SND_PRELOAD.length; i++) {
      var hit = false, tag = SND_PRELOAD[i];
      for (var j = 0; j < urls.length; j++) { var u = String(urls[j]); if (u.indexOf(tag) >= 0 || u.slice(-tag.length) === tag) { hit = true; break; } }
      if (!hit) unmatched.push(tag);
    }
    var cues = 0, anims = [];
    for (var g in SND_TL) for (var a in SND_TL[g]) { var n = (SND_TL[g][a] || []).length; if (n) { anims.push(g + '.' + a + ':' + n); cues += n; } }
    return { preloadFiles: SND_PRELOAD.length, loaded: db.ready, loading: db.loading, failed: db.failed, ctx: db.ctx, active: db.active, unmatched: unmatched, timelines: anims, cueCount: cues, seq: SND_SEQ, logCount: SND_LOG.length };
  };

  function showSndCheck() {
    var r = {}; try { r = self.__TACZ_SND_CHECK(); } catch (e) { r = { error: String(e) }; }
    var lines = [
      '预加载文件：' + (r.preloadFiles == null ? '?' : r.preloadFiles) + ' 个  已就绪：' + (r.loaded == null ? '?' : r.loaded) + '  加载中：' + (r.loading == null ? '?' : r.loading) + '  失败：' + (r.failed == null ? '?' : r.failed),
      'WebAudio：' + (r.ctx || '?') + '  当前活跃：' + (r.active == null ? '?' : r.active) + '  未匹配：' + ((r.unmatched || []).length ? r.unmatched.join(', ') : '无'),
      '原版时间轴 cue 总数：' + (r.cueCount == null ? '?' : r.cueCount),
      (r.timelines || []).join('  ')
    ];
    if (r.error) lines.unshift('自检失败：' + r.error);
    api.menu({ title: 'TACZ 音频自检', lines: lines, buttons: [{ label: '查看日志', onClick: function () { showSndLog(); } }, { label: '关闭', onClick: function () { api.closeMenu(); } }] });
    sndLog({ kind: 'self_check_report', report: r });
  }
  function showSndLog() {
    var all = SND_LOG.slice(-40), lines = [];
    for (var i = 0; i < all.length; i++) {
      var o = all[i], txt = '#' + o.seq + ' ' + o.kind;
      if (o.gun) txt += ' [' + o.gun + (o.anim ? '/' + o.anim : '') + ']';
      if (o.file) txt += ' ' + o.file.replace('audio/', '') + ' v' + o.vol + (o.cue ? ' cue' + o.cue : '') + ' @' + (o.tSec != null ? o.tSec + 's' : o.delayMs != null ? o.delayMs + 'ms' : '');
      if (o.reason) txt += ' (' + o.reason + ')';
      if (o.ok === false) txt += ' 失败' + (o.err ? ':' + o.err : '');
      if (o.kind === 'reload_done') txt += ' ammo=' + o.ammo + ' take=' + (o.take != null ? o.take : 0) + (o.ok === false ? ' 失败' : '');
      if (o.kind === 'reload_begin') txt += ' ammo=' + o.ammo + ' reserve=' + o.reserve;
      if (o.kind === 'preload_status' && o.debug) txt += ' ready=' + o.debug.ready + ' loading=' + o.debug.loading + ' failed=' + o.debug.failed + ' ctx=' + o.debug.ctx;
      lines.push(txt.length > 78 ? txt.slice(0, 76) + '…' : txt);
    }
    if (!lines.length) lines.push('（暂无日志）');
    api.menu({ title: 'TACZ 音频日志（最近 ' + lines.length + ' 条，完整日志见控制台 [TACZ音频]）', lines: lines, buttons: [{ label: '音频自检', onClick: function () { showSndCheck(); } }, { label: '关闭', onClick: function () { api.closeMenu(); } }] });
  }
  self.__TACZ_SHOW_SND_CHECK = showSndCheck;
  self.__TACZ_SHOW_SND_LOG = showSndLog;

  // 枪口粒子：完全按原版 muzzle_flash.particle.json / muzzle_flash_smoke.particle.json 的参数
  function muzzleFxOf(id) {
    var aid = st.att[id] && st.att[id].muzzle, a = aid && ATT[aid], mods = (a && a.mods) || {}, meta = aid && ATT3D_META[aid];
    var hasFH = mods.flash_hider !== undefined && mods.flash_hider !== null;
    var silenced = !!mods.silence;
    var flashScale = hasFH ? +mods.flash_hider : (silenced ? 0 : 1);
    if (!(flashScale >= 0) || !isFinite(flashScale)) flashScale = 1;
    var smokeScale = mods.smoke_hider !== undefined && mods.smoke_hider !== null ? +mods.smoke_hider : 1;
    if (!(smokeScale >= 0) || !isFinite(smokeScale)) smokeScale = 1;
    return {
      aid: aid || null, offsetBb: meta && meta.muzzle_flash_offset ? +meta.muzzle_flash_offset : 0,
      flashScale: flashScale, smokeScale: smokeScale, silenced: silenced
    };
  }
  function spawnMuzzleParticles(id) {
    var md = mdOf(GUNS[id].model); if (!md) return;
    computePose(md);
    computeMats(md, null);
    var anc = md.raw.muzzle;
    var p = applyMat3(md.mats, anc.bone, anc.p[0], anc.p[1], anc.p[2]);
    var fx = muzzleFxOf(id);
    if (fx.offsetBb) {
      var bm = anc.bone * 12, d = fx.offsetBb / 16;
      var fxv = -md.mats[bm + 2], fyv = -md.mats[bm + 6], fzv = -md.mats[bm + 10];
      var fl0 = Math.hypot(fxv, fyv, fzv) || 1;
      p[0] += fxv / fl0 * d; p[1] += fyv / fl0 * d; p[2] += fzv / fl0 * d;
    }
    var fl = md.raw.flash;
    var sc = fl.scale * fx.flashScale;
    if (fx.flashScale > 0.002) {
      st.parts.push({
        k: 0, born: st.t, life: 0.02, x: p[0], y: p[1], z: p[2],
        w: (sc === 0 ? 0.5 : sc) * 0.45, h: (sc === 0 ? 1 : sc) * 0.45,
        spin: (Math.random() * 2 - 1) * 60 * Math.PI / 180,
        fr: Math.floor(Math.random() * 14)
      });
    }
    var num = Math.max(1, Math.round((fl.smoke_particle_count || 15) * fx.smokeScale * (0.25 + Math.random() * 0.75)));
    var spd = (fl.initial_speed_scale || 0) === 0 ? 6 : fl.initial_speed_scale * 6;
    var ssz = (fl.smoke_scale || 0) === 0 ? 1 : fl.smoke_scale * fx.smokeScale;
    for (var i = 0; i < num; i++) {
      var ox = (Math.random() * 2 - 1), oy = (Math.random() * 2 - 1), oz = (Math.random() * 2 - 1);
      var ol = Math.hypot(ox, oy, oz) || 1; ox /= ol; oy /= ol; oz /= ol;
      var rr = 0.12 * Math.cbrt(Math.random());
      var dx = ox * 0.7, dy = oy * 0.7, dz = oz * 0.7 - 0.85;
      var dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      st.parts.push({
        k: 1, born: st.t, life: 0.12 + Math.random() * 0.13,
        x: p[0] + ox * rr, y: p[1] + oy * rr, z: p[2] + oz * rr + 0.12,
        vx: dx * spd, vy: dy * spd, vz: dz * spd,
        size: ssz, sizeR: 0.8 + 0.4 * Math.random(),
        spin: (Math.random() * 2 - 1) * Math.PI, spinRate: (Math.random() * 2 - 1) * 60 * Math.PI / 180
      });
    }
    if (st.parts.length > 160) st.parts.splice(0, st.parts.length - 160);
  }

  // ---------- v45：近战攻击（原版 Knifes pack from cs2 的 attack_left 圆锥判定 / 延迟出伤 / 冷却） ----------
  function meleeStrike(id, g) {
    var k = g.meleeData || {}, lf = k.left || {};
    var range = Math.max(0.5, +lf.range || 3), maxAng = Math.max(5, +lf.angle || 60) * Math.PI / 180;
    var ex = api.player.x, ey = api.player.y + 1.5, ez = api.player.z;
    var d = lookVec();
    var list = api.world.entities(ex, ey, ez, range + 2.5), best = null, bestD = 1e9;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || !e._e || e.type === 'item' || e.type === 'xp' || typeof e._e.hurt !== 'function') continue;
      if (e._e === api.raw.game.player || e._e.dead || !(e.health > 0)) continue;
      var ew = Math.max(0.2, +e._e.w || 0.6), eh = Math.max(0.4, +e._e.h || 1.8);
      var tx = e.x - ex, ty = (e.y + eh * 0.6) - ey, tz = e.z - ez;
      var dist = Math.hypot(tx, ty, tz);
      if (dist > range) continue;
      var dot = dist > 1e-6 ? (tx * d[0] + ty * d[1] + tz * d[2]) / dist : 1;
      if (Math.acos(Math.max(-1, Math.min(1, dot))) > Math.min(Math.PI, maxAng + Math.atan2(Math.max(ew, eh) * 0.5, Math.max(0.3, dist)))) continue;
      if (dist < bestD) { bestD = dist; best = e; }
    }
    if (!best) { st.lastMelee = { hit: false, t: st.t, range: range }; return false; }
    var dmg = Math.max(0, (+k.dmg || 6) * (+lf.factor || 1));
    var le = best._e;
    try { le.invuln = 0; le.lastDamage = 0; } catch (eI) {}
    try { api.world.damage(best, dmg); } catch (eD) {}
    // 击退：TACZ 近战刀不打退目标（老版本的手感）。这里统一走这一条路径，以后加进来的刀也一样生效，
    // 所以不做白名单、也不看具体是哪把刀 —— 只要是近战（meleeStrike）就没有冲量。
    try {
      if (le.vel) { le.vel[0] = le.vel[0] || 0; le.vel[2] = le.vel[2] || 0; }
      st.lastMelee = st.lastMelee || {};
      st.lastMelee.kb = 0;
    } catch (eK) {}
    try { api.world.particle('crit', best.x, best.y + Math.min(1.2, (+le.h || 1.8) * 0.65), best.z, 6); } catch (eP) {}
    snd('', 'hit', 0.75, 1);
    st.lastMelee = { hit: true, type: best.type, dmg: dmg, dist: Math.round(bestD * 100) / 100, t: st.t, weapon: k.id, left: true };
    st.targetHits = (st.targetHits || 0) + 1;
    taczMsg('近战命中 ' + best.type + '  - ' + dmg, '#FFD479');
    return true;
  }
  function meleeAttack(id, g) {
    // 检视中被攻击打断：立即取消检视动画与检视音效时间轴，攻击结束后不再续播未完成的检视
    if (st.inspectT > 0) { cancelTimeline('melee_interrupt'); st.inspectT = 0; }
    var md = mdOf(g.model), k = g.meleeData || {}, lf = k.left || {};
    // 原版状态机：melee_1 / melee_2 / melee_3 轻击连段循环（第一刀从 melee_1 开始）
    var comboIdx = (st.meleeCombo || 0) % 3;
    st.meleeCombo = (comboIdx + 1) % 3;
    var anName = 'melee_' + (comboIdx + 1);
    var an = md && md.raw && md.raw.anims && md.raw.anims[anName];
    if (!an) { anName = md && md.raw.anims.melee_1 ? 'melee_1' : 'shoot'; an = md && md.raw.anims && md.raw.anims[anName]; }
    st.shootAnim = anName; st.shootDur = an ? an.len : 0.45; st.shootT = st.shootDur;
    st.cd = Math.max(0.2, (+lf.cooldown || 10) / 20);
    st.shots++;
    // 原版刀的挥砍声写在动画 sound_effects 里（melee_1/2/3 各自不同），有时间轴就走时间轴，没有才退回单音
    var gkM = gunKey(id), cuesM = (SND_TL[gkM] && SND_TL[gkM][anName]) || [];
    if (cuesM.length) playTimeline(id, anName, 0.85, 'melee');
    else snd(id, 'shoot', 0.95, 0.95 + Math.random() * 0.1);
    st.meleePending = { t: Math.max(0, (+lf.delay || 4) / 20), id: id, g: g };
    return true;
  }
  function fire() {
    var id = gun(); if (!id) return false;
    var g = GUNS[id];
    // 原版：冲刺中按开火键会立即取消冲刺再开枪（不能因为 sprintT 冷却把「按 W 前进 + 开火」整段吞掉）
    if ((st.sprintT || 0) > 0) {
      st.sprintT = 0;
      try { var plSp0 = api.raw.game.player; if (plSp0) { plSp0.sprinting = false; plSp0.sprintT = 0; } } catch (eSs) {}
    }
    if (st.drawT > 0 || st.reloadT > 0 || st.switchT > 0 || st.cd > 0 || st.boltT > 0 || st.boltPending) return false;
    if (g.melee) return meleeAttack(id, g);
    if (st.inspectT > 0) cancelTimeline('fire');
    st.inspectT = 0;
    ensure(id);
    var stt = statsOf(id);
    var _invGun = isInvReloadGun(id);
    if (_invGun) {
      // 原版加特林 reloadType=inventory：无弹匣，每发直接从背包弹药 / 弹药盒扣 1 发。
      // 关键：先扣弹、扣成功才放枪；扣不到就绝不放枪（否则就是“开了半天不消耗”的假供弹）。
      var avail = invAmmoCount(id);
      if (!isCreative()) {
        var tookRound = consumeInvRound(id);
        if (!tookRound) avail = 0;
        if (!tookRound) {
          snd(id, 'dry', 0.75, 1);
          sndLog({ kind: 'dry_fire', gun: gunKey(id), ammo: 0, reserve: 0, creative: false });
          taczMsg(dryAmmoMsg(id), '#FF6B6B');
          st.ammo[id] = 0; st.chamber[id] = false; syncHeld(id); saveHeldState(id);
          return false;
        }
        avail = invAmmoCount(id);
      } else if (avail <= 0 && !hasInfiniteAmmoSource(id)) {
        // 创造模式：按原版不扣弹，但如果背包里连这种弹药都没有，也提示一下（不影响开火）
        avail = stt.mag;
      }
      st.ammo[id] = Math.max(0, Math.min(stt.mag, isCreative() ? stt.mag : avail));
      st.chamber[id] = st.ammo[id] > 0;
      syncHeld(id); saveHeldState(id);
    } else {
      if (st.ammo[id] <= 0) {
        snd(id, 'dry', 0.75, 1);
        sndLog({ kind: 'dry_fire', gun: gunKey(id), ammo: 0, reserve: reserveCount(id), creative: isCreative() });
        taczMsg('弹匣已空', '#FF6B6B');
        if (isCreative() || reserveCount(id) > 0) startReload(true);
        return false;
      }
      var _mode = st.mode[id] || g.defaultMode || 'semi';
      if (_mode === 'burst') {
        if (!st.burstActive) { st.burstActive = true; st.burstLeft = Math.max(1, Math.min(32, (g.burst && g.burst.count) || 3)); }
      }
      st.ammo[id] = Math.max(0, st.ammo[id] - 1);
      // 原版 LivingEntityShoot/ModernKineticGunItem.shoot：闭膛枪膛内有弹维持到最后一发；栓动枪射击后退壳，拉栓完成才重新上膛
      if (g.bolt) st.chamber[id] = false;
      else if (st.ammo[id] <= 0) st.chamber[id] = false;
      syncHeld(id); saveHeldState(id);
    }
    var _mode = st.mode[id] || g.defaultMode || 'semi';
    snd(id, 'shoot', 0.95, 0.96 + Math.random() * 0.08);
    st.cd = _mode === 'burst' ? 60 / _finite(g.burst && g.burst.bpm, 900, 60, 12000) : 60 / stt.rpm;
    if (_mode === 'burst') {
      st.burstLeft = Math.max(0, (st.burstLeft || 1) - 1);
      if (st.burstLeft <= 0 || st.ammo[id] <= 0) { st.burstLeft = 0; st.burstActive = false; }
    }
    st.bloom = Math.min(3.2, st.bloom + 0.55);
    st.shots++;
    // 原版 shoot / shoot_last 动画；栓动枪发射后拉栓
    // 拓展包自定义状态机：无 shoot 时使用 shoot_1..N 等主变体并按发轮换
    var md = mdOf(g.model);
    var isLast = st.ammo[id] <= 0 && md && md.raw.anims.shoot_last;
    var shootName = md ? pickShootAnim(md, isLast) : 'shoot';
    var an = md && md.raw.anims[shootName];
    st.shootAnim = shootName;
    st.shootDur = an ? an.len : 0.5; st.shootT = st.shootDur;
    if (g.bolt && st.ammo[id] > 0) {
      // 原版 LivingEntityBolt.bolt()：只在射击冷却结束且开火后坐力动画结束后才进入拉栓；这里延迟到 shoot 动画播完再拉栓
      st.boltPending = true;
    }

    // 原版 shootOnce：先记录射击方向（pitchSupplier/yawSupplier），生成子弹用该方向，后坐力在其后才推动玩家视角
    var aimYaw = api.player.yaw, aimPitch = api.player.pitch;
    // 后坐力：抬枪口、轻微偏航（配件后坐力倍率生效）
    try {
      var pl = api.raw.game.player, D = Math.PI / 180;
      var pf = stt.pitch / BASE_STATS[id].pitch, yf = stt.yaw / BASE_STATS[id].yaw;
      pl.pitch = Math.max(-1.55, Math.min(1.55, pl.pitch + g.recoilPitch * pf * (0.8 + Math.random() * 0.4) * D));
      pl.yaw -= (Math.random() - 0.5) * g.recoilYaw * yf * 2 * D;
    } catch (e) {}
    spawnMuzzleParticles(id);
    if (g.explosion && g.explosion.explode) spawnTaczProjectile(id, g, stt, aimYaw, aimPitch);
    else damageAt(id, g, stt, aimYaw, aimPitch);
    return true;
  }

  function startBoltAction(id) {
    var g = GUNS[id], md = mdOf(g.model);
    var ban = md && md.raw.anims.bolt;
    var btl = (SND_TL[gunKey(id)] && SND_TL[gunKey(id)].bolt) || [];
    st.boltTask = (g.boltTime || 0.9);
    st.boltT = ban ? ban.len : st.boltTask;
    st.boltDur = st.boltT;
    // 原版拉栓动作音效来自 animation.sound_effects（如 M870 由时间轴按序播 bolt_in/bolt_out/shell_drop）。
    // 只有时间轴不存在时才退回 display.sounds.bolt 单音；两者同时播会让 M870/Kar98/M1866/M1897 首个音效重复两次。
    var boltViaTimeline = !!(ban && btl.length);
    if (!boltViaTimeline) snd(id, 'bolt', 0.7, 1);
    sndLog({ kind: 'bolt_begin', gun: gunKey(id), dur: st.boltT, actionTime: st.boltTask, source: boltViaTimeline ? 'timeline' : 'display_sound' });
    if (ban) playTimeline(id, 'bolt', 0.68, 'bolt');
  }

  // 原版 defaultTickReload：在 feed 时刻（而非动画结束）补弹；非战术换弹且闭膛/栓动枪，从弹匣取 1 发进枪膛
  function feedReload(id) {
    if (!id || st.reloadFed) return;
    st.reloadFed = true;
    var sttR = statsOf(id), need = Math.max(0, sttR.mag - st.ammo[id]);
    if (isCreative()) {
      st.ammo[id] = sttR.mag;
      st.chamber[id] = st.ammo[id] > 0;
      syncHeld(id); saveHeldState(id);
      sndLog({ kind: 'reload_done', gun: gunKey(id), ammo: st.ammo[id], consumed: 0, creative: true });
    } else if (need > 0) {
      var resBefore = reserveCount(id), useN = Math.min(need, resBefore), okTake = true;
      try { if (useN > 0 && typeof api.player.take === 'function') okTake = api.player.take(AMMO_ITEM[id], useN) !== false; } catch (e) { okTake = false; }
      if (okTake) { st.ammo[id] += useN; st.chamber[id] = st.ammo[id] > 0; }
      syncHeld(id); saveHeldState(id);
      sndLog({ kind: 'reload_done', gun: gunKey(id), ammo: st.ammo[id], need: need, take: okTake ? useN : 0, reserveBefore: resBefore, reserveAfter: reserveCount(id), ok: okTake });
      if (!okTake) taczMsg('装填失败：无法扣除备用弹药', '#FF6B6B');
    }
  }

  function startReload(empty) {
    var id = gun(); if (!id) return;
    var g = GUNS[id];
    if (g.melee) return;
    if (st.reloadT > 0 || st.drawT > 0 || st.switchT > 0) return;
    ensure(id);
    var stt = statsOf(id);
    if (isInvReloadGun(id)) {
      var avR = invAmmoCount(id);
      st.ammo[id] = Math.max(0, Math.min(stt.mag, avR));
      st.chamber[id] = st.ammo[id] > 0; syncHeld(id); saveHeldState(id);
      if (avR <= 0) { taczMsg('没有备用弹药（背包和弹药盒里都没有该弹种）', '#FF6B6B'); snd(id, 'dry', 0.6, 1); }
      else taczMsg('加特林直接使用背包弹药，无需换弹', '#9CD2FF');
      return;
    }
    if (st.ammo[id] >= stt.mag) { taczMsg('弹匣已满', '#AAAAAA'); return; }
    var reserve = reserveCount(id);
    if (!isCreative() && reserve <= 0) {
      taczMsg('没有备用弹药（' + ((self.__TACZ_AMMO_NAME || {})[AMMO_ITEM[id]] || '子弹') + '）', '#FF6B6B');
      snd(id, 'dry', 0.6, 1);
      sndLog({ kind: 'reload_denied', gun: gunKey(id), reason: 'no_reserve', ammo: st.ammo[id], mag: stt.mag });
      return;
    }
    var xmag = stt.extMagLevel > 0;
    var isE = !!empty || st.ammo[id] <= 0;
    var md = mdOf(g.model), anims = (md && md.raw && md.raw.anims) || {};
    if (g.shellReload && md) { startShellReload(id, g, md, isE, xmag); return; }
    var cands = [];
    if (xmag) cands.push(isE ? 'reload_empty_xmag' : 'reload_tactical_xmag');
    cands.push(isE ? 'reload_empty' : 'reload_tactical');
    if (g.shellReload) {
      if (isE) cands.push('reload_intro_empty', 'reload_empty', 'reload_intro', 'reload_loop');
      else cands.push('reload_intro', 'reload_loop', 'reload_empty', 'reload_tactical');
    }
    cands.push('reload_empty', 'reload_tactical', 'reload_intro', 'reload_loop');
    var name = '', an = null;
    for (var ci = 0; ci < cands.length; ci++) { if (anims[cands[ci]]) { name = cands[ci]; an = anims[name]; break; } }
    if (!an) {
      for (var ak in anims) { if (ak.indexOf('reload') === 0) { name = ak; an = anims[ak]; break; } }
    }
    if (!name) name = isE ? 'reload_empty' : 'reload_tactical';
    st.reloadAnim = an ? name : 'static_idle';
    st.reloadEmpty = isE;
    var baseDur = isE ? g.reloadEmpty : g.reload;
    st.reloadDur = an ? an.len : baseDur;
    var rf = RELOAD_FEED[id] || RELOAD_FEED_DYN[id];
    var lvl = xmag ? Math.max(1, Math.min(3, stt.extMagLevel | 0)) : 0;
    var feedT = 0;
    if (rf) {
      if (lvl && rf.xm && rf.xm[String(lvl)]) feedT = isE ? rf.xm[String(lvl)].ef : rf.xm[String(lvl)].tf;
      else if (lvl && rf.xEmpty != null) feedT = isE ? rf.xEmpty : rf.xTac;
      else feedT = isE ? rf.empty : rf.tac;
    }
    if (!(feedT > 0)) feedT = st.reloadDur * 0.62;
    if (feedT > st.reloadDur) feedT = Math.max(0, st.reloadDur - 0.02);
    st.reloadFeed = feedT;
    st.reloadFed = false;
    st.reloadT = st.reloadDur;
    st.shellActive = false;
    st.inspectT = 0; st.shootT = 0; st.firing = false; st.burstLeft = 0; st.burstActive = false; st.aimToggle = false; st.boltPending = false; st.boltT = 0;
    if (an) {
      var rgk = gunKey(id), rtl = (SND_TL[rgk] && SND_TL[rgk][name]) || [];
      if (rtl.length) playTimeline(id, name, 0.68, 'reload');
      else {
        var rk = isE ? 'reload_empty' : 'reload_tactical';
        var rok = snd(id, rk, 0.68, 1) || snd(id, isE ? 'reload_tactical' : 'reload_empty', 0.68, 1);
        sndLog({ kind: 'reload_single_sound', gun: rgk, key: rk, anim: name, ok: !!rok });
      }
    }
    sndLog({ kind: 'reload_begin', gun: gunKey(id), anim: name, empty: isE, xmag: xmag, dur: st.reloadDur, ammo: st.ammo[id], reserve: reserve, creative: isCreative() });
  }

  // ===== 原版霰弹枪/栓动步枪 shell-by-shell 装填（intro -> loop × N -> end） =====
  function shellAnimLen(anims, nm, dflt) {
    var a = nm && anims && anims[nm];
    return (a && isFinite(a.len) && a.len > 0) ? a.len : dflt;
  }
  function shellPickAnim(anims, names) {
    for (var i = 0; i < names.length; i++) if (names[i] && anims && anims[names[i]]) return names[i];
    return '';
  }
  function shellNeed(id) { var stt = statsOf(id); return Math.max(0, stt.mag - st.ammo[id]); }
  function shellCanTake(id) {
    var stt = statsOf(id);
    return st.ammo[id] < stt.mag && (isCreative() || reserveCount(id) > 0);
  }
  function shellLoadAmmo(id, want) {
    var stt = statsOf(id), add = Math.min(Math.max(0, want | 0), shellNeed(id));
    if (add <= 0) return 0;
    if (isCreative()) { st.ammo[id] += add; st.chamber[id] = st.ammo[id] > 0; syncHeld(id); saveHeldState(id); return add; }
    // 生存模式按背包实际剩余备弹截断（如 M1014 双发装填只剩 1 发时必须只装 1 发，不能整组 take 失败）
    add = Math.min(add, Math.max(0, reserveCount(id)));
    if (add <= 0) return 0;
    var ok = true;
    try { if (typeof api.player.take === 'function') ok = api.player.take(AMMO_ITEM[id], add) !== false; } catch (e) { ok = false; }
    if (ok) { st.ammo[id] += add; st.chamber[id] = st.ammo[id] > 0; syncHeld(id); saveHeldState(id); return add; }
    return 0;
  }
  function startShellReload(id, g, md, isE, xmag) {
    var anims = (md && md.raw && md.raw.anims) || {};
    var introName = isE
      ? shellPickAnim(anims, ['reload_intro_empty', 'reload_empty_intro', 'reload_intro', 'reload_empty', 'reload_tactical'])
      : shellPickAnim(anims, ['reload_intro', 'reload_tactical', 'reload_empty', 'reload_intro_empty']);
    var introDur = shellAnimLen(anims, introName, isE ? 0.55 : 0.35);
    st.reloadAnim = introName || 'static_idle';
    st.reloadEmpty = isE;
    st.reloadDur = introDur;
    st.reloadT = introDur;
    st.reloadFeed = 0;
    st.reloadFed = true;
    st.shellActive = true;
    st.shellPhase = 'intro';
    st.shellPhaseElapsed = 0;
    st.shellPhaseDur = introDur;
    st.shellLoaded = 0;
    st.shellPerLoop = 1;
    st.shellLoopCount = 0;
    st.inspectT = 0; st.shootT = 0; st.firing = false; st.burstLeft = 0; st.burstActive = false; st.aimToggle = false; st.boltPending = false; st.boltT = 0;
    var gk = gunKey(id), cues = (SND_TL[gk] && SND_TL[gk][introName]) || [];
    if (introName) {
      if (cues.length) playTimeline(id, introName, 0.68, 'reload_shell_intro');
      else sndLog({ kind: 'reload_shell_silent_intro', gun: gk, anim: introName });
    }
    sndLog({ kind: 'reload_begin', mode: 'shell', gun: gk, anim: introName, empty: isE, xmag: xmag, dur: introDur, ammo: st.ammo[id], reserve: reserveCount(id), creative: isCreative() });
  }
  function startShellLoop(id, g, anims) {
    var need = shellNeed(id), first = st.shellLoopCount === 0, per = 1, nm = 'reload_loop';
    if (g.model === 'm1014' && need > 1) { per = 2; if (anims.reload_loop_2) nm = 'reload_loop_2'; }
    if (g.model === 'm1866') {
      if (need <= 1) nm = anims.reload_loop_1_load ? 'reload_loop_1_load' : 'reload_loop';
      else if (first) nm = anims.reload_loop_intro ? 'reload_loop_intro' : 'reload_loop';
      else if (need > 1) nm = anims.reload_loop_next ? 'reload_loop_next' : 'reload_loop';
      if (need > 1 && first) nm = anims.reload_loop_intro ? 'reload_loop_intro' : nm;
      else if (need > 1 && !first) nm = anims.reload_loop_next ? 'reload_loop_next' : nm;
      if (need <= 1) nm = anims.reload_loop_1_load ? 'reload_loop_1_load' : (anims.reload_loop_end ? 'reload_loop_end' : 'reload_loop');
    } else if (!anims[nm]) {
      nm = shellPickAnim(anims, ['reload_loop_2', 'reload_all', 'reload_empty', 'reload_tactical']);
    }
    if (!anims[nm]) { // 没有循环动画时退回通用装填，避免卡死
      st.shellActive = false; st.reloadT = 0; return startReloadShellFallback(id, g, mdOf(g.model), st.reloadEmpty);
    }
    st.shellLoopCount++;
    st.shellPerLoop = per;
    st.shellPhase = 'loop';
    st.shellPhaseElapsed = 0;
    st.shellPhaseDur = shellAnimLen(anims, nm, 0.65);
    st.reloadAnim = nm;
    st.reloadDur = st.shellPhaseDur;
    st.reloadT = st.shellPhaseDur;
    var got = shellLoadAmmo(id, per);
    st.shellLoaded += got;
    if (!got) { startShellEnd(id, g, anims); return; }
    var gk = gunKey(id), cues = (SND_TL[gk] && SND_TL[gk][nm]) || [];
    if (cues.length) playTimeline(id, nm, 0.68, 'reload_shell_loop');
    else sndLog({ kind: 'reload_shell_silent_loop', gun: gk, anim: nm });
    sndLog({ kind: 'reload_shell_insert', gun: gk, anim: nm, got: got, ammo: st.ammo[id], reserve: reserveCount(id), creative: isCreative() });
  }
  function startShellEnd(id, g, anims) {
    var wasEmpty = !!st.reloadEmpty;
    var nm = wasEmpty ? shellPickAnim(anims, ['reload_end_empty', 'reload_end']) : shellPickAnim(anims, ['reload_end', 'reload_end_empty']);
    var dur = shellAnimLen(anims, nm, 0.3);
    st.shellPhase = 'end';
    st.shellPhaseElapsed = 0;
    st.shellPhaseDur = dur;
    st.reloadAnim = nm || 'static_idle';
    st.reloadDur = dur;
    st.reloadT = dur;
    var gk = gunKey(id), cues = (nm && SND_TL[gk] && SND_TL[gk][nm]) || [];
    if (nm && cues.length) playTimeline(id, nm, 0.68, 'reload_shell_end');
  }
  function finishShellReload(id) {
    st.shellActive = false;
    st.reloadT = 0;
    st.reloadAnim = null;
    st.chamber[id] = st.ammo[id] > 0;
    syncHeld(id); saveHeldState(id);
    sndLog({ kind: 'reload_done', mode: 'shell', gun: gunKey(id), ammo: st.ammo[id], reserve: reserveCount(id), creative: isCreative() });
  }
  function startReloadShellFallback(id, g, md, isE) {
    var anims = (md && md.raw && md.raw.anims) || {};
    var nm = shellPickAnim(anims, isE ? ['reload_empty', 'reload_tactical'] : ['reload_tactical', 'reload_empty']);
    var an = nm ? anims[nm] : null;
    st.reloadAnim = an ? nm : 'static_idle'; st.reloadEmpty = isE; st.reloadDur = an ? an.len : (isE ? g.reloadEmpty : g.reload);
    var rf = RELOAD_FEED[id] || RELOAD_FEED_DYN[id]; var feedT = rf ? (isE ? rf.empty : rf.tac) : st.reloadDur * 0.62;
    if (!(feedT > 0)) feedT = st.reloadDur * 0.62; if (feedT > st.reloadDur) feedT = Math.max(0, st.reloadDur - 0.02);
    st.reloadFeed = feedT; st.reloadFed = false; st.reloadT = st.reloadDur;
    if (an) { var gk = gunKey(id), cues = (SND_TL[gk] && SND_TL[gk][nm]) || []; if (cues.length) playTimeline(id, nm, 0.68, 'reload'); else snd(id, isE ? 'reload_empty' : 'reload_tactical', 0.68, 1); }
  }
  function tickShellReload(id, dt) {
    if (!st.shellActive) return;
    var fzr = self.__TACZ_FREEZE && self.__TACZ_FREEZE.reloadT;
    if (fzr != null && fzr > 0) { st.reloadT = fzr; st.shellPhaseElapsed = Math.max(0, st.shellPhaseDur - fzr); return; }
    st.shellPhaseElapsed += dt;
    st.reloadT = Math.max(0.001, st.shellPhaseDur - st.shellPhaseElapsed);
    if (st.shellPhaseElapsed + 1e-6 < st.shellPhaseDur) return;
    var g = GUNS[id], md = mdOf(g && g.model), anims = (md && md.raw && md.raw.anims) || {};
    if (st.shellPhase === 'intro') {
      if (shellCanTake(id)) startShellLoop(id, g, anims); else startShellEnd(id, g, anims);
    } else if (st.shellPhase === 'loop') {
      if (shellCanTake(id)) startShellLoop(id, g, anims); else startShellEnd(id, g, anims);
    } else finishShellReload(id);
  }

  function inspect() {
    var id = gun(); if (!id) return;
    if (st.reloadT > 0 || st.drawT > 0 || st.switchT > 0) return;
    ensure(id);
    var g = GUNS[id], md = mdOf(g.model), stt = statsOf(id);
    var xmag = stt.extMagLevel > 0, empty = st.ammo[id] <= 0;
    var animsI = (md && md.raw && md.raw.anims) || {};
    var icands = [];
    if (xmag) icands.push(empty ? 'inspect_empty_xmag' : 'inspect_xmag');
    icands.push(empty ? 'inspect_empty' : 'inspect', 'inspect', 'inspect_empty');
    var name = '', an = null;
    for (var ii = 0; ii < icands.length; ii++) if (animsI[icands[ii]]) { name = icands[ii]; an = animsI[name]; break; }
    if (!an) { for (var ik in animsI) { if (ik.indexOf('inspect') === 0) { name = ik; an = animsI[ik]; break; } } }
    st.inspectAnim = an ? name : 'static_idle'; st.inspectEmpty = empty;
    st.inspectDur = an ? an.len : 1.6;
    st.inspectT = st.inspectDur;
    st.shootT = 0;
    if (an) {
      var igk = gunKey(id), itl = (SND_TL[igk] && SND_TL[igk][name]) || [];
      if (itl.length) playTimeline(id, name, 0.68, empty ? 'inspect_empty' : 'inspect');
      else {
        var ik = empty ? 'inspect_empty' : 'inspect';
        var iok = snd(id, ik, 0.68, 1) || (ik !== 'inspect' && snd(id, 'inspect', 0.68, 1));
        sndLog({ kind: 'inspect_single_sound', gun: igk, key: ik, anim: name, ok: !!iok });
      }
    }
    sndLog({ kind: 'inspect_begin', gun: gunKey(id), anim: name, empty: empty, xmag: xmag, dur: st.inspectDur, ammo: st.ammo[id] });
    if (empty) taczMsg('弹匣已空', '#FFD479');
  }

  var MODE_LABEL = { auto: '全自动', semi: '半自动', burst: '点射' };
  function switchMode() {
    var id = gun(); if (!id) return;
    var g = GUNS[id], modes = (g.fireModes && g.fireModes.length ? g.fireModes : (g.auto ? ['auto', 'semi'] : ['semi']));
    if (modes.length <= 1) { taczMsg(g.name + ' 只有' + (MODE_LABEL[modes[0]] || modes[0]), '#AAAAAA'); return; }
    if (st.reloadT > 0 || st.switchT > 0 || st.drawT > 0) return;
    var cur = st.mode[id] || g.defaultMode || modes[0];
    var idx = modes.indexOf(cur); if (idx < 0) idx = 0;
    st.mode[id] = modes[(idx + 1) % modes.length];
    st.burstLeft = 0; st.burstActive = false;
    syncHeld(id); saveHeldState(id);
    var swName = 'switch_' + st.mode[id];
    var md = mdOf(g.model);
    var an = animOf(md, swName);
    if (!an && st.mode[id] === 'semi') an = animOf(md, 'switch_semi');
    st.switchDur = an ? an.len : 0.65; st.switchT = st.switchDur;
    st.switchKey = an ? swName : '';
    snd('', 'select', 0.72, 1);
    taczMsg('开火模式：' + (MODE_LABEL[st.mode[id]] || st.mode[id]), '#9CD2FF');
  }

  // ---------- 触屏 / 鼠标按钮 ----------
  var BTN = [];   // 每帧重建：{id,x,y,r}
  var pressed = null;
  var activePtr = {};   // pointerId -> 按钮 id（多点触控：按住开火时也能点开镜/装填）
  var fireLookPtr = {}; // pointerId -> {x,y}：按在开火键上的手指，同时负责压枪视角（原版触屏 FPS 手感）

  function hit(x, y) {
    for (var i = 0; i < BTN.length; i++) {
      var b = BTN[i];
      if ((x - b.x) * (x - b.x) + (y - b.y) * (y - b.y) <= b.r * b.r) return b;
    }
    return null;
  }

  function toLogical(ev) {
    var c = cvs; if (!c) return null;
    var r = c.getBoundingClientRect();
    // 多点触控：TouchEvent 必须取 changedTouches（本次新落下的手指），用 touches[0] 会一直命中第一个手指（方向键），
    // 导致“边移动边点开火没反应”。PointerEvent 没有 touches，直接用事件坐标。
    var tp = (ev && ev.changedTouches && ev.changedTouches[0]) ? ev.changedTouches[0] : (ev && ev.touches && ev.touches[0] ? ev.touches[0] : ev);
    if (!tp) return null;
    var cx = tp.clientX - r.left;
    var cy = tp.clientY - r.top;
    var uw = ui.width || ui.w || 480, uh = ui.height || ui.h || 270;
    return [cx / r.width * uw, cy / r.height * uh];
  }

  function ptrId(ev) {
    return ev && ev.pointerId != null ? ev.pointerId : (ev && ev.changedTouches && ev.changedTouches[0] ? ev.changedTouches[0].identifier : 'm');
  }
  function onDown(ev) {
    if (!ui || !gun() || ui.screen) return;
    // 已由其他手指按下（同 pointerId 重复 down）时不重复触发
    var p = toLogical(ev); if (!p) return;
    var b = hit(p[0], p[1]);
    if (!b) return;
    ev.preventDefault(); ev.stopPropagation();
    pressed = b.id;
    activePtr[ptrId(ev)] = b.id;
    if (b.id === 'fire') {
      // 按住开火的手指同时可以拖动视角压枪（否则触屏按住开火就没法压枪）
      try {
        var fp = (ev && ev.changedTouches && ev.changedTouches[0]) ? ev.changedTouches[0] : ev;
        if (fp && fp.clientX != null) fireLookPtr[ptrId(ev)] = { x: fp.clientX, y: fp.clientY };
      } catch (eFL) {}
      st.firing = true;
      // 冷却/拉栓/开镜切换瞬间点了一下：不吞点击，短时间窗口内自动补射一次（半自动/点射/全自动都生效）
      if (!fire()) {
        if (!st.reloadT && !st.drawT && !st.switchT && !st.boltPending && !(st.boltT > 0) && (st.sprintT || 0) <= 0) {
          st.fireQueuedUntil = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 280;
        }
      }
    }
    else if (b.id === 'reload') startReload(ensure(gun()) <= 0);
    else if (b.id === 'inspect') inspect();
    else if (b.id === 'mode') switchMode();
    else if (b.id === 'mod') openGunsmith();
    else if (b.id === 'aim') { if (GUNS[gun()] && GUNS[gun()].melee) return; st.aimToggle = !st.aimToggle; if (st.aimToggle) { st.inspectT = 0; st.aiming = true; } }
    else if (b.id === 'interact') interactKeyAction();
    else if (b.id === 'zoom') zoomKeyAction();
  }

  // 按在开火键上的手指拖动 -> 转视角（压枪）。计算与原版 TouchControls.movePlay('look') 完全一致，
  // 并叠加 TinyMC._lookScale（倍镜灵敏度）。
  function onMove(ev) {
    if (!fireLookPtr || !ev) return;
    var pid = ptrId(ev), rec = fireLookPtr[pid];
    if (!rec) return;
    var cx = null, cy = null;
    if (ev.changedTouches && ev.changedTouches[0]) { cx = ev.changedTouches[0].clientX; cy = ev.changedTouches[0].clientY; }
    else if (ev.clientX != null) { cx = ev.clientX; cy = ev.clientY; }
    if (cx == null) return;
    var dx = cx - rec.x, dy = cy - rec.y;
    rec.x = cx; rec.y = cy;
    if (!dx && !dy) return;
    try {
      var g = api.raw.game; if (!g || !g.player || g.paused) return;
      var p = g.player, s = g.settings || {};
      var k = 0.0045 * (typeof s.touchLook === 'number' ? s.touchLook : 1);
      var T = self.TinyMC;
      var lx = (T && typeof T._lookScale === 'function') ? T._lookScale(g, 'x') : 1;
      var ly = (T && typeof T._lookScale === 'function') ? T._lookScale(g, 'y') : 1;
      p.yaw -= dx * k * lx * (s.invertX ? -1 : 1);
      var np = p.pitch - dy * k * ly * (s.invertY ? -1 : 1);
      var lim = Math.PI / 2 - 0.001;
      p.pitch = np > lim ? lim : (np < -lim ? -lim : np);
    } catch (eMV) {}
    try { ev.preventDefault(); } catch (ePD) {}
  }
  function onUp(ev) {
    var pid = ptrId(ev);
    delete fireLookPtr[pid];
    var bid = activePtr[pid];
    delete activePtr[pid];
    if (bid === 'fire') {
      var still = false;
      for (var k in activePtr) if (activePtr[k] === 'fire') still = true;
      if (!still) st.firing = false;
    }
    if (pressed === bid) pressed = null;
  }

  function hideVanillaHand() {
    var G; try { G = api.raw.game; } catch (e) { return; }
    if (!G || G.__taczHand || typeof G.drawHand !== 'function') return;
    var orig = G.drawHand;
    G.drawHand = function (a, env) {
      var h = null; try { h = api.player.held; } catch (e) {}
      if (h && GUNS[h.item || h.key]) return;
      return orig.apply(this, arguments);
    };
    G.__taczHand = true;
  }

  function bind() {
    if (bound || !ui) return;
    var c = ui.canvas || (ui.ctx && ui.ctx.canvas);
    if (!c) return;
    cvs = c;
    hideVanillaHand();
    // 挂在 window 捕获阶段：无论手指/鼠标落在哪个 canvas 或覆盖层上都能收到。
    if (window.PointerEvent) {
      window.addEventListener('pointerdown', onDown, { passive: false, capture: true });
      window.addEventListener('pointermove', onMove, { passive: false, capture: true });
      window.addEventListener('pointerup', onUp, { passive: false, capture: true });
      window.addEventListener('pointercancel', onUp, { passive: false, capture: true });
    } else {
      window.addEventListener('touchstart', onDown, { passive: false, capture: true });
      window.addEventListener('touchend', onUp, { passive: false, capture: true });
      window.addEventListener('touchcancel', onUp, { passive: false, capture: true });
      window.addEventListener('mousedown', onDown, true);
      window.addEventListener('mouseup', onUp, true);
    }
    bound = true;
    // 供原生触控控制（touch.js）查询：落在 TACZ 虚拟按钮上的触点不要同时当视角/跳跃/疾跑触摸处理，
    // 否则多指操作会互相抢事件（移动中点开火偶尔失效/视角乱飘）。
    try {
      window.__TACZ_HIT = function (x, y) {
        if (!ui || ui.screen || !gun()) return false;
        return !!hit(x, y);
      };
    } catch (eHk) {}
  }

  // ---------- 改枪界面（原版 TACZ GunRefitScreen 布局：右上槽位、配件列表/翻页/卸载、属性面板、3D 预览） ----------
  var REFIT_IMG = {};
  function refitImg(path) {
    var o = REFIT_IMG[path];
    if (o) return o.ok ? o.im : null;
    o = REFIT_IMG[path] = { ok: false, im: new Image() };
    o.im.onload = function () { o.ok = true; };
    o.im.onerror = function () { o.ok = false; };
    try { o.im.src = api.assetUrl(path); } catch (e) {}
    return null;
  }
  function rectHit(x, y, w, h, mx, my) { return mx >= x && mx <= x + w && my >= y && my <= y + h; }
  function statFmt(v, isInt) {
    if (isInt || Math.abs(v) >= 100) return String(Math.round(v));
    return String(Math.round(v * 100) / 100);
  }
  function attTipLines(a, installed) {
    var out = [{ text: (installed ? '✓ ' : '') + a.name, color: installed ? '#7CFF6B' : '#FFD24A' }, { text: ATT_LABEL[a.type] || a.type, color: '#9FDCFF' }];
    var m = a.mods || {};
    function line(label, key, lower, fmt) {
      if (m[key] == null) return;
      var v = m[key], txt = '';
      if (typeof v === 'object') {
        if (v.multiplier != null) txt = (v.multiplier >= 1 ? '+' : '') + Math.round((v.multiplier - 1) * 100) + '%';
        else if (v.addend != null) txt = (v.addend >= 0 ? '+' : '') + v.addend;
        else if (v.function) txt = '特殊效果';
      } else if (typeof v === 'number') txt = (v >= 0 ? '+' : '') + v;
      if (txt) out.push({ text: label + ' ' + txt, color: '#E8E8E8' });
    }
    line('伤害', 'damage', false); line('射速', 'rpm', false); line('腰射扩散', 'inaccuracy', true); line('瞄准精度', 'aim_inaccuracy', true);
    line('优势射程', 'effective_range', false); line('后坐力', 'recoil', true); line('开镜时间', 'ads', true); line('重量', 'weight', true);
    line('穿甲', 'armor_ignore', false); line('爆头', 'head_shot', false); line('弹速', 'ammo_speed', false); line('穿透', 'pierce', false);
    if (m.extended_mag_level) out.push({ text: '扩容等级 ' + m.extended_mag_level + '（弹匣 ' + (m.extended_mag_level === 1 ? '+' : '') + '' + (m.extended_mag_level === 1 ? '4' : m.extended_mag_level === 2 ? '7' : '10') + ' 发）', color: '#9CFF9C' });
    if (m.silence && m.silence.use_silence_sound) out.push({ text: '消音：使用消音开火音效', color: '#9CFF9C' });
    out.push({ text: installed ? '已安装 · 点击可卸载（右上 ×）' : '点击安装到该槽位', color: '#AAAAAA' });
    return out;
  }
  function makeRefitScreen() {
    var Base = (typeof MenuScreen !== 'undefined' && MenuScreen) ? MenuScreen : (typeof Screen !== 'undefined' && Screen ? Screen : null);
    if (!Base) return null;
    return class TaczRefitScreen extends Base {
      constructor(game, gunId) {
        super(game, null);
        this.blurBg = false; this.bgDim = 0;
        this.pauses = game.state === 'play';
        this.gunId = gunId; this.sel = -1; this.page = 0; this.showStats = false;
        this.hoverTip = null;
        this.t0 = (self.performance && performance.now) ? performance.now() : 0;
        this.pvW = 180; this.pvH = 112;
        this.pv = document.createElement('canvas');
        this.preload();
      }
      layout() {}
      preload() {
        var uiPaths = ['ui/refit_slot.png', 'ui/refit_slot_icons.png', 'ui/refit_turn_page.png', 'ui/refit_unload.png'];
        for (var i = 0; i < uiPaths.length; i++) refitImg(uiPaths[i]);
        for (var t = 0; t < ATT_ORDER.length; t++) {
          var list = attItems(this.gunId, ATT_ORDER[t]);
          for (var k = 0; k < list.length; k++) refitImg(list[k].icon);
        }
      }
      gunDef() { return GUNS[this.gunId]; }
      slotX(i) { return this.game.ui.w - 30 - i * 18; }
      slotAllowed(type) { return attItems(this.gunId, type).length > 0; }
      curList() { return this.sel >= 0 ? attItems(this.gunId, ATT_ORDER[this.sel]) : []; }
      curAtt() { ensure(this.gunId); return effectiveAtts(this.gunId); }
      selAdapters() {
        if (this.sel < 0) return [];
        var type = ATT_ORDER[this.sel];
        return slotAdaptersForGun(this.gunId).filter(function (a) { return ADAPTERS[a].slot === type; });
      }
      selAdapterId() {
        if (this.sel < 0) return '';
        var type = ATT_ORDER[this.sel], sel = (st.slotAdapters[this.gunId] || {})[type] || '';
        return ADAPTERS[sel] && ADAPTERS[sel].slot === type ? sel : '';
      }
      cycleAdapter() {
        if (this.sel < 0) return false;
        var type = ATT_ORDER[this.sel], list = this.selAdapters();
        if (!list.length) return false;
        var opts = [''].concat(list), cur = this.selAdapterId(), idx = opts.indexOf(cur);
        var lastMsg = '';
        for (var k = 1; k <= opts.length; k++) {
          var next = opts[(idx + k) % opts.length], res = setGunSlotAdapter(this.gunId, type, next);
          if (res.ok) {
            rawPlay('fire_select.ogg', 0.65, 1.04, 'slot_adapter_set', { gun: gunKey(this.gunId), slot: type, adapter: next || null });
            taczMsg('导轨适配器：' + (next && ADAPTERS[next] ? ADAPTERS[next].name : '无'), '#9CFF9C');
            return true;
          }
          lastMsg = res.msg || lastMsg;
        }
        if (lastMsg) taczMsg(lastMsg, '#FF6B6B');
        return false;
      }
      roomForItem(giveKey) {
        try {
          var rawSlots = api.raw.game && api.raw.game.player && api.raw.game.player.inv && api.raw.game.player.inv.slots;
          if (!rawSlots) return true;
          var rwId = -1;
          try { rwId = api.itemId ? api.itemId(giveKey) : -1; } catch (eR0) {}
          for (var si = 0; si < rawSlots.length; si++) {
            var sl = rawSlots[si];
            if (!sl) return true;
            if (sl.id === rwId && sl.count < 64) return true;
          }
          return false;
        } catch (eR1) { return true; }
      }
      install(aid) {
        var a = ATT[aid]; if (!a) return false;
        var type = a.type;
        if (!attAllowed(this.gunId, type, aid)) { taczMsg('该配件不适用于此枪', '#FF6B6B'); return false; }
        ensure(this.gunId);
        if (type === 'scope') {
          var selRaw = (st.slotAdapters[this.gunId] || {}).scope || '';
          if (selRaw && ADAPTERS[selRaw] && slotAdaptersForGun(this.gunId).indexOf(selRaw) >= 0) {
            var allowA = ADAPTERS[selRaw].allowed || [];
            if (allowA.length && allowA.indexOf(aid) < 0) { taczMsg('当前导轨适配器不支持该瞄具，请先切换适配器', '#FF6B6B'); return false; }
          }
        }
        var prev = effectiveAtts(this.gunId)[type] || null;
        if (prev === aid) return true;
        var prevVirtual = prev ? isVirtualOemForGun(this.gunId, prev, type) : false;
        var newVirtual = isVirtualOemForGun(this.gunId, aid, type);
        if (!isCreative()) {
          if (newVirtual) {
            if (prev && !prevVirtual && !this.roomForItem('tacz_attachment_' + prev)) { taczMsg('背包已满，无法更换配件', '#FF6B6B'); return false; }
            if (prev && !prevVirtual) { try { api.player.give('tacz_attachment_' + prev, 1); } catch (ePI2) {} }
          } else {
            var needKey = 'tacz_attachment_' + aid;
            var hasN = 0; try { hasN = api.player.count(needKey) | 0; } catch (ePI0) { hasN = 0; }
            if (hasN <= 0) { taczMsg('背包中没有该配件：' + a.name, '#FF6B6B'); return false; }
            var took = true; try { took = api.player.take(needKey, 1) !== false; } catch (ePI1) { took = false; }
            if (!took) { taczMsg('背包中没有该配件：' + a.name, '#FF6B6B'); return false; }
            if (prev && !prevVirtual) { try { api.player.give('tacz_attachment_' + prev, 1); } catch (ePI2) {} }
          }
        }
        st.att[this.gunId][type] = aid;
        if (st.attOff[this.gunId]) delete st.attOff[this.gunId][type];
        var ms = magSize(this.gunId, st.att[this.gunId]);
        if (st.ammo[this.gunId] > ms) st.ammo[this.gunId] = ms;
        STAT_CACHE[this.gunId] = null;
        syncHeld(this.gunId); saveHeldState(this.gunId);
        rawPlay('fire_select.ogg', 0.72, 1, 'attachment_install', { gun: gunKey(this.gunId), slot: type, aid: aid, prev: prev || null, virtual: newVirtual });
        taczMsg((prev && !prevVirtual ? '更换' : '安装') + '配件：' + a.name + '（' + ATT_LABEL[type] + '）', '#9CFF9C');
        return true;
      }
      unload() {
        if (this.sel < 0) return false;
        ensure(this.gunId);
        var type = ATT_ORDER[this.sel], cur = effectiveAtts(this.gunId)[type];
        if (!cur) return false;
        var virt = isVirtualOemForGun(this.gunId, cur, type);
        if (!virt && !isCreative()) {
          var giveKey = 'tacz_attachment_' + cur;
          if (!this.roomForItem(giveKey)) { taczMsg('背包已满，无法卸下配件', '#FF6B6B'); return false; }
          try { api.player.give(giveKey, 1); } catch (eIU3) {}
        }
        st.att[this.gunId][type] = null;
        if (gunDefaults(this.gunId)[type]) {
          if (!st.attOff[this.gunId]) st.attOff[this.gunId] = {};
          st.attOff[this.gunId][type] = true;
        } else if (st.attOff[this.gunId]) delete st.attOff[this.gunId][type];
        var ms = magSize(this.gunId, st.att[this.gunId]);
        if (st.ammo[this.gunId] > ms) st.ammo[this.gunId] = ms;
        STAT_CACHE[this.gunId] = null;
        syncHeld(this.gunId); saveHeldState(this.gunId);
        rawPlay('fire_select.ogg', 0.7, 0.92, 'attachment_unload', { gun: gunKey(this.gunId), slot: type, aid: cur, virtual: virt });
        taczMsg('已卸载：' + (ATT[cur] ? ATT[cur].name : cur), '#FFD479');
        return true;
      }
      mouseMove() {}
      mouseUp() {}
      key(ui, ev) {
        if (!ev) return false;
        if (ev.key === 'Escape') { ui.close(); return true; }
        if (this.sel >= 0 && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
          var list = this.curList(), maxP = Math.max(0, Math.ceil(list.length / 8) - 1);
          if (ev.key === 'ArrowDown' && this.page < maxP) this.page++;
          if (ev.key === 'ArrowUp' && this.page > 0) this.page--;
          return true;
        }
        return false;
      }
      mouseDown(ui, mx, my, button) {
        if (button !== 0) return;
        var W = ui.w, H = ui.h;
        if (rectHit(8, H - 22, 46, 16, mx, my)) { ui.close(); return; }
        if (rectHit(11, 11, 288, 16, mx, my)) {
          this.showStats = !this.showStats;
          rawPlay('fire_select.ogg', 0.6, 1.05, 'refit_stats_toggle', { show: this.showStats });
          return;
        }
        var pvXm = Math.round(W / 2 - this.pvW / 2), pvYm = Math.round(H * 0.5 - this.pvH / 2 + 20);
        if (this.sel >= 0 && this.selAdapters().length && rectHit(pvXm + 6, pvYm + this.pvH - 22, Math.min(this.pvW - 12, 178), 16, mx, my)) {
          this.cycleAdapter(); return;
        }
        // 卸载按钮压在当前选中槽位右下角：必须先于槽位点击判定
        if (this.sel >= 0) {
          var selTypeU = ATT_ORDER[this.sel], curU = this.curAtt()[selTypeU];
          var uxU = this.slotX(this.sel) + 5, uyU = 20;
          if (curU && rectHit(uxU, uyU, 8, 8, mx, my)) { this.unload(); return; }
        }
        for (var i = 0; i < ATT_ORDER.length; i++) {
          var x = this.slotX(i), y = 10;
          if (rectHit(x, y, 18, 18, mx, my)) {
            var type0 = ATT_ORDER[i];
            if (!this.slotAllowed(type0)) { taczMsg('此枪没有「' + ATT_LABEL[type0] + '」槽位', '#AAAAAA'); return; }
            this.sel = (this.sel === i) ? -1 : i; this.page = 0;
            rawPlay('fire_select.ogg', 0.55, 1.08, 'refit_select_slot', { slot: type0 });
            return;
          }
        }
        if (this.sel >= 0) {
          var selType = ATT_ORDER[this.sel];
          var list = this.curList(), maxP = Math.max(0, Math.ceil(list.length / 8) - 1);
          if (list.length > 8 && rectHit(W - 30, 40, 18, 8, mx, my)) {
            if (this.page > 0) { this.page--; rawPlay('fire_select.ogg', 0.5, 1.1, 'refit_page', { page: this.page + 1 }); }
            return;
          }
          if (list.length > 8 && rectHit(W - 30, 196, 18, 8, mx, my)) {
            if (this.page < maxP) { this.page++; rawPlay('fire_select.ogg', 0.5, 1.1, 'refit_page', { page: this.page + 1 }); }
            return;
          }
          for (var k = 0; k < 8; k++) {
            var idx = this.page * 8 + k;
            if (idx >= list.length) break;
            if (rectHit(W - 30, 50 + k * 18, 18, 18, mx, my)) { this.install(list[idx].id); return; }
          }
        }
      }
      buildPreview(md, tt) {
        md.poseMask.fill(0);
        sampleAnim(md, 'static_idle', 0);
        computeMats(md, null);
        var vis = gunRenderVis(this.gunId);
        var verts = md.verts, mats = md.mats, np = md.np, bIdx = md.bIdx;
        var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, minz = 1e9, maxz = -1e9;
        function addBBoxPoint(wx, wy, wz) {
          if (wx < minx) minx = wx; if (wx > maxx) maxx = wx;
          if (wy < miny) miny = wy; if (wy > maxy) maxy = wy;
          if (wz < minz) minz = wz; if (wz > maxz) maxz = wz;
        }
        for (var p = 0; p < np; p++) {
          if (md.boneGroup) {
            var bg = md.boneGroup[bIdx[p]];
            if (bg === -1 && vis.ext > 0) continue;
            if (bg === -2 && vis.hideMuzzle) continue;
            if (bg === -3 && vis.scopeId) continue;
            if (bg === -4 && !vis.scopeId) continue;
            if (bg === -5 && vis.scopeId) continue;
            if (bg === -6 && !(vis.scopeId && vis.showMount)) continue;
            if (bg === -7 && vis.hideStock) continue;
            if (bg > 0 && bg !== vis.ext) continue;
          }
          var bm = bIdx[p] * 12;
          var a0 = mats[bm], a1 = mats[bm + 1], a2 = mats[bm + 2], a3 = mats[bm + 3];
          var b0 = mats[bm + 4], b1 = mats[bm + 5], b2 = mats[bm + 6], b3 = mats[bm + 7];
          var c0 = mats[bm + 8], c1 = mats[bm + 9], c2 = mats[bm + 10], c3 = mats[bm + 11];
          var vo = p * 12;
          for (var k = 0; k < 4; k++) {
            var vx = verts[vo + k * 3], vy = verts[vo + k * 3 + 1], vz = verts[vo + k * 3 + 2];
            addBBoxPoint(a0 * vx + a1 * vy + a2 * vz + a3, b0 * vx + b1 * vy + b2 * vz + b3, c0 * vx + c1 * vy + c2 * vz + c3);
          }
        }
        if (md.exN) {
          var ev = md.exVerts, eb = md.exBIdx, et = md.exTag, eA = md.exAdapters;
          for (var ep = 0; ep < md.exN; ep++) {
            var tg = et[ep];
            if (tg >= 1 && tg <= 3) { if (vis.ext !== tg) continue; }
            else if (tg >= 10) { var eai = tg - 10; if (!eA || !vis.adapterNodes || vis.adapterNodes.indexOf(eA[eai]) < 0) continue; }
            var ebm = eb[ep] * 12;
            var ea0 = mats[ebm], ea1 = mats[ebm + 1], ea2 = mats[ebm + 2], ea3 = mats[ebm + 3];
            var eb0 = mats[ebm + 4], eb1 = mats[ebm + 5], eb2 = mats[ebm + 6], eb3 = mats[ebm + 7];
            var ec0 = mats[ebm + 8], ec1 = mats[ebm + 9], ec2 = mats[ebm + 10], ec3 = mats[ebm + 11];
            var evo = ep * 12;
            for (var ek = 0; ek < 4; ek++) {
              var evx = ev[evo + ek * 3], evy = ev[evo + ek * 3 + 1], evz = ev[evo + ek * 3 + 2];
              addBBoxPoint(ea0 * evx + ea1 * evy + ea2 * evz + ea3, eb0 * evx + eb1 * evy + eb2 * evz + eb3, ec0 * evx + ec1 * evy + ec2 * evz + ec3);
            }
          }
        }
        if (md.boneMap) {
          for (var ati2 = 0; ati2 < ATT_ORDER.length; ati2++) {
            var atype2 = ATT_ORDER[ati2], aaid2 = vis.att[atype2];
            if (!aaid2) continue;
            var fl2 = attMdOf(aaid2); if (!fl2 || !fl2.n || !fl2.verts) continue;
            var sbn2 = SLOT_BONE[atype2]; if (!sbn2) continue;
            var sbi2 = md.boneMap[sbn2]; if (sbi2 == null) continue;
            var sbm2 = sbi2 * 12;
            var fa0 = mats[sbm2], fa1 = mats[sbm2 + 1], fa2 = mats[sbm2 + 2], fa3 = mats[sbm2 + 3];
            var fb0 = mats[sbm2 + 4], fb1 = mats[sbm2 + 5], fb2 = mats[sbm2 + 6], fb3 = mats[sbm2 + 7];
            var fc0 = mats[sbm2 + 8], fc1 = mats[sbm2 + 9], fc2 = mats[sbm2 + 10], fc3 = mats[sbm2 + 11];
            var mo2 = slotAdapterOffset(this.gunId, atype2, aaid2);
            var mox2 = mo2 ? mo2[0] : 0, moy2 = mo2 ? mo2[1] : 0, moz2 = mo2 ? mo2[2] : 0;
            for (var fp2 = 0; fp2 < fl2.n; fp2++) {
              for (var fk2 = 0; fk2 < 4; fk2++) {
                var fi = fp2 * 12 + fk2 * 3;
                var fvx = fl2.verts[fi] + mox2, fvy = fl2.verts[fi + 1] + moy2, fvz = fl2.verts[fi + 2] + moz2;
                addBBoxPoint(fa0 * fvx + fa1 * fvy + fa2 * fvz + fa3, fb0 * fvx + fb1 * fvy + fb2 * fvz + fb3, fc0 * fvx + fc1 * fvy + fc2 * fvz + fc3);
              }
            }
          }
        }
        var cx0 = (minx + maxx) / 2, cy0 = (miny + maxy) / 2, cz0 = (minz + maxz) / 2;
        var ex = maxx - minx, ey = maxy - miny, ez = maxz - minz;
        var r = 0.5 * Math.sqrt(ex * ex + ey * ey + ez * ez);
        var yaw = Math.PI / 2 + Math.sin(tt * 0.55) * 0.30, pitch = -0.14;
        var cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
        var r00 = cy, r01 = sy * sp, r02 = sy * cp;
        var r10 = 0, r11 = cp, r12 = -sp;
        var r20 = -sy, r21 = cy * sp, r22 = cy * cp;
        var f = 0.5 * this.pvH / Math.tan(30 * D2R);
        var D = 4.6, targetR = Math.min(this.pvW, this.pvH) * 0.56;
        var sc = targetR * D / (r * f);
        // 与第一人称根矩阵一致：局部模型 Y 向下，预览前先做 Rx(180) = diag(1,-1,-1) 翻正
        var m00 = sc * r00, m01 = -sc * r01, m02 = -sc * r02;
        var m10 = sc * r10, m11 = -sc * r11, m12 = -sc * r12;
        var m20 = sc * r20, m21 = -sc * r21, m22 = -sc * r22;
        var tx = -(m00 * cx0 + m01 * cy0 + m02 * cz0);
        var ty = -(m10 * cx0 + m11 * cy0 + m12 * cz0);
        var tz = -(m20 * cx0 + m21 * cy0 + m22 * cz0) + D;
        return { m: [m00, m01, m02, tx, m10, m11, m12, ty, m20, m21, m22, tz], fov: 60 };
      }
      statRows() {
        var id = this.gunId, stt = statsOf(id), b = BASE_STATS[id], g = GUNS[id];
        return [
          ['开火模式', (st.mode[id] === 'auto' ? '全自动' : st.mode[id] === 'burst' ? '点射' : '半自动') + (g.auto ? '' : ' (仅半自动)'), null, '', false, true],
          ['弹匣容量', stt.mag, b.mag, 'int', false, true],
          ['伤害', stt.dmg, b.dmg, 'num', false, true],
          ['射速 RPM', stt.rpm, b.rpm, 'int', false, true],
          ['优势射程', stt.range, b.range, 'num', false, true],
          ['瞄准精度', stt.aimInacc, b.aimInacc, 'num', true, true],
          ['腰射扩散', stt.hip, b.hip, 'num', true, true],
          ['移动扩散', stt.moveInacc, b.moveInacc, 'num', true, true],
          ['潜行扩散', stt.sneak, b.sneak, 'num', true, true],
          ['趴下扩散', stt.lieInacc, b.lieInacc, 'num', true, true],
          ['垂直后坐力', stt.pitch, b.pitch, 'num', true, true],
          ['水平后坐力', stt.yaw, b.yaw, 'num', true, true],
          ['开镜时间', stt.ads, b.ads, 'num', true, true],
          ['跑射延迟', stt.sprint, b.sprint, 'num', true, true],
          ['穿甲倍率', stt.armorIgnore, b.armorIgnore, 'num', false, true],
          ['爆头倍率', stt.headShot, b.headShot, 'num', false, true],
          ['弹速', stt.ammoSpeed, b.ammoSpeed, 'int', false, true],
          ['重量', stt.weight, b.weight, 'num', true, true]
        ];
      }
      draw(ui) {
        var s = this, c = ui.ctx, W = ui.w, H = ui.h, g = GUNS[this.gunId];
        if (!g) return;
        ensure(this.gunId);
        c.save();
        c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
        c.fillStyle = 'rgba(8,12,18,0.46)'; c.fillRect(0, 0, W, H);
        var frame = refitImg('ui/refit_slot.png'), icons = refitImg('ui/refit_slot_icons.png');
        var cur = this.curAtt(), mx = ui.mouse.x, my = ui.mouse.y, tip = null;
        // 3D 枪模预览（无手臂）
        var pvX = Math.round(W / 2 - this.pvW / 2), pvY = Math.round(H * 0.5 - this.pvH / 2 + 20);
        c.fillStyle = 'rgba(10,16,24,0.62)'; c.fillRect(pvX - 6, pvY - 6, this.pvW + 12, this.pvH + 12);
        c.strokeStyle = 'rgba(130,170,210,0.55)'; c.strokeRect(pvX - 5.5, pvY - 5.5, this.pvW + 11, this.pvH + 11);
        var nowP = (self.performance && performance.now) ? performance.now() : 0, tt = (nowP - this.t0) / 1000;
        var md = mdOf(g.model);
        if (md && md.luts) {
          var dpr = Math.min(2, Math.max(1, (ui.canvas && ui.w) ? ui.canvas.width / ui.w : 1));
          var ss = dpr * 2;
          var cw = Math.round(this.pvW * ss), ch = Math.round(this.pvH * ss);
          if (this.pv.width !== cw || this.pv.height !== ch) { this.pv.width = cw; this.pv.height = ch; }
          var pc = this.pv.getContext('2d');
          pc.setTransform(1, 0, 0, 1, 0, 0); pc.globalAlpha = 1; pc.globalCompositeOperation = 'source-over'; pc.clearRect(0, 0, cw, ch); pc.setTransform(ss, 0, 0, ss, 0, 0);
          var _bp=this.buildPreview(md, tt);
          renderGun(pc, this.pvW, this.pvH, md, _bp, true, ss, true, this.gunId);
          c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
          var _sm = c.imageSmoothingEnabled, _sq = c.imageSmoothingQuality;
          c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
          c.drawImage(this.pv, 0, 0, cw, ch, pvX, pvY, this.pvW, this.pvH);
          c.imageSmoothingEnabled = _sm; c.imageSmoothingQuality = _sq;
        } else Font.center(c, '模型加载中…', pvX + this.pvW / 2, pvY + this.pvH / 2 - 4, '#9FDCFF');
        // 槽位转接器（原版 GunRefitScreen 选中槽位时出现；当前支持 scope 导轨增高座）
        var adList = this.selAdapters();
        if (adList.length) {
          var ax = pvX + 6, ay = pvY + this.pvH - 22, aw = Math.min(this.pvW - 12, 178), ah = 16;
          var adSel = this.selAdapterId();
          c.fillStyle = rectHit(ax, ay, aw, ah, mx, my) ? 'rgba(46,72,98,0.92)' : 'rgba(28,42,58,0.88)';
          c.fillRect(ax, ay, aw, ah);
          c.strokeStyle = rectHit(ax, ay, aw, ah, mx, my) ? '#FFD24A' : 'rgba(140,180,220,0.7)';
          c.lineWidth = 1; c.strokeRect(ax + 0.5, ay + 0.5, aw - 1, ah - 1);
          Font.draw(c, '适配器：' + (adSel && ADAPTERS[adSel] ? ADAPTERS[adSel].name : '无') + '　点击切换', ax + 4, ay + 4, '#E8F2FF');
          if (rectHit(ax, ay, aw, ah, mx, my)) tip = [{ text: '导轨适配器', color: '#FFD24A' }, { text: '按原版槽位适配器切换：无 / 低 / 中 / 高等', color: '#E8E8E8' }];
        }
        // 顶部属性面板开关
        var bx = 11, by = 11, bw = 288, bh = 16;
        var rows = this.showStats ? this.statRows() : null;
        if (this.showStats) {
          var panelH = bh + 4 + rows.length * 10 + 4;
          c.fillStyle = 'rgba(34,34,34,0.72)'; c.fillRect(bx, by, bw, panelH);
        }
        c.fillStyle = 'rgba(40,48,58,0.88)'; c.fillRect(bx, by, bw, bh);
        c.strokeStyle = rectHit(bx, by, bw, bh, mx, my) ? '#FFD24A' : 'rgba(160,180,200,0.7)';
        c.lineWidth = 1; c.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
        Font.center(c, this.showStats ? '隐藏属性图表 ▲' : '显示属性图表 ▼', bx + bw / 2, by + 4, '#E8F2FF');
        if (rectHit(bx, by, bw, bh, mx, my)) tip = [{ text: '原始属性图表', color: '#FFD24A' }, { text: '白条为基础值；绿色=提升，红色=降低', color: '#E8E8E8' }];
        if (this.showStats) {
          for (var ri = 0; ri < rows.length; ri++) {
            var row = rows[ri], y0 = by + bh + 4 + ri * 10;
            Font.draw(c, row[0], bx + 4, y0, '#D8E0EA');
            if (row[2] == null) { Font.draw(c, row[1], bx + 112, y0, '#FFFFFF'); continue; }
            var val = row[1], base = row[2], isInt = row[3] === 'int', lower = row[4];
            var barX = bx + 104, barMax = 118;
            var scale = Math.max(base, val, 1e-6) * 1.16;
            var wBase = Math.min(1, base / scale) * barMax, wVal = Math.min(1, val / scale) * barMax;
            var improved = lower ? val < base - 1e-9 : val > base + 1e-9;
            var worsened = lower ? val > base + 1e-9 : val < base - 1e-9;
            c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(barX, y0 - 1, barMax, 7);
            if (improved) {
              c.fillStyle = '#E6E6E6'; c.fillRect(barX, y0 - 1, wBase, 7);
              c.fillStyle = '#57E061'; c.fillRect(barX + wBase, y0 - 1, Math.max(0, wVal - wBase), 7);
            } else if (worsened) {
              c.fillStyle = '#E6E6E6'; c.fillRect(barX, y0 - 1, wBase, 7);
              c.fillStyle = '#E85858'; c.fillRect(barX + wVal, y0 - 1, Math.max(0, wBase - wVal), 7);
            } else {
              c.fillStyle = '#E6E6E6'; c.fillRect(barX, y0 - 1, wBase, 7);
            }
            Font.draw(c, statFmt(val, isInt), bx + 228, y0, improved ? '#7CFF6B' : worsened ? '#FF7878' : '#FFFFFF');
            if (improved || worsened) {
              var dv = val - base;
              Font.draw(c, (dv >= 0 ? '+' : '') + statFmt(dv, false), bx + 258, y0, improved ? '#7CFF6B' : '#FF7878');
            }
          }
        }
        var _cs='当前：' + (cur.scope || cur.muzzle || cur.stock || cur.grip || cur.laser || cur.extended_mag ? '已装配配件' : '原厂配置') + '  伤害 ' + statFmt(statsOf(this.gunId).dmg, false) + '  弹匣 ' + statsOf(this.gunId).mag + ' 发';
        Font.center(c, _cs, W / 2, pvY + this.pvH + 10, '#9FDCFF');
        // 右上槽位
        for (var i = 0; i < ATT_ORDER.length; i++) {
          var type = ATT_ORDER[i], x = this.slotX(i), y = 10;
          var allowed = this.slotAllowed(type), curAid = cur[type], sel = this.sel === i;
          var sHov = rectHit(x, y, 18, 18, mx, my);
          if (frame) c.drawImage(frame, x, y, 18, 18);
          else { c.fillStyle = sel ? 'rgba(90,120,150,0.95)' : 'rgba(40,48,58,0.9)'; c.fillRect(x, y, 18, 18); c.strokeStyle = sel ? '#FFD24A' : '#788898'; c.strokeRect(x + 0.5, y + 0.5, 17, 17); }
          if (sel || sHov) { c.strokeStyle = sel ? '#FFD24A' : '#FFFFFF'; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, 17, 17); }
          if (icons) {
            // 原版 gui 贴图是 224x32 的 1x 图集；旧版 Python 转换可能放大为 4x。按实际宽度自适应，避免取错精灵格。
            var ox = allowed ? (ATT_ICON_OFF[type] || 0) : 192, UIS = Math.max(1, Math.round((icons.naturalWidth || icons.width || 224) / 224));
            c.drawImage(icons, ox * UIS, 0, 32 * UIS, 32 * UIS, x + 2, y + 2, 14, 14);
          }
          if (curAid && ATT[curAid]) {
            if (sel || sHov) {
              var ai0 = refitImg(ATT[curAid].icon);
              if (ai0) c.drawImage(ai0, x + 1, y + 1, 16, 16);
              else { c.fillStyle = ATT[curAid].color || '#9CD2FF'; c.fillRect(x + 5, y + 5, 8, 8); }
            } else { c.fillStyle = '#7CFF6B'; c.fillRect(x + 14, y + 1, 3, 3); }
          } else if (!allowed) {
            c.strokeStyle = 'rgba(255,80,80,0.6)'; c.beginPath(); c.moveTo(x + 3, y + 15); c.lineTo(x + 15, y + 3); c.stroke();
          }
          if (sHov) {
            tip = [{ text: ATT_LABEL[type] + (allowed ? '' : '（此枪不适用）'), color: '#FFD24A' }];
            if (curAid && ATT[curAid]) tip.push({ text: '当前：' + ATT[curAid].name + ' · 点 × 可卸载', color: '#9CFF9C' });
            else if (allowed) tip.push({ text: '点击查看 ' + attItems(this.gunId, type).length + ' 个可用配件', color: '#E8E8E8' });
          }
        }
        // 配件列表
        if (this.sel >= 0 && this.slotAllowed(ATT_ORDER[this.sel])) {
          var selType = ATT_ORDER[this.sel], list = this.curList(), maxP = Math.max(0, Math.ceil(list.length / 8) - 1);
          if (this.page > maxP) this.page = maxP;
          Font.draw(c, ATT_LABEL[selType] + ' (' + list.length + ')', W - 30 - 104, 46, '#FFD24A');
          Font.draw(c, list.length ? ('第 ' + (this.page + 1) + '/' + (maxP + 1) + ' 页') : '无可用配件', W - 30 - 104, 58, '#9FDCFF');
          if (list.length > 8) {
            var tp = refitImg('ui/refit_turn_page.png');
            var upHov = rectHit(W - 30, 40, 18, 8, mx, my), dnHov = rectHit(W - 30, 196, 18, 8, mx, my);
            c.globalAlpha = this.page > 0 ? 1 : 0.35;
            var tpK = tp ? Math.max(1, Math.round((tp.naturalWidth || tp.width || 180) / 180)) : 1;
            if (tp) c.drawImage(tp, 0, 0, 180 * tpK, 80 * tpK, W - 30, 40, 18, 8);
            else { c.fillStyle = '#555'; c.beginPath(); c.moveTo(W - 12, 47); c.lineTo(W - 30, 47); c.lineTo(W - 21, 40); c.closePath(); c.fill(); }
            if (upHov && this.page > 0) { c.strokeStyle = '#FFD24A'; c.strokeRect(W - 29.5, 40.5, 17, 7); }
            c.globalAlpha = this.page < maxP ? 1 : 0.35;
            if (tp) c.drawImage(tp, 0, 80 * tpK, 180 * tpK, 80 * tpK, W - 30, 196, 18, 8);
            else { c.fillStyle = '#555'; c.beginPath(); c.moveTo(W - 30, 197); c.lineTo(W - 12, 197); c.lineTo(W - 21, 204); c.closePath(); c.fill(); }
            if (dnHov && this.page < maxP) { c.strokeStyle = '#FFD24A'; c.strokeRect(W - 29.5, 196.5, 17, 7); }
            c.globalAlpha = 1;
            if (upHov) tip = [{ text: '上一页', color: '#FFD24A' }, { text: (this.page > 0 ? '点击翻页' : '已经是第一页'), color: '#E8E8E8' }];
            if (dnHov) tip = [{ text: '下一页', color: '#FFD24A' }, { text: (this.page < maxP ? '点击翻页' : '已经是最后一页'), color: '#E8E8E8' }];
          }
          var shown = Math.max(0, Math.min(8, list.length - this.page * 8));
          for (var k = 0; k < shown; k++) {
            var idx = this.page * 8 + k, a = list[idx];
            var rx = W - 30, ry = 50 + k * 18, rHov = rectHit(rx, ry, 18, 18, mx, my);
            var inst = cur[selType] === a.id;
            if (frame) c.drawImage(frame, rx, ry, 18, 18);
            else { c.fillStyle = inst ? 'rgba(50,96,60,0.95)' : 'rgba(36,44,54,0.92)'; c.fillRect(rx, ry, 18, 18); c.strokeStyle = inst ? '#7CFF6B' : '#6E7E8E'; c.strokeRect(rx + 0.5, ry + 0.5, 17, 17); }
            if (inst) { c.strokeStyle = '#7CFF6B'; c.lineWidth = 1; c.strokeRect(rx + 0.5, ry + 0.5, 17, 17); }
            if (rHov) { c.strokeStyle = '#FFD24A'; c.lineWidth = 1; c.strokeRect(rx + 0.5, ry + 0.5, 17, 17); }
            var ai = refitImg(a.icon);
            if (ai) c.drawImage(ai, rx + 1, ry + 1, 16, 16);
            else { c.fillStyle = a.color || '#9CD2FF'; c.fillRect(rx + 4, ry + 4, 10, 10); Font.center(c, (a.name || '?').charAt(0), rx + 9, ry + 5, '#FFFFFF'); }
            if (rHov) tip = attTipLines(a, inst);
          }
          var curAid2 = cur[selType];
          if (curAid2) {
            var ux = this.slotX(this.sel) + 5, uy = 20, uHov = rectHit(ux, uy, 8, 8, mx, my);
            var un = refitImg('ui/refit_unload.png');
            var unK = un ? Math.max(1, Math.round((un.naturalWidth || un.width || 80) / 80)) : 1;
            if (un) c.drawImage(un, uHov ? 0 : 80 * unK, 0, 80 * unK, 80 * unK, ux, uy, 8, 8);
            else { c.fillStyle = uHov ? '#FF7766' : '#CC4433'; c.fillRect(ux, uy, 8, 8); Font.center(c, 'x', ux, uy - 1, '#FFFFFF'); }
            if (uHov) tip = [{ text: '卸载 ' + (ATT[curAid2] ? ATT[curAid2].name : curAid2), color: '#FFD24A' }, { text: '点击卸下该槽位配件', color: '#E8E8E8' }];
          }
        }
        // 返回按钮
        c.fillStyle = rectHit(8, H - 22, 46, 16, mx, my) ? 'rgba(90,110,130,0.95)' : 'rgba(30,38,48,0.9)';
        c.fillRect(8, H - 22, 46, 16);
        c.strokeStyle = 'rgba(160,180,200,0.7)'; c.strokeRect(8.5, H - 21.5, 45, 15);
        Font.center(c, '返回', 31, H - 18, '#FFFFFF');
        // 提示
        if (tip && tip.length) {
          var tt2 = [];
          for (var ti = 0; ti < tip.length; ti++) tt2.push({ text: tip[ti].text, color: tip[ti].color });
          ui.tooltip(tt2, mx, my);
        }
        c.restore();
      }
    };
  }
  var RefitScreenClass = null;
  function openGunsmith() {
    var id = gun();
    if (!id) { taczMsg('手上没有枪', '#AAAAAA'); return; }
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    if (!gg || !gg.ui || typeof gg.ui.open !== 'function') { taczMsg('改枪界面不可用', '#FF6B6B'); return; }
    if (st.reloadT > 0 || st.drawT > 0 || st.switchT > 0) { taczMsg('动作中，稍后再改枪', '#AAAAAA'); return; }
    if (!RefitScreenClass) RefitScreenClass = makeRefitScreen();
    if (!RefitScreenClass) { taczMsg('改枪界面不可用（缺少 Screen 类）', '#FF6B6B'); return; }
    ensure(id);
    ensureGunAsset(GUNS[id].model);
    gg.ui.open(new RefitScreenClass(gg, id));
  }
  self.__TACZ_DEBUG_REFIT = function (id) {
    if (!id) id = gun();
    if (!id || !GUNS[id]) return null;
    ensure(id); var stt = statsOf(id);
    return { gun: id, gunKey: gunKey(id), ammo: st.ammo[id], reserve: reserveCount(id), creative: isCreative(), mode: st.mode[id], att: JSON.parse(JSON.stringify(st.att[id] || {})), stats: stt, mag: stt.mag, attItems: ATT_ORDER.reduce(function (o, t) { o[t] = attItems(id, t).map(function (a) { return a.id; }); return o; }, {}) };
  };
  self.__TACZ_INSPECT = function () { inspect(); };
  self.__TACZ_DEBUG_GUN = function () { var id = gun(); return id ? { id: id, md: mdOf(GUNS[id].model) } : null; };
  self.__TACZ_GUNS = GUNS;
  // 开发用：给三角洲刀设定第一人称缩放/位置（s=等比缩放，t=相机空间目标点）
  self.__DF_SET = function (id, sc, tx, ty, tz) {
    var g = GUNS[id]; if (!g) return null;
    var base = g._fp0 || (g.root && g.root.m); if (!base) return null;
    var m = base.slice();
    for (var j = 0; j < 12; j++) m[j] *= sc;
    m[3] = tx; m[7] = ty; m[11] = tz;
    g.root = { m: m, fov: g.root.fov }; g.aimM = m.slice();
    return m;
  };
  try { window.__TACZ_GUNS = GUNS; } catch (e) {}
  self.__TACZ_AIM_INFO = function (id) { var g = GUNS[id]; return g ? { id: id, aimM: g.aimM ? g.aimM.slice() : null, root: g.root && g.root.m ? g.root.m.slice() : null } : null; };
  self.__TACZ_LIGHT_DEBUG = function () { return st.gunLight ? { mode: st.gunLight.mode, lr: st.gunLight.lr, lg: st.gunLight.lg, lb: st.gunLight.lb, si: st.gunLight.si, bi: st.gunLight.bi, skyD: st.gunLight.skyD } : null; };
  self.__TACZ_RELOAD = function (e) { startReload(!!e); };
  self.__TACZ_FIRE = function () { fire(); };
  self.__TACZ_OPEN_GUNSMITH = function () { openGunsmith(); return api.raw.game && api.raw.game.ui ? api.raw.game.ui.screen : null; };
  self.__TACZ_SET_ATT = function (id, type, aid) {
    if (!id || !GUNS[id] || ATT_ORDER.indexOf(type) < 0) return false;
    ensure(id);
    if (aid == null) {
      st.att[id][type] = null;
      if (gunDefaults(id)[type]) { if (!st.attOff[id]) st.attOff[id] = {}; st.attOff[id][type] = true; }
      else if (st.attOff[id]) delete st.attOff[id][type];
    } else {
      if (!attAllowed(id, type, aid)) return false;
      st.att[id][type] = aid;
      if (st.attOff[id]) delete st.attOff[id][type];
      attMdOf(aid);
    }
    var ms = magSize(id, st.att[id]);
    if (st.ammo[id] > ms) st.ammo[id] = ms;
    STAT_CACHE[id] = null; syncHeld(id); saveHeldState(id);
    return true;
  };
  self.__TACZ_SET_ADAPTER = function (id, type, aid) {
    if (!id || !GUNS[id]) return { ok: false, msg: 'bad gun' };
    return setGunSlotAdapter(id, type || 'scope', aid || '');
  };
  self.__TACZ_EFF_ATT = function (id) {
    if (!id || !GUNS[id]) return null;
    return effectiveAtts(id);
  };
  self.__TACZ_INSTALL_ATT = function (id, aid) {
    if (!id || !GUNS[id]) return false;
    var a = ATT[aid]; if (!a) return false;
    ensure(id);
    if (!attAllowed(id, a.type, aid)) return false;
    st.att[id][a.type] = aid;
    attMdOf(aid);
    var ms = magSize(id, st.att[id]); if (st.ammo[id] > ms) st.ammo[id] = ms;
    STAT_CACHE[id] = null; syncHeld(id); saveHeldState(id);
    return true;
  };

  // ================= 3D 渲染器：TACZ 原版高模（Bedrock 几何 + UV 贴图 + 原版动画 + 原版粒子） =================
  var D2R = Math.PI / 180;

  // 贴图 mip 链：缩小的预览/远景按像素密度选择低级别，避免 512 贴图最近邻采样产生摩尔纹（沙鹰预览“破碎感”）
  function buildMipChain(lut, tw, th) {
    var levels = [{ w: tw, h: th, d: lut }];
    var cw = tw, ch = th, src = lut;
    for (var lv = 0; lv < 6 && (cw > 1 || ch > 1); lv++) {
      var nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1), dst = new Uint32Array(nw * nh);
      for (var y = 0; y < nh; y++) {
        for (var x = 0; x < nw; x++) {
          var r = 0, g = 0, b = 0, cnt = 0, tot = 0;
          var sx0 = Math.min(cw - 1, x * 2), sx1 = Math.min(cw - 1, x * 2 + 1), sy0 = Math.min(ch - 1, y * 2), sy1 = Math.min(ch - 1, y * 2 + 1);
          for (var yy = sy0; yy <= sy1; yy++) for (var xx = sx0; xx <= sx1; xx++) {
            tot++;
            var c = src[yy * cw + xx];
            if (c) { r += c & 255; g += (c >>> 8) & 255; b += (c >>> 16) & 255; cnt++; }
          }
          if (cnt) {
            r = (r / cnt) | 0; g = (g / cnt) | 0; b = (b / cnt) | 0;
            dst[y * nw + x] = (255 << 24) | (b << 16) | (g << 8) | r;
          }
        }
      }
      levels.push({ w: nw, h: nh, d: dst });
      src = dst; cw = nw; ch = nh;
    }
    return levels;
  }
  function pickMip(mips, CX, CY, CZ, CU, CV, f, tw, th) {
    if (!mips || mips.length < 2) return null;
    for (var k = 0; k < 4; k++) if (CZ[k] <= 0.05) return null;
    var p0x = CX[0] / CZ[0], p0y = CY[0] / CZ[0], p1x = CX[1] / CZ[1], p1y = CY[1] / CZ[1], p2x = CX[2] / CZ[2], p2y = CY[2] / CZ[2], p3x = CX[3] / CZ[3], p3y = CY[3] / CZ[3];
    var pixArea = Math.abs((p1x - p0x) * (p2y - p0y) - (p2x - p0x) * (p1y - p0y)) + Math.abs((p2x - p0x) * (p3y - p0y) - (p3x - p0x) * (p2y - p0y));
    var u0 = CU[0] * tw, v0 = CV[0] * th, u1 = CU[1] * tw, v1 = CV[1] * th, u2 = CU[2] * tw, v2 = CV[2] * th, u3 = CU[3] * tw, v3 = CV[3] * th;
    var texArea = Math.abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) + Math.abs((u2 - u0) * (v3 - v0) - (u3 - u0) * (v2 - v0));
    if (!(pixArea > 1e-9) || !(texArea > 1e-9)) return null;
    var ratio = texArea / (pixArea * f * f);
    var lv = Math.floor(0.5 * Math.log(ratio) / Math.LN2 + 0.35);
    if (lv <= 0) return null;
    if (lv >= mips.length) lv = mips.length - 1;
    return mips[lv];
  }

  // ---------- 新枪独立资产懒加载（assets/guns/<model>.json，避免 data.js 超 localStorage 配额） ----------
  var GUN_ASSET_STATE = {};
  function m4mulJ(a, b) {
    var o = new Array(16);
    for (var r = 0; r < 4; r++) for (var c = 0; c < 4; c++) {
      var v = 0; for (var k = 0; k < 4; k++) v += a[r * 4 + k] * b[k * 4 + c]; o[r * 4 + c] = v;
    }
    return o;
  }
  function jT(x, y, z) { return [1,0,0,x, 0,1,0,y, 0,0,1,z, 0,0,0,1]; }
  function jRx(a) { var c = Math.cos(a), s = Math.sin(a); return [1,0,0,0, 0,c,-s,0, 0,s,c,0, 0,0,0,1]; }
  function jRy(a) { var c = Math.cos(a), s = Math.sin(a); return [c,0,s,0, 0,1,0,0, -s,0,c,0, 0,0,0,1]; }
  function jRz(a) { var c = Math.cos(a), s = Math.sin(a); return [c,-s,0,0, s,c,0,0, 0,0,1,0, 0,0,0,1]; }
  function gunFpFromInv(raw, names, target) {
    var idx = names ? names.indexOf(target) : -1;
    if (idx < 0) return null;
    var path = []; while (idx >= 0) { path.push(idx); idx = raw.bones[idx][0]; }
    // path 当前为 target -> root；逆矩阵 = L_target^-1 @ ... @ L_root^-1，
    // 必须按 target -> root 顺序右乘局部逆（与 Python inv_nodes(reversed(nodes)) / Java getPositioningNodeInverse 一致）。
    // 旧版错误地 reverse 成 root -> target 后右乘，带旋转的 iron_view（如 SPAS-12 -37.5°）会开镜错位。
    var M = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
    for (var i = 0; i < path.length; i++) {
      var b = raw.bones[path[i]], par = b[0], px = b[1], py = b[2], pz = b[3];
      M = m4mulJ(M, jRx(-b[4])); M = m4mulJ(M, jRy(-b[5])); M = m4mulJ(M, jRz(-b[6]));
      M = m4mulJ(M, jT(-px, par < 0 ? 1.5 - py : -py, -pz));
    }
    var P = m4mulJ(jT(0,1.5,0), jRz(Math.PI));
    P = m4mulJ(P, jT(0,1.5,0)); P = m4mulJ(P, M); P = m4mulJ(P, jT(0,-1.5,0));
    // S = diag(1,1,-1,1) 左乘，取前 3 行
    return [P[0], P[1], P[2], P[3], P[4], P[5], P[6], P[7], -P[8], -P[9], -P[10], -P[11]].map(function (x) { return Math.round(x * 100000) / 100000; });
  }

  // ---------- v46：三角洲近战包的第一人称自适应摆位 ----------
  // 原包的模型是给 lrtactical 渲染器做的：idle_view 在原点、各把刀的原点/朝向/尺寸都不统一，
  // 直接用 TACZ 的 idle_view 逆矩阵会出现「刀跑到屏幕中间/边缘、大小差很多」。
  // 这里按绑定姿势算出「握把 → 刀尖」的方向和长度，把它归一化到固定的手持位置与长度，
  // 动画仍然按原样作用在骨骼上（只是整体套一层相似变换）。
  // 按「静止姿势下的实际渲染坐标」拟合刀的第一人称摆位：
  // md.mats 才是渲染真正用的骨骼矩阵（顶点会被它变换），所以包围盒必须在 mats 空间里算。
  // 三角洲近战刀：原包模型是给 lrtactical 的，idle_view 有的在原点、有的偏移很大，
  // 直接用逆矩阵会出现「刀不在画面里 / 巨大手臂挡住画面」。这里按绑定姿势包围盒把整把刀
  // 归一化：平移把包围盒中心放到镜头前固定点，再等比缩放到固定长度（动画仍按原样作用）。
  function dfFitRoot(root, raw) {
    var P = raw.polys || [];
    if (!P.length) return root.slice();
    var mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
    for (var i = 0; i < P.length; i++) {
      var r = P[i];
      for (var k = 0; k < 4; k++) {
        var x = r[2 + k * 3], y = r[3 + k * 3], z = r[4 + k * 3];
        if (x < mnx) mnx = x; if (x > mxx) mxx = x;
        if (y < mny) mny = y; if (y > mxy) mxy = y;
        if (z < mnz) mnz = z; if (z > mxz) mxz = z;
      }
    }
    var cx = (mnx + mxx) / 2, cy = (mny + mxy) / 2, cz = (mnz + mxz) / 2;
    var m = root.slice();
    function tv(x, y, z) {
      return [m[0] * x + m[1] * y + m[2] * z + m[3],
              m[4] * x + m[5] * y + m[6] * z + m[7],
              m[8] * x + m[9] * y + m[10] * z + m[11]];
    }
    var c = tv(cx, cy, cz);
    var e0 = tv(mnx, mny, mnz), e1 = tv(mxx, mxy, mxz);
    var ex = Math.abs(e1[0] - e0[0]), ey = Math.abs(e1[1] - e0[1]), ez = Math.abs(e1[2] - e0[2]);
    var len = Math.max(ex, ey, ez, 1e-4);
    var sc = 0.52 / len;
    // 目标点：胸前偏右下（屏幕右下的持刀位），z 稍向前
    var target = [0.42, -0.46, -0.55];
    for (var j = 0; j < 12; j++) m[j] *= sc;
    m[3] = target[0] - c[0] * sc; m[7] = target[1] - c[1] * sc; m[11] = target[2] - c[2] * sc;
    return m.map(function (v) { return Math.round(v * 100000) / 100000; });
  }
  function applyGunAsset(model, raw) {
    if (!raw) return;
    // v52：素材不再内嵌 base64；把相对贴图路径统一解析成可用地址（HTTP 或浏览器缓存 blob URL）
    try {
      if (typeof raw.tex === 'string' && raw.tex && !/^(data:|blob:|https?:|\/\/|mods\/|\/|\.\/)/.test(raw.tex)) raw.tex = api.assetUrl(raw.tex);
    } catch (eTX) {}
    var names = raw.names || [];
    raw.names = undefined;
    (self.__TACZ3D || (self.__TACZ3D = {}))[model] = raw;
    (self.__TACZ3D_NAMES || (self.__TACZ3D_NAMES = {}))[model] = names;
    (self.__TACZ3D_EXTRA || (self.__TACZ3D_EXTRA = {}))[model] = raw.extra || { polys: [], adapters: [] };
    for (var itemId in GUNS) {
      var g = GUNS[itemId];
      if (!g || g.model !== model) continue;
      if (model === 'ak47' || model === 'deagle' || model === 'ai_awp' || model === 'g18c') continue;
      try {
        var root = gunFpFromInv(raw, names, 'idle_view'), aim = gunFpFromInv(raw, names, 'iron_view');
        if (model.indexOf('knife_df_') === 0 && root) g._fp0 = root.slice();
        if (root) { g.root = { m: root, fov: g.root.fov }; }
        if (aim) g.aimM = aim;
        else if (root) g.aimM = root.slice();
      } catch (eFG) {}
    }
  }
  function ensureGunAsset(model) {
    if (!model) return false;
    if ((self.__TACZ3D || {})[model]) return true;
    var ent = GUN_ASSET_STATE[model];
    if (ent && (ent.loading || ent.loaded)) return false;
    ent = GUN_ASSET_STATE[model] = { loading: true, loaded: false, failed: false };
    var url = null;
    try { url = api.assetUrl('guns/' + model + '.json'); } catch (e0) { url = 'mods/tacz/assets/guns/' + model + '.json'; }
    try {
      fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
        applyGunAsset(model, j);
        ent.loading = false; ent.loaded = true;
        preloadGunSounds(model);
        sndLog({ kind: 'gun_asset_loaded', gun: model, bones: (j.bones || []).length, polys: (j.polys || []).length, anims: Object.keys(j.anims || {}).length });
      }).catch(function (e) {
        ent.loading = false; ent.failed = true; ent.error = String(e);
        try { console.warn('[TACZ枪械资源] 加载失败', model, e); } catch (_) {}
      });
    } catch (e) { ent.loading = false; ent.failed = true; ent.error = String(e); }
    return false;
  }

  function mdOf(name) {
    if (MD_CACHE[name]) return MD_CACHE[name];
    var raw = (self.__TACZ3D || {})[name];
    if (!raw) { ensureGunAsset(name); return null; }
    var nb = raw.bones.length, np = raw.polys.length;
    var bone = new Float32Array(nb * 7);
    for (var i = 0; i < nb; i++) for (var j = 0; j < 7; j++) bone[i * 7 + j] = raw.bones[i][j];
    var bIdx = new Int16Array(np), ammoF = new Uint8Array(np), verts = new Float32Array(np * 12), uvs = new Float32Array(np * 8);
    for (var p = 0; p < np; p++) {
      var row = raw.polys[p];
      bIdx[p] = row[0]; ammoF[p] = row[1];
      for (var k = 0; k < 12; k++) verts[p * 12 + k] = row[2 + k];
      for (var k2 = 0; k2 < 8; k2++) uvs[p * 8 + k2] = row[14 + k2];
    }
    // 按原版 BedrockGunModel 的 functional renderer 划分弹药部件：1=bullet_in_barrel（受 hasBulletInBarrel 控制），
    // 2=bullet_in_mag/bullet_chain（受 ammoCount 控制），3=bullet/bullet_in_bolt（原版由动画 scale 驱动，仅在换弹/有弹时参与）
    var ammoKind = new Uint8Array(nb);
    var gn0 = (self.__TACZ3D_NAMES || {})[name] || raw.names || null;
    if (gn0) {
      for (var ai = 0; ai < nb; ai++) {
        var ab = ai, ak = 0;
        while (ab >= 0) {
          var anm = gn0[ab];
          if (anm === 'bullet_in_barrel') { ak = 1; break; }
          if (anm === 'bullet_in_mag' || anm === 'bullet_chain') { ak = 2; break; }
          if (anm === 'bullet' || anm === 'bullet_in_bolt') { ak = 3; break; }
          ab = bone[ab * 7] | 0;
        }
        ammoKind[ai] = ak;
      }
      for (p = 0; p < np; p++) if (ammoF[p]) ammoF[p] = ammoKind[bIdx[p]] || 3;
    }
    var md = {
      raw: raw, name: name, nb: nb, np: np, bone: bone, bIdx: bIdx, ammoF: ammoF, verts: verts, uvs: uvs,
      mats: new Float32Array(nb * 12),   // 模型空间骨骼矩阵（3x4）
      cmats: new Float32Array(nb * 12),  // 视图空间骨骼矩阵
      poseR: new Float32Array(nb * 3), poseP: new Float32Array(nb * 3), poseS: new Float32Array(nb * 3),
      poseMask: new Uint8Array(nb),   // bit1 r, bit2 p, bit4 s
      tex: null, luts: null, tw: 0, th: 0,
      flash: null, smoke: null,
      hands: HAND_BONE[name] || null,
      curAnim: 'static_idle', curT: 0,
      boneNames: null, boneMap: null, boneGroup: null, localMats: new Float32Array(nb * 12),
      exN: 0, exBIdx: null, exVerts: null, exUvs: null, exTag: null, exAdapters: null
    };
    var gnames = (self.__TACZ3D_NAMES || {})[name] || raw.names || null;
    if (gnames) {
      md.boneNames = gnames; md.boneMap = {};
      for (i = 0; i < nb; i++) md.boneMap[gnames[i]] = i;
      if (md.boneMap.lefthand_pos !== undefined && md.boneMap.righthand_pos !== undefined)
        md.hands = { left: md.boneMap.lefthand_pos, right: md.boneMap.righthand_pos };
      md.boneGroup = new Int8Array(nb);
      for (i = 0; i < nb; i++) {
        var curB = i, grp = 0;
        while (curB >= 0) {
          var nmB = gnames[curB];
          if (nmB === 'mag_standard') { grp = -1; break; }
          if (nmB === 'mag_extended_1') { grp = 1; break; }
          if (nmB === 'mag_extended_2') { grp = 2; break; }
          if (nmB === 'mag_extended_3') { grp = 3; break; }
          if (nmB === 'muzzle_default') { grp = -2; break; }
          // 原版 BedrockGunModel.scopeHiddenRender：sight/sight_folded/carry/mount 按是否安装瞄具决定显隐
          if (nmB === 'sight') { grp = -3; break; }
          if (nmB === 'sight_folded') { grp = -4; break; }
          if (nmB === 'carry') { grp = -5; break; }
          if (nmB === 'mount') { grp = -6; break; }
          if (nmB === 'stock_default') { grp = -7; break; }
          curB = bone[curB * 7] | 0;
        }
        md.boneGroup[i] = grp;
      }
      // 原版 BedrockGunModel.renderAdditionalMagazine：当动画包含 additional_magazine 轨道时，
      // 以 additional_magazine 骨骼变换为容器，再整套复制 magazine 子树（含当前扩容等级弹匣/弹匣内子弹）。
      md.magSub = new Int8Array(nb); md.magSub.fill(-2); md.magBones = [];
      md.magIdx = md.boneMap['magazine'] !== undefined ? md.boneMap['magazine'] : -1;
      md.addMagIdx = md.boneMap['additional_magazine'] !== undefined ? md.boneMap['additional_magazine'] : -1;
      if (md.magIdx >= 0 && md.addMagIdx >= 0) {
        for (i = 0; i < nb; i++) {
          var cb = i, inMag = false, sub = -1;
          while (cb >= 0) {
            if (cb === md.magIdx) { inMag = true; break; }
            var nb2 = gnames[cb];
            if (nb2 === 'mag_standard') sub = 0;
            else if (nb2 === 'mag_extended_1') sub = 1;
            else if (nb2 === 'mag_extended_2') sub = 2;
            else if (nb2 === 'mag_extended_3') sub = 3;
            cb = bone[cb * 7] | 0;
          }
          if (inMag) { md.magSub[i] = sub; md.magBones.push(i); }
        }
        if (md.magBones.length) md.altMats = new Float32Array(nb * 12);
      }
    }
    var exRaw = (self.__TACZ3D_EXTRA || {})[name] || raw.extra || null;
    if (exRaw && exRaw.polys && exRaw.polys.length) {
      var exRows = exRaw.polys, exN = exRows.length;
      var exBIdx = new Int16Array(exN), exTag = new Int16Array(exN);
      var exVerts = new Float32Array(exN * 12), exUvs = new Float32Array(exN * 8);
      for (p = 0; p < exN; p++) {
        var er = exRows[p];
        exBIdx[p] = er[0]; exTag[p] = er[22];
        for (var ek = 0; ek < 12; ek++) exVerts[p * 12 + ek] = er[2 + ek];
        for (var eu = 0; eu < 8; eu++) exUvs[p * 8 + eu] = er[14 + eu];
      }
      md.exN = exN; md.exBIdx = exBIdx; md.exVerts = exVerts; md.exUvs = exUvs; md.exTag = exTag;
      md.exAdapters = exRaw.adapters || [];
    }
    MD_CACHE[name] = md;
    loadGunTextures(md);
    return md;
  }
  var MD_CACHE = {};

  // 配件 3D 模型（原版 TACZ attachment geo 烘焙为挂载点局部坐标的扁平网格）
  // 几何 JSON 与贴图放在 mods/tacz/assets/att3d/ 下按需加载，避免 data.js 撑爆 localStorage 配额。
  var ATT_MD_CACHE = {};
  function attMdOf(aid) {
    if (!aid) return null;
    var cached = ATT_MD_CACHE[aid];
    if (cached) return cached;
    var meta = ATT3D_META[aid];
    if (!meta) return null;
    var md = { aid: aid, n: 0, verts: null, uvs: null, tw: 0, th: 0, luts: null, tex: null, loading: true, failed: false, adapter: meta.adapter, show_muzzle: !!meta.show_muzzle };
    ATT_MD_CACHE[aid] = md;
    var url = null;
    try { url = api.assetUrl('att3d/' + aid + '.json'); } catch (e0) { url = 'mods/tacz/assets/att3d/' + aid + '.json'; }
    md.url = url;
    var texUrl = null;
    try { texUrl = api.assetUrl('att3d/tex/' + aid + '.png'); } catch (e1) { texUrl = 'mods/tacz/assets/att3d/tex/' + aid + '.png'; }
    decodeImg(texUrl, function (id) {
      if (!id) { md.texFailed = true; return; }
      md.texFailed = false;
      var tw = id.width, th = id.height;
      var src = new Uint32Array(id.data.buffer), lut = new Uint32Array(tw * th);
      for (var i = 0; i < lut.length; i++) {
        var px = src[i], a = px >>> 24;
        lut[i] = a < 128 ? 0 : ((255 << 24) | (px & 0xFFFFFF));
      }
      md.tw = tw; md.th = th; md.luts = [];
      for (var lv = 0; lv < 17; lv++) md.luts.push(lut);
      md.mipLevels = buildMipChain(lut, tw, th);
      md.tex = id;
    });
    try {
      fetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (j) {
        md.n = j.n | 0;
        md.verts = new Float32Array(j.verts);
        md.uvs = new Float32Array(j.uvs);
        md.tw = j.tw || md.tw; md.th = j.th || md.th;
        if (j.sight) {
          md.sight = { oc: [], div: [], ring: null, body: null };
          var so = j.sight.oc || [], sd = j.sight.div || [];
          for (var si2 = 0; si2 < so.length; si2++) md.sight.oc.push({ v: new Float32Array(so[si2].v), u: new Float32Array(so[si2].u), scope: !!so[si2].scope, name: so[si2].name, pivot: so[si2].pivot || null });
          for (var di2 = 0; di2 < sd.length; di2++) md.sight.div.push({ v: new Float32Array(sd[di2].v), u: new Float32Array(sd[di2].u), name: sd[di2].name });
          if (j.sight.ring) md.sight.ring = { v: new Float32Array(j.sight.ring.v), u: new Float32Array(j.sight.ring.u) };
          if (j.sight.body) md.sight.body = { v: new Float32Array(j.sight.body.v), u: new Float32Array(j.sight.body.u) };
        }
        md.loading = false;
      }).catch(function (e) {
        md.loading = false; md.failed = true; md.error = String(e);
        try { console.warn('[TACZ配件模型] 加载失败', aid, e); } catch (_) {}
      });
    } catch (e) {
      md.loading = false; md.failed = true; md.error = String(e);
    }
    return md;
  }

  // 当前枪械渲染可见性（配件换弹匣/枪口/枪托联动原版骨骼与挂载点）
  function gunRenderVis(id) {
    if (!id || !GUNS[id]) id = gun() || 'tacz_ak47';
    ensure(id);
    var att = effectiveAtts(id);
    var ext = 0, ea = att.extended_mag;
    if (ea && ATT[ea]) {
      var mm = ATT[ea].mods || {};
      if (typeof mm.extended_mag_level === 'number') ext = Math.max(0, Math.min(3, mm.extended_mag_level | 0));
    }
    var muzzle = att.muzzle || null;
    var showMuzzle = !!(muzzle && ATT3D_META[muzzle] && ATT3D_META[muzzle].show_muzzle);
    var scopeId = att.scope || null;
    var showMount = !!(scopeId && ATT3D_META[scopeId] && ATT3D_META[scopeId].show_mount !== false);
    var adapterNodes = [];
    for (var i = 0; i < ATT_ORDER.length; i++) {
      var aid = att[ATT_ORDER[i]];
      if (!aid) continue;
      var ad = (ATT[aid] && ATT[aid].adapter) || (ATT3D_META[aid] && ATT3D_META[aid].adapter);
      if (ad && adapterNodes.indexOf(ad) < 0) adapterNodes.push(ad);
    }
    return {
      ext: ext, hideMuzzle: !!muzzle && !showMuzzle, adapter: adapterNodes[0] || '', adapterNodes: adapterNodes,
      hideStock: !!att.stock, att: att, showMount: showMount, scopeId: scopeId
    };
  }

  function decodeImg(uri, cb) {
    if (typeof uri === 'string' && uri && !/^(data:|blob:|https?:|\/\/|mods\/)|^(\/|\.\/)/.test(uri)) {
      try { uri = api.assetUrl(uri); } catch (eAU) {}
    }
    var im = new Image();
    im.onload = function () {
      var c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      var x = c.getContext('2d'); x.drawImage(im, 0, 0);
      try { cb(x.getImageData(0, 0, im.width, im.height)); } catch (e) { cb(null); }
    };
    im.onerror = function () { cb(null); };
    im.src = uri;
  }

  // 原版左右手：功能骨骼 lefthand_pos / righthand_pos 上挂 MC 玩家手臂（4x12x4 px，标准皮肤区域）
  // 手臂网格完全按 TinyMC render.js 的 boxGeom（与 vanilla PlayerModel right_arm/left_arm 一致）生成，
  // 含第二层袖子（inflate 0.25），顶点已做 TACZ RightHandRender/LeftHandRender 的 Z 180° 旋转。
  var HAND_BONE = { ak47: { left: 31, right: 81 }, deagle: { left: 3, right: 18 }, ai_awp: { left: 64, right: 4 }, g18c: { left: 39, right: 41 } };
  // 手臂几何：经典（4px 宽，pivot ±6）与细手臂（slim：3px 宽，pivot ±5.5），UV 与 TinyMC skins.js 的 boxGeom 完全一致
  var ARM_GEO_CLASSIC, ARM_GEO_SLIM;
  (function () {
    function boxFaces(side, u, v, inf, w, pivotX) {
      var x = -w / 2, y = -10, z = -2, h = 12, d = 4;
      var x0 = x - inf, y0 = y - inf, z0 = z - inf, x1 = x + w + inf, y1 = y + h + inf, z1 = z + d + inf;
      var F = [
        [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], u + d, u + d + w, v + d + h, v + d],
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], u + 2 * d + w, u + 2 * d + 2 * w, v + d + h, v + d],
        [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], u, u + d, v + d + h, v + d],
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], u + d + w, u + 2 * d + w, v + d + h, v + d],
        [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], u + d, u + d + w, v + d, v],
        [[x1, y0, z1], [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], u + d + w, u + d + 2 * w, v + d, v]
      ];
      var out = [];
      for (var f = 0; f < F.length; f++) {
        var q = F[f], uL = q[4], uR = q[5], vB = q[6], vT = q[7];
        var uvs = [[uL, vB], [uR, vB], [uR, vT], [uL, vT]];
        out.push({ p: q.slice(0, 4), uv: uvs });
      }
      return out;
    }
    function build(side, slim) {
      var ph = side === 'right' ? 1 : -1;
      var base = side === 'right' ? [40, 16] : [32, 48];
      var over = side === 'right' ? [40, 32] : [48, 48];
      var w = slim ? 3 : 4, pivotX = ph * (slim ? 5.5 : 6), py = 22;
      var faces = boxFaces(side, base[0], base[1], 0, w, pivotX).concat(boxFaces(side, over[0], over[1], 0.25, w, pivotX));
      var n = faces.length, verts = new Float32Array(n * 12), uvs = new Float32Array(n * 8);
      for (var f = 0; f < n; f++) {
        for (var k = 0; k < 4; k++) {
          var c = faces[f].p[k], uv = faces[f].uv[k];
          verts[f * 12 + k * 3] = (pivotX + c[0]) / 16;
          verts[f * 12 + k * 3 + 1] = (py + c[1] - 24) / 16;
          verts[f * 12 + k * 3 + 2] = c[2] / 16;
          uvs[f * 8 + k * 2] = uv[0] / 64;
          uvs[f * 8 + k * 2 + 1] = uv[1] / 64;
        }
      }
      return { n: n, verts: verts, uvs: uvs, w: w, pivotX: pivotX };
    }
    function make(slim) { return { left: build('left', slim), right: build('right', slim) }; }
    ARM_GEO_CLASSIC = make(false);
    ARM_GEO_SLIM = make(true);
  })();
  var ARM_GEO = ARM_GEO_CLASSIC;   // 兼容旧引用

  // 手臂贴图：跟随当前玩家皮肤（Skins 画布，支持皮肤更改/预设/导入皮肤），无皮肤时回退 TinyMC 自带 Steve。
  // 原版 entity_cutout 不做“法线方向明暗”，直接按皮肤贴图原色渲染（17 份同图 LUT 供绘制接口取用）。
  var ARM_TEX = { luts: null, ready: false, tried: false, src: null, srcKind: 'steve', slim: false };
  function lutFromCanvas(c) {
    try {
      var x = c.getContext('2d'), id = x.getImageData(0, 0, 64, 64);
      var src = new Uint32Array(id.data.buffer), lut = new Uint32Array(64 * 64);
      for (var i = 0; i < lut.length; i++) {
        var px = src[i], a = px >>> 24;
        lut[i] = a < 128 ? 0 : ((255 << 24) | (px & 0xFFFFFF));
      }
      return lut;
    } catch (e) { return null; }
  }
  function applyArmLut(lut, cv, kind, slim) {
    if (!lut) return false;
    ARM_TEX.luts = [];
    for (var lv = 0; lv < 17; lv++) ARM_TEX.luts.push(lut);
    ARM_TEX.ready = true; ARM_TEX.src = cv; ARM_TEX.srcKind = kind; ARM_TEX.slim = !!slim;
    return true;
  }
  function loadArmSkin() {
    if (ARM_TEX.tried) return;
    ARM_TEX.tried = true;
    var uri = null;
    try { uri = self.ASSETS && self.ASSETS.images && self.ASSETS.images.steve; } catch (e) {}
    if (!uri) return;
    var im = new Image();
    im.onload = function () {
      try {
        var c = document.createElement('canvas'); c.width = 64; c.height = 64;
        var x = c.getContext('2d'); x.drawImage(im, 0, 0);
        ARM_TEX.steveCv = c;
        applyArmLut(lutFromCanvas(c), im, 'steve', false);
      } catch (e) {}
    };
    im.onerror = function () {};
    im.src = uri;
  }
  loadArmSkin();
  // 每帧检查当前皮肤是否换了（预设/导入/更改皮肤时 canvas 身份变化）；换了就重建 LUT，并同步细手臂标记
  function syncArmSkin(gg) {
    try {
      var cv = null, slim = false;
      if (gg && typeof Skins !== 'undefined') {
        // 第一人称持枪时原版手臂可能被隐藏，没人触发 Skins.load，导致账户皮肤还没加载只能退回 Steve；
        // 每帧 tick 里先触发一次 texOf（内部 load），加载完成后 canvasOf 就能取到真实皮肤。
        try { if (Skins.texOf) Skins.texOf(gg, gg.player); } catch (e0) {}
        if (Skins.canvasOf) cv = Skins.canvasOf(gg, gg.player);
        if (Skins.slimOf) slim = !!Skins.slimOf(gg, gg.player);
      }
      if (cv && cv !== ARM_TEX.src) {
        var lut = lutFromCanvas(cv);
        if (lut) applyArmLut(lut, cv, 'skin', slim);
      } else if (!cv && ARM_TEX.srcKind === 'skin' && ARM_TEX.steveCv) {
        // 卸下/清除自定义皮肤后回落到默认 Steve 手臂（避免残留上一张皮肤）
        var lutS = lutFromCanvas(ARM_TEX.steveCv);
        if (lutS) applyArmLut(lutS, ARM_TEX.steveCv, 'steve', false);
      }
      ARM_TEX.slim = slim;
    } catch (e) {}
  }

  function loadGunTextures(md) {
    decodeImg(md.raw.tex, function (id) {
      if (!id) return;
      md.tw = id.width; md.th = id.height;
      var src = new Uint32Array(id.data.buffer);
      // 原版 Minecraft entity_cutout 不做法线方向明暗，直接用贴图原色（alpha 裁切），
      // 存 17 份同图 LUT 供 drawQuadView 的 lv 索引使用。
      var srcLut = new Uint32Array(md.tw * md.th);
      for (var i = 0; i < srcLut.length; i++) {
        var px = src[i], a = px >>> 24;
        srcLut[i] = a < 128 ? 0 : ((255 << 24) | (px & 0xFFFFFF));
      }
      md.luts = [];
      for (var lv = 0; lv < 17; lv++) md.luts.push(srcLut);
      md.mipLevels = buildMipChain(srcLut, md.tw, md.th);
      md.tex = id; md.loaded = true;
    });
    decodeImg(md.raw.flashTex, function (id) { if (id) md.flash = { w: id.width, h: id.height, d: new Uint32Array(id.data.buffer) }; });
    decodeImg(md.raw.smokeTex, function (id) { if (id) md.smoke = { w: id.width, h: id.height, d: new Uint32Array(id.data.buffer) }; });
  }

  // ---- 动画采样（帧表线性插值；关键帧本身已按原版 CustomInterpolator 采样烘焙） ----
  // TACZ 的动画是状态机分层：static_idle 是常驻基础姿势（双手/枪身），shoot 等只覆盖它列出的骨骼（root/bolt/...）。
  // 以前每个动画各算各的，shoot 不含 righthand/lefthand 时双手被打回 rest 姿势 → 开火瞬间手飞到天上。
  // 这里先写入 static_idle 基础层，再用当前动画覆盖它写到的通道；未提及的骨骼/通道沿用基础层。
  function animAt(a, t, holdEnd) {
    if (!a) return null;
    var fps = a.fps || 30, nf = a.nf || 1;
    var x = t * fps;
    if (nf > 1) {
      // 原版状态机的播放模式决定是否循环：shoot/draw/reload/inspect/bolt 均为 PLAY_ONCE_STOP，
      // 即使动画 JSON 标了 loop:true（如 glock_17 的 shoot）也必须停在末帧，不能取模回绕重播第一帧。
      if (a.loop && !holdEnd) x = x % (nf - 1); else if (x > nf - 1) x = nf - 1;
    }
    else x = 0;
    if (x < 0) x = 0;
    return { i0: Math.floor(x), i1: Math.min(nf - 1, Math.floor(x) + 1), al: x - Math.floor(x) };
  }
  function writeAnimLayer(md, a, t, overlay, holdEnd, additive) {
    if (!a) return;
    var k = animAt(a, t, holdEnd); if (!k) return;
    var i0 = k.i0, i1 = k.i1, al = k.al;
    var bones = a.bones || {}, mask = md.poseMask;
    for (var bi in bones) {
      var idx = (+bi >= 0) ? +bi : (md.boneMap && md.boneMap[bi] !== undefined ? md.boneMap[bi] : -1);
      if (!(idx >= 0) || idx >= md.nb) continue;
      var ch = bones[bi], base = idx * 3;
      var fl = overlay ? (mask[idx] || 0) : 0;
      if (ch.r) {
        var arr = ch.r, vr0 = arr[i0 * 3] * (1 - al) + arr[i1 * 3] * al, vr1 = arr[i0 * 3 + 1] * (1 - al) + arr[i1 * 3 + 1] * al, vr2 = arr[i0 * 3 + 2] * (1 - al) + arr[i1 * 3 + 2] * al;
        // 原版 shoot 轨道 blending=true：ModelRotateListener 在已有附加旋转上累加欧拉角
        if (additive && (fl & 1)) { vr0 += md.poseR[base]; vr1 += md.poseR[base + 1]; vr2 += md.poseR[base + 2]; }
        fl |= 1;
        md.poseR[base] = vr0; md.poseR[base + 1] = vr1; md.poseR[base + 2] = vr2;
      }
      if (ch.p) {
        var arrp = ch.p, vp0 = arrp[i0 * 3] * (1 - al) + arrp[i1 * 3] * al, vp1 = arrp[i0 * 3 + 1] * (1 - al) + arrp[i1 * 3 + 1] * al, vp2 = arrp[i0 * 3 + 2] * (1 - al) + arrp[i1 * 3 + 2] * al;
        // G3 等枪的 shoot 对 lefthand 写了 position [0,0,0]，必须叠加在 static_idle 手位而不是覆盖，
        // 否则左手会被拉回 mag_and_l 原点、在 ADS 相机近裁面附近炸成巨大的手臂（“手飘到天上”）。
        if (additive && (fl & 2)) { vp0 += md.poseP[base]; vp1 += md.poseP[base + 1]; vp2 += md.poseP[base + 2]; }
        fl |= 2;
        md.poseP[base] = vp0; md.poseP[base + 1] = vp1; md.poseP[base + 2] = vp2;
      }
      if (ch.s) {
        var arrs = ch.s, vs0 = arrs[i0 * 3] * (1 - al) + arrs[i1 * 3] * al, vs1 = arrs[i0 * 3 + 1] * (1 - al) + arrs[i1 * 3 + 1] * al, vs2 = arrs[i0 * 3 + 2] * (1 - al) + arrs[i1 * 3 + 2] * al;
        if (additive && (fl & 4)) { vs0 = md.poseS[base] * vs0; vs1 = md.poseS[base + 1] * vs1; vs2 = md.poseS[base + 2] * vs2; }
        fl |= 4;
        md.poseS[base] = vs0; md.poseS[base + 1] = vs1; md.poseS[base + 2] = vs2;
      }
      mask[idx] = fl;
    }
  }
  function sampleAnim(md, name, t, holdEnd, boltCaught) {
    var resolved = resolveVariantAnim(md, name);
    var base = md.raw.anims.static_idle || md.raw.anims.idle;
    var a = md.raw.anims[resolved] || base;
    if (!a) return null;
    if (resolved !== name) name = resolved;
    md.poseMask.fill(0);
    writeAnimLayer(md, base, 0, false, true);
    // 原版状态机把空仓静态姿势 static_bolt_caught 放在独立的 BOLT_CAUGHT_TRACK 上，优先级高于 BASE_TRACK，
    // 每渲染帧一检测到无弹就立刻生效：它单独叠加在 static_idle 之上，并被主轨道动作覆盖；
    // 开火后的枪口上跳则在更上层的 GUN_KICK_TRACK_LINE 继续播放。因此最后一发射出当帧就必须切到空仓模型，
    // 不能等 shoot 动画播完才切换。
    var caughtBase = md.raw.anims.static_bolt_caught;
    md.caughtApplied = !!(boltCaught && caughtBase && a !== caughtBase);
    if (boltCaught && caughtBase && a !== caughtBase) {
      writeAnimLayer(md, caughtBase, 0, true, true, false);
    }
    if (a !== base) {
      // 原版 shoot 走 blending=true 轨道（加性）；draw/reload/switch/bolt/inspect 为主轨道 blending=false（覆盖）。
      var additive = typeof name === 'string' && name.indexOf('shoot') === 0;
      writeAnimLayer(md, a, t, true, holdEnd, additive);
    }
    md.curAnim = name || 'static_idle'; md.curT = t || 0;
    return a;
  }

  // 原版每帧按 partialTick 插值动画时间（不是 20Hz 跳帧）；引擎 lastA 为本帧在 50ms tick 内的插值系数。
  function posePartial() {
    if (self.__TACZ_FREEZE) return 0;
    try { var ggp = api.raw.game; if (ggp && isFinite(ggp.lastA)) return Math.max(0, Math.min(1, ggp.lastA)) * 0.05; } catch (e) {}
    return 0;
  }
  // 原版 MathUtil.multiplyQuaternion(q, multiplier)：角度乘倍率、轴不变
  function camQuatScaled(src, mul, out) {
    var cw = Math.max(-1, Math.min(1, src[3]));
    var ang = 2 * Math.acos(cw), si = Math.sqrt(Math.max(1e-12, 1 - cw * cw));
    if ((Math.abs(src[0]) + Math.abs(src[1]) + Math.abs(src[2])) < 1e-6) { out[0]=0; out[1]=0; out[2]=0; out[3]=1; return out; }
    var ax = src[0] / si, ay = src[1] / si, az = src[2] / si, na = ang * mul, sh = Math.sin(na * 0.5);
    out[0] = ax * sh; out[1] = ay * sh; out[2] = az * sh; out[3] = Math.cos(na * 0.5);
    return out;
  }
  function camQuatEuler(q) {
    var x = q[0], y = q[1], z = q[2], w = q[3];
    var sy = 2 * (w * y - x * z); if (sy > 1) sy = 1; else if (sy < -1) sy = -1;
    return [Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
            Math.asin(sy),
            Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))];
  }
  function computePose(md) {
    md.poseMask.fill(0);
    var pt = posePartial();
    // 优先级：draw > reload > switch > shoot > inspect > idle
    var id = gun();
    var caught = (st.ammo[id] || 0) <= 0 && md.raw.anims.static_bolt_caught;
    if (st.drawT > 0) {
      sampleAnim(md, 'draw', st.drawDur - st.drawT + pt, true, caught);
    } else if (st.reloadT > 0) {
      if (st.shellActive) {
        var srn = st.reloadAnim || 'reload_intro';
        if (!md.raw.anims[srn]) srn = st.shellPhase === 'intro' ? 'reload_intro' : (st.shellPhase === 'end' ? 'reload_end' : 'reload_loop');
        if (md.raw.anims[srn]) sampleAnim(md, srn, (st.shellPhaseElapsed || 0) + pt, true, caught);
        else sampleAnim(md, 'static_idle', 0, true, caught);
      } else {
        var len = st.reloadDur;
        var rn = st.reloadAnim || (st.reloadEmpty ? 'reload_empty' : 'reload_tactical');
        if (!md.raw.anims[rn]) rn = st.reloadEmpty ? 'reload_empty' : 'reload_tactical';
        sampleAnim(md, rn, len - st.reloadT + pt, true, caught);
      }
    } else if (st.switchT > 0) {
      sampleAnim(md, st.switchKey || 'switch_auto', st.switchDur - st.switchT + pt, true, caught);
    } else if (st.boltT > 0) {
      sampleAnim(md, 'bolt', (st.boltDur || st.boltT) - st.boltT + pt, true, caught);
    } else if (st.shootT > 0) {
      var shn = st.shootAnim || 'shoot';
      if (!md.raw.anims[shn]) shn = pickShootAnim(md, false);
      sampleAnim(md, shn, st.shootDur - st.shootT + pt, true, caught);
    } else if (st.inspectT > 0) {
      var ina = st.inspectAnim || 'inspect';
      if (!md.raw.anims[ina]) ina = 'inspect';
      sampleAnim(md, ina, st.inspectDur - st.inspectT + pt, true, caught);
    } else {
      if (caught) sampleAnim(md, 'static_bolt_caught', 0, true, true);
      else sampleAnim(md, 'static_idle', 0, true, false);
    }
    st.animName = md.curAnim; st.animT = md.curT;
    // 原版 CameraRotateListener：camera 骨骼 rotation 轨道换算为四元数（CameraAnimationObject.rotationQuaternion）
    var ci = md.boneMap && md.boneMap['camera'];
    if (ci !== undefined && (md.poseMask[ci] & 1)) {
      var crx = md.poseR[ci * 3] * D2R, cry = md.poseR[ci * 3 + 1] * D2R, crz = -md.poseR[ci * 3 + 2] * D2R;
      var ccy = Math.cos(crz * 0.5), csy = Math.sin(crz * 0.5), ccp = Math.cos(cry * 0.5), csp = Math.sin(cry * 0.5), ccr = Math.cos(crx * 0.5), csr = Math.sin(crx * 0.5);
      st.camQuat[0] = ccy * ccp * csr - csy * csp * ccr;
      st.camQuat[1] = csy * ccp * csr + ccy * csp * ccr;
      st.camQuat[2] = csy * ccp * ccr - ccy * csp * csr;
      st.camQuat[3] = ccy * ccp * ccr + csy * csp * csr;
    } else { st.camQuat[0] = 0; st.camQuat[1] = 0; st.camQuat[2] = 0; st.camQuat[3] = 1; }
  }

  // 模型空间骨骼矩阵 = parent * [ T(pivot+off) * Rbase * Q(anim) * S(scale) ]
  var _E = new Float32Array(9), _Q = new Float32Array(9), _Tmp = new Float32Array(9);
  function rotAxis(ax, deg, out) {
    var a = deg * D2R, c = Math.cos(a), s = Math.sin(a);
    if (ax === 0) { out[0]=1; out[1]=0; out[2]=0; out[3]=0; out[4]=c; out[5]=-s; out[6]=0; out[7]=s; out[8]=c; }
    else if (ax === 1) { out[0]=c; out[1]=0; out[2]=s; out[3]=0; out[4]=1; out[5]=0; out[6]=-s; out[7]=0; out[8]=c; }
    else { out[0]=c; out[1]=-s; out[2]=0; out[3]=s; out[4]=c; out[5]=0; out[6]=0; out[7]=0; out[8]=1; }
  }
  var _Ra = new Float32Array(9), _Rb = new Float32Array(9), _Rc = new Float32Array(9);
  function mul3(a, b, out) {
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++)
      out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  }

  function computeMats(md, root) {
    var nb = md.nb, bone = md.bone, mats = md.mats, mask = md.poseMask;
    for (var i = 0; i < nb; i++) {
      var o = i * 7;
      var par = bone[o] | 0, px = bone[o + 1], py = bone[o + 2], pz = bone[o + 3];
      var rx = bone[o + 4], ry = bone[o + 5], rz = bone[o + 6];
      var fl = mask[i];
      // Rbase = Rz * Ry * Rx （radians）
      var cz = Math.cos(rz), sz = Math.sin(rz), cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx);
      // Rz*Ry
      var r00 = cz * cy, r01 = cz * sy * sx - sz * cx, r02 = cz * sy * cx + sz * sx;
      var r10 = sz * cy, r11 = sz * sy * sx + cz * cx, r12 = sz * sy * cx - cz * sx;
      var r20 = -sy, r21 = cy * sx, r22 = cy * cx;
      var tx = px, ty = py, tz = pz;
      if (fl) {
        if (fl & 2) { tx += md.poseP[i * 3]; ty += md.poseP[i * 3 + 1]; tz += md.poseP[i * 3 + 2]; }
        if (fl & 1) {
          // Q = Rz(az)*Ry(ay)*Rx(ax)，deg
          var az = md.poseR[i * 3 + 2] * D2R, ay = md.poseR[i * 3 + 1] * D2R, ax = md.poseR[i * 3] * D2R;
          var qcz = Math.cos(az), qsz = Math.sin(az), qcy = Math.cos(ay), qsy = Math.sin(ay), qcx = Math.cos(ax), qsx = Math.sin(ax);
          var q00 = qcz * qcy, q01 = qcz * qsy * qsx - qsz * qcx, q02 = qcz * qsy * qcx + qsz * qsx;
          var q10 = qsz * qcy, q11 = qsz * qsy * qsx + qcz * qcx, q12 = qsz * qsy * qcx - qcz * qsx;
          var q20 = -qsy, q21 = qcy * qsx, q22 = qcy * qcx;
          var n00 = r00 * q00 + r01 * q10 + r02 * q20, n01 = r00 * q01 + r01 * q11 + r02 * q21, n02 = r00 * q02 + r01 * q12 + r02 * q22;
          var n10 = r10 * q00 + r11 * q10 + r12 * q20, n11 = r10 * q01 + r11 * q11 + r12 * q21, n12 = r10 * q02 + r11 * q12 + r12 * q22;
          var n20 = r20 * q00 + r21 * q10 + r22 * q20, n21 = r20 * q01 + r21 * q11 + r22 * q21, n22 = r20 * q02 + r21 * q12 + r22 * q22;
          r00 = n00; r01 = n01; r02 = n02; r10 = n10; r11 = n11; r12 = n12; r20 = n20; r21 = n21; r22 = n22;
        }
        if (fl & 4) {
          var sxx = md.poseS[i * 3], syy = md.poseS[i * 3 + 1], szz = md.poseS[i * 3 + 2];
          r00 *= sxx; r10 *= sxx; r20 *= sxx;
          r01 *= syy; r11 *= syy; r21 *= syy;
          r02 *= szz; r12 *= szz; r22 *= szz;
        }
      }
      var m = i * 12;
      md.localMats[m] = r00; md.localMats[m + 1] = r01; md.localMats[m + 2] = r02; md.localMats[m + 3] = tx;
      md.localMats[m + 4] = r10; md.localMats[m + 5] = r11; md.localMats[m + 6] = r12; md.localMats[m + 7] = ty;
      md.localMats[m + 8] = r20; md.localMats[m + 9] = r21; md.localMats[m + 10] = r22; md.localMats[m + 11] = tz;
      if (par >= 0) {
        var p = par * 12, pm = mats, ptx = pm[p + 3], pty = pm[p + 7], ptz = pm[p + 11];
        mats[m]     = pm[p]     * r00 + pm[p + 1] * r10 + pm[p + 2] * r20;
        mats[m + 1] = pm[p]     * r01 + pm[p + 1] * r11 + pm[p + 2] * r21;
        mats[m + 2] = pm[p]     * r02 + pm[p + 1] * r12 + pm[p + 2] * r22;
        mats[m + 3] = pm[p]     * tx  + pm[p + 1] * ty  + pm[p + 2] * tz + ptx;
        mats[m + 4] = pm[p + 4] * r00 + pm[p + 5] * r10 + pm[p + 6] * r20;
        mats[m + 5] = pm[p + 4] * r01 + pm[p + 5] * r11 + pm[p + 6] * r21;
        mats[m + 6] = pm[p + 4] * r02 + pm[p + 5] * r12 + pm[p + 6] * r22;
        mats[m + 7] = pm[p + 4] * tx  + pm[p + 5] * ty  + pm[p + 6] * tz + pty;
        mats[m + 8] = pm[p + 8] * r00 + pm[p + 9] * r10 + pm[p + 10] * r20;
        mats[m + 9] = pm[p + 8] * r01 + pm[p + 9] * r11 + pm[p + 10] * r21;
        mats[m + 10]= pm[p + 8] * r02 + pm[p + 9] * r12 + pm[p + 10] * r22;
        mats[m + 11]= pm[p + 8] * tx  + pm[p + 9] * ty  + pm[p + 10] * tz + ptz;
      } else {
        mats[m] = r00; mats[m + 1] = r01; mats[m + 2] = r02; mats[m + 3] = tx;
        mats[m + 4] = r10; mats[m + 5] = r11; mats[m + 6] = r12; mats[m + 7] = ty;
        mats[m + 8] = r20; mats[m + 9] = r21; mats[m + 10] = r22; mats[m + 11] = tz;
      }
    }
  }

  function applyMat3(mats, bi, x, y, z) {
    var m = bi * 12;
    return [mats[m] * x + mats[m + 1] * y + mats[m + 2] * z + mats[m + 3],
            mats[m + 4] * x + mats[m + 5] * y + mats[m + 6] * z + mats[m + 7],
            mats[m + 8] * x + mats[m + 9] * y + mats[m + 10] * z + mats[m + 11]];
  }

  // 根变换：T(tx,ty,tz) * Ry(yaw)*Rx(pitch)*Rz(roll) * Rx(180) -> 3x4 到 md.rmat
  function buildRoot(r, out) {
    if (r.m) { for (var mi = 0; mi < 12; mi++) out[mi] = r.m[mi]; return; }
    var cy = Math.cos(r.yaw), sy = Math.sin(r.yaw), cp = Math.cos(r.pitch), sp = Math.sin(r.pitch), cr = Math.cos(r.roll), sr = Math.sin(r.roll);
    // Ry * Rx
    var a00 = cy, a01 = sy * sp, a02 = sy * cp;
    var a10 = 0, a11 = cp, a12 = -sp;
    var a20 = -sy, a21 = cy * sp, a22 = cy * cp;
    // * Rz
    var b00 = a00 * cr + a01 * sr, b01 = -a00 * sr + a01 * cr, b02 = a02;
    var b10 = a10 * cr + a11 * sr, b11 = -a10 * sr + a11 * cr, b12 = a12;
    var b20 = a20 * cr + a21 * sr, b21 = -a20 * sr + a21 * cr, b22 = a22;
    // * Rx(180) = diag(1,-1,-1)
    out[0] = b00; out[1] = -b01; out[2] = -b02; out[3] = r.tx;
    out[4] = b10; out[5] = -b11; out[6] = -b12; out[7] = r.ty;
    out[8] = b20; out[9] = -b21; out[10] = -b22; out[11] = r.tz;
  }

  // 离屏缓冲（按逻辑分辨率）
  var FB = { canvas: null, ctx: null, img: null, buf: null, W: 0, H: 0 };
  function ensureFB(W, H) {
    if (FB.W === W && FB.H === H && FB.canvas) return;
    FB.W = W; FB.H = H;
    FB.canvas = document.createElement('canvas'); FB.canvas.width = W; FB.canvas.height = H;
    FB.ctx = FB.canvas.getContext('2d');
    FB.img = FB.ctx.createImageData(W, H);
    FB.buf = new Uint32Array(FB.img.data.buffer);
    FB.zbuf = new Float32Array(W * H);
    FB.stbuf = new Uint8Array(W * H);
    FB.last = null; FB.cur = null;
  }

  // 合成缓冲：枪 + 手臂 + 枪口粒子先合成到同一层透明画布，再整体用 destination-over 垫到原版 HUD 之下，
  // 这样粒子仍是“加色覆在枪上”（原版顺序），又不会盖住快捷栏/聊天/准星。
  var CB = { canvas: null, ctx: null, W: 0, H: 0, ss: 0 };
  function ensureCB(W, H, ss) {
    if (CB.W === W && CB.H === H && CB.ss === ss && CB.canvas) return;
    CB.W = W; CB.H = H; CB.ss = ss;
    CB.canvas = document.createElement('canvas'); CB.canvas.width = W; CB.canvas.height = H;
    CB.ctx = CB.canvas.getContext('2d');
  }

  var PB = { canvas: null, ctx: null, img: null, buf: null, W: 0, H: 0 };
  function ensurePB(W, H) {
    if (PB.W === W && PB.H === H && PB.canvas) return;
    PB.W = W; PB.H = H;
    PB.canvas = document.createElement('canvas'); PB.canvas.width = W; PB.canvas.height = H;
    PB.ctx = PB.canvas.getContext('2d');
    PB.img = PB.ctx.createImageData(W, H);
    PB.buf = new Uint32Array(PB.img.data.buffer);
    PB.last = null; PB.cur = null;
  }

  // 三角形光栅化（z=1/z 缓冲，perspective-correct UV，最近邻采样 + 明暗 LUT）
  // 性能：重心坐标 / 1/z / u/z / v/z 在屏幕空间都是线性的，全部改成增量步进，像素内循环只剩加法 + 1 次除法
  function rasterTri(luts, sx0, sy0, iz0, u0, v0, sx1, sy1, iz1, u1, v1, sx2, sy2, iz2, u2, v2, lv, W, H, buf, zbuf, tw, th, forcedLut) {
    var minx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
    var maxx = Math.min(W - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
    var miny = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
    var maxy = Math.min(H - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
    if (minx > maxx || miny > maxy) return;
    var area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
    if (!(Math.abs(area) > 1e-7)) return;
    var inv = 1 / area;
    var dw0x = (sy1 - sy2) * inv, dw0y = (sx2 - sx1) * inv;
    var dw1x = (sy2 - sy0) * inv, dw1y = (sx0 - sx2) * inv;
    var p0x = minx + 0.5, p0y = miny + 0.5;
    var w0row = ((sx1 - p0x) * (sy2 - p0y) - (sx2 - p0x) * (sy1 - p0y)) * inv;
    var w1row = ((sx2 - p0x) * (sy0 - p0y) - (sx0 - p0x) * (sy2 - p0y)) * inv;
    var diz0 = iz0 - iz2, diz1 = iz1 - iz2;
    var duz0 = u0 * iz0 - u2 * iz2, duz1 = u1 * iz1 - u2 * iz2;
    var dvz0 = v0 * iz0 - v2 * iz2, dvz1 = v1 * iz1 - v2 * iz2;
    var uz2 = u2 * iz2, vz2 = v2 * iz2;
    var dizx = dw0x * diz0 + dw1x * diz1, dizy = dw0y * diz0 + dw1y * diz1;
    var duzx = dw0x * duz0 + dw1x * duz1, duzy = dw0y * duz0 + dw1y * duz1;
    var dvzx = dw0x * dvz0 + dw1x * dvz1, dvzy = dw0y * dvz0 + dw1y * dvz1;
    var lut = forcedLut || luts[lv], maxT = maxx - minx, eps = 1e-7;
    var mr = FACE_R, mg = FACE_G, mb = FACE_B, doShade = (mr !== 256 || mg !== 256 || mb !== 256);
    for (var y = miny; y <= maxy; y++) {
      var dy = y - miny, w0L = w0row + dy * dw0y, w1L = w1row + dy * dw1y;
      var t0 = 0, t1 = maxT, q;
      if (dw0x > 1e-12) { q = -(w0L + eps) / dw0x; if (q > t0) t0 = q; }
      else if (dw0x < -1e-12) { q = -(w0L + eps) / dw0x; if (q < t1) t1 = q; }
      else if (w0L < -eps) continue;
      if (dw1x > 1e-12) { q = -(w1L + eps) / dw1x; if (q > t0) t0 = q; }
      else if (dw1x < -1e-12) { q = -(w1L + eps) / dw1x; if (q < t1) t1 = q; }
      else if (w1L < -eps) continue;
      var c0 = 1 - w0L - w1L, c1 = -(dw0x + dw1x);
      if (c1 > 1e-12) { q = -(c0 + eps) / c1; if (q > t0) t0 = q; }
      else if (c1 < -1e-12) { q = -(c0 + eps) / c1; if (q < t1) t1 = q; }
      else if (c0 < -eps) continue;
      t0 = Math.ceil(t0); t1 = Math.floor(t1);
      if (t0 < 0) t0 = 0; if (t1 > maxT) t1 = maxT;
      if (t0 > t1) continue;
      var row = y * W, o = row + minx + t0;
      var cdy = 0, cdx = 0, clipDo = false;
      if (CLIP_LENS) { cdy = y + 0.5 - CLIP_LENS.y; cdx = minx + t0 + 0.5 - CLIP_LENS.x; clipDo = true; }
      var w0 = w0L + t0 * dw0x, w1 = w1L + t0 * dw1x;
      var aiz = iz2 + w0 * diz0 + w1 * diz1;
      var auz = uz2 + w0 * duz0 + w1 * duz1;
      var avz = vz2 + w0 * dvz0 + w1 * dvz1;
      for (var t = t0; t <= t1; t++, o++) {
        if (clipDo && cdx * cdx + cdy * cdy <= CLIP_LENS.r2 && (!CLIP_MASK || CLIP_MASK[o])) { aiz += dizx; auz += duzx; avz += dvzx; cdx += 1; continue; }
        if (!ST_FILTER || ((ST_FILTER[o] === ST_VAL) === (ST_MODE === 1))) {
        if (aiz > zbuf[o]) {
          var invz = 1 / aiz;
          var tx = ((auz * invz) * tw) | 0, ty = ((avz * invz) * th) | 0;
          if (tx < 0) tx = 0; else if (tx >= tw) tx = tw - 1;
          if (ty < 0) ty = 0; else if (ty >= th) ty = th - 1;
          var c = lut[ty * tw + tx];
          if (c) {
            if (doShade) {
              c = 0xFF000000 |
                ((((((c >>> 16) & 255) * mb + 128) >> 8) & 255) << 16) |
                ((((((c >>> 8) & 255) * mg + 128) >> 8) & 255) << 8) |
                ((((c & 255) * mr + 128) >> 8) & 255);
            }
            zbuf[o] = aiz; buf[o] = c;
          }
        }
        }
        aiz += dizx; auz += duzx; avz += dvzx;
      }
    }
  }

  var CX = new Float64Array(6), CY = new Float64Array(6), CZ = new Float64Array(6), CU = new Float64Array(6), CV = new Float64Array(6);
  // 软件光栅模板测试（原版 renderScope 的 stencilFunc 翻译）：null=不测试；ST_MODE=1 draw where equal ST_VAL；=2 draw where not equal
  var ST_FILTER = null, ST_MODE = 0, ST_VAL = 0;
  // 倍镜镜片覆盖层：原版 ScopeLensRenderer 用主世界颜色覆盖镜片圆内，故第一人称枪模/手/激光在镜片圆内不绘制
  var CLIP_LENS = null;
  // 原版镜片遮罩 = 圆形反转区域 ∩ scope ocular 模板几何（不是全圆，避免把倍镜外壳/护圈裁破）
  var CLIP_MASK = null, CLIP_MASK_BUF = null, CLIP_MASK_W = 0, CLIP_MASK_H = 0;
  var CLIP_MASK_RECT = null, CLIP_MASK_PACK = null;
  // 枪体光照（兼容原版实体光照，不做投影阴影）：
  //  - 光影关闭：TinyMC 原版 ENT_VS/ENT_FS 同式 = 世界 lightmap × 两盏固定方向光。
  //  - 内置光影开启：按 shaderpack fxShade 同式（太阳/月亮方向、天空/方块光、昼夜/雨天/维度/夜视），
  //    跳过阴影贴图采样（用户明确不需要做阴影）。
  //  - 改枪台/调试预览：原版物品栏实体正面光（不受世界昼夜影响）。
  var GL_MODE = 0, GL_LR = 1, GL_LG = 1, GL_LB = 1;
  var GL_AX = 0, GL_AY = 0, GL_AZ = 0, GL_BX = 0, GL_BY = 0, GL_BZ = 0;
  var FACE_R = 256, FACE_G = 256, FACE_B = 256;
  var SP_ON = false, SP_VIEW = null, SP_SUNX = 0, SP_SUNY = 0, SP_SUNZ = 1;
  var SP_L = [0, 0, 0], SP_A = [0, 0, 0], SP_BL = [0, 0, 0];
  var SP_VSB = 0, SP_NOON = 0, SP_SUNVIS2 = 1, SP_RAIN = 0, SP_INVNOON2 = 0, SP_SHADOWT = 0, SP_DIM = 0, SP_NV = 0, SP_WATER = 0;
  var SP_LMB = 0, SP_LMS = 1;
  function norm3v(x, y, z) { var l = Math.sqrt(x * x + y * y + z * z) || 1; return [x / l, y / l, z / l]; }
  function setPreviewLightDirs() {
    var p0 = norm3v(-0.3, 0.6, 1.0), p1 = norm3v(0.3, 0.6, -1.0);
    GL_AX = p0[0]; GL_AY = p0[1]; GL_AZ = p0[2];
    GL_BX = p1[0]; GL_BY = p1[1]; GL_BZ = p1[2];
  }
  function setupGunLight(worldLit, gg) {
    GL_MODE = worldLit ? 1 : 0;
    GL_LR = GL_LG = GL_LB = 1;
    SP_ON = false;
    if (!worldLit) {
      setPreviewLightDirs();
      st.gunLight = { mode: 0, lr: 1, lg: 1, lb: 1 };
      return;
    }
    var lr = 1, lg = 1, lb = 1, view = null, shaderOn = false;
    var dbgSi = 15, dbgBi = 0, dbgSkyD = 1;
    try {
      var r = gg && gg.renderer;
      if (r) {
        view = r.view || null;
        // 玩家真实 sky/block 光照等级（与实体/方块渲染同一来源）
        var lt = (gg.player && gg.player.lightAt) ? (gg.player.lightAt() || [1, 0]) : [1, 0];
        var si = Math.max(0, Math.min(15, Math.round((lt[0] || 0) * 15)));
        var bi = Math.max(0, Math.min(15, Math.round((lt[1] || 0) * 15)));
        dbgSi = si; dbgBi = bi;
        var fx = r.fx;
        var fxOn = !!(fx && fx.ok && fx.A && fx.sunDir && gg.settings && (gg.settings.shaders | 0) > 0 && typeof FX_CFG !== 'undefined' && FX_CFG[gg.settings.shaders | 0]);
        if (fxOn) {
          shaderOn = true;
          GL_MODE = 2; SP_ON = true; SP_VIEW = view;
          var A = fx.A, sd = fx.sunDir;
          SP_SUNX = sd[0]; SP_SUNY = sd[1]; SP_SUNZ = sd[2];
          SP_L = A.light || SP_L; SP_A = A.amb || SP_A; SP_BL = A.blk || SP_BL;
          SP_VSB = +A.vsB || 0; SP_NOON = +A.noon || 0; SP_SUNVIS2 = (A.sunVis2 == null ? 1 : +A.sunVis2) || 0;
          SP_RAIN = +A.rain || 0; SP_INVNOON2 = +A.invNoon2 || 0;
          SP_DIM = A.dim | 0;
          SP_SHADOWT = (SP_DIM === 2 ? 1 : (+A.shadowTime || 0));
          SP_NV = (fx.env && fx.env.nightVision > 0) ? +fx.env.nightVision : 0;
          SP_WATER = gg.headInWater ? 1 : 0;
          SP_LMB = Math.max(0, Math.min(1, (lt[1] || 0) * 0.94 + 0.03));
          SP_LMS = Math.max(0, Math.min(1, (lt[0] || 0) * 0.94 + 0.03));
          lr = lg = lb = 1; // 兼容调试字段，实际由 fxFaceFactor 按面计算
          if (r._lmIn && typeof r._lmIn.skyD === 'number') dbgSkyD = r._lmIn.skyD;
          st.gunLight = { mode: 2, lr: 1, lg: 1, lb: 1, si: dbgSi, bi: dbgBi, skyD: dbgSkyD };
          return;
        }
        if (r._lmData && r._lmData.length >= 1024) {
          var o = (si * 16 + bi) * 4, d = r._lmData;
          lr = d[o] / 255; lg = d[o + 1] / 255; lb = d[o + 2] / 255;
        } else if (typeof gg.daylight === 'function') {
          var dy = Math.max(0, Math.min(1, gg.daylight() || 0));
          lr = lg = lb = 0.25 + 0.75 * dy;
        }
        if (r._lmIn && typeof r._lmIn.skyD === 'number') dbgSkyD = r._lmIn.skyD;
      }
    } catch (eL) { lr = 1; lg = 1; lb = 1; GL_MODE = 1; SP_ON = false; }
    GL_MODE = 1;
    GL_LR = lr; GL_LG = lg; GL_LB = lb;
    var l0 = norm3v(0.2, 1.0, -0.7), l1 = norm3v(-0.2, 1.0, 0.7);
    if (view && view.length >= 12) {
      GL_AX = view[0] * l0[0] + view[4] * l0[1] + view[8] * l0[2];
      GL_AY = view[1] * l0[0] + view[5] * l0[1] + view[9] * l0[2];
      GL_AZ = view[2] * l0[0] + view[6] * l0[1] + view[10] * l0[2];
      GL_BX = view[0] * l1[0] + view[4] * l1[1] + view[8] * l1[2];
      GL_BY = view[1] * l1[0] + view[5] * l1[1] + view[9] * l1[2];
      GL_BZ = view[2] * l1[0] + view[6] * l1[1] + view[10] * l1[2];
      var la = Math.sqrt(GL_AX * GL_AX + GL_AY * GL_AY + GL_AZ * GL_AZ) || 1;
      GL_AX /= la; GL_AY /= la; GL_AZ /= la;
      var lb2 = Math.sqrt(GL_BX * GL_BX + GL_BY * GL_BY + GL_BZ * GL_BZ) || 1;
      GL_BX /= lb2; GL_BY /= lb2; GL_BZ /= lb2;
    } else {
      GL_AX = l0[0]; GL_AY = l0[1]; GL_AZ = l0[2];
      GL_BX = l1[0]; GL_BY = l1[1]; GL_BZ = l1[2];
    }
    st.gunLight = { mode: 1, lr: lr, lg: lg, lb: lb, si: dbgSi, bi: dbgBi, skyD: dbgSkyD };
  }
  // 内置光影 fxShade 的 CPU 同式求值（无阴影贴图：sm=skyLSM；无高光/自发光；vao=1）。
  function fxFaceFactorNoDir(wx, wy, wz) {
    var lmB = SP_LMB, lmS = SP_LMS, dim = SP_DIM, ow = dim === 0;
    var vsB = SP_VSB, noon = SP_NOON, sunVis2 = SP_SUNVIS2, rain = SP_RAIN;
    var NdotU = wy, NdotL = wx * SP_SUNX + wy * SP_SUNY + wz * SP_SUNZ;
    var lmY2 = lmS * lmS, lmYM = lmS * lmS * (3 - 2 * lmS);
    var aE = Math.abs(wx), aN = Math.abs(wz), aE2 = aE * aE;
    var lr = SP_L[0], lg = SP_L[1], lb = SP_L[2];
    var ar = SP_A[0], ag = SP_A[1], ab = SP_A[2];
    var skyLSM = ow ? lmY2 * lmY2 * lmY2 * lmY2 : 1;
    var NdotLM = Math.max(NdotL + 0.4, 0) * 0.714;
    var shadow = 0;
    if (NdotLM > 0.0001 && SP_SHADOWT > 0.0001 && dim !== 1) shadow = skyLSM * NdotLM * SP_SHADOWT;
    var shF = shadow > 1 ? 1 : shadow;
    var lx = lmB, lx8 = lx * lx * lx * lx * lx * lx * lx * lx;
    var lxM = Math.pow(lx8 * (3.8 - 0.6 * vsB) + lx * (1.8 + 0.6 * vsB), 2.25);
    var br = lxM * SP_BL[0], bg = lxM * SP_BL[1], bb = lxM * SP_BL[2];
    var mb = 0.005625 + vsB * 0.043;
    var minR = mb * 0.45 * (1 - lmYM) + SP_NV * 0.5;
    var minG = mb * 0.475 * (1 - lmYM) + SP_NV * 0.5;
    var minB = mb * 0.6 * (1 - lmYM) + SP_NV * 0.75;
    if (!ow) { minR = SP_NV * 0.5; minG = SP_NV * 0.5; minB = SP_NV * 0.75; }
    var ambMult = ow ? (lmYM + (lmYM * lmYM * lmYM - lmYM) * rain) : 1;
    if (ow && !SP_WATER) {
      var lxF = (sunVis2 * 0.4 + (0.6 - 0.6 * SP_INVNOON2)) * (6 - 5 * rain);
      lxF *= lmY2 + lmY2 * 2 * shF * shF;
      lxF *= 0.09;
      var lxFact = Math.pow(lxM / 60 + 0.001, lxF);
      br *= lxFact; bg *= lxFact; bb *= lxFact;
      var rainLF = 0.1 * rain;
      var lft = 1 + 96 * (0.002 * (1 - sunVis2) + 0.0104 * rainLF) - rainLF;
      ambMult *= lft; lr *= lft; lg *= lft; lb *= lft;
    }
    var dirShade;
    if (dim === 1) dirShade = 0.75 + Math.abs(NdotU + 0.5) * 0.16666;
    else dirShade = 0.75 + NdotU * 0.25;
    dirShade = dirShade * (1 - 0.1 * aE2) * (1 + 0.075 * aN);
    if (ow) {
      var eW = 1 + aE2 * 0.75;
      lr *= eW; lg *= eW; lb *= eW;
      var mixA = 0.05 * aN * lmY2;
      ar += (lr - ar) * mixA; ag += (lg - ag) * mixA; ab += (lb - ab) * mixA;
      var mN = 1 + Math.pow(noon, 20) * (aN * aN * 0.8 - aE2 * 0.2);
      lr *= mN; lg *= mN; lb *= mN;
    } else if (dim === 1) {
      dirShade *= dirShade;
      var a2 = aN * 0.5 + Math.max(-NdotU, 0); a2 *= a2;
      var add = a2 * (0.7 + 0.35 * vsB);
      ar += 0.15 * add; ag += 0.06 * add; ab += 0.01 * add;
    }
    var sr = lr * shadow + ar * ambMult, sg = lg * shadow + ag * ambMult, sb = lb * shadow + ab * ambMult;
    var f = Math.abs(dirShade);
    return [
      f * Math.sqrt(Math.max(br + sr * sr + minR, 0)),
      f * Math.sqrt(Math.max(bg + sg * sg + minG, 0)),
      f * Math.sqrt(Math.max(bb + sb * sb + minB, 0))
    ];
  }
  // 面光照入口：按相机空间面法线计算该面三通道乘数（写入 FACE_R/G/B）。
  function applyFaceLight(nx, ny, nz) {
    var fr = 256, fg = 256, fb = 256;
    if (GL_MODE === 2 && SP_VIEW && SP_VIEW.length >= 12) {
      var vv = SP_VIEW;
      // 相机空间法线转世界空间（view 是正交视图矩阵）
      var wx = vv[0] * nx + vv[1] * ny + vv[2] * nz;
      var wy = vv[4] * nx + vv[5] * ny + vv[6] * nz;
      var wz = vv[8] * nx + vv[9] * ny + vv[10] * nz;
      var fac = fxFaceFactorNoDir(wx, wy, wz);
      fr = Math.round(fac[0] * 256); fg = Math.round(fac[1] * 256); fb = Math.round(fac[2] * 256);
    } else {
      var dl0 = nx * GL_AX + ny * GL_AY + nz * GL_AZ; if (dl0 < 0) dl0 = 0;
      var dl1 = nx * GL_BX + ny * GL_BY + nz * GL_BZ; if (dl1 < 0) dl1 = 0;
      var shade = (GL_MODE === 1) ? (0.4 + 0.6 * (dl0 + dl1)) : (0.55 + 0.5 * (dl0 + dl1));
      if (shade > 1) shade = 1;
      var r = Math.round(shade * GL_LR * 256), g = Math.round(shade * GL_LG * 256), b = Math.round(shade * GL_LB * 256);
      fr = r; fg = g; fb = b;
    }
    FACE_R = fr > 256 ? 256 : (fr < 0 ? 0 : fr);
    FACE_G = fg > 256 ? 256 : (fg < 0 ? 0 : fg);
    FACE_B = fb > 256 ? 256 : (fb < 0 ? 0 : fb);
  }
  self.__TACZ_FACE_TEST = function (nx, ny, nz) {
    nx = +nx; ny = +ny; nz = +nz;
    if (!isFinite(nx) || !isFinite(ny) || !isFinite(nz)) { nx = 0; ny = 1; nz = 0; }
    var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= l; ny /= l; nz /= l;
    applyFaceLight(nx, ny, nz);
    return [FACE_R, FACE_G, FACE_B];
  };

  // 根矩阵行列式符号：第一人称/世界根矩阵 det=-1（镜像坐标系，剔除条件校准基准），
  // 改枪预览等右手系根矩阵 det=+1 时前后向叉积翻转，剔除条件必须同步翻转，否则会只画内壁背面。
  var ROOT_DET = -1;
  var OX = new Float64Array(6), OY = new Float64Array(6), OZ = new Float64Array(6), OU = new Float64Array(6), OV = new Float64Array(6);

  // 绘制一个四边形（顶点已在 CX/CY/CZ/CU/CV）：背面剔除 + 近平面裁剪 + 三角形光栅化（贴图原色）
  function drawQuadView(luts, tw, th, W, H, buf, zbuf, f, cx, cy, Lx, Ly, Lz, mipSel) {
    var NEAR = 0.05, allIn = true, allOut = true;
    for (var k = 0; k < 4; k++) { if (CZ[k] > NEAR) allOut = false; else allIn = false; }
    if (allOut) return 0;
    var ax = CX[1] - CX[0], ay = CY[1] - CY[0], az = CZ[1] - CZ[0];
    var bx = CX[2] - CX[0], by = CY[2] - CY[0], bz = CZ[2] - CZ[0];
    var nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    var nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (nl < 1e-12) return 0;
    nx /= nl; ny /= nl; nz /= nl;
    var mx = (CX[0] + CX[1] + CX[2] + CX[3]) * 0.25, my = (CY[0] + CY[1] + CY[2] + CY[3]) * 0.25, mz = (CZ[0] + CZ[1] + CZ[2] + CZ[3]) * 0.25;
    // 按根矩阵行列式决定外侧朝向：第一人称镜像根(det=-1)保留 dot>0，预览右手根(det=+1)保留 dot<0。
    if ((nx * mx + ny * my + nz * mz) * ROOT_DET >= 0) return 0;
    // 保留的叉积法线在镜像根（ROOT_DET=-1，第一人称/世界）下是朝向相机的内向法线，
    // 世界光照必须用背向相机的几何外向法线；乘 ROOT_DET 后与预览（det=+1）统一为外向法线。
    applyFaceLight(nx * ROOT_DET, ny * ROOT_DET, nz * ROOT_DET);
    var lv = 8;
    var uTw = mipSel ? mipSel.w : tw, uTh = mipSel ? mipSel.h : th, uLut = mipSel ? mipSel.d : null;
    if (FB.cur) {
      var dr = FB.cur;
      if (!allIn) { dr.x0 = 0; dr.y0 = 0; dr.x1 = W - 1; dr.y1 = H - 1; }
      else {
        var dmx0 = 1e9, dmx1 = -1e9, dmy0 = 1e9, dmy1 = -1e9;
        for (var dk = 0; dk < 4; dk++) {
          var dizk = 1 / CZ[dk], dsx = cx + CX[dk] * dizk * f, dsy = cy - CY[dk] * dizk * f;
          if (dsx < dmx0) dmx0 = dsx; if (dsx > dmx1) dmx1 = dsx;
          if (dsy < dmy0) dmy0 = dsy; if (dsy > dmy1) dmy1 = dsy;
        }
        var ix0 = Math.max(0, Math.floor(dmx0) - 1), ix1 = Math.min(W - 1, Math.ceil(dmx1) + 1);
        var iy0 = Math.max(0, Math.floor(dmy0) - 1), iy1 = Math.min(H - 1, Math.ceil(dmy1) + 1);
        if (ix0 <= ix1 && iy0 <= iy1) {
          if (ix0 < dr.x0) dr.x0 = ix0; if (ix1 > dr.x1) dr.x1 = ix1;
          if (iy0 < dr.y0) dr.y0 = iy0; if (iy1 > dr.y1) dr.y1 = iy1;
        }
      }
    }
    if (!allIn) {
      // Sutherland-Hodgman 近平面裁剪
      var n = 0;
      for (var i2 = 0; i2 < 4; i2++) {
        var j = (i2 + 1) & 3;
        var za = CZ[i2], zb = CZ[j], ina = za > NEAR, inb = zb > NEAR;
        if (ina) { OX[n] = CX[i2]; OY[n] = CY[i2]; OZ[n] = za; OU[n] = CU[i2]; OV[n] = CV[i2]; n++; }
        if (ina !== inb) {
          var t = (NEAR - za) / (zb - za);
          OX[n] = CX[i2] + (CX[j] - CX[i2]) * t; OY[n] = CY[i2] + (CY[j] - CY[i2]) * t; OZ[n] = NEAR;
          OU[n] = CU[i2] + (CU[j] - CU[i2]) * t; OV[n] = CV[i2] + (CV[j] - CV[i2]) * t; n++;
        }
      }
      if (n < 3) return 0;
      for (var q = 0; q < n; q++) {
        var iz = 1 / OZ[q];
        OX[q] = cx + OX[q] * iz * f; OY[q] = cy - OY[q] * iz * f; OZ[q] = iz;
      }
      for (var t2 = 1; t2 < n - 1; t2++)
        rasterTri(luts, OX[0], OY[0], OZ[0], OU[0], OV[0], OX[t2], OY[t2], OZ[t2], OU[t2], OV[t2], OX[t2 + 1], OY[t2 + 1], OZ[t2 + 1], OU[t2 + 1], OV[t2 + 1], lv, W, H, buf, zbuf, uTw, uTh, uLut);
      return 1;
    }
    var i0z = 1 / CZ[0], i1z = 1 / CZ[1], i2z = 1 / CZ[2], i3z = 1 / CZ[3];
    var s0x = cx + CX[0] * i0z * f, s0y = cy - CY[0] * i0z * f;
    var s1x = cx + CX[1] * i1z * f, s1y = cy - CY[1] * i1z * f;
    var s2x = cx + CX[2] * i2z * f, s2y = cy - CY[2] * i2z * f;
    var s3x = cx + CX[3] * i3z * f, s3y = cy - CY[3] * i3z * f;
    rasterTri(luts, s0x, s0y, i0z, CU[0], CV[0], s1x, s1y, i1z, CU[1], CV[1], s2x, s2y, i2z, CU[2], CV[2], lv, W, H, buf, zbuf, uTw, uTh, uLut);
    rasterTri(luts, s0x, s0y, i0z, CU[0], CV[0], s2x, s2y, i2z, CU[2], CV[2], s3x, s3y, i3z, CU[3], CV[3], lv, W, H, buf, zbuf, uTw, uTh, uLut);
    return 1;
  }

  // ---- 原版 BedrockAttachmentModel.renderSight 的模板缓冲流程（红点/全息分划） ----
  // ocular 只写 stencil（原版 colorMask=false、depthMask=false、STENCIL_GREATER/REPLACE，几何 mask 忽略贴图 alpha）；
  // division 用 STENCIL_EQUAL 绘制并 disableDepthTest（原版 renderDivisionOnly），不再手绘红圈。
  function exTriangles(f, cx, cy, W, H) {
    // 输入 CX/CY/CZ/CU/CV（4 顶点），近裁后扇形三角化，返回 [sx0,sy0,iz0,u0,v0,...] 平坦数组
    var allIn = true, anyIn = false, k;
    for (k = 0; k < 4; k++) { if (CZ[k] > 0.05) anyIn = true; else allIn = false; }
    if (!anyIn) return null;
    var n = 4, VX = [CX[0], CX[1], CX[2], CX[3]], VY = [CY[0], CY[1], CY[2], CY[3]], VZ = [CZ[0], CZ[1], CZ[2], CZ[3]];
    var VU = [CU[0], CU[1], CU[2], CU[3]], VV = [CV[0], CV[1], CV[2], CV[3]];
    if (!allIn) {
      var nx = [], ny = [], nz = [], nu = [], nv = [];
      for (var i = 0; i < 4; i++) {
        var j = (i + 1) & 3, za = VZ[i], zb = VZ[j], ina = za > 0.05, inb = zb > 0.05;
        if (ina) { nx.push(VX[i]); ny.push(VY[i]); nz.push(za); nu.push(VU[i]); nv.push(VV[i]); }
        if (ina !== inb) {
          var t = (0.05 - za) / (zb - za);
          nx.push(VX[i] + (VX[j] - VX[i]) * t); ny.push(VY[i] + (VY[j] - VY[i]) * t); nz.push(0.05);
          nu.push(VU[i] + (VU[j] - VU[i]) * t); nv.push(VV[i] + (VV[j] - VV[i]) * t);
        }
      }
      n = nx.length; if (n < 3) return null;
      VX = nx; VY = ny; VZ = nz; VU = nu; VV = nv;
    }
    var out = [];
    for (var q = 0; q < n; q++) {
      // 边缘上的点 iz=0 无贡献，跳过
    }
    var px = [], py = [], pz = [];
    for (var p = 0; p < n; p++) { var iz = 1 / VZ[p]; px.push(cx + VX[p] * iz * f); py.push(cy - VY[p] * iz * f); pz.push(iz); }
    for (var t2 = 1; t2 < n - 1; t2++) {
      out.push(px[0], py[0], pz[0], VU[0], VV[0], px[t2], py[t2], pz[t2], VU[t2], VV[t2], px[t2 + 1], py[t2 + 1], pz[t2 + 1], VU[t2 + 1], VV[t2 + 1]);
    }
    return out;
  }
  function rasterTriStencil(sx0, sy0, iz0, sx1, sy1, iz1, sx2, sy2, iz2, val, W, H, stbuf, zbuf) {
    var minx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
    var maxx = Math.min(W - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
    var miny = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
    var maxy = Math.min(H - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
    if (minx > maxx || miny > maxy) return;
    var area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
    if (!(Math.abs(area) > 1e-7)) return;
    var inv = 1 / area;
    var dw0x = (sy1 - sy2) * inv, dw0y = (sx2 - sx1) * inv;
    var dw1x = (sy2 - sy0) * inv, dw1y = (sx0 - sx2) * inv;
    var p0x = minx + 0.5, p0y = miny + 0.5;
    var w0row = ((sx1 - p0x) * (sy2 - p0y) - (sx2 - p0x) * (sy1 - p0y)) * inv;
    var w1row = ((sx2 - p0x) * (sy0 - p0y) - (sx0 - p0x) * (sy2 - p0y)) * inv;
    var diz0 = iz0 - iz2, diz1 = iz1 - iz2;
    var dizx = dw0x * diz0 + dw1x * diz1;
    var maxT = maxx - minx, eps = 1e-7;
    for (var y = miny; y <= maxy; y++) {
      var w0L = w0row + (y - miny) * dw0y, w1L = w1row + (y - miny) * dw1y;
      var t0 = 0, t1 = maxT, q;
      if (dw0x > 1e-12) { q = -(w0L + eps) / dw0x; if (q > t0) t0 = q; }
      else if (dw0x < -1e-12) { q = -(w0L + eps) / dw0x; if (q < t1) t1 = q; }
      else if (w0L < -eps) continue;
      if (dw1x > 1e-12) { q = -(w1L + eps) / dw1x; if (q > t0) t0 = q; }
      else if (dw1x < -1e-12) { q = -(w1L + eps) / dw1x; if (q < t1) t1 = q; }
      else if (w1L < -eps) continue;
      var c0 = 1 - w0L - w1L, c1 = -(dw0x + dw1x);
      if (c1 > 1e-12) { q = -(c0 + eps) / c1; if (q > t0) t0 = q; }
      else if (c1 < -1e-12) { q = -(c0 + eps) / c1; if (q < t1) t1 = q; }
      else if (c0 < -eps) continue;
      t0 = Math.ceil(t0); t1 = Math.floor(t1);
      if (t0 < 0) t0 = 0; if (t1 > maxT) t1 = maxT;
      if (t0 > t1) continue;
      var o = y * W + minx + t0;
      var w0 = w0L + t0 * dw0x, w1 = w1L + t0 * dw1x;
      var aiz = iz2 + w0 * diz0 + w1 * diz1;
      for (var t = t0; t <= t1; t++, o++, aiz += dizx) {
        if (aiz > zbuf[o] && val > stbuf[o]) stbuf[o] = val;
      }
    }
  }
  function rasterTriMasked(lut, sx0, sy0, iz0, u0, v0, sx1, sy1, iz1, u1, v1, sx2, sy2, iz2, u2, v2, maskVal, W, H, buf, stbuf, tw, th) {
    var minx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
    var maxx = Math.min(W - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
    var miny = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
    var maxy = Math.min(H - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
    if (minx > maxx || miny > maxy) return;
    var area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
    if (!(Math.abs(area) > 1e-7)) return;
    var inv = 1 / area;
    var dw0x = (sy1 - sy2) * inv, dw0y = (sx2 - sx1) * inv;
    var dw1x = (sy2 - sy0) * inv, dw1y = (sx0 - sx2) * inv;
    var p0x = minx + 0.5, p0y = miny + 0.5;
    var w0row = ((sx1 - p0x) * (sy2 - p0y) - (sx2 - p0x) * (sy1 - p0y)) * inv;
    var w1row = ((sx2 - p0x) * (sy0 - p0y) - (sx0 - p0x) * (sy2 - p0y)) * inv;
    var diz0 = iz0 - iz2, diz1 = iz1 - iz2;
    var duz0 = u0 * iz0 - u2 * iz2, duz1 = u1 * iz1 - u2 * iz2;
    var dvz0 = v0 * iz0 - v2 * iz2, dvz1 = v1 * iz1 - v2 * iz2;
    var uz2 = u2 * iz2, vz2 = v2 * iz2;
    var dizx = dw0x * diz0 + dw1x * diz1;
    var duzx = dw0x * duz0 + dw1x * duz1, dvzx = dw0x * dvz0 + dw1x * dvz1;
    var duzy = dw0y * duz0 + dw1y * duz1, dvzy = dw0y * dvz0 + dw1y * dvz1;
    var maxT = maxx - minx, eps = 1e-7;
    for (var y = miny; y <= maxy; y++) {
      var w0L = w0row + (y - miny) * dw0y, w1L = w1row + (y - miny) * dw1y;
      var t0 = 0, t1 = maxT, q;
      if (dw0x > 1e-12) { q = -(w0L + eps) / dw0x; if (q > t0) t0 = q; }
      else if (dw0x < -1e-12) { q = -(w0L + eps) / dw0x; if (q < t1) t1 = q; }
      else if (w0L < -eps) continue;
      if (dw1x > 1e-12) { q = -(w1L + eps) / dw1x; if (q > t0) t0 = q; }
      else if (dw1x < -1e-12) { q = -(w1L + eps) / dw1x; if (q < t1) t1 = q; }
      else if (w1L < -eps) continue;
      var c0 = 1 - w0L - w1L, c1 = -(dw0x + dw1x);
      if (c1 > 1e-12) { q = -(c0 + eps) / c1; if (q > t0) t0 = q; }
      else if (c1 < -1e-12) { q = -(c0 + eps) / c1; if (q < t1) t1 = q; }
      else if (c0 < -eps) continue;
      t0 = Math.ceil(t0); t1 = Math.floor(t1);
      if (t0 < 0) t0 = 0; if (t1 > maxT) t1 = maxT;
      if (t0 > t1) continue;
      var o = y * W + minx + t0;
      var w0 = w0L + t0 * dw0x, w1 = w1L + t0 * dw1x;
      var aiz = iz2 + w0 * diz0 + w1 * diz1;
      var auz = uz2 + w0 * duz0 + w1 * duz1;
      var avz = vz2 + w0 * dvz0 + w1 * dvz1;
      for (var t = t0; t <= t1; t++, o++, aiz += dizx, auz += duzx, avz += dvzx) {
        if (stbuf[o] === maskVal) {
          var invz = 1 / aiz;
          var tx = ((auz * invz) * tw) | 0, ty = ((avz * invz) * th) | 0;
          if (tx < 0) tx = 0; else if (tx >= tw) tx = tw - 1;
          if (ty < 0) ty = 0; else if (ty >= th) ty = th - 1;
          var c = lut[ty * tw + tx];
          if (c) buf[o] = c;
        }
      }
    }
  }
  function drawSightExtras(fl, sbi, cmats, meta, f, cx, cy, RW, RH, buf, zbuf, stbuf) {
    if (!fl || !fl.sight || !fl.luts || !fl.tw || !fl.th) return;
    var oc = fl.sight.oc || [], dv = fl.sight.div || [];
    if (!oc.length || !dv.length) return;
    var m = sbi * 12;
    var a0 = cmats[m], a1 = cmats[m + 1], a2 = cmats[m + 2], a3 = cmats[m + 3];
    var b0 = cmats[m + 4], b1 = cmats[m + 5], b2 = cmats[m + 6], b3 = cmats[m + 7];
    var c0 = cmats[m + 8], c1 = cmats[m + 9], c2 = cmats[m + 10], c3 = cmats[m + 11];
    var sgDx = 0, sgDy = 0, sgDz = 0;
    var luts = fl.luts, tw = fl.tw, th = fl.th, lut = luts[8] || luts[0];
    stbuf.fill(0);
    // 1) renderOcularStencil(isScope=false)：从后往前，STENCIL_GREATER 写入 i+1（等价于保留最大索引）
    for (var oi = oc.length - 1; oi >= 0; oi--) {
      if (oc[oi].scope) continue;
      var ov = oc[oi].v, ouk = oc[oi].u, onp = (ov.length / 12) | 0;
      for (var op = 0; op < onp; op++) {
        var ovo = op * 12;
        for (var k = 0; k < 4; k++) {
          var vx = ov[ovo + k * 3] + sgDx, vy = ov[ovo + k * 3 + 1] + sgDy, vz = ov[ovo + k * 3 + 2] + sgDz;
          CX[k] = a0 * vx + a1 * vy + a2 * vz + a3;
          CY[k] = b0 * vx + b1 * vy + b2 * vz + b3;
          CZ[k] = c0 * vx + c1 * vy + c2 * vz + c3;
        }
        var tr = exTriangles(f, cx, cy, RW, RH);
        if (tr) for (var ti = 0; ti < tr.length; ti += 15)
          rasterTriStencil(tr[ti], tr[ti + 1], tr[ti + 2], tr[ti + 5], tr[ti + 6], tr[ti + 7], tr[ti + 10], tr[ti + 11], tr[ti + 12], oi + 1, RW, RH, stbuf, zbuf);
      }
    }
    // 2) renderDivisionOnly：STENCIL_EQUAL i+1，disableDepthTest（不测试也不写 zbuf）
    for (var di = 0; di < dv.length; di++) {
      var maskVal = di + 1;
      var dvv = dv[di].v, duu = dv[di].u, dnp = (dvv.length / 12) | 0;
      for (var dp = 0; dp < dnp; dp++) {
        var dvo = dp * 12, duo = dp * 8;
        for (var k2 = 0; k2 < 4; k2++) {
          var vx2 = dvv[dvo + k2 * 3] + sgDx, vy2 = dvv[dvo + k2 * 3 + 1] + sgDy, vz2 = dvv[dvo + k2 * 3 + 2] + sgDz;
          CX[k2] = a0 * vx2 + a1 * vy2 + a2 * vz2 + a3;
          CY[k2] = b0 * vx2 + b1 * vy2 + b2 * vz2 + b3;
          CZ[k2] = c0 * vx2 + c1 * vy2 + c2 * vz2 + c3;
          CU[k2] = duu[duo + k2 * 2]; CV[k2] = duu[duo + k2 * 2 + 1];
        }
        var tr2 = exTriangles(f, cx, cy, RW, RH);
        if (tr2) {
          // 更新脏矩形（扩展一点避免边缘残留）
          var mnx = RW, mxx = -1, mny = RH, mxy = -1;
          for (var q2 = 0; q2 < tr2.length; q2 += 5) { if (tr2[q2] < mnx) mnx = tr2[q2]; if (tr2[q2] > mxx) mxx = tr2[q2]; if (tr2[q2 + 1] < mny) mny = tr2[q2 + 1]; if (tr2[q2 + 1] > mxy) mxy = tr2[q2 + 1]; }
          var drc = FB.cur;
          if (drc && mxx >= 0) {
            var ix0 = Math.max(0, Math.floor(mnx) - 1), ix1 = Math.min(RW - 1, Math.ceil(mxx) + 1);
            var iy0 = Math.max(0, Math.floor(mny) - 1), iy1 = Math.min(RH - 1, Math.ceil(mxy) + 1);
            if (ix0 < drc.x0) drc.x0 = ix0; if (ix1 > drc.x1) drc.x1 = ix1;
            if (iy0 < drc.y0) drc.y0 = iy0; if (iy1 > drc.y1) drc.y1 = iy1;
          }
          for (var tj = 0; tj < tr2.length; tj += 15)
            rasterTriMasked(lut, tr2[tj], tr2[tj + 1], tr2[tj + 2], tr2[tj + 3], tr2[tj + 4], tr2[tj + 5], tr2[tj + 6], tr2[tj + 7], tr2[tj + 8], tr2[tj + 9], tr2[tj + 10], tr2[tj + 11], tr2[tj + 12], tr2[tj + 13], tr2[tj + 14], maskVal, RW, RH, buf, stbuf, tw, th);
        }
      }
    }
  }

  // 原版 BedrockAttachmentModel.renderScope 的模板测试绘制（倍镜：scope_scout / scope_standard_8x）
  // 顺序：ocular_ring → 写 ocular 模板 → scope_body(stencil!=1) → 反转半径 80*aimingProgress 圆 → ocular 遮罩(stencil==1) → division(stencil==254)
  function rasterTriMaskedZ(lut, sx0, sy0, iz0, u0, v0, sx1, sy1, iz1, u1, v1, sx2, sy2, iz2, u2, v2, maskVal, W, H, buf, stbuf, zbuf, useDepth, tw, th) {
    var minx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2))), maxx = Math.min(W - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
    var miny = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2))), maxy = Math.min(H - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
    if (minx > maxx || miny > maxy) return;
    var area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
    if (!(Math.abs(area) > 1e-7)) return;
    var inv = 1 / area;
    var dw0x = (sy1 - sy2) * inv, dw0y = (sx2 - sx1) * inv, dw1x = (sy2 - sy0) * inv, dw1y = (sx0 - sx2) * inv;
    var p0x = minx + 0.5, p0y = miny + 0.5;
    var w0row = ((sx1 - p0x) * (sy2 - p0y) - (sx2 - p0x) * (sy1 - p0y)) * inv;
    var w1row = ((sx2 - p0x) * (sy0 - p0y) - (sx0 - p0x) * (sy2 - p0y)) * inv;
    var diz0 = iz0 - iz2, diz1 = iz1 - iz2, duz0 = u0 * iz0 - u2 * iz2, duz1 = u1 * iz1 - u2 * iz2, dvz0 = v0 * iz0 - v2 * iz2, dvz1 = v1 * iz1 - v2 * iz2;
    var uz2 = u2 * iz2, vz2 = v2 * iz2;
    var dizx = dw0x * diz0 + dw1x * diz1, dizy = dw0y * diz0 + dw1y * diz1;
    var duzx = dw0x * duz0 + dw1x * duz1, duzy = dw0y * duz0 + dw1y * duz1;
    var dvzx = dw0x * dvz0 + dw1x * dvz1, dvzy = dw0y * dvz0 + dw1y * dvz1;
    var maxT = maxx - minx, eps = 1e-7;
    for (var y = miny; y <= maxy; y++) {
      var w0L = w0row + (y - miny) * dw0y, w1L = w1row + (y - miny) * dw1y;
      var t0 = 0, t1 = maxT, q;
      if (dw0x > 1e-12) { q = -(w0L + eps) / dw0x; if (q > t0) t0 = q; } else if (dw0x < -1e-12) { q = -(w0L + eps) / dw0x; if (q < t1) t1 = q; } else if (w0L < -eps) continue;
      if (dw1x > 1e-12) { q = -(w1L + eps) / dw1x; if (q > t0) t0 = q; } else if (dw1x < -1e-12) { q = -(w1L + eps) / dw1x; if (q < t1) t1 = q; } else if (w1L < -eps) continue;
      var c0 = 1 - w0L - w1L, c1 = -(dw0x + dw1x);
      if (c1 > 1e-12) { q = -(c0 + eps) / c1; if (q > t0) t0 = q; } else if (c1 < -1e-12) { q = -(c0 + eps) / c1; if (q < t1) t1 = q; } else if (c0 < -eps) continue;
      t0 = Math.ceil(t0); t1 = Math.floor(t1);
      if (t0 < 0) t0 = 0; if (t1 > maxT) t1 = maxT;
      if (t0 > t1) continue;
      var o = y * W + minx + t0, w0 = w0L + t0 * dw0x, w1 = w1L + t0 * dw1x;
      var aiz = iz2 + w0 * diz0 + w1 * diz1, auz = uz2 + w0 * duz0 + w1 * duz1, avz = vz2 + w0 * dvz0 + w1 * dvz1;
      for (var t = t0; t <= t1; t++, o++, aiz += dizx, auz += duzx, avz += dvzx) {
        if (stbuf[o] === maskVal && (!useDepth || aiz > zbuf[o])) {
          var invz = 1 / aiz, tx = ((auz * invz) * tw) | 0, ty = ((avz * invz) * th) | 0;
          if (tx < 0) tx = 0; else if (tx >= tw) tx = tw - 1;
          if (ty < 0) ty = 0; else if (ty >= th) ty = th - 1;
          var c = lut[ty * tw + tx];
          if (c) { buf[o] = c; if (useDepth) zbuf[o] = aiz; }
        }
      }
    }
  }
  // 原版 BedrockAttachmentModel 构造器：取用于镜片圆/分划的 ocular（混合瞄具优先 ocular_scope）
  function attScopeOcularFl(fl, ameta) {
    if (!fl || !fl.sight || !fl.sight.oc || !fl.sight.oc.length) return null;
    var oc = fl.sight.oc;
    if (ameta && ameta.scope && ameta.sight) {
      for (var i = 0; i < oc.length; i++) if (oc[i].scope) return oc[i];
    }
    for (var j = 0; j < oc.length; j++) if (!oc[j].scope) return oc[j];
    return oc[0];
  }
  // 原版 getBedrockPartCenter：取 ocular 骨骼变换后的原点；无 pivot 时退化为 geometry 包围中心
  // off：导轨适配器 mount_offset（槽位骨骼局部坐标），与附件绘制时的 cmats 平移一致，否则镜内放大会停在旧槽位
  function attOcularCenter(oc, cmats, sbi, f, cx, cy, off) {
    var m = sbi * 12;
    var a0 = cmats[m], a1 = cmats[m + 1], a2 = cmats[m + 2], a3 = cmats[m + 3];
    var b0 = cmats[m + 4], b1 = cmats[m + 5], b2 = cmats[m + 6], b3 = cmats[m + 7];
    var c0 = cmats[m + 8], c1 = cmats[m + 9], c2 = cmats[m + 10], c3 = cmats[m + 11];
    var ox = off ? off[0] : 0, oy = off ? off[1] : 0, oz = off ? off[2] : 0;
    if (oc.pivot && oc.pivot.length >= 3) {
      var pv = oc.pivot;
      var px = a0 * (pv[0] + ox) + a1 * (pv[1] + oy) + a2 * (pv[2] + oz) + a3;
      var py = b0 * (pv[0] + ox) + b1 * (pv[1] + oy) + b2 * (pv[2] + oz) + b3;
      var pz = c0 * (pv[0] + ox) + c1 * (pv[1] + oy) + c2 * (pv[2] + oz) + c3;
      if (pz > 0.05) return { x: cx + px / pz * f, y: cy - py / pz * f, z: pz };
    }
    var ocv = oc.v, ocn = (ocv.length / 12) | 0;
    var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, zsum = 0, zn = 0;
    for (var p = 0; p < ocn; p++) {
      var vo = p * 12;
      for (var k = 0; k < 4; k++) {
        var vx = ocv[vo + k * 3] + ox, vy = ocv[vo + k * 3 + 1] + oy, vz = ocv[vo + k * 3 + 2] + oz;
        var vpx = a0 * vx + a1 * vy + a2 * vz + a3;
        var vpy = b0 * vx + b1 * vy + b2 * vz + b3;
        var vpz = c0 * vx + c1 * vy + c2 * vz + c3;
        if (vpz > 0.05) {
          var sx = cx + vpx / vpz * f, sy = cy - vpy / vpz * f;
          if (sx < minx) minx = sx; if (sx > maxx) maxx = sx;
          if (sy < miny) miny = sy; if (sy > maxy) maxy = sy;
          zsum += vpz; zn++;
        }
      }
    }
    if (!zn) return null;
    return { x: (minx + maxx) * 0.5, y: (miny + maxy) * 0.5, z: zsum / zn };
  }
  // 原版 ScopeLensRenderer 镜片覆盖区域：圆形模板反转只作用在 ocular 模板像素上，
  // 因此被主世界覆盖/需要让枪身透出的区域 = circle ∩ ocular 几何（用屏幕掩码精确表达）
  function buildLensClipMask(oc, sbi, cmats, f, cx, cy, RW, RH, circle, off) {
    if (!CLIP_MASK_BUF || CLIP_MASK_W !== RW || CLIP_MASK_H !== RH) {
      CLIP_MASK_BUF = new Uint8Array(RW * RH); CLIP_MASK_W = RW; CLIP_MASK_H = RH;
    }
    var mask = CLIP_MASK_BUF; mask.fill(0);
    CLIP_MASK_RECT = null;
    if (!oc || !oc.v || !(circle.r2 > 0)) return mask;
    var mnx = RW, mny = RH, mxx = -1, mxy = -1, mcnt = 0, mmaxR = 0;
    var m = sbi * 12;
    var a0 = cmats[m], a1 = cmats[m + 1], a2 = cmats[m + 2], a3 = cmats[m + 3];
    var b0 = cmats[m + 4], b1 = cmats[m + 5], b2 = cmats[m + 6], b3 = cmats[m + 7];
    var c0 = cmats[m + 8], c1 = cmats[m + 9], c2 = cmats[m + 10], c3 = cmats[m + 11];
    var vv = oc.v, n = (vv.length / 12) | 0;
    var ox = off ? off[0] : 0, oy = off ? off[1] : 0, oz = off ? off[2] : 0;
    var rad = Math.sqrt(circle.r2), circX = circle.x, circY = circle.y;
    for (var pi = 0; pi < n; pi++) {
      var vo = pi * 12;
      for (var k = 0; k < 4; k++) {
        var vx = vv[vo + k * 3] + ox, vy = vv[vo + k * 3 + 1] + oy, vz = vv[vo + k * 3 + 2] + oz;
        CX[k] = a0 * vx + a1 * vy + a2 * vz + a3;
        CY[k] = b0 * vx + b1 * vy + b2 * vz + b3;
        CZ[k] = c0 * vx + c1 * vy + c2 * vz + c3;
        CU[k] = 0; CV[k] = 0;
      }
      var tr = exTriangles(f, cx, cy, RW, RH);
      if (!tr) continue;
      for (var ti = 0; ti < tr.length; ti += 15) {
        var sx0 = tr[ti], sy0 = tr[ti + 1], sx1 = tr[ti + 5], sy1 = tr[ti + 6], sx2 = tr[ti + 10], sy2 = tr[ti + 11];
        var minx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)), Math.floor(circX - rad));
        var maxx = Math.min(RW - 1, Math.ceil(Math.max(sx0, sx1, sx2)), Math.ceil(circX + rad));
        var miny = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)), Math.floor(circY - rad));
        var maxy = Math.min(RH - 1, Math.ceil(Math.max(sy0, sy1, sy2)), Math.ceil(circY + rad));
        if (minx > maxx || miny > maxy) continue;
        var area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
        if (!(Math.abs(area) > 1e-7)) continue;
        var inv = 1 / area;
        for (var yy = miny; yy <= maxy; yy++) {
          var py = yy + 0.5, dy = py - circY, dy2 = dy * dy, row = yy * RW;
          if (dy2 > circle.r2) continue;
          var dxMax = Math.sqrt(circle.r2 - dy2);
          var xa = Math.max(minx, Math.ceil(circX - dxMax - 0.5));
          var xb = Math.min(maxx, Math.floor(circX + dxMax - 0.5));
          for (var xx = xa; xx <= xb; xx++) {
            var px = xx + 0.5, dx = px - circX;
            if (dx * dx + dy2 > circle.r2) continue;
            var w0 = ((sx1 - px) * (sy2 - py) - (sx2 - px) * (sy1 - py)) * inv;
            var w1 = ((sx2 - px) * (sy0 - py) - (sx0 - px) * (sy2 - py)) * inv;
            if (w0 >= -1e-5 && w1 >= -1e-5 && w0 + w1 <= 1 + 1e-5) {
              if (!mask[row + xx]) {
                mcnt++;
                var rrN = Math.sqrt(dx * dx + dy2) / (rad || 1); if (rrN > mmaxR) mmaxR = rrN;
              }
              mask[row + xx] = 1;
              if (xx < mnx) mnx = xx; if (xx > mxx) mxx = xx;
              if (yy < mny) mny = yy; if (yy > mxy) mxy = yy;
            }
          }
        }
      }
    }
    if (mxx >= mnx && mxy >= mny) {
      // 裁切到掩码包围盒并加 1px 透明边，供核心 PiP 合成以 RGBA 纹理精确裁剪（避免溢出倍镜显示框）
      var mx0 = Math.max(0, mnx - 1), my0 = Math.max(0, mny - 1);
      var mx1 = Math.min(RW - 1, mxx + 1), my1 = Math.min(RH - 1, mxy + 1);
      var mw = mx1 - mx0 + 1, mh = my1 - my0 + 1, need = mw * mh * 4;
      if (!CLIP_MASK_PACK || CLIP_MASK_PACK.length < need) CLIP_MASK_PACK = new Uint8Array(need);
      var pack = CLIP_MASK_PACK;
      pack.fill(0, 0, need);
      for (var py = mny; py <= mxy; py++) {
        var srow = py * RW + mnx, drow = ((py - my0) * mw + (mnx - mx0)) * 4;
        for (var px = mnx; px <= mxx; px++, srow++, drow += 4) {
          if (mask[srow]) { pack[drow] = 255; pack[drow + 1] = 255; pack[drow + 2] = 255; pack[drow + 3] = 255; }
        }
      }
      CLIP_MASK_RECT = { data: pack, wpx: mw, hpx: mh, x: mx0 / RW, y: my0 / RH, w: mw / RW, h: mh / RH, empty: false, pixels: mcnt, maxR: mmaxR };
    } else {
      CLIP_MASK_RECT = { data: null, wpx: 0, hpx: 0, x: 0, y: 0, w: 0, h: 0, empty: true, pixels: 0, maxR: 0 };
    }
    return mask;
  }

  // 原版 BedrockAttachmentModel 第一人称倍镜流程：
  // renderScope：ring(ALWAYS) → renderOcularStencil(false) → body(EQUAL 0) → ocularAndDivision(selective=false)
  // renderBoth ：ring(ALWAYS) → renderOcularStencil(true) → body(EQUAL 0) → renderOcularStencil(false)
  //              → ocularAndDivision(selective=true)（scope ocular 只画圆内分划；sight ocular 画眼内分划，不画外圈遮罩）
  function drawScopeExtras(fl, sbi, cmats, meta, f, cx, cy, RW, RH, buf, zbuf, stbuf, aimProg) {
    if (!fl || !fl.sight || !fl.sight.ring || !fl.sight.body || !fl.luts) return 0;
    var ocA = fl.sight.oc || [], divA = fl.sight.div || [];
    if (!ocA.length || !divA.length) return 0;
    var isBoth = !!(meta && meta.scope && meta.sight);
    var m = sbi * 12;
    var a0 = cmats[m], a1 = cmats[m + 1], a2 = cmats[m + 2], a3 = cmats[m + 3];
    var b0 = cmats[m + 4], b1 = cmats[m + 5], b2 = cmats[m + 6], b3 = cmats[m + 7];
    var c0 = cmats[m + 8], c1 = cmats[m + 9], c2 = cmats[m + 10], c3 = cmats[m + 11];
    var spDx = 0, spDy = 0, spDz = 0;
    var luts = fl.luts, tw = fl.tw, th = fl.th, lut = luts[8] || luts[0];
    var Lx = 0.35, Ly = 0.75, Lz = -0.55, Ln = Math.sqrt(Lx * Lx + Ly * Ly + Lz * Lz);
    Lx /= Ln; Ly /= Ln; Lz /= Ln;
    var drawn = 0;
    function setQ(comp, pi) {
      var vo = pi * 12, uo = pi * 8, vv = comp.v, uu = comp.u;
      for (var kk = 0; kk < 4; kk++) {
        var vx = vv[vo + kk * 3] + spDx, vy = vv[vo + kk * 3 + 1] + spDy, vz = vv[vo + kk * 3 + 2] + spDz;
        CX[kk] = a0 * vx + a1 * vy + a2 * vz + a3;
        CY[kk] = b0 * vx + b1 * vy + b2 * vz + b3;
        CZ[kk] = c0 * vx + c1 * vy + c2 * vz + c3;
        CU[kk] = uu[uo + kk * 2]; CV[kk] = uu[uo + kk * 2 + 1];
      }
    }
    function drawComp(comp) {
      var n = (comp.v.length / 12) | 0;
      for (var pi = 0; pi < n; pi++) {
        setQ(comp, pi);
        drawn += drawQuadView(luts, tw, th, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz, pickMip(fl.mipLevels, CX, CY, CZ, CU, CV, f, tw, th));
      }
    }
    function compTris(comp) {
      var out = [], n = (comp.v.length / 12) | 0;
      for (var pi = 0; pi < n; pi++) {
        setQ(comp, pi);
        var tr = exTriangles(f, cx, cy, RW, RH);
        if (tr) for (var i = 0; i < tr.length; i++) out.push(tr[i]);
      }
      return out;
    }
    function drawMasked(comp, maskVal, useDepth) {
      var trAll = compTris(comp), rec = FB.cur;
      if (rec && trAll.length) {
        var mnx = RW, mxx = -1, mny = RH, mxy = -1;
        for (var q2 = 0; q2 < trAll.length; q2 += 5) { var qx = trAll[q2], qy = trAll[q2 + 1]; if (qx < mnx) mnx = qx; if (qx > mxx) mxx = qx; if (qy < mny) mny = qy; if (qy > mxy) mxy = qy; }
        if (mxx >= 0) {
          var rx0 = Math.max(0, Math.floor(mnx) - 1), rx1 = Math.min(RW - 1, Math.ceil(mxx) + 1), ry0 = Math.max(0, Math.floor(mny) - 1), ry1 = Math.min(RH - 1, Math.ceil(mxy) + 1);
          if (rx0 < rec.x0) rec.x0 = rx0; if (rx1 > rec.x1) rec.x1 = rx1; if (ry0 < rec.y0) rec.y0 = ry0; if (ry1 > rec.y1) rec.y1 = ry1;
        }
      }
      for (var tj = 0; tj < trAll.length; tj += 15)
        rasterTriMaskedZ(lut, trAll[tj], trAll[tj + 1], trAll[tj + 2], trAll[tj + 3], trAll[tj + 4], trAll[tj + 5], trAll[tj + 6], trAll[tj + 7], trAll[tj + 8], trAll[tj + 9], trAll[tj + 10], trAll[tj + 11], trAll[tj + 12], trAll[tj + 13], trAll[tj + 14], maskVal, RW, RH, buf, stbuf, zbuf, useDepth, tw, th);
    }
    // 原版 renderOcularStencil：colorMask=false/depthMask=false/REPLACE，从后往前 STENCIL_GREATER 写 i+1
    function writeStencilOcular(isScope) {
      for (var oi = ocA.length - 1; oi >= 0; oi--) {
        if (!!ocA[oi].scope !== isScope) continue;
        var tris = compTris(ocA[oi]);
        for (var ti = 0; ti < tris.length; ti += 15)
          rasterTriStencil(tris[ti], tris[ti + 1], tris[ti + 2], tris[ti + 5], tris[ti + 6], tris[ti + 7], tris[ti + 10], tris[ti + 11], tris[ti + 12], oi + 1, RW, RH, stbuf, zbuf);
      }
    }
    // 原版 renderOcularAndDivision 的圆形模板反转：stencilOp INVERT，stencilFunc EQUAL i+1，
    // 半径 rad = 80 * aimingProgress，中心为 getBedrockPartCenter(ocular path)
    function invertOcularCircle(oi) {
      var cen = attOcularCenter(ocA[oi], cmats, sbi, f, cx, cy);
      if (!cen) return;
      var radPx = 80 * Math.max(0, Math.min(1, aimProg || 0)) * f / Math.max(0.05, cen.z * 16 * 90);
      if (radPx <= 0.5) return;
      var maskVal = oi + 1, invVal = (~(oi + 1)) & 255;
      var rr2 = radPx * radPx, ix0 = Math.max(0, Math.floor(cen.x - radPx)), ix1 = Math.min(RW - 1, Math.ceil(cen.x + radPx));
      var iy0 = Math.max(0, Math.floor(cen.y - radPx)), iy1 = Math.min(RH - 1, Math.ceil(cen.y + radPx));
      for (var yy = iy0; yy <= iy1; yy++) {
        var dy = yy + 0.5 - cen.y, dy2 = dy * dy, row = yy * RW;
        for (var xx = ix0; xx <= ix1; xx++) {
          var dx = xx + 0.5 - cen.x;
          if (dx * dx + dy2 <= rr2 && stbuf[row + xx] === maskVal) stbuf[row + xx] = invVal;
        }
      }
    }
    stbuf.fill(0);
    ST_FILTER = null; ST_MODE = 0;
    // 1) 目镜外环（stencil ALWAYS）
    drawComp(fl.sight.ring);
    if (isBoth) {
      // 2) renderOcularStencil(true)：只渲染 ocular_scope*
      writeStencilOcular(true);
      // 3) 镜身 stencil EQUAL 0
      ST_FILTER = stbuf; ST_MODE = 1; ST_VAL = 0;
      drawComp(fl.sight.body);
      ST_FILTER = null; ST_MODE = 0;
      // 4) renderOcularStencil(false)：渲染 ocular_sight / ocular
      writeStencilOcular(false);
      // 5) renderOcularAndDivision(selective=true)
      for (var ii = 0; ii < ocA.length; ii++) if (ocA[ii].scope) invertOcularCircle(ii);
      var limB = Math.min(ocA.length, divA.length);
      for (var bi = 0; bi < limB; bi++) {
        if (!ocA[bi].scope) {
          // 非 scope ocular：只画眼内分划（不反转圆、不画遮罩）
          drawMasked(divA[bi], bi + 1, true);
        } else {
          // scope ocular：圆外黑色遮罩(stencil==i+1) + 圆内分划(stencil==~i-1)
          drawMasked(ocA[bi], bi + 1, true);
          drawMasked(divA[bi], (~(bi + 1)) & 255, true);
        }
      }
    } else {
      // renderScope
      writeStencilOcular(false);
      ST_FILTER = stbuf; ST_MODE = 1; ST_VAL = 0;
      drawComp(fl.sight.body);
      ST_FILTER = null; ST_MODE = 0;
      for (var k2 = 0; k2 < ocA.length; k2++) invertOcularCircle(k2);
      var limA = Math.min(ocA.length, divA.length);
      for (var di = 0; di < limA; di++) {
        drawMasked(ocA[di], di + 1, true);
        drawMasked(divA[di], (~(di + 1)) & 255, true);
      }
    }
    ST_FILTER = null; ST_MODE = 0;
    return drawn;
  }

  // 激光光束（原版 BeamRenderer 同款：laser_pos 骨骼局部 -Z 方向，长 len、半宽 width/2 的 4 面方柱，
  // 端点渐隐；加减色混合 + 软件深度缓冲测试，枪身/手臂在前时会正确遮挡，投影粗细随距离/预览缩放自动变化）
  function rasterLaserTri(p0, p1, p2, lr, lg, lb, f, cx, cy, RW, RH, buf, zbuf, cur) {
    var iz0 = 1 / p0[2], iz1 = 1 / p1[2], iz2 = 1 / p2[2];
    var sx0 = cx + p0[0] * iz0 * f, sy0 = cy - p0[1] * iz0 * f;
    var sx1 = cx + p1[0] * iz1 * f, sy1 = cy - p1[1] * iz1 * f;
    var sx2 = cx + p2[0] * iz2 * f, sy2 = cy - p2[1] * iz2 * f;
    var minx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
    var maxx = Math.min(RW - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
    var miny = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
    var maxy = Math.min(RH - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
    if (minx > maxx || miny > maxy) return 0;
    var area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
    if (!(Math.abs(area) > 1e-7)) return 0;
    var inv = 1 / area;
    var dw0x = (sy1 - sy2) * inv, dw0y = (sx2 - sx1) * inv;
    var dw1x = (sy2 - sy0) * inv, dw1y = (sx0 - sx2) * inv;
    var p0x = minx + 0.5, p0y = miny + 0.5;
    var w0row = ((sx1 - p0x) * (sy2 - p0y) - (sx2 - p0x) * (sy1 - p0y)) * inv;
    var w1row = ((sx2 - p0x) * (sy0 - p0y) - (sx0 - p0x) * (sy2 - p0y)) * inv;
    var diz0 = iz0 - iz2, diz1 = iz1 - iz2;
    var az0 = p0[3] * iz0, az1 = p1[3] * iz1, az2 = p2[3] * iz2;
    var daz0 = az0 - az2, daz1 = az1 - az2;
    var dizx = dw0x * diz0 + dw1x * diz1, dizy = dw0y * diz0 + dw1y * diz1;
    var dazx = dw0x * daz0 + dw1x * daz1, dazy = dw0y * daz0 + dw1y * daz1;
    var maxT = maxx - minx, eps = 1e-7, wrote = 0;
    for (var y = miny; y <= maxy; y++) {
      var dy = y - miny, w0L = w0row + dy * dw0y, w1L = w1row + dy * dw1y;
      var t0 = 0, t1 = maxT, q;
      if (dw0x > 1e-12) { q = -(w0L + eps) / dw0x; if (q > t0) t0 = q; }
      else if (dw0x < -1e-12) { q = -(w0L + eps) / dw0x; if (q < t1) t1 = q; }
      else if (w0L < -eps) continue;
      if (dw1x > 1e-12) { q = -(w1L + eps) / dw1x; if (q > t0) t0 = q; }
      else if (dw1x < -1e-12) { q = -(w1L + eps) / dw1x; if (q < t1) t1 = q; }
      else if (w1L < -eps) continue;
      var c0 = 1 - w0L - w1L, c1 = -(dw0x + dw1x);
      if (c1 > 1e-12) { q = -(c0 + eps) / c1; if (q > t0) t0 = q; }
      else if (c1 < -1e-12) { q = -(c0 + eps) / c1; if (q < t1) t1 = q; }
      else if (c0 < -eps) continue;
      t0 = Math.ceil(t0); t1 = Math.floor(t1);
      if (t0 < 0) t0 = 0; if (t1 > maxT) t1 = maxT;
      if (t0 > t1) continue;
      var o = y * RW + minx + t0;
      var w0 = w0L + t0 * dw0x, w1 = w1L + t0 * dw1x;
      var aiz = iz2 + w0 * diz0 + w1 * diz1;
      var aaz = az2 + w0 * daz0 + w1 * daz1;
      for (var t = t0; t <= t1; t++, o++) {
        if (aiz > zbuf[o]) {
          var al = aaz / aiz;
          if (al > 1) al = 1;
          if (al > 0.002) {
            var dst = buf[o];
            var dr = dst & 255, dg = (dst >>> 8) & 255, db = (dst >>> 16) & 255;
            var nr = (dr + lr * al) | 0, ng = (dg + lg * al) | 0, nb = (db + lb * al) | 0;
            if (nr > 255) nr = 255; if (ng > 255) ng = 255; if (nb > 255) nb = 255;
            buf[o] = (0xFF000000 | (nb << 16) | (ng << 8) | nr) >>> 0;
            wrote++;
          }
        }
        aiz += dizx; aaz += dazx;
      }
    }
    if (wrote) {
      if (minx < cur.x0) cur.x0 = minx; if (maxx > cur.x1) cur.x1 = maxx;
      if (miny < cur.y0) cur.y0 = miny; if (maxy > cur.y1) cur.y1 = maxy;
    }
    return wrote;
  }
  function drawLaserBeam3D(cmats, lbi, color, len, width, bx, by, bz, f, cx, cy, RW, RH, buf, zbuf, cur) {
    var lm = lbi * 12;
    var ux0 = cmats[lm], ux1 = cmats[lm + 4], ux2 = cmats[lm + 8];
    var uy0 = cmats[lm + 1], uy1 = cmats[lm + 5], uy2 = cmats[lm + 9];
    var uz0 = cmats[lm + 2], uz1 = cmats[lm + 6], uz2 = cmats[lm + 10];
    var ox = cmats[lm + 3] + ux0 * bx + uy0 * by + uz0 * bz;
    var oy = cmats[lm + 7] + ux1 * bx + uy1 * by + uz1 * bz;
    var oz = cmats[lm + 11] + ux2 * bx + uy2 * by + uz2 * bz;
    drawLaserBeamBasis(ux0, ux1, ux2, uy0, uy1, uy2, uz0, uz1, uz2, ox, oy, oz, color, len, width, f, cx, cy, RW, RH, buf, zbuf, cur);
  }
  function drawLaserBeamBasis(ux0, ux1, ux2, uy0, uy1, uy2, uz0, uz1, uz2, ox, oy, oz, color, len, width, f, cx, cy, RW, RH, buf, zbuf, cur) {
    var hw = width * 0.5;
    var lr = 85, lg = 255, lb = 85;
    var cm2 = /^#?([0-9a-fA-F]{6})$/.exec(String(color || ''));
    if (cm2) { var cv = parseInt(cm2[1], 16); lr = (cv >> 16) & 255; lg = (cv >> 8) & 255; lb = cv & 255; }
    var near = 0.045;
    function vp(sx, sy, u) {
      // 用户验收：原版光束没有长度渐隐（纯绿），这里按纯色不透明度 1 计算（原版 BeamRenderer 纹理为纯白，颜色来自 laser_config.color）
      return [ox + ux0 * sx * hw + uy0 * sy * hw - uz0 * len * u,
              oy + ux1 * sx * hw + uy1 * sy * hw - uz1 * len * u,
              oz + ux2 * sx * hw + uy2 * sy * hw - uz2 * len * u,
              1];
    }
    // 4 面方柱（与 BeamRenderer.stringVertex 的 4 个 quad 一致）
    var faces = [
      { ox2: -1, oy2: 0, pts: [[-1, -1, 0], [-1, 1, 0], [-1, 1, 1], [-1, -1, 1]] },
      { ox2: 0, oy2: 1, pts: [[-1, 1, 0], [1, 1, 0], [1, 1, 1], [-1, 1, 1]] },
      { ox2: 1, oy2: 0, pts: [[1, 1, 0], [1, -1, 0], [1, -1, 1], [1, 1, 1]] },
      { ox2: 0, oy2: -1, pts: [[1, -1, 0], [-1, -1, 0], [-1, -1, 1], [1, -1, 1]] }
    ];
    for (var fi = 0; fi < 4; fi++) {
      var fc = faces[fi];
      // 背面剔除：外法线朝相机（相机在视图空间原点，视线方向 = 点坐标）
      var nx = ux0 * fc.ox2 + uy0 * fc.oy2, ny = ux1 * fc.ox2 + uy1 * fc.oy2, nz = ux2 * fc.ox2 + uy2 * fc.oy2;
      var cxm = ox - uz0 * len * 0.5, cym = oy - uz1 * len * 0.5, czm = oz - uz2 * len * 0.5;
      if (nx * cxm + ny * cym + nz * czm >= 0) continue;
      var poly = [];
      for (var qi = 0; qi < 4; qi++) poly.push(vp(fc.pts[qi][0], fc.pts[qi][1], fc.pts[qi][2]));
      // 近平面裁剪 (z >= near)
      var clipped = [];
      for (var ci = 0; ci < poly.length; ci++) {
        var A = poly[ci], B = poly[(ci + 1) % poly.length];
        var ain = A[2] >= near, bin = B[2] >= near;
        if (ain) clipped.push(A);
        if (ain !== bin) {
          var tt = (near - A[2]) / (B[2] - A[2]);
          clipped.push([A[0] + (B[0] - A[0]) * tt, A[1] + (B[1] - A[1]) * tt, near, A[3] + (B[3] - A[3]) * tt]);
        }
      }
      if (clipped.length < 3) continue;
      for (var ti = 1; ti < clipped.length - 1; ti++) {
        rasterLaserTri(clipped[0], clipped[ti], clipped[ti + 1], lr, lg, lb, f, cx, cy, RW, RH, buf, zbuf, cur);
      }
    }
  }
  // 3x4 仿射矩阵：mulAffine(A,B,out) / invAffine(A,out)
  function mulAffineInto(A, B, out) {
    // 原版 Matrix4f.mul 允许 out 与 A/B 同缓冲：先整体快照 B，避免输出覆盖输入（克隆弹匣骨骼链会在 even-depth 时别名）
    var b0=B[0],b1=B[1],b2=B[2],b3=B[3],b4=B[4],b5=B[5],b6=B[6],b7=B[7],b8=B[8],b9=B[9],b10=B[10],b11=B[11];
    var a0=A[0],a1=A[1],a2=A[2],a3=A[3],a4=A[4],a5=A[5],a6=A[6],a7=A[7],a8=A[8],a9=A[9],a10=A[10],a11=A[11];
    out[0] = a0*b0 + a1*b4 + a2*b8; out[1] = a0*b1 + a1*b5 + a2*b9; out[2] = a0*b2 + a1*b6 + a2*b10; out[3] = a0*b3 + a1*b7 + a2*b11 + a3;
    out[4] = a4*b0 + a5*b4 + a6*b8; out[5] = a4*b1 + a5*b5 + a6*b9; out[6] = a4*b2 + a5*b6 + a6*b10; out[7] = a4*b3 + a5*b7 + a6*b11 + a7;
    out[8] = a8*b0 + a9*b4 + a10*b8; out[9] = a8*b1 + a9*b5 + a10*b9; out[10] = a8*b2 + a9*b6 + a10*b10; out[11] = a8*b3 + a9*b7 + a10*b11 + a11;
  }
  function invAffine3x4(M, out) {
    var a=M[0],b=M[1],c=M[2],d=M[4],e=M[5],f=M[6],g=M[8],h=M[9],k=M[10];
    var A=e*k-f*h, B=-(d*k-f*g), C=d*h-e*g;
    var det = a*A + b*B + c*C;
    if (!isFinite(det) || Math.abs(det) < 1e-12) { out[0]=1;out[1]=0;out[2]=0;out[3]=0;out[4]=0;out[5]=1;out[6]=0;out[7]=0;out[8]=0;out[9]=0;out[10]=1;out[11]=0; return; }
    var id = 1 / det;
    var i00 = (e*k - f*h) * id;
    var i01 = (c*h - b*k) * id;
    var i02 = (b*f - c*e) * id;
    var i10 = (f*g - d*k) * id;
    var i11 = (a*k - c*g) * id;
    var i12 = (c*d - a*f) * id;
    var i20 = (d*h - e*g) * id;
    var i21 = (b*g - a*h) * id;
    var i22 = (a*e - b*d) * id;
    var tx = M[3], ty = M[7], tz = M[11];
    out[0]=i00; out[1]=i01; out[2]=i02; out[3] = -(i00*tx + i01*ty + i02*tz);
    out[4]=i10; out[5]=i11; out[6]=i12; out[7] = -(i10*tx + i11*ty + i12*tz);
    out[8]=i20; out[9]=i21; out[10]=i22; out[11] = -(i20*tx + i21*ty + i22*tz);
  }
  var _ALT = new Float32Array(12), _ALT2 = new Float32Array(12), _ALT3 = new Float32Array(12), _ALTM = new Float32Array(12);
  var _TMPM = new Float32Array(12);
  function renderGun(ctx, W, H, md, root, ammoOn, ss, noHands, gunId, worldLit) {
    var am = ammoOn === true ? 7 : (ammoOn | 0);
    if (!md || !md.luts) return 0;
    ss = ss || 1;
    setupGunLight(!!worldLit, worldLit ? api.raw.game : null);
    var RW = Math.max(1, Math.round(W * ss)), RH = Math.max(1, Math.round(H * ss));
    ensureFB(RW, RH);
    var buf = FB.buf, zbuf = FB.zbuf;
    var prevD = FB.last;
    if (prevD) {
      var pW = prevD.x1 - prevD.x0 + 1, pH = prevD.y1 - prevD.y0 + 1;
      if (pW * pH > RW * RH * 0.55) { buf.fill(0); zbuf.fill(0); }
      else {
        for (var py0 = prevD.y0; py0 <= prevD.y1; py0++) {
          var prow = py0 * RW + prevD.x0; buf.fill(0, prow, prow + pW); zbuf.fill(0, prow, prow + pW);
        }
      }
    }
    FB.cur = { x0: RW, y0: RH, x1: -1, y1: -1 };
    var RM = md.rmat || (md.rmat = new Float32Array(12));
    buildRoot(root, RM);
    var _det = RM[0] * (RM[5] * RM[10] - RM[6] * RM[9]) - RM[1] * (RM[4] * RM[10] - RM[6] * RM[8]) + RM[2] * (RM[4] * RM[9] - RM[5] * RM[8]);
    ROOT_DET = _det < 0 ? -1 : 1;
    var mats = md.mats, cmats = md.cmats, nb = md.nb, i, m;
    // 组合 视图矩阵 = Root * boneMat
    for (i = 0; i < nb; i++) {
      m = i * 12;
      var r0 = RM[0], r1 = RM[1], r2 = RM[2], r4 = RM[4], r5 = RM[5], r6 = RM[6], r8 = RM[8], r9 = RM[9], r10 = RM[10];
      var t0 = RM[3], t4 = RM[7], t8 = RM[11];
      cmats[m]     = r0 * mats[m]     + r1 * mats[m + 4] + r2 * mats[m + 8];
      cmats[m + 1] = r0 * mats[m + 1] + r1 * mats[m + 5] + r2 * mats[m + 9];
      cmats[m + 2] = r0 * mats[m + 2] + r1 * mats[m + 6] + r2 * mats[m + 10];
      cmats[m + 3] = r0 * mats[m + 3] + r1 * mats[m + 7] + r2 * mats[m + 11] + t0;
      cmats[m + 4] = r4 * mats[m]     + r5 * mats[m + 4] + r6 * mats[m + 8];
      cmats[m + 5] = r4 * mats[m + 1] + r5 * mats[m + 5] + r6 * mats[m + 9];
      cmats[m + 6] = r4 * mats[m + 2] + r5 * mats[m + 6] + r6 * mats[m + 10];
      cmats[m + 7] = r4 * mats[m + 3] + r5 * mats[m + 7] + r6 * mats[m + 11] + t4;
      cmats[m + 8] = r8 * mats[m]     + r9 * mats[m + 4] + r10 * mats[m + 8];
      cmats[m + 9] = r8 * mats[m + 1] + r9 * mats[m + 5] + r10 * mats[m + 9];
      cmats[m + 10]= r8 * mats[m + 2] + r9 * mats[m + 6] + r10 * mats[m + 10];
      cmats[m + 11]= r8 * mats[m + 3] + r9 * mats[m + 7] + r10 * mats[m + 11] + t8;
    }
    var f = 0.5 * RH / Math.tan((root.fov || 60) * D2R / 2);
    var cx = RW * 0.5, cy = RH * 0.5;
    var Lx = 0.35, Ly = 0.75, Lz = -0.55, Ln = Math.sqrt(Lx * Lx + Ly * Ly + Lz * Lz);
    Lx /= Ln; Ly /= Ln; Lz /= Ln;
    var rid = gunId && GUNS[gunId] ? gunId : gun();
    if (!rid) { for (var _ri in GUNS) { if (GUNS[_ri].model === md.name) { rid = _ri; break; } } }
    if (!rid) rid = 'tacz_ak47';
    var vis = gunRenderVis(rid);
    var tw = md.tw, th = md.th, luts = md.luts;
    var verts = md.verts, uvs = md.uvs, bIdx = md.bIdx, ammoF = md.ammoF, np = md.np;
    var drawn = 0;
    // 倍镜镜片圆：与 drawScopeExtras 的圆形模板反转同式（中心取 ocular 骨骼原点，rad = 80 * aimingProgress）
    CLIP_LENS = null; CLIP_MASK = null; CLIP_MASK_RECT = null; st.lensMask = null;
    st.scopeLensScreen = null;
    st.scopeLensNorm = null;
    if (!noHands && md.boneMap && vis.scopeId && ATT3D_META[vis.scopeId]) {
      var sbiC = md.boneMap[SLOT_BONE.scope];
      var flC = sbiC != null ? attMdOf(vis.scopeId) : null;
      var amC = ATT3D_META[vis.scopeId] || {};
      if (sbiC != null && flC && amC.scope && flC.sight && flC.sight.ring && flC.sight.body && flC.sight.div && flC.sight.div.length) {
        var ocC = attScopeOcularFl(flC, amC);
        var moC = slotAdapterOffset(rid, 'scope', vis.scopeId);
        var cenC = ocC ? attOcularCenter(ocC, cmats, sbiC, f, cx, cy, moC) : null;
        if (cenC) {
          var rdC = 80 * Math.max(0, Math.min(1, st.aimT || 0)) * f / Math.max(0.05, cenC.z * 16 * 90);
          if (rdC > 0.5) {
            CLIP_LENS = { x: cenC.x, y: cenC.y, r2: rdC * rdC };
            st.scopeLensScreen = { x: cenC.x / ss, y: cenC.y / ss, r: rdC / ss };
            st.scopeLensNorm = { x: cenC.x / RW, y: cenC.y / RH, r: rdC / RH };
            CLIP_MASK = buildLensClipMask(ocC, sbiC, cmats, f, cx, cy, RW, RH, CLIP_LENS, moC);
            // 镜片内是透明洞（由主画布 PiP 合成填入）。先清掉圆内旧的一帧像素并扩大脏矩形，
            // 否则切倍率/切视图后 putImageData 脏区里会残留上一视图的黑色目镜像素（VUDU 斜置瞄具低倍时尤其明显）。
            if (FB.cur) {
              var lhx0 = Math.max(0, Math.floor(cenC.x - rdC - 1)), lhx1 = Math.min(RW - 1, Math.ceil(cenC.x + rdC + 1));
              var lhy0 = Math.max(0, Math.floor(cenC.y - rdC - 1)), lhy1 = Math.min(RH - 1, Math.ceil(cenC.y + rdC + 1));
              for (var lhy = lhy0; lhy <= lhy1; lhy++) {
                var lhrow = lhy * RW;
                buf.fill(0, lhrow + lhx0, lhrow + lhx1 + 1);
                zbuf.fill(0, lhrow + lhx0, lhrow + lhx1 + 1);
              }
              if (lhx0 < FB.cur.x0) FB.cur.x0 = lhx0; if (lhx1 > FB.cur.x1) FB.cur.x1 = lhx1;
              if (lhy0 < FB.cur.y0) FB.cur.y0 = lhy0; if (lhy1 > FB.cur.y1) FB.cur.y1 = lhy1;
            }
            st.lensMask = CLIP_MASK_RECT ? { x: CLIP_MASK_RECT.x, y: CLIP_MASK_RECT.y, w: CLIP_MASK_RECT.w, h: CLIP_MASK_RECT.h, wpx: CLIP_MASK_RECT.wpx, hpx: CLIP_MASK_RECT.hpx, empty: !!CLIP_MASK_RECT.empty, pixels: CLIP_MASK_RECT.pixels || 0, maxR: CLIP_MASK_RECT.maxR || 0 } : null;
            if (ctx === CB.ctx && !noHands && PIP.active && PIP.req && PIP.req.got && (st.aimT || 0) > 0.01) {
              try { var __ggL = api.raw.game; if (__ggL) __ggL.__taczLensNow = { dest: st.scopeLensNorm, lens: lensCfgOf(vis.scopeId || PIP.lensAid), aid: vis.scopeId || PIP.lensAid, mask: CLIP_MASK_RECT }; } catch (ePD) {}
            }
          }
        }
      }
    }
    for (var p = 0; p < np; p++) {
      if (md.boneGroup) {
        var bg = md.boneGroup[bIdx[p]];
        if (bg === -1 && vis.ext > 0) continue;
        if (bg === -2 && vis.hideMuzzle) continue;
        if (bg === -3 && vis.scopeId) continue;
        if (bg === -4 && !vis.scopeId) continue;
        if (bg === -5 && vis.scopeId) continue;
        if (bg === -6 && !(vis.scopeId && vis.showMount)) continue;
        if (bg === -7 && vis.hideStock) continue;
        if (bg > 0 && bg !== vis.ext) continue;
      }
      if (ammoF[p] && !(am & (1 << (ammoF[p] - 1)))) continue;
      var bm = bIdx[p] * 12;
      var a0 = cmats[bm], a1 = cmats[bm + 1], a2 = cmats[bm + 2], a3 = cmats[bm + 3];
      var b0 = cmats[bm + 4], b1 = cmats[bm + 5], b2 = cmats[bm + 6], b3 = cmats[bm + 7];
      var c0 = cmats[bm + 8], c1 = cmats[bm + 9], c2 = cmats[bm + 10], c3 = cmats[bm + 11];
      var vo = p * 12, uo = p * 8;
      for (var k = 0; k < 4; k++) {
        var vx = verts[vo + k * 3], vy = verts[vo + k * 3 + 1], vz = verts[vo + k * 3 + 2];
        CX[k] = a0 * vx + a1 * vy + a2 * vz + a3;
        CY[k] = b0 * vx + b1 * vy + b2 * vz + b3;
        CZ[k] = c0 * vx + c1 * vy + c2 * vz + c3;
        CU[k] = uvs[uo + k * 2]; CV[k] = uvs[uo + k * 2 + 1];
      }
      drawn += drawQuadView(luts, tw, th, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz, pickMip(md.mipLevels, CX, CY, CZ, CU, CV, f, tw, th));
    }
    // 原版 BedrockGunModel.renderAdditionalMagazine：换弹/检视动画含 additional_magazine 轨道时，
    // 把整个 magazine 子树（当前弹匣/扩容弹匣/弹匣内子弹）按 additional_magazine 骨骼的变换再画一份。
    if (md.addMagIdx >= 0 && md.magIdx >= 0 && md.altMats && md.poseMask[md.addMagIdx]) {
      var amOff = md.addMagIdx * 12;
      for (var ai0 = 0; ai0 < 12; ai0++) _ALT3[ai0] = cmats[amOff + ai0]; // Root * mats[additional_magazine]
      for (var mb0 = 0; mb0 < md.magBones.length; mb0++) {
        var mbi = md.magBones[mb0], mob = mbi * 12;
        // 从 magazine 的子骨骼链累乘局部变换（跳过 magazine 自身及其祖先的动画，如 mag_and_bullet 的 scale=0）
        var la = _ALT, lb = _ALT2, curB2 = mbi;
        for (var li = 0; li < 12; li++) la[li] = (li % 4 === 3) ? 0 : ((li % 5 === 0) ? 1 : 0);
        la[3] = 0; la[7] = 0; la[11] = 0;
        while (curB2 >= 0 && curB2 !== md.magIdx) {
          var lo = curB2 * 12;
          for (var lj = 0; lj < 12; lj++) _ALTM[lj] = md.localMats[lo + lj];
          mulAffineInto(_ALTM, la, lb);
          var lsw = la; la = lb; lb = lsw;
          curB2 = md.bone[curB2 * 7] | 0;
        }
        mulAffineInto(_ALT3, la, _ALT); // Root*additional * localChain(magazine -> bone)
        for (var mk = 0; mk < 12; mk++) md.altMats[mob + mk] = _ALT[mk];
      }
      // 1) 主线里烘焙的 magazine 子树（标准弹匣 + bullet_in_mag）
      for (var cp = 0; cp < np; cp++) {
        var csub = md.magSub[bIdx[cp]];
        if (csub < -1) continue;
        if (csub === 0 && vis.ext > 0) continue;
        if (csub > 0 && vis.ext !== csub) continue;
        if (ammoF[cp] && !(am & (1 << (ammoF[cp] - 1)))) continue;
        var cbm = bIdx[cp] * 12;
        var ca0 = md.altMats[cbm], ca1 = md.altMats[cbm + 1], ca2 = md.altMats[cbm + 2], ca3 = md.altMats[cbm + 3];
        var cb0 = md.altMats[cbm + 4], cb1 = md.altMats[cbm + 5], cb2 = md.altMats[cbm + 6], cb3 = md.altMats[cbm + 7];
        var cc0 = md.altMats[cbm + 8], cc1 = md.altMats[cbm + 9], cc2 = md.altMats[cbm + 10], cc3 = md.altMats[cbm + 11];
        var cvo = cp * 12, cuo = cp * 8;
        for (var ck = 0; ck < 4; ck++) {
          var cvx = verts[cvo + ck * 3], cvy = verts[cvo + ck * 3 + 1], cvz = verts[cvo + ck * 3 + 2];
          CX[ck] = ca0 * cvx + ca1 * cvy + ca2 * cvz + ca3;
          CY[ck] = cb0 * cvx + cb1 * cvy + cb2 * cvz + cb3;
          CZ[ck] = cc0 * cvx + cc1 * cvy + cc2 * cvz + cc3;
          CU[ck] = uvs[cuo + ck * 2]; CV[ck] = uvs[cuo + ck * 2 + 1];
        }
        drawn += drawQuadView(luts, tw, th, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz, pickMip(md.mipLevels, CX, CY, CZ, CU, CV, f, tw, th));
      }
      // 2) EXTRA 里的扩容弹匣子树
      if (md.exN) {
        for (var cep = 0; cep < md.exN; cep++) {
          var ctg = md.exTag[cep];
          if (!(ctg >= 1 && ctg <= 3) || vis.ext !== ctg) continue;
          var cebm = md.exBIdx[cep] * 12;
          var cea0 = md.altMats[cebm], cea1 = md.altMats[cebm + 1], cea2 = md.altMats[cebm + 2], cea3 = md.altMats[cebm + 3];
          var ceb0 = md.altMats[cebm + 4], ceb1 = md.altMats[cebm + 5], ceb2 = md.altMats[cebm + 6], ceb3 = md.altMats[cebm + 7];
          var cec0 = md.altMats[cebm + 8], cec1 = md.altMats[cebm + 9], cec2 = md.altMats[cebm + 10], cec3 = md.altMats[cebm + 11];
          var cevo = cep * 12, ceuo = cep * 8;
          for (var cek = 0; cek < 4; cek++) {
            var cevx = md.exVerts[cevo + cek * 3], cevy = md.exVerts[cevo + cek * 3 + 1], cevz = md.exVerts[cevo + cek * 3 + 2];
            CX[cek] = cea0 * cevx + cea1 * cevy + cea2 * cevz + cea3;
            CY[cek] = ceb0 * cevx + ceb1 * cevy + ceb2 * cevz + ceb3;
            CZ[cek] = cec0 * cevx + cec1 * cevy + cec2 * cevz + cec3;
            CU[cek] = md.exUvs[ceuo + cek * 2]; CV[cek] = md.exUvs[ceuo + cek * 2 + 1];
          }
          drawn += drawQuadView(luts, tw, th, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz, pickMip(md.mipLevels, CX, CY, CZ, CU, CV, f, tw, th));
        }
      }
    }
    // 原版内置枪托/扩容弹匣子骨骼（此前作为隐藏组烘焙，按当前配件显示）
    if (md.exN) {
      var ev = md.exVerts, eu2 = md.exUvs, eb = md.exBIdx, et = md.exTag, eN = md.exN, eA = md.exAdapters;
      for (var ep = 0; ep < eN; ep++) {
        var tg = et[ep];
        if (tg === 20) { if (!vis.showMount) continue; }
        else if (tg >= 1 && tg <= 3) { if (vis.ext !== tg) continue; }
        else if (tg >= 10) {
          var eai = tg - 10;
          if (!eA || !vis.adapterNodes || vis.adapterNodes.indexOf(eA[eai]) < 0) continue;
        }
        var ebm = eb[ep] * 12;
        var ea0 = cmats[ebm], ea1 = cmats[ebm + 1], ea2 = cmats[ebm + 2], ea3 = cmats[ebm + 3];
        var eb0 = cmats[ebm + 4], eb1 = cmats[ebm + 5], eb2 = cmats[ebm + 6], eb3 = cmats[ebm + 7];
        var ec0 = cmats[ebm + 8], ec1 = cmats[ebm + 9], ec2 = cmats[ebm + 10], ec3 = cmats[ebm + 11];
        var evo = ep * 12, euo = ep * 8;
        for (var ek = 0; ek < 4; ek++) {
          var evx = ev[evo + ek * 3], evy = ev[evo + ek * 3 + 1], evz = ev[evo + ek * 3 + 2];
          CX[ek] = ea0 * evx + ea1 * evy + ea2 * evz + ea3;
          CY[ek] = eb0 * evx + eb1 * evy + eb2 * evz + eb3;
          CZ[ek] = ec0 * evx + ec1 * evy + ec2 * evz + ec3;
          CU[ek] = eu2[euo + ek * 2]; CV[ek] = eu2[euo + ek * 2 + 1];
        }
        drawn += drawQuadView(luts, md.tw, md.th, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz, pickMip(md.mipLevels, CX, CY, CZ, CU, CV, f, md.tw, md.th));
      }
    }
    // 已安装的 TACZ 配件模型（挂在原版槽位骨骼 scope_pos/muzzle_pos/stock_pos/laser_pos，随枪身动画）
    if (md.boneMap) {
      for (var ati = 0; ati < ATT_ORDER.length; ati++) {
        var atype = ATT_ORDER[ati], aaid = vis.att[atype];
        if (!aaid || !ATT3D_META[aaid]) continue;
        var sbn = SLOT_BONE[atype];
        if (!sbn) continue;
        var sbi = md.boneMap[sbn];
        if (sbi == null) continue;
        var fl = attMdOf(aaid);
        if (!fl || !fl.luts || !fl.n || !fl.verts) continue;
        var sbm = sbi * 12;
        var fa0 = cmats[sbm], fa1 = cmats[sbm + 1], fa2 = cmats[sbm + 2], fa3 = cmats[sbm + 3];
        var fb0 = cmats[sbm + 4], fb1 = cmats[sbm + 5], fb2 = cmats[sbm + 6], fb3 = cmats[sbm + 7];
        var fc0 = cmats[sbm + 8], fc1 = cmats[sbm + 9], fc2 = cmats[sbm + 10], fc3 = cmats[sbm + 11];
        // 原版 AttachmentRender 在槽位骨骼变换之后 translate(0,-1.5,0)（骨骼局部空间）；烘焙数据里的 -1.5 是模型空间 Y，需按骨骼旋转换算
        var paDx = 0, paDy = 0, paDz = 0;
        // 原版 AttachmentRender：先画槽位转接器（无偏移），再应用 mount_offset 画配件本体/分划
        var slAid = effectiveSlotAdapter(rid, atype, aaid);
        if (slAid && ADAPTERS[slAid] && ADAPTERS[slAid].mesh) {
          var slm = attMdOf(ADAPTERS[slAid].mesh);
          if (slm && slm.luts && slm.n && slm.verts) {
            var slv = slm.verts, slu = slm.uvs, sln = slm.n;
            for (var slp = 0; slp < sln; slp++) {
              var slvo = slp * 12, sluo = slp * 8;
              for (var slk = 0; slk < 4; slk++) {
                var slx = slv[slvo + slk * 3] + paDx, sly = slv[slvo + slk * 3 + 1] + paDy, slz = slv[slvo + slk * 3 + 2] + paDz;
                CX[slk] = fa0 * slx + fa1 * sly + fa2 * slz + fa3;
                CY[slk] = fb0 * slx + fb1 * sly + fb2 * slz + fb3;
                CZ[slk] = fc0 * slx + fc1 * sly + fc2 * slz + fc3;
                CU[slk] = slu[sluo + slk * 2]; CV[slk] = slu[sluo + slk * 2 + 1];
              }
              drawn += drawQuadView(slm.luts, slm.tw, slm.th, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz, pickMip(slm.mipLevels, CX, CY, CZ, CU, CV, f, slm.tw, slm.th));
            }
          }
        }
        var mo = slotAdapterOffset(rid, atype, aaid), moDx = 0, moDy = 0, moDz = 0;
        if (mo) {
          moDx = fa0 * mo[0] + fa1 * mo[1] + fa2 * mo[2];
          moDy = fb0 * mo[0] + fb1 * mo[1] + fb2 * mo[2];
          moDz = fc0 * mo[0] + fc1 * mo[1] + fc2 * mo[2];
          cmats[sbm + 3] = fa3 = fa3 + moDx; cmats[sbm + 7] = fb3 = fb3 + moDy; cmats[sbm + 11] = fc3 = fc3 + moDz;
        }
        var ameta = ATT3D_META[aaid] || {};
        var isScopeFP = !noHands && ameta.scope && fl.sight && fl.sight.ring && fl.sight.body && FB.stbuf;
        if (isScopeFP) {
          // 原版 BedrockAttachmentModel.renderScope：第一人称倍镜走模板测试流程
          drawn += drawScopeExtras(fl, sbi, cmats, ameta, f, cx, cy, RW, RH, buf, zbuf, FB.stbuf, st.aimT || 0);
          st.lastDrawOrder = 'scope-model'; st.scopeModelDrawn = true; st.scopeModelFrame = st.hudFrames;
        } else {
          if (!noHands && ameta.sight && !ameta.scope && fl.sight && FB.stbuf) drawSightExtras(fl, sbi, cmats, ameta, f, cx, cy, RW, RH, buf, zbuf, FB.stbuf);
          var fv = fl.verts, fu = fl.uvs, fn = fl.n;
          for (var fp = 0; fp < fn; fp++) {
            var fvo = fp * 12, fuo = fp * 8;
            for (var fk = 0; fk < 4; fk++) {
              var fvx = fv[fvo + fk * 3] + paDx, fvy = fv[fvo + fk * 3 + 1] + paDy, fvz = fv[fvo + fk * 3 + 2] + paDz;
              CX[fk] = fa0 * fvx + fa1 * fvy + fa2 * fvz + fa3;
              CY[fk] = fb0 * fvx + fb1 * fvy + fb2 * fvz + fb3;
              CZ[fk] = fc0 * fvx + fc1 * fvy + fc2 * fvz + fc3;
              CU[fk] = fu[fuo + fk * 2]; CV[fk] = fu[fuo + fk * 2 + 1];
            }
            drawn += drawQuadView(fl.luts, fl.tw, fl.th, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz, pickMip(fl.mipLevels, CX, CY, CZ, CU, CV, f, fl.tw, fl.th));
          }
        }
        if (mo) { cmats[sbm + 3] = fa3 - moDx; cmats[sbm + 7] = fb3 - moDy; cmats[sbm + 11] = fc3 - moDz; }
      }
    }
    // 原版左右手（MC 玩家手臂模型，挂在 lefthand_pos / righthand_pos 骨骼上）
    if (!noHands && md.hands && ARM_TEX.ready) {
      var aluts = ARM_TEX.luts, sides = ['left', 'right'];
      var ageo = ARM_TEX.slim ? ARM_GEO_SLIM : ARM_GEO_CLASSIC;
      for (var si = 0; si < 2; si++) {
        var side = sides[si], hbi = md.hands[side]; if (hbi == null) continue;
        var hg = ageo[side], hm = hbi * 12;
        var ha0 = cmats[hm], ha1 = cmats[hm + 1], ha2 = cmats[hm + 2], ha3 = cmats[hm + 3];
        var hb0 = cmats[hm + 4], hb1 = cmats[hm + 5], hb2 = cmats[hm + 6], hb3 = cmats[hm + 7];
        var hc0 = cmats[hm + 8], hc1 = cmats[hm + 9], hc2 = cmats[hm + 10], hc3 = cmats[hm + 11];
        for (var hf = 0; hf < hg.n; hf++) {
          var hvo = hf * 12, huo = hf * 8;
          for (var hk = 0; hk < 4; hk++) {
            var hvx = hg.verts[hvo + hk * 3], hvy = hg.verts[hvo + hk * 3 + 1], hvz = hg.verts[hvo + hk * 3 + 2];
            CX[hk] = ha0 * hvx + ha1 * hvy + ha2 * hvz + ha3;
            CY[hk] = hb0 * hvx + hb1 * hvy + hb2 * hvz + hb3;
            CZ[hk] = hc0 * hvx + hc1 * hvy + hc2 * hvz + hc3;
            CU[hk] = hg.uvs[huo + hk * 2]; CV[hk] = hg.uvs[huo + hk * 2 + 1];
          }
          drawn += drawQuadView(aluts, 64, 64, RW, RH, buf, zbuf, f, cx, cy, Lx, Ly, Lz);
        }
      }
    }
    // 激光瞄准器：原版 BeamRenderer 从配件模型自身的 laser_beam 骨骼发射（随 laser_pos 骨骼与 -1.5 局部偏移），不是枪身激光挂点原点
    if (md.boneMap && vis && vis.att && isRealLaser(vis.att.laser)) {
      var laid = vis.att.laser, lbi = md.boneMap['laser_pos'];
      var flm = attMdOf(laid);
      if (lbi != null && FB.cur) {
        var lam = ATT3D_META[laid] || {}, ldisp = lam.laser || {}, lold = LASER_CFG[laid] || {};
        var lcol = ldisp.color || lold.color || '#00FF00';
        var llen = ldisp.len || lold.len || 2; llen = Math.max(llen, 600);
        var lwid = ldisp.width || lold.width || 0.008;
        var lbm = lbi * 12;
        var b00 = cmats[lbm], b01 = cmats[lbm + 1], b02 = cmats[lbm + 2], b03 = cmats[lbm + 3];
        var b10 = cmats[lbm + 4], b11 = cmats[lbm + 5], b12 = cmats[lbm + 6], b13 = cmats[lbm + 7];
        var b20 = cmats[lbm + 8], b21 = cmats[lbm + 9], b22 = cmats[lbm + 10], b23 = cmats[lbm + 11];
        var bpDx = 0, bpDy = 0, bpDz = 0;
        var beamList = (flm && flm.beam && flm.beam.length) ? flm.beam : null;
        if (beamList) {
          for (var bi2 = 0; bi2 < beamList.length; bi2++) {
            var bm2 = beamList[bi2];
            var bvx = bm2[0] + bpDx, bvy = bm2[1] + bpDy, bvz = bm2[2] + bpDz;
            var box = b00 * bvx + b01 * bvy + b02 * bvz + b03;
            var boy = b10 * bvx + b11 * bvy + b12 * bvz + b13;
            var boz = b20 * bvx + b21 * bvy + b22 * bvz + b23;
            var bdx = b00 * bm2[3] + b01 * bm2[4] + b02 * bm2[5];
            var bdy = b10 * bm2[3] + b11 * bm2[4] + b12 * bm2[5];
            var bdz = b20 * bm2[3] + b21 * bm2[4] + b22 * bm2[5];
            var bdl2 = Math.hypot(bdx, bdy, bdz) || 1; bdx /= bdl2; bdy /= bdl2; bdz /= bdl2;
            // 光束沿激光骨骼本地 -Z；构造正交基（方柱宽度不受滚转影响）
            var px0 = 0, py0 = 1, pz0 = 0;
            if (Math.abs(bdy) > 0.95) { px0 = 1; py0 = 0; pz0 = 0; }
            var ax2 = bdy * pz0 - bdz * py0, ay2 = bdz * px0 - bdx * pz0, az2 = bdx * py0 - bdy * px0;
            var al2 = Math.hypot(ax2, ay2, az2) || 1; ax2 /= al2; ay2 /= al2; az2 /= al2;
            var bx2 = bdy * az2 - bdz * ay2, by2 = bdz * ax2 - bdx * az2, bz2 = bdx * ay2 - bdy * ax2;
            drawLaserBeamBasis(ax2, ay2, az2, bx2, by2, bz2, -bdx, -bdy, -bdz, box, boy, boz, lcol, llen, lwid, f, cx, cy, RW, RH, buf, zbuf, FB.cur);
          }
        } else {
          // 旧缓存/尚未重新导入的配件：回退到挂点骨骼 + LASER_CFG 偏移（官方已知配件偏移与原版 laser_beam 一致）
          var lcfg = lold.len ? lold : { len: ldisp.len || 2, width: lwid, bx: 0, by: 0, bz: 0, color: lcol };
          drawLaserBeam3D(cmats, lbi, lcol, llen, lwid, lcfg.bx || 0, lcfg.by || 0, lcfg.bz || 0, f, cx, cy, RW, RH, buf, zbuf, FB.cur);
        }
      }
    }
    var cr = FB.cur;
    if (cr && cr.x1 >= cr.x0) {
      var ux0 = cr.x0, uy0 = cr.y0, uw = cr.x1 - cr.x0 + 1, uh = cr.y1 - cr.y0 + 1;
      FB.ctx.putImageData(FB.img, 0, 0, ux0, uy0, uw, uh);
      ctx.drawImage(FB.canvas, ux0, uy0, uw, uh, ux0 / ss, uy0 / ss, uw / ss, uh / ss);
      FB.last = { x0: ux0, y0: uy0, x1: cr.x1, y1: cr.y1 };
    } else { FB.last = null; FB.cur = null; }
    CLIP_LENS = null; CLIP_MASK = null; CLIP_MASK_RECT = null;
    return drawn;
  }

  // 枪口粒子（原版参数：flash_strip 第 4..17 帧 / smoke_strip 6 帧，加色混合）
  function drawParticles(ctx, W, H, md, root, ss) {
    if (!md || !md.rmat) return;
    ss = ss || 1;
    var RW = Math.max(1, Math.round(W * ss)), RH = Math.max(1, Math.round(H * ss));
    ensurePB(RW, RH);
    if (!st.parts.length) return;
    var buf = PB.buf;
    var pvD = PB.last;
    if (pvD) {
      var pvw = pvD.x1 - pvD.x0 + 1;
      for (var pvy = pvD.y0; pvy <= pvD.y1; pvy++) { var pprow = pvy * RW + pvD.x0; buf.fill(0, pprow, pprow + pvw); }
    }
    var cur = PB.cur = { x0: RW, y0: RH, x1: -1, y1: -1 };
    var RM = md.rmat;
    var f = 0.5 * RH / Math.tan((root.fov || 60) * D2R / 2);
    var cx = RW * 0.5, cy = RH * 0.5;
    var dirty = false;
    var now = st.t;
    for (var i = st.parts.length - 1; i >= 0; i--) {
      var pt = st.parts[i], age = pt.forceAge != null ? pt.forceAge : (now - pt.born);
      if (age < 0) continue;
      if (age >= (pt.forceLife || pt.life)) { st.parts.splice(i, 1); continue; }
      var lx = pt.x, ly = pt.y, lz = pt.z;
      if (pt.k === 1) {
        // 线性阻力 1.5：p = p0 + v0*(1-e^{-k t})/k
        var kd = 1.5, ee = (1 - Math.exp(-kd * age)) / kd;
        lx += pt.vx * ee; ly += pt.vy * ee; lz += pt.vz * ee;
      }
      var vx = RM[0] * lx + RM[1] * ly + RM[2] * lz + RM[3];
      var vy = RM[4] * lx + RM[5] * ly + RM[6] * lz + RM[7];
      var vz = RM[8] * lx + RM[9] * ly + RM[10] * lz + RM[11];
      if (vz <= 0.08) continue;
      var sx = cx + vx / vz * f, sy = cy - vy / vz * f;
      var p = pt.forceP != null ? pt.forceP : age / pt.life;
      if (pt.k === 0) {
        // 枪焰 billboard
        var strip = md.flash; if (!strip) continue;
        var hw = pt.w * 0.5 / vz * f, hh = pt.h * 0.5 / vz * f;
        if (hw < 0.5) continue;
        var ca = Math.cos(pt.spin), sa = Math.sin(pt.spin);
        var fx0 = 256 + pt.fr * 64;
        var x0 = Math.max(0, Math.floor(sx - hw - 1)), x1 = Math.min(RW - 1, Math.ceil(sx + hw + 1));
        var y0 = Math.max(0, Math.floor(sy - hh - 1)), y1 = Math.min(RH - 1, Math.ceil(sy + hh + 1));
        if (x0 <= x1 && y0 <= y1) { if (x0 < cur.x0) cur.x0 = x0; if (x1 > cur.x1) cur.x1 = x1; if (y0 < cur.y0) cur.y0 = y0; if (y1 > cur.y1) cur.y1 = y1; }
        var fade = p < 0.9 ? 1 : (1 - p) / 0.1;
        for (var y = y0; y <= y1; y++) {
          var dy = (y + 0.5 - sy) / hh;
          for (var x = x0; x <= x1; x++) {
            var dx = (x + 0.5 - sx) / hw;
            var ux = dx * ca - dy * sa, uy = dx * sa + dy * ca;
            if (ux < -1 || ux > 1 || uy < -1 || uy > 1) continue;
            var tx = ((ux * 0.5 + 0.5) * 64) | 0, ty = ((uy * 0.5 + 0.5) * 64) | 0;
            if (tx < 0) tx = 0; else if (tx > 63) tx = 63;
            if (ty < 0) ty = 0; else if (ty > 63) ty = 63;
            var c = strip.d[ty * strip.w + fx0 + tx];
            var sa = (c >>> 24) / 255 * fade;
            if (sa <= 0.02) continue;
            var o = y * RW + x, dst = buf[o];
            var da = (dst >>> 24) / 255;
            var oa = da + sa * (1 - da); if (oa <= 0) continue;
            var kw = sa / oa;
            var dr = (dst & 255) * (1 - kw) + (c & 255) * kw;
            var dg = ((dst >>> 8) & 255) * (1 - kw) + ((c >>> 8) & 255) * kw;
            var db = ((dst >>> 16) & 255) * (1 - kw) + ((c >>> 16) & 255) * kw;
            buf[o] = ((oa * 255 + 0.5) | 0) << 24 | ((db + 0.5) | 0) << 16 | ((dg + 0.5) | 0) << 8 | ((dr + 0.5) | 0);
            dirty = true;
          }
        }
      } else {
        // 枪烟 billboard（flipbook 6 帧，加色）
        var sm = md.smoke; if (!sm) continue;
        var sz = pt.size * (0.1 + 0.22 * p) * pt.sizeR;   // lerp(0.1,0.32,p) * smoke_scale * (0.8+0.4r)
        var hs = sz * 0.5 / vz * f;
        if (hs < 0.5) continue;
        var fr = Math.floor(p * 6); if (fr > 5) fr = 5;
        var sp = pt.spin + pt.spinRate * age;
        var c2 = Math.cos(sp), s2 = Math.sin(sp);
        // 颜色梯度：#808C8C8C(0) -> #75808080(0.3) -> #60404040(0.6) -> 透明(0.9)
        var ir, ig, ib, ia;
        if (p < 0.3) { var t1 = p / 0.3; ir = 140 + (128 - 140) * t1; ig = 140; ib = 140; ia = 128 + (117 - 128) * t1; }
        else if (p < 0.6) { var t2 = (p - 0.3) / 0.3; ir = 128 + (64 - 128) * t2; ig = 128; ib = 128; ia = 117 + (96 - 117) * t2; }
        else { var t3 = (p - 0.6) / 0.3; ir = 64; ig = 64 * (1 - t3); ib = 64 * (1 - t3); ia = 96 * (1 - t3); }
        var alphaMul = (ia / 255) * 1.7;   // 贴图 alpha × tint alpha（浅灰半透明叠加）
        var x2 = Math.max(0, Math.floor(sx - hs * 1.45)), x3 = Math.min(RW - 1, Math.ceil(sx + hs * 1.45));
        var y2 = Math.max(0, Math.floor(sy - hs * 1.45)), y3 = Math.min(RH - 1, Math.ceil(sy + hs * 1.45));
        if (x2 <= x3 && y2 <= y3) { if (x2 < cur.x0) cur.x0 = x2; if (x3 > cur.x1) cur.x1 = x3; if (y2 < cur.y0) cur.y0 = y2; if (y3 > cur.y1) cur.y1 = y3; }
        var bx0 = fr * 64;
        for (var yy = y2; yy <= y3; yy++) {
          var ddy = (yy + 0.5 - sy) / hs;
          for (var xx = x2; xx <= x3; xx++) {
            var ddx = (xx + 0.5 - sx) / hs;
            var ux2 = ddx * c2 - ddy * s2, uy2 = ddx * s2 + ddy * c2;
            if (ux2 < -1 || ux2 > 1 || uy2 < -1 || uy2 > 1) continue;
            var tx2 = ((ux2 * 0.5 + 0.5) * 64) | 0, ty2 = ((uy2 * 0.5 + 0.5) * 64) | 0;
            if (tx2 < 0) tx2 = 0; else if (tx2 > 63) tx2 = 63;
            if (ty2 < 0) ty2 = 0; else if (ty2 > 63) ty2 = 63;
            var c3 = sm.d[ty2 * sm.w + bx0 + tx2];
            var ta = (c3 >>> 24) / 255 * alphaMul;
            if (ta <= 0.01) continue;
            // 枪烟：半透明浅灰（原版 particles_add 表现；HUD 是独立透明图层，无法真正加色到场景，用浅灰透叠近似）
            var sr = 210 * (ir / 140), sg = 210 * (ig / 140), sb = 210 * (ib / 140);
            var o2 = yy * RW + xx, dst2 = buf[o2];
            var da2 = (dst2 >>> 24) / 255;
            var oa2 = da2 + ta * (1 - da2); if (oa2 <= 0) continue;
            var kw2 = ta / oa2;
            var rr = (dst2 & 255) * (1 - kw2) + sr * kw2;
            var gg = ((dst2 >>> 8) & 255) * (1 - kw2) + sg * kw2;
            var bb = ((dst2 >>> 16) & 255) * (1 - kw2) + sb * kw2;
            buf[o2] = ((oa2 * 255 + 0.5) | 0) << 24 | ((Math.min(255, bb) + 0.5) | 0) << 16 | ((Math.min(255, gg) + 0.5) | 0) << 8 | ((Math.min(255, rr) + 0.5) | 0);
            dirty = true;
          }
        }
      }
    }
    if (cur.x1 >= cur.x0) {
      var px0 = cur.x0, py0 = cur.y0, pw = cur.x1 - cur.x0 + 1, ph = cur.y1 - cur.y0 + 1;
      PB.ctx.putImageData(PB.img, 0, 0, px0, py0, pw, ph);
      ctx.drawImage(PB.canvas, px0, py0, pw, ph, px0 / ss, py0 / ss, pw / ss, ph / ss);
      PB.last = { x0: px0, y0: py0, x1: cur.x1, y1: cur.y1 };
    } else { PB.last = null; PB.cur = null; }
  }

  // ---- 原版 TACZ ADS 曲线/二阶动力学（Easing.java / CameraSetupEvent / SecondOrderDynamics.java 直译） ----
  function easeInExpoT(x) { return x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, 10 * x - 10); }
  function easeInOutCubicT(x) { x = Math.max(0, Math.min(1, x)); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function easeOutCubicT(x) { x = Math.max(0, Math.min(1, x)); return 1 - Math.pow(1 - x, 3); }
  function easeOutSineT(x) { x = Math.max(0, Math.min(1, x)); return Math.sin(x * Math.PI / 2); }
  function smoothStepT(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }
  // 原版 SecondOrderDynamics：后台线程每 Thread.sleep(6)ms 执行一次固定 t=0.05 步进（get() = py + 0.05*pyd），
  // 即约 166Hz 状态更新、8.33 倍模拟时间；旧翻译错误按真实帧每 50ms 才走一步，导致开镜动力学慢约 8 倍且
  // 枪模姿态/倍率按 20Hz 跳变（视觉上像枪模被限帧）。这里按真实时间折算为原版 6ms 线程步进，每帧可走多步。
  var DYN_STEP = 0.05, DYN_STEP_MS = 6;
  function mkDyn(f, z, r, x0) {
    var w = 2 * Math.PI * f;
    return { k1: z / (Math.PI * f), k2: 1 / (w * w), k3: r * z / w, px: x0 || 0, py: x0 || 0, pyd: 0, target: x0 || 0, acc: 0 };
  }
  function dynAdvance(d, dt) {
    d.acc += Math.max(0, Math.min(0.1, dt || 0)) * (DYN_STEP / (DYN_STEP_MS / 1000));
    var guard = 0, t = DYN_STEP;
    while (d.acc >= t && guard++ < 64) {
      d.acc -= t;
      var xd = (d.target - d.px) / t, y = d.py + t * d.pyd;
      d.pyd = d.pyd + t * (d.px + d.k3 * xd - d.py - d.k1 * d.pyd) / d.k2;
      d.px = d.target; d.py = y;
      if (!isFinite(d.px) || !isFinite(d.py) || !isFinite(d.pyd)) { d.px = d.target; d.py = d.target; d.pyd = 0; }
    }
    return d.py + 0.05 * d.pyd;
  }
  var AIM_DYN = null, ZOOM_DYN = null, MFOV_DYN = null, ADS_DYN_GUN = null;
  function resetAdsDyn(g, baseFov) {
    AIM_DYN = mkDyn(1.2, 1.2, 0.5, 0);       // 原版 AIMING_DYNAMICS
    ZOOM_DYN = mkDyn(0.5, 1.2, 0.5, 1);      // 原版 WORLD_FOV_DYNAMICS（等价作用在倍率）
    MFOV_DYN = mkDyn(0.5, 1.2, 0.5, baseFov || 60); // 原版 ITEM_MODEL_FOV_DYNAMICS
    ADS_DYN_GUN = g;
  }
  // 原版 ads_preset=tacz:renew：world= ease_in_out_cubic(0..1)，model= ease_in_out_cubic(clamp((p-.2)/.8))；
  // x= ease_out_cubic，y=smoothstep，z=ease_in_out_cubic，rotation=ease_out_sine。
  function adsCurveP(preset, key, p) {
    if (preset === 'renew') {
      if (key === 'world') return easeInOutCubicT(p);
      if (key === 'model') return easeInOutCubicT(Math.max(0, (p - 0.2) / 0.8));
      if (key === 'x') return easeOutCubicT(p);
      if (key === 'y') return smoothStepT(p);
      if (key === 'z') return easeInOutCubicT(p);
      if (key === 'rot') return easeOutSineT(p);
    }
    if (key === 'world' || key === 'model') return easeInExpoT(p);
    return p;
  }
  // 原版瞄具分划/红点锚点：枪身 + scope_pos 骨骼 + 附件 scope_view 摄像机定位点（view_pt）
  function projectSightPoint(md, root, aid, W, H) {
    if (!md || !md.cmats || !md.boneMap) return null;
    var meta = ATT3D_META[aid], vp = meta && (meta.reticle_pt || meta.view_pt);
    var sbi = md.boneMap['scope_pos'];
    if (!vp || sbi == null) return null;
    var cm = md.cmats, o = sbi * 12, x = vp[0], y = vp[1], z = vp[2];
    var X = cm[o] * x + cm[o + 1] * y + cm[o + 2] * z + cm[o + 3];
    var Y = cm[o + 4] * x + cm[o + 5] * y + cm[o + 6] * z + cm[o + 7];
    var Z = cm[o + 8] * x + cm[o + 9] * y + cm[o + 10] * z + cm[o + 11];
    if (!(Z > 0.05)) return null;
    var f = (H / 2) / Math.tan((root.fov || 60) * D2R / 2);
    return { x: W / 2 + X / Z * f, y: H / 2 - Y / Z * f, z: Z };
  }
  // 原版 ScopeLensRenderer / ScopeLensConfig 的镜内视觉：镜外保留真实世界与枪模（镜筒/目镜框），
  // 镜内叠加边缘暗角/色散感与分划板；不再用 CSS 式全屏黑圈盖住世界。
  function drawScopeOverlay(ctx, W, H, info, aid, cpt) {
    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    var cx = (cpt && isFinite(cpt.x)) ? cpt.x : W * 0.5, cy = (cpt && isFinite(cpt.y)) ? cpt.y : H * 0.5, r = Math.min(W, H) * 0.38;
    var lens = (ATT3D_META[aid] && ATT3D_META[aid].scope_lens) || info && info.lens || {};
    var vw = typeof lens.vignette_width === 'number' ? lens.vignette_width : 0.35;
    var vs = typeof lens.vignette_strength === 'number' ? lens.vignette_strength : 1;
    // 镜内边缘暗角（原版 vignette_width=0.35、strength=1）
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    var g = ctx.createRadialGradient(cx, cy, r * (1 - Math.max(0.08, vw) * 0.98), cx, cy, r);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.72, 'rgba(0,0,0,' + (0.10 * vs).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(0,0,0,' + (0.72 * vs).toFixed(3) + ')');
    ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    // tint（原版 #D8A376 @ 0.2 等）
    if (lens.tint && lens.tint_strength) {
      ctx.globalAlpha = Math.min(0.35, lens.tint_strength * 0.55);
      ctx.fillStyle = lens.tint; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // 镜片像圈边缘：原版目镜框/像圈是厚黑框 + 内侧细微反光边，不能只有一圈细线
    var rimW = Math.max(4, r * 0.045);
    ctx.strokeStyle = 'rgba(9,10,11,0.95)'; ctx.lineWidth = rimW;
    ctx.beginPath(); ctx.arc(cx, cy, r - rimW * 0.5, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(190,184,172,0.28)'; ctx.lineWidth = Math.max(1, r * 0.009);
    ctx.beginPath(); ctx.arc(cx, cy, r - rimW - 1, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = Math.max(1, r * 0.012);
    ctx.beginPath(); ctx.arc(cx, cy, r + rimW * 0.25, 0, Math.PI * 2); ctx.stroke();
    // 分划板：细十字 + 粗外柱 + 密位点
    ctx.strokeStyle = 'rgba(12,12,12,0.9)'; ctx.fillStyle = 'rgba(12,12,12,0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx - r * 0.12, cy); ctx.moveTo(cx + r * 0.12, cy); ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy - r * 0.12); ctx.moveTo(cx, cy + r * 0.12); ctx.lineTo(cx, cy + r); ctx.stroke();
    ctx.lineWidth = Math.max(2, r * 0.028);
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx - r * 0.55, cy); ctx.moveTo(cx + r * 0.55, cy); ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy + r * 0.55); ctx.lineTo(cx, cy + r); ctx.stroke();
    for (var i = 1; i <= 4; i++) {
      var d = i * r * 0.095;
      ctx.beginPath(); ctx.arc(cx - d, cy, 1.05, 0, Math.PI * 2); ctx.arc(cx + d, cy, 1.05, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy + d, 1.05, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(230,35,25,0.92)'; ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.2, r * 0.012), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.restore();
  }
  function drawRedDot(ctx, W, H, pt) {
    var cx = pt && isFinite(pt.x) ? pt.x : W * 0.5, cy = pt && isFinite(pt.y) ? pt.y : H * 0.5;
    if (cx < -20 || cy < -20 || cx > W + 20 || cy > H + 20) return;
    ctx.save(); ctx.globalAlpha = 0.95; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#FF3020'; ctx.beginPath();
    // 原版红点分划发光点：随枪身/瞄具一起运动，尺寸按屏幕高度缩放
    var rr = Math.max(1.4, Math.min(W, H) * 0.0032);
    ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,70,50,0.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, rr * 3.2, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  // 当前 HUD 画面里左右手臂投影包围盒（逻辑坐标），用于边界测试确认开火时手不会飞出屏幕/飘到天上
  function calcHandBounds(md, W, H, fov) {
    if (!md || !md.cmats || !md.hands || !md.verts) return null;
    var f = (H / 2) / Math.tan((fov || 60) * D2R / 2), cx = W / 2, cy = H / 2;
    var ageo = ARM_TEX.slim ? ARM_GEO_SLIM : ARM_GEO_CLASSIC;
    var out = { W: W, H: H, fov: fov || 60, slim: !!ARM_TEX.slim };
    var sides = ['left', 'right'];
    for (var si = 0; si < 2; si++) {
      var side = sides[si], hbi = md.hands[side]; if (hbi == null) continue;
      var hg = ageo[side], hm = hbi * 12, cm = md.cmats;
      var a0 = cm[hm], a1 = cm[hm + 1], a2 = cm[hm + 2], a3 = cm[hm + 3];
      var b0 = cm[hm + 4], b1 = cm[hm + 5], b2 = cm[hm + 6], b3 = cm[hm + 7];
      var c0 = cm[hm + 8], c1 = cm[hm + 9], c2 = cm[hm + 10], c3 = cm[hm + 11];
      var mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9, ok = 0;
      for (var v = 0; v < hg.n * 4; v++) {
        var x = hg.verts[v * 3], y = hg.verts[v * 3 + 1], z = hg.verts[v * 3 + 2];
        var vx = a0 * x + a1 * y + a2 * z + a3, vy = b0 * x + b1 * y + b2 * z + b3, vz = c0 * x + c1 * y + c2 * z + c3;
        if (vz <= 0.02) continue;
        var sx = cx + vx / vz * f, sy = cy - vy / vz * f;
        if (sx < mnx) mnx = sx; if (sx > mxx) mxx = sx; if (sy < mny) mny = sy; if (sy > mxy) mxy = sy; ok++;
      }
      out[side] = ok ? { minX: Math.round(mnx), maxX: Math.round(mxx), minY: Math.round(mny), maxY: Math.round(mxy), verts: ok } : null;
    }
    return out;
  }

  // ================= 第三人称手持枪模（真正的 3D 模型，替换原版平面图标） =================
  // 对照原版 TACZ 1.20.1 源码：
  //  · 姿势：ThirdPersonManager.DEFAULT.animateGunHold/animateGunAim（HumanoidModel.setupAnim 的 TAIL 覆盖）
  //  · 枪模：GunItemRendererWrapper + GunItemTransforms.apply(THIRD_PERSON_RIGHT_HAND)（thirdperson_hand 定位组 + 0.6 缩放）
  //  · 手臂到手持物的变换：vanilla ItemInHandLayer.renderArmWithItem（translateToHand 之后的 4 个矩阵）
  //  · 枪模本身为静态 rest pose（BedrockGunModel 在第一人称渲染后 cleanAnimationTransform，第三人称不播动画）
  var TP = { built: {}, last: null, draws: 0 };
  function tpPathOf(md) {
    if (md.tpPathCache) return md.tpPathCache;
    if (!md.boneMap || md.boneMap.thirdperson_hand == null) return null;
    var idx = md.boneMap.thirdperson_hand, p = [];
    while (idx >= 0) { p.push(idx); idx = md.bone[idx * 7] | 0; }
    p.reverse();
    md.tpPathCache = p; return p;
  }
  function tpSig(id) {
    ensure(id);
    var att = st.att[id] || {}, out = [];
    for (var i = 0; i < ATT_ORDER.length; i++) {
      var a = att[ATT_ORDER[i]] || '';
      if (a && ATT3D_META[a]) {
        var fl0 = attMdOf(a);
        a += (fl0 && fl0.n && fl0.verts ? '#' : '~');
      }
      out.push(a);
    }
    return id + '|' + out.join(',');
  }
  function buildThirdPersonGun(key, r) {
    var g = GUNS[key], md = mdOf(g.model);
    if (!md || !md.luts || !md.verts || !r) return null;
    var sig = tpSig(key);
    if (md.tpModelName && md.tpSig === sig && r.models[md.tpModelName]) return md.tpModelName;
    var saveR = md.poseR.slice(), saveP = md.poseP.slice(), saveS = md.poseS.slice(), saveMask = md.poseMask.slice();
    // 第三人称：rest pose（不叠 any 动画）
    md.poseMask.fill(0);
    computeMats(md, null);
    var mats = new Float32Array(md.mats);
    md.poseR.set(saveR); md.poseP.set(saveP); md.poseS.set(saveS); md.poseMask.set(saveMask);
    computeMats(md, null);
    var vis = gunRenderVis(key);
    var arr = [];
    function pushFace(vp, uvs, uo) {
      var e1x = vp[1][0] - vp[0][0], e1y = vp[1][1] - vp[0][1], e1z = vp[1][2] - vp[0][2];
      var e2x = vp[3][0] - vp[0][0], e2y = vp[3][1] - vp[0][1], e2z = vp[3][2] - vp[0][2];
      var nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      var nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      for (var k2 = 0; k2 < 4; k2++) {
        arr.push(vp[k2][0], vp[k2][1], vp[k2][2], uvs[uo + k2 * 2], uvs[uo + k2 * 2 + 1], nx, ny, nz);
      }
    }
    var verts = md.verts, uvs = md.uvs, bIdx = md.bIdx, np = md.np;
    for (var p = 0; p < np; p++) {
      if (md.boneGroup) {
        var bg = md.boneGroup[bIdx[p]];
        if (bg === -1 && vis.ext > 0) continue;
        if (bg === -2 && vis.hideMuzzle) continue;
        if (bg === -3 && vis.scopeId) continue;
        if (bg === -4 && !vis.scopeId) continue;
        if (bg === -5 && vis.scopeId) continue;
        if (bg === -6 && !(vis.scopeId && vis.showMount)) continue;
        if (bg === -7 && vis.hideStock) continue;
        if (bg > 0 && bg !== vis.ext) continue;
      }
      var bm = bIdx[p] * 12;
      var r0 = mats[bm], r1 = mats[bm + 1], r2 = mats[bm + 2], r3 = mats[bm + 3];
      var r4 = mats[bm + 4], r5 = mats[bm + 5], r6 = mats[bm + 6], r7 = mats[bm + 7];
      var r8 = mats[bm + 8], r9 = mats[bm + 9], r10 = mats[bm + 10], r11 = mats[bm + 11];
      var vp = [];
      for (var k = 0; k < 4; k++) {
        var vx = verts[p * 12 + k * 3], vy = verts[p * 12 + k * 3 + 1], vz = verts[p * 12 + k * 3 + 2];
        vp.push([r0 * vx + r1 * vy + r2 * vz + r3, r4 * vx + r5 * vy + r6 * vz + r7, r8 * vx + r9 * vy + r10 * vz + r11]);
      }
      pushFace(vp, uvs, p * 8);
    }
    if (md.exN) {
      var ev = md.exVerts, eu = md.exUvs, eb = md.exBIdx, et = md.exTag, eA = md.exAdapters;
      for (var ep = 0; ep < md.exN; ep++) {
        var tg = et[ep];
        if (tg === 20) { if (!vis.showMount) continue; }
        else if (tg >= 1 && tg <= 3) { if (vis.ext !== tg) continue; }
        else if (tg >= 10) { var eai = tg - 10; if (!eA || !vis.adapterNodes || vis.adapterNodes.indexOf(eA[eai]) < 0) continue; }
        var ebm = eb[ep] * 12;
        var ea0 = mats[ebm], ea1 = mats[ebm + 1], ea2 = mats[ebm + 2], ea3 = mats[ebm + 3];
        var eb0 = mats[ebm + 4], eb1 = mats[ebm + 5], eb2 = mats[ebm + 6], eb3 = mats[ebm + 7];
        var ec0 = mats[ebm + 8], ec1 = mats[ebm + 9], ec2 = mats[ebm + 10], ec3 = mats[ebm + 11];
        var evp = [], evo = ep * 12;
        for (var ek = 0; ek < 4; ek++) {
          var ex = ev[evo + ek * 3], ey = ev[evo + ek * 3 + 1], ez = ev[evo + ek * 3 + 2];
          evp.push([ea0 * ex + ea1 * ey + ea2 * ez + ea3, eb0 * ex + eb1 * ey + eb2 * ez + eb3, ec0 * ex + ec1 * ey + ec2 * ez + ec3]);
        }
        pushFace(evp, eu, ep * 8);
      }
    }
    var data = new Float32Array(arr);
    var name = '__tacz_tp_' + key + '_' + sig.replace(/[^a-z0-9]/gi, '_');
    var texName = '__tacz_tp_tex_' + key;
    if (!r.models[name]) {
      var vao = r.modelVao(data);
      r.models[name] = { parts: [{ name: 'gun', pivot: [0, 0, 0], mesh: { vao: vao, n: data.length / 8 } }] };
    }
    md.tpModelName = name; md.tpSig = sig; md.tpTexName = texName; md.tpTexReady = false;
    if (!r.entityTex[texName]) {
      var img = new Image();
      img.onload = function () { try { r.entityTex[texName] = r.tex2D(img, false); md.tpTexReady = true; } catch (e) {} };
      img.onerror = function () {};
      img.src = (function (u) { try { if (typeof u === 'string' && u && !/^(data:|blob:|https?:|\/\/|mods\/|\/|\.\/)/.test(u)) return api.assetUrl(u); } catch (eI) {} return u; })(md.raw.tex);
    } else md.tpTexReady = true;
    // 第三人称也显示已安装配件：把配件扁平网格按枪模 rest 槽位骨骼变换到枪模空间，单独贴图绘制
    if (!TP.attBuilt) TP.attBuilt = {};
    md.tpAttList = [];
    if (md.boneMap) {
      for (var ai = 0; ai < ATT_ORDER.length; ai++) {
        var atype = ATT_ORDER[ai], aaid = vis.att[atype];
        if (!aaid || !ATT3D_META[aaid]) continue;
        var fl = attMdOf(aaid); if (!fl || !fl.n || !fl.verts) continue;
        var sbn = SLOT_BONE[atype]; if (!sbn) continue;
        var sbi = md.boneMap[sbn]; if (sbi == null) continue;
        var ckey = md.name + '|' + aaid;
        var built = TP.attBuilt[ckey];
        if (!built || !r.models[built.name]) {
          var sbm = sbi * 12;
          var fa0 = mats[sbm], fa1 = mats[sbm + 1], fa2 = mats[sbm + 2], fa3 = mats[sbm + 3];
          var fb0 = mats[sbm + 4], fb1 = mats[sbm + 5], fb2 = mats[sbm + 6], fb3 = mats[sbm + 7];
          var fc0 = mats[sbm + 8], fc1 = mats[sbm + 9], fc2 = mats[sbm + 10], fc3 = mats[sbm + 11];
          var aarr = [];
          for (var ap = 0; ap < fl.n; ap++) {
            var avp = [], avo = ap * 12;
            for (var ak = 0; ak < 4; ak++) {
              var ax = fl.verts[avo + ak * 3], ay = fl.verts[avo + ak * 3 + 1], az = fl.verts[avo + ak * 3 + 2];
              avp.push([fa0 * ax + fa1 * ay + fa2 * az + fa3, fb0 * ax + fb1 * ay + fb2 * az + fb3, fc0 * ax + fc1 * ay + fc2 * az + fc3]);
            }
            var ae1x = avp[1][0] - avp[0][0], ae1y = avp[1][1] - avp[0][1], ae1z = avp[1][2] - avp[0][2];
            var ae2x = avp[3][0] - avp[0][0], ae2y = avp[3][1] - avp[0][1], ae2z = avp[3][2] - avp[0][2];
            var anx = ae1y * ae2z - ae1z * ae2y, any = ae1z * ae2x - ae1x * ae2z, anz = ae1x * ae2y - ae1y * ae2x;
            var anl = Math.hypot(anx, any, anz) || 1; anx /= anl; any /= anl; anz /= anl;
            var auo = ap * 8;
            for (var ak2 = 0; ak2 < 4; ak2++) {
              aarr.push(avp[ak2][0], avp[ak2][1], avp[ak2][2], fl.uvs[auo + ak2 * 2], fl.uvs[auo + ak2 * 2 + 1], anx, any, anz);
            }
          }
          var adata = new Float32Array(aarr);
          var aname = '__tacz_tp_att_' + md.name + '_' + aaid;
          var atex = '__tacz_tp_attex_' + aaid;
          var avao = r.modelVao(adata);
          r.models[aname] = { parts: [{ name: 'att', pivot: [0, 0, 0], mesh: { vao: avao, n: adata.length / 8 } }] };
          built = TP.attBuilt[ckey] = { name: aname, texName: atex };
        }
        if (!r.entityTex[built.texName]) {
          (function (bn, src) {
            var im = new Image();
            im.onload = function () { try { r.entityTex[bn] = r.tex2D(im, false); } catch (e) {} };
            im.onerror = function () {};
            im.src = src;
          })(built.texName, (function () { try { return api.assetUrl('att3d/tex/' + aaid + '.png'); } catch (e) { return 'mods/tacz/assets/att3d/tex/' + aaid + '.png'; } })());
        }
        md.tpAttList.push(built);
      }
    }
    // 第三人称激光瞄准器：按 rest 骨骼 laser_pos 沿 -Z 生成细长绿色光束模型（与第一人称同方向/长度，0.6 缩放折算）
    md.tpLaserName = null; md.tpLaserTexName = null;
    if (vis && vis.att && isRealLaser(vis.att.laser) && md.boneMap && md.boneMap.laser_pos != null) {
      var lbi2 = md.boneMap.laser_pos, lbm = lbi2 * 12;
      var lcfg2 = LASER_CFG[vis.att.laser] || { bx: 0, by: 0, bz: 0 };
      var lbx2 = lcfg2.bx || 0, lby2 = lcfg2.by || 0, lbz2 = lcfg2.bz || 0;
      var ox = mats[lbm + 3] + mats[lbm] * lbx2 + mats[lbm + 1] * lby2 + mats[lbm + 2] * lbz2;
      var oy = mats[lbm + 7] + mats[lbm + 4] * lbx2 + mats[lbm + 5] * lby2 + mats[lbm + 6] * lbz2;
      var oz = mats[lbm + 11] + mats[lbm + 8] * lbx2 + mats[lbm + 9] * lby2 + mats[lbm + 10] * lbz2;
      var dx = -mats[lbm + 2], dy = -mats[lbm + 6], dz = -mats[lbm + 10];
      var dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      var BL = 2.0 / 0.6; // 第一人称 2 格世界长度，第三人称枪模整体缩放 0.6
      var ex = ox + dx * BL, ey = oy + dy * BL, ez = oz + dz * BL;
      var ux0 = 0, uy0 = 1, uz0 = 0;
      if (Math.abs(dy) > 0.95) { ux0 = 1; uy0 = 0; uz0 = 0; }
      var ax = dy * uz0 - dz * uy0, ay = dz * ux0 - dx * uz0, az = dx * uy0 - dy * ux0;
      var al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
      var bx = dy * az - dz * ay, by = dz * ax - dx * az, bz = dx * ay - dy * ax;
      var lw = 0.03;
      var lbmData = [];
      function lq(p0, p1, p2, p3) {
        var e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
        var e2x = p3[0] - p0[0], e2y = p3[1] - p0[1], e2z = p3[2] - p0[2];
        var nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        var nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        var q = [p0, p1, p2, p3];
        for (var qi = 0; qi < 4; qi++) lbmData.push(q[qi][0], q[qi][1], q[qi][2], 0.5, 0.5, nx, ny, nz);
      }
      function lplane(vx, vy, vz) {
        var s0 = [ox - vx * lw, oy - vy * lw, oz - vz * lw], s1 = [ox + vx * lw, oy + vy * lw, oz + vz * lw];
        var e0 = [ex - vx * lw, ey - vy * lw, ez - vz * lw], e1 = [ex + vx * lw, ey + vy * lw, ez + vz * lw];
        lq(s0, s1, e1, e0); lq(e0, e1, s1, s0);
      }
      lplane(ax, ay, az); lplane(bx, by, bz);
      var ldata = new Float32Array(lbmData);
      var lname = '__tacz_tp_laser_' + md.name + '_' + sig.replace(/[^a-z0-9]/gi, '_');
      if (!r.models[lname]) r.models[lname] = { parts: [{ name: 'laser', pivot: [0, 0, 0], mesh: { vao: r.modelVao(ldata), n: ldata.length / 8 } }] };
      var ltex = '__tacz_tp_laser_tex_' + md.name + '_' + vis.att.laser;
      if (!r.entityTex[ltex]) {
        try {
          var lcv = document.createElement('canvas'); lcv.width = 2; lcv.height = 2;
          var lctx = lcv.getContext('2d');
          lctx.fillStyle = (ATT[vis.att.laser] && ATT[vis.att.laser].color) || '#55FF55';
          lctx.fillRect(0, 0, 2, 2);
          r.entityTex[ltex] = r.tex2D(lcv, false);
        } catch (eL) {}
      }
      if (r.entityTex[ltex]) { md.tpLaserName = lname; md.tpLaserTexName = ltex; }
    }
    return name;
  }
  // 原版 ThirdPersonManager.DEFAULT 的第三人称持枪矩阵：枪模 rest 顶点(Java/TACZ 模型空间) -> TinyMC 玩家模型空间(像素*0.0625, y 向上, x 镜像)
  // 输入视角 pitch/headY 为 TinyMC 玩家姿态里的 head.rx / head.ry；aim 对应 animateGunAim 的 synAimingProgress。
  function tpGunMatrix(md, headRx, headRy, aim) {
    var G = M4.create();
    // Java PlayerModel 空间 (y 向下, x 向右, 脚在 y=24px) -> TinyMC 玩家模型空间 (y 向上, x 镜像)：
    // p_T = (-px, 24 - py, pz)/16；再 +0.0625 x 以对齐 TinyMC 右臂实际轴线（TinyMC 右臂 pivot x=6px，vanilla=5px）
    // 微调：原版右手锚点略偏右偏上，前视时枪像架在手臂上方；左移1.6px、下移1.5px、后移1.4px后枪身正好夹在左右手之间（仍保持原版朝向/姿态）
    M4.translate(G, -0.0375, 1.408, 0.0875);
    M4.scale(G, -1, -1, 1);
    var aimP = Math.max(0, Math.min(1, aim || 0));
    var xRot, yRot;
    // headRy 是 TinyMC 空间的头部相对偏航；Java 模型绕 Y 转 180°，head.yRot_Java = -headRy。
    if (aimP <= 0) { xRot = -1.4 - headRx; yRot = -0.3 - headRy; }
    else { var l1 = 0.3 + 0.05 * aimP, l2 = 1.4 + 0.2 * aimP; xRot = -l2 - headRx; yRot = -l1 - headRy; }
    // HumanoidModel.translateToHand(RIGHT_ARM)：右臂 pivot (-5,2,0)px，Z*Y*X
    M4.translate(G, -5 / 16, 2 / 16, 0);
    M4.rotY(G, yRot);
    M4.rotX(G, xRot);
    // ItemInHandLayer.renderArmWithItem：XP -90°，YP 180°，translate(+1/16, 0.125, -0.625)
    M4.rotX(G, -Math.PI / 2);
    M4.rotY(G, Math.PI);
    M4.translate(G, 1 / 16, 0.125, -0.625);
    // ItemRenderer 调 BEWLR 前 translate(-0.5,-0.5,-0.5)
    M4.translate(G, -0.5, -0.5, -0.5);
    // GunItemTransforms.apply(THIRD_PERSON_RIGHT_HAND, scale=0.6)
    M4.translate(G, 0.5, 2, 0.5);
    M4.scale(G, -1, -1, 1);
    M4.translate(G, 0, 1.5, 0);
    var path = tpPathOf(md) || [];
    for (var pi = path.length - 1; pi >= 0; pi--) {
      var bi = path[pi], b = bi * 7, par = md.bone[b] | 0;
      var bx = md.bone[b + 1], by = md.bone[b + 2], bz = md.bone[b + 3];
      var prx = md.bone[b + 4], pry = md.bone[b + 5], prz = md.bone[b + 6];
      M4.rotX(G, -prx); M4.rotY(G, -pry); M4.rotZ(G, -prz);
      if (par >= 0) M4.translate(G, -bx * 0.6, -by * 0.6, -bz * 0.6);
      else M4.translate(G, -bx * 0.6, (1.5 - by) * 0.6, -bz * 0.6);
    }
    M4.translate(G, 0, -1.5, 0);
    M4.translate(G, 0, 1.5, 0);
    M4.scale(G, 0.6, 0.6, 0.6);
    M4.translate(G, 0, -1.5, 0);
    return G;
  }
  function tpGunKey(e, stk) {
    try { if (e && api.raw.game && e === api.raw.game.player) { var hk = heldKey(); return GUNS[hk] ? hk : null; } } catch (err) {}
    if (!stk) return null;
    try { var it = api.raw.ITEMS[stk.id], k = it && it.key; if (k && GUNS[k]) return k; } catch (err) {}
    try {
      var IK = api.raw.ITEM_KEY || {};
      for (var _k in GUNS) { if (IK[_k] !== undefined && stk.id === IK[_k]) return _k; }
      if (IK.tacz_ak47 !== undefined && stk.id === IK.tacz_ak47) return 'tacz_ak47';
      if (IK.tacz_deagle !== undefined && stk.id === IK.tacz_deagle) return 'tacz_deagle';
      if (IK.tacz_awm !== undefined && stk.id === IK.tacz_awm) return 'tacz_awm';
      if (IK.tacz_glock18 !== undefined && stk.id === IK.tacz_glock18) return 'tacz_glock18';
    } catch (err) {}
    return null;
  }
  function drawThirdPersonGun(am, stk, e, lt, env, r, left) {
    if (left) return false;
    var key = tpGunKey(e, stk); if (!key) return false;
    var md = mdOf(GUNS[key].model); if (!md) return false;
    var name = buildThirdPersonGun(key, r);
    if (!name || !md.tpTexReady || !r.entityTex[md.tpTexName]) { st.tpGun = key + ':loading'; return true; }
    var rm = e && e.__tpRootM; if (!rm) { st.tpGun = key + ':noroot'; return false; }
    // 头/身朝向取“这具身体自己”的：本地玩家和房主眼里的客人都要按各自的头转枪
    var gg = null; try { gg = api.raw.game; } catch (err) {}
    var p = e && e.pitch !== undefined ? e : (gg && gg.player), headRx = 0, headRy = 0;
    if (p) {
      headRx = p.pitch || 0;
      var by = p.bodyYaw !== undefined ? p.bodyYaw : p.yaw;
      var hy = (p.yaw || 0) - by;
      while (hy > Math.PI) hy -= Math.PI * 2;
      while (hy < -Math.PI) hy += Math.PI * 2;
      headRy = hy;
    }
    var G = tpGunMatrix(md, headRx, headRy, 0);
    var m = M4.create();
    M4.mul(m, rm, G);
    r.drawModel(name, md.tpTexName, m, null, lt, env, {});
    var attInfo = [];
    if (md.tpAttList) {
      for (var ai = 0; ai < md.tpAttList.length; ai++) {
        var am = md.tpAttList[ai];
        var rdy = !!(am && r.entityTex[am.texName]);
        attInfo.push({ tex: am && am.texName, ready: rdy });
        if (!rdy) continue;
        r.drawModel(am.name, am.texName, m, null, lt, env, {});
      }
    }
    if (md.tpLaserName && r.models[md.tpLaserName] && md.tpLaserTexName && r.entityTex[md.tpLaserTexName]) {
      try { r.drawModel(md.tpLaserName, md.tpLaserTexName, m, null, [1, 1], env, {}); } catch (eL2) {}
    }
    TP.attInfo = attInfo;
    st.tpGun = key; TP.last = key; TP.draws++;
    return true;
  }
  api.thirdPersonItem(drawThirdPersonGun);

  // 第三人称持枪姿势：完全照搬原版 TACZ 1.20.1 ThirdPersonManager.DEFAULT（HumanoidModel.setupAnim TAIL 覆盖）
  // Java: rightArm.yRot=-0.3+head.yRot, leftArm.yRot=0.8+head.yRot, xRot=-1.4+head.xRot (瞄准时 -0.3~-0.35 / -1.4~-1.6)
  // TinyMC 玩家模型 (= Java 模型绕 Y 转 180°): rx=-xRot, ry=+yRot；head.xRot=-head.rx、head.yRot=+head.ry ⇒ rx=1.4+head.rx, 右 ry=-0.3+head.ry, 左 ry=0.8+head.ry
  function ensurePoseWrap(gg) {
    if (!gg) return;
    try { installCameraPrep(gg); } catch (eCP) {}
    if (gg.__taczPoseWrapped || typeof gg.playerPose !== 'function') return;
    var orig = gg.playerPose;
    gg.playerPose = function (a) {
      var P = orig.apply(this, arguments);
      try {
        if (gun()) {
          var hrx = (P.head && P.head.rx) || 0, hry = (P.head && P.head.ry) || 0;
          var aim = Math.max(0, Math.min(1, st.aimT || 0));
          var rx, ryR, ryL;
          if (aim <= 0) { rx = 1.4 + hrx; ryR = 0.3 + hry; ryL = -0.8 + hry; }
          else {
            var l1 = 0.3 + 0.05 * aim, l2 = 1.4 + 0.2 * aim;
            rx = l2 + hrx; ryR = l1 + hry; ryL = -0.8 + hry;
          }
          P.rarm.rx = rx; P.rarm.ry = ryR; P.rarm.rz = 0;
          P.larm.rx = rx; P.larm.ry = ryL; P.larm.rz = 0;
        }
      } catch (e) {}
      return P;
    };
    gg.__taczPoseWrapped = true;
  }
  // 其他玩家（房主眼里的客人、客人眼里的房主）：同一套持枪姿势。原版 ThirdPersonManager 对每个玩家都生效，
  // 只包 game.playerPose 时客人的手臂还是普通走路姿势，第三/第二人称看起来就像没拿枪。
  function ensureRemotePoseWrap() {
    try {
      if (typeof NetPlayer === 'undefined' || !NetPlayer.prototype || NetPlayer.prototype.__taczPoseWrapped) return;
      var orig = NetPlayer.prototype.pose;
      if (typeof orig !== 'function') return;
      NetPlayer.prototype.pose = function (a) {
        var P = orig.apply(this, arguments);
        try {
          var stk = this.heldId != null ? { id: this.heldId } : null;
          if (tpGunKey(this, stk)) {
            var hrx = (P.head && P.head.rx) || 0, hry = (P.head && P.head.ry) || 0;
            // 站姿（腰射）：和本地同一组数（rx=1.4+头pitch，右臂 ry=0.3+头yaw，左臂 -0.8+头yaw）
            var rx = 1.4 + hrx, ryR = 0.3 + hry, ryL = -0.8 + hry;
            P.rarm.rx = rx; P.rarm.ry = ryR; P.rarm.rz = 0;
            P.larm.rx = rx; P.larm.ry = ryL; P.larm.rz = 0;
          }
        } catch (err) {}
        return P;
      };
      NetPlayer.prototype.__taczPoseWrapped = true;
    } catch (err) {}
  }
  try { ensurePoseWrap(api.raw.game); } catch (e) {}
  try { ensureRemotePoseWrap(); } catch (e) {}

  // ---------- 每帧 ----------
  function tick(dt) {
    // 姿势接管只装一次（进世界后 game 才存在）
    try { if (!st.poseWrapped && api.raw.game) { ensurePoseWrap(api.raw.game); st.poseWrapped = !!api.raw.game.__taczPoseWrapped; } } catch (ePW) {}
    try { if (!st.remotePoseWrapped) { ensureRemotePoseWrap(); st.remotePoseWrapped = true; } } catch (eRW) {}
    tickTaczProjectiles(dt);
    var id = gun();
    if (id !== st.lastGun) {
      stopAllGunSounds('switch_gun');
      if (id) {
        ensure(id);
        ensureGunAsset(GUNS[id].model);
        preloadGunSounds(gunKey(id));
        var an = animOf(mdOf(GUNS[id].model), 'draw');
        st.drawDur = an ? an.len : GUNS[id].draw; st.drawT = st.drawDur;
        st.shootT = 0; st.inspectT = 0; st.switchT = 0; st.reloadT = 0; st.shellActive = false; st.boltPending = false; st.boltT = 0;
        snd(id, 'draw', 0.72, 1);
        if (st.lastGun) sndLog({ kind: 'gun_switch', from: st.lastGun, to: id });
      }
      st.aimToggle = false; st.aimT = 0; st.aiming = false; st.pcLeft = false; st.pcAim = false; st.firing = false;
      st.lastGun = id;
    }
    if (!id) {
      st.firing = false; st.parts.length = 0;
      st.aimToggle = false; st.aimT = 0; st.aiming = false; st.pcLeft = false; st.pcAim = false;
      try { var g0 = api.raw.game; if (g0) { g0.modAdsZoom = 1; g0.modHideCrosshair = false; var pl1 = g0.player; if (pl1) { pl1.modSpeedMul = 1; pl1.modNoSprint = false; } } } catch (e) {}
      return;
    }
    var g = GUNS[id];
    ensure(id);
    if (!mdOf(g.model)) ensureGunAsset(g.model);

    if (SND_ENG.master) { try { SND_ENG.master.gain.value = taczMasterVol(); } catch (eMV) {} }
    if (st.cd > 0) st.cd -= dt;
    st.bloom = Math.max(0, st.bloom - dt * 3.2);
    if (st.drawT > 0) st.drawT = Math.max(0, st.drawT - dt);
    if (st.inspectT > 0) st.inspectT = Math.max(0, st.inspectT - dt);
    if (st.shootT > 0) st.shootT = Math.max(0, st.shootT - dt);
    if (st.boltT > 0) {
      st.boltT = Math.max(0, st.boltT - dt);
      if (st.boltT <= 0 && id && st.ammo[id] > 0) st.chamber[id] = true; // 原版 LivingEntityBolt 拉栓完成：若弹匣有弹则上膛
    }
    if (st.switchT > 0) st.switchT = Math.max(0, st.switchT - dt);
    if (st.boltPending && st.shootT <= 0 && st.cd <= 0 && st.boltT <= 0 && st.reloadT <= 0 && st.drawT <= 0 && st.switchT <= 0) {
      st.boltPending = false;
      startBoltAction(id);
    }

    if (st.shellActive && st.reloadT > 0) {
      tickShellReload(id, dt);
    } else if (st.reloadT > 0) {
      st.reloadT -= dt;
      var fzr = self.__TACZ_FREEZE && self.__TACZ_FREEZE.reloadT;
      if (fzr != null && fzr > 0) st.reloadT = fzr;
      if (!st.reloadFed && st.reloadFeed > 0 && st.reloadDur - st.reloadT >= st.reloadFeed) feedReload(id);
      if (st.reloadT <= 0) {
        st.reloadT = 0;
        feedReload(id);
      }
    }

    // PC（非触屏模式）：虚拟按钮隐藏；按住右键开镜，左键开火（全自动按住连发）
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    ensurePoseWrap(gg);
    var playing = !!(gg && gg.state === 'play' && !(gg.ui && gg.ui.screen));
    var isTouch = true;
    try { isTouch = typeof touchOn === 'function' ? !!touchOn(gg) : true; } catch (e) {}
    if (!isTouch) {
      var rm = (gg && gg.rawMouse) || [false, false, false];
      var lmb = playing && !!rm[0];
      if (lmb && !st.pcLeft) { st.pcLeft = true; st.firing = true; fire(); }
      else if (!lmb && st.pcLeft) { st.pcLeft = false; st.firing = false; }
      st.pcAim = playing && !!rm[2];
    } else {
      st.pcLeft = false; st.pcAim = false;
    }

    // 开镜目标：装填 / 拔枪 / 切模式 / 非第一人称时不能开镜（触屏开镜按钮为切换式，PC 右键为按住式）
    var perspNow = gg ? (gg.perspective || 0) : 0;
    var canAim = playing && perspNow === 0 && st.drawT <= 0 && st.reloadT <= 0 && st.switchT <= 0 && !(GUNS[id] && GUNS[id].melee);
    st.aiming = canAim && (isTouch ? !!st.aimToggle : !!st.pcAim);
    // 原版 LivingEntitySpeedModifier / LivingEntityAim：重量 -0.015*weight（MULTIPLY_BASE）+ move_speed（MULTIPLY_TOTAL）；瞄准/换弹禁止冲刺
    try {
      var sttSp = statsOf(id), plSp = api.raw.game.player;
      if (plSp) {
        var wasSprinting = !!plSp.sprinting;
        // 原版 LivingEntitySpeedModifier / 跑射延迟：停止冲刺后需等待 sprint_time 才能开火
        if (wasSprinting) st.sprintT = Math.max(0, +sttSp.sprint || 0);
        else if (st.sprintT > 0) st.sprintT = Math.max(0, st.sprintT - dt);
        var mv = st.reloadT > 0 ? sttSp.moveReload : (st.aiming ? sttSp.moveAim : sttSp.moveBase);
        plSp.modSpeedMul = Math.max(0.1, (1 - 0.015 * sttSp.weight) * (1 + (mv || 0)));
        plSp.modNoSprint = !!(st.aiming || st.reloadT > 0);
        if (plSp.modNoSprint) plSp.sprinting = false;
      }
    } catch (eSp) {}
    if (st.aiming) st.inspectT = 0;

    // 全自动：按住连发；半自动只在按下那一下由 onDown / PC 左键边缘打一发；点射按原版 burst_data
    if (st.meleePending) {
      st.meleePending.t -= dt;
      if (st.meleePending.t <= 0) { var mp = st.meleePending; st.meleePending = null; try { meleeStrike(mp.id, mp.g); } catch (eMp) {} }
    }
    if (st.burstLeft > 0 && st.drawT <= 0 && st.reloadT <= 0 && st.switchT <= 0 && st.cd <= 0) fire();
    if (st.fireQueuedUntil) {
      var _qnow = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (_qnow > st.fireQueuedUntil) st.fireQueuedUntil = 0;
      else if (!st.firing) {
        if (fire()) st.fireQueuedUntil = 0;
        else if (st.reloadT > 0 || st.drawT > 0 || st.switchT > 0) st.fireQueuedUntil = 0;
      }
    }
    if (st.firing && st.mode[id] === 'auto' && st.drawT <= 0 && st.reloadT <= 0 && st.switchT <= 0 && st.cd <= 0) fire();
  }

  // 开镜进度与 ADS 曲线按真实帧时间逐帧推进；在世界渲染之前（modCameraPrep）先算好，
  // 世界 FOV / 枪模渲染 / 相机动画同帧使用同一值（旧实现在世界渲染后 HUD 才更新，开镜 FOV 慢一帧）。
  function updateAdsAdvance(gg) {
    var id = gun();
    if (!id || !GUNS[id]) { PIP.active = false; PIP.latched = false; PIP.latchAt = 0; st.viewM = null; st.viewSig = ''; try { gg.modAdsZoom = 1; gg.__taczPipCap = false; } catch (e0) {} st.adsZoomNow = 1; st.adsModelFov = null; st.adsAk = 0; return; }
    var g = GUNS[id];
    var persp = 0; try { persp = gg.perspective || 0; } catch (e1) {}
    if (persp !== 0) {
      st.aimT = 0; st.aiming = false; PIP.active = false; PIP.latched = false; PIP.latchAt = 0; st.viewM = null; st.viewSig = '';
      try { gg.modAdsZoom = 1; gg.__taczPipCap = false; } catch (e2) {}
      st.adsZoomNow = 1; st.adsModelFov = g.root.fov; st.adsAk = 0;
      return;
    }
    var nowP = (self.performance && performance.now) ? performance.now() : 0;
    var fdt = st.hudNow ? Math.min(0.1, Math.max(0, (nowP - st.hudNow) / 1000)) : 0;
    st.hudNow = nowP; st.adsFdt = fdt;
    var sttAds = statsOf(id);
    var aimTime = Math.max(0.02, sttAds.ads || g.adsTime || 0.2);
    var aimTarget = st.aiming ? 1 : 0;
    if (st.aimT < aimTarget) st.aimT = Math.min(aimTarget, st.aimT + fdt / aimTime);
    else if (st.aimT > aimTarget) st.aimT = Math.max(aimTarget, st.aimT - fdt / aimTime);
    if (ADS_DYN_GUN !== g) resetAdsDyn(g, g.root.fov);
    var scopeInfo = null, scopeIdNow = '';
    try { scopeIdNow = effectiveAtts(id).scope || ''; if (scopeIdNow) scopeInfo = attAimInfo(id, scopeIdNow); } catch (eSI) {}
    if (scopeInfo && scopeInfo.m) {
      var zAdNow = effectiveSlotAdapter(id, 'scope', scopeIdNow) || '';
      var sigV = id + '|' + scopeIdNow + '|' + zAdNow + '|' + zoomIndexFor(id, scopeIdNow);
      if (!st.viewM || st.viewM.length !== 12) st.viewM = scopeInfo.m.slice();
      else if (sigV !== st.viewSig) {
        if ((st.aimT || 0) <= 0.05) st.viewM = scopeInfo.m.slice();
      }
      st.viewSig = sigV;
      var vk = 1 - Math.exp(-Math.max(0, Math.min(0.1, fdt)) * 16);
      var vdone = true;
      for (var vi = 0; vi < 12; vi++) {
        var dv = scopeInfo.m[vi] - st.viewM[vi];
        if (Math.abs(dv) > 1e-5) { st.viewM[vi] += dv * vk; if (Math.abs(scopeInfo.m[vi] - st.viewM[vi]) > 1e-4) vdone = false; }
      }
      if (vdone) for (var vi2 = 0; vi2 < 12; vi2++) st.viewM[vi2] = scopeInfo.m[vi2];
    } else { st.viewM = null; st.viewSig = ''; }
    var adsZoom = scopeInfo ? scopeInfo.zoom : (g.ironZoom || 1);
    var adsFov = scopeInfo ? scopeInfo.fov : (g.aimFov || g.root.fov);
    var preset = g.adsPreset || '';
    var worldP = adsCurveP(preset, 'world', st.aimT);
    var modelP = adsCurveP(preset, 'model', st.aimT);
    ZOOM_DYN.target = 1 + (adsZoom - 1) * worldP;
    var zoomNow = dynAdvance(ZOOM_DYN, fdt);
    if (zoomNow < 1) zoomNow = 1;
    var __pipCap = false;
    try { __pipCap = !!(scopeInfo && scopeInfo.scope && pipCapable(id, gg)); } catch (ePC) {}
    if (!__pipCap) { PIP.latched = false; PIP.latchAt = 0; }
    try { gg.modAdsZoom = __pipCap ? 1 : zoomNow; gg.__taczPipCap = __pipCap; gg.__taczPipZoom = zoomNow; } catch (e3) {}
    MFOV_DYN.target = g.root.fov + (adsFov - g.root.fov) * modelP;
    var modelFovNow = dynAdvance(MFOV_DYN, fdt);
    AIM_DYN.target = st.aimT;
    var ak = dynAdvance(AIM_DYN, fdt);
    st.adsZoomNow = zoomNow; st.adsModelFov = modelFovNow; st.adsAk = ak;
  }

  // 原版 CameraSetupEvent / GunItemRendererWrapper.applyLevelCameraAnimation：
  // 把 camera 骨骼动画四元数按 multiplier 缩放后按 MathUtil.toEulerAngles 转成 yaw/pitch/roll 加到世界相机上。
  // 与第一人称持枪姿势使用同一份 q 和同一帧动画时间（computePose 在此调用），背景与枪模同步，消除自发抖。
  var _camQEff = [0, 0, 0, 1];
  function installCameraPrep(gg) {
    if (!gg || gg.__taczCamPrep) return;
    gg.modCameraPrep = function (a) {
      try {
        this.__taczFrameNo = (this.__taczFrameNo || 0) + 1;
        try { if (this.player) syncArmSkin(this); } catch (eSk) {}
        // 镜内放大同一帧会渲染两次（镜内第二视图 + 主视图），ADS 进度每帧只推进一次
        if (!(this.__lensAdvancedAt === this.__renderNow && !this.__lensPass)) updateAdsAdvance(this);
        if (this.__lensPass) { try { this.__lensPass.fov = pipLensFov(this, a); } catch (eLF) {} }
        st.adsFrameNo = this.__taczFrameNo;
        var id = gun();
        if (!id || !GUNS[id]) return null;
        var md = mdOf(GUNS[id].model);
        if (!md || !md.raw) return null;
        computePose(md);
        var cq = st.camQuat;
        if (!cq || (Math.abs(cq[0]) + Math.abs(cq[1]) + Math.abs(cq[2]) < 1e-6)) return null;
        var zoom = 1;
        try {
          var sAid = effectiveAtts(id).scope;
          var si = sAid ? attAimInfo(id, sAid) : null;
          zoom = Math.max(1, (si && si.zoom) || GUNS[id].ironZoom || 1);
        } catch (eZ) {}
        var mul = 1 - (st.aimT || 0) + (st.aimT || 0) / Math.sqrt(zoom);
        camQuatScaled(cq, mul, _camQEff);
        var e = camQuatEuler(_camQEff);
        // 原版 applyLevelCameraAnimation 将四元数欧拉角直接加到 MC yaw/pitch/roll。
        // TinyMC 相机 yaw_t = π - yaw_MC、pitch_t = -pitch_MC，因此 yaw/pitch 增量取反；roll 走视图矩阵 Rz 同号取反。
        return { yaw: -e[1], pitch: -e[0], roll: -e[2] };
      } catch (eC) { return null; }
    };
    gg.modLensPrepare = function (a) { return modLensPrepare(this, a); };
    gg.__taczCamPrep = true;
  }
  api.on('tick', function (e) {
    var dt = (e && e.dt) || 1 / 20;
    st.t += dt;
    try { var ggA = api.raw.game; if (ggA && ggA.player) syncArmSkin(ggA); } catch (eA) {}
    tick(Math.min(0.1, dt));
  });

  api.on('hud', function (h) {
    ui = h;
    bind();
    var id = gun();
    var W = h.width, H = h.height;
    BTN = [];
    self.__TACZ_UI = { w: W, h: H, cvs: cvs };
    self.__TACZ_BTN = BTN;
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    try { if (gg) gg.__taczLensNow = null; } catch (eLN) {}
    var scr = null; try { scr = api.raw.game.ui.screen; } catch (e) {}
    if (scr) { PIP.active = false; PIP.latched = false; PIP.latchAt = 0; st.scopeLensNorm = null; try { api.raw.game.modAdsZoom = 1; api.raw.game.__taczPipCap = false; api.raw.game.modHideCrosshair = false; var plS = api.raw.game.player; if (plS) { plS.modSpeedMul = 1; plS.modNoSprint = false; } } catch (e) {} return; }   // 菜单/背包打开时让位，不画枪也不拦截点击，并恢复世界视野
    if (!id) { PIP.active = false; PIP.latched = false; PIP.latchAt = 0; st.firstPerson = true; st.hudSkipReason = ''; st.aimT = 0; st.aiming = false; st.scopeLensScreen = null; st.scopeLensNorm = null; CLIP_LENS = null; CLIP_MASK = null; try { api.raw.game.modAdsZoom = 1; api.raw.game.__taczPipCap = false; api.raw.game.modHideCrosshair = false; var pl0 = api.raw.game.player; if (pl0) { pl0.modSpeedMul = 1; pl0.modNoSprint = false; } } catch (e) {} return; }
    var g = GUNS[id];
    ensure(id);
    var md = mdOf(g.model);
    var persp = 0; try { persp = gg.perspective || 0; } catch (e) {}
    var firstP = persp === 0;
    st.firstPerson = firstP;

    if (!firstP) {
      // 第二/第三视角：第一人称的枪模/手臂/粒子（HUD 叠层）整体隐藏，改由第三人称手持物渲染挂到玩家手上
      st.hudSkipReason = 'perspective';
      st.hudNow = 0; st.aimT = 0; st.aiming = false; st.handBounds = null;
      st.rootFov = g.root.fov;
      // 切出第一人称时清掉倍镜镜片状态，避免异常状态残留圆裁剪/镜片遮罩
      st.scopeLensScreen = null; CLIP_LENS = null; CLIP_MASK = null;
      try { gg.modAdsZoom = 1; gg.modHideCrosshair = false; } catch (e) {}
    } else {
      st.hudSkipReason = '';
      // ---- 原版高模渲染（几何/UV/贴图/动画全部来自 TACZ 原版数据） ----
      // 开镜过渡按真实帧时间平滑（tick 20Hz 只更新开镜状态，画面逐帧插值不卡顿）
      // 开镜过渡由 modCameraPrep 逐帧统一推进（与世界 FOV 同帧）；若该入口未命中则此处补一次。
      try {
        if (!gg || !st.adsFrameNo || st.adsFrameNo !== gg.__taczFrameNo) {
          if (gg) gg.__taczFrameNo = (gg.__taczFrameNo || 0) + 1;
          updateAdsAdvance(gg || {});
          if (gg) st.adsFrameNo = gg.__taczFrameNo;
        }
      } catch (eAdv) {}
      var root = g.root;
      // 开镜：未装瞄具用原版 iron_view；装了瞄具用原版 scope_view 路径 + 该瞄具的 zoom / views_fov。
      var scopeInfo = null;
      try { var sAid = effectiveAtts(id).scope; if (sAid) scopeInfo = attAimInfo(id, sAid); } catch (eSI) {}
      var adsFov = scopeInfo ? scopeInfo.fov : (g.aimFov || g.root.fov);
      var adsM = scopeInfo ? (st.viewM || scopeInfo.m) : g.aimM;
      var preset = g.adsPreset || '';
      var modelP = adsCurveP(preset, 'model', st.aimT);
      var zoomNow = st.adsZoomNow != null ? st.adsZoomNow : 1;
      var __hudPip = false;
      try { var __hSid = effectiveAtts(id).scope; __hudPip = !!(scopeInfo && scopeInfo.scope && __hSid && ATT3D_META[__hSid] && ATT3D_META[__hSid].scope && pipCapable(id, gg)); } catch (eHP) {}
      try { gg.modAdsZoom = __hudPip ? 1 : zoomNow; } catch (e) {}
      var modelFovNow = st.adsModelFov != null ? st.adsModelFov : g.root.fov;
      var ak = st.adsAk != null ? st.adsAk : st.aimT;
      if (ak > 0.0001 && adsM) {
        // 原版 FirstPersonRenderGunEvent：旋转用 adsPath.rotation 插值，平移 x/y/z 各按独立曲线补齐差值
        var rm0 = g.root.m, am0 = adsM, outM = AIM_ROOT.m;
        var rp = adsCurveP(preset, 'rot', ak), xp = adsCurveP(preset, 'x', ak), yp = adsCurveP(preset, 'y', ak), zp = adsCurveP(preset, 'z', ak);
        for (var ri = 0; ri < 12; ri++) outM[ri] = rm0[ri] * (1 - rp) + am0[ri] * rp;
        outM[3] += (am0[3] - rm0[3]) * (xp - rp);
        outM[7] += (am0[7] - rm0[7]) * (yp - rp);
        outM[11] += (am0[11] - rm0[11]) * (zp - rp);
        AIM_ROOT.fov = modelFovNow;
        root = AIM_ROOT;
      } else if (st.aimT > 0.0001 || Math.abs(modelFovNow - g.root.fov) > 0.01) {
        AIM_ROOT.fov = modelFovNow;
        for (var rj = 0; rj < 12; rj++) AIM_ROOT.m[rj] = g.root.m[rj];
        root = AIM_ROOT;
      }
      // 走路时枪+手一起晃动（开镜时自动减一点幅度）
      root = bobbedRoot(root, gg);
      // 原版 GunItemRendererWrapper.applyItemInHandCameraAnimation：第一人称镜头动画旋转乘到持枪姿势上，
      // 开镜时按 1 - aimingProgress + aimingProgress / sqrt(zoom) 缩减角度。
      // 同一帧当前动画时间先采样 pose（旧实现读上一帧 camQuat，造成 1 帧延迟抖动）。
      if (md) computePose(md);
      var cq = st.camQuat;
      if (cq && (Math.abs(cq[0]) + Math.abs(cq[1]) + Math.abs(cq[2]) > 1e-5)) {
        var cZoom = Math.max(1, (scopeInfo && scopeInfo.zoom) || 1);
        var cMul = 1 - st.aimT + st.aimT / Math.sqrt(cZoom);
        var qTmp = camQuatScaled(cq, cMul, [0,0,0,1]);
        var qx2 = qTmp[0], qy2 = qTmp[1], qz2 = qTmp[2], qw2 = qTmp[3];
        var cr00 = 1 - 2 * (qy2 * qy2 + qz2 * qz2), cr01 = 2 * (qx2 * qy2 - qz2 * qw2), cr02 = 2 * (qx2 * qz2 + qy2 * qw2);
        var cr10 = 2 * (qx2 * qy2 + qz2 * qw2), cr11 = 1 - 2 * (qx2 * qx2 + qz2 * qz2), cr12 = 2 * (qy2 * qz2 - qx2 * qw2);
        var cr20 = 2 * (qx2 * qz2 - qy2 * qw2), cr21 = 2 * (qy2 * qz2 + qx2 * qw2), cr22 = 1 - 2 * (qx2 * qx2 + qy2 * qy2);
        var srcM = root.m, outCM = CAM_ROOT.m;
        for (var ci0 = 0; ci0 < 3; ci0++) {
          var r0x = ci0 === 0 ? cr00 : ci0 === 1 ? cr10 : cr20;
          var r0y = ci0 === 0 ? cr01 : ci0 === 1 ? cr11 : cr21;
          var r0z = ci0 === 0 ? cr02 : ci0 === 1 ? cr12 : cr22;
          var oo = ci0 * 4;
          outCM[oo]     = r0x * srcM[0] + r0y * srcM[4] + r0z * srcM[8];
          outCM[oo + 1] = r0x * srcM[1] + r0y * srcM[5] + r0z * srcM[9];
          outCM[oo + 2] = r0x * srcM[2] + r0y * srcM[6] + r0z * srcM[10];
          outCM[oo + 3] = r0x * srcM[3] + r0y * srcM[7] + r0z * srcM[11];
        }
        CAM_ROOT.fov = root.fov;
        root = CAM_ROOT;
      }
      st.rootFov = root.fov;
      // 原版 RenderCrosshairEvent：开镜/持枪瞄准时取消原版准星
      try { gg.modHideCrosshair = !!(st.aimT > 0.03 || st.reloadT > 0); } catch (e) {}
      syncArmSkin(gg);
      if (md) {
        computeMats(md, root);
        var ammoOn = (st.chamber[id] ? 1 : 0) | (st.ammo[id] > 0 ? 2 : 0) | ((st.ammo[id] > 0 || st.reloadT > 0) ? 4 : 0);
        // 固定渲染分辨率：由「模组设置 → TACZ → 枪械渲染分辨率」决定（默认 100% = 跟随屏幕实际像素），
        // 不再按耗时自动升降，避免游玩时枪模清晰度来回跳。
        var nativeSs = 1;
        try { var cw = (cvs && cvs.width) || 0; if (cw > 0) nativeSs = cw / W; } catch (e) {}
        if (!(nativeSs > 0) || !isFinite(nativeSs)) nativeSs = 1;
        var rp = resPct();
        var ss = nativeSs * rp / 100;
        if (!(ss > 0.2)) ss = 1; else if (ss > 4) ss = 4; else ss = Math.round(ss * 100) / 100;
        st.nativeSs = Math.round(nativeSs * 1000) / 1000;
        st.ssMax = st.nativeSs; st.ssCur = ss; st.ss = ss; st.resPct = rp;
        h.ctx.save();
        h.ctx.globalAlpha = 1; h.ctx.globalCompositeOperation = 'source-over';
        var tR = (self.performance && performance.now) ? performance.now() : 0;
        // 原版全流程：第一人称枪模始终按当前相机与 FOV 渲染，倍镜的镜片开孔/镜身遮挡/分划全部由
        // BedrockAttachmentModel.renderScope 的模板测试在 renderGun 内完成，不再使用 2D destination-out 挖圆。
        st.scopeView = (scopeInfo && scopeInfo.scope && st.aimT > 0.82) ? gunKey(id) + '|' + (effectiveAtts(id).scope || '') : null;
        // 合成层顺序：枪口火光/烟先画（在枪的下方/后面），枪和手再画在上面；最后 destination-over 垫到 HUD 元素下面。
        var RW2 = Math.max(1, Math.round(W * ss)), RH2 = Math.max(1, Math.round(H * ss));
        ensureCB(RW2, RH2, ss);
        var cc = CB.ctx;
        cc.setTransform(1, 0, 0, 1, 0, 0);
        cc.clearRect(0, 0, RW2, RH2);
        cc.setTransform(ss, 0, 0, ss, 0, 0);
        buildRoot(root, md.rmat || (md.rmat = new Float32Array(12)));
        drawParticles(cc, W, H, md, root, ss);
        var nf = renderGun(cc, W, H, md, root, ammoOn, ss, false, id, true);
        st.lastPolys = nf;
        // 原版 ScopeLensRenderer 是主世界帧缓冲后处理（tint/vignette/畸变）；本软件渲染器拿不到主世界颜色层，
        // 镜片内已由 renderScope 模板 + CLIP_LENS 保证露出缩放后的主世界与分划，不再用不透明 2D 填充覆盖。
        h.ctx.globalCompositeOperation = 'destination-over';
        h.ctx.drawImage(CB.canvas, 0, 0, W, H);
        h.ctx.restore();
        st.lastDrawOrder = (st.scopeModelDrawn && Math.abs((st.scopeModelFrame||-1) - st.hudFrames) <= 1) ? 'scope-model' : 'muzzle-under-gun';
        // 红点/全息/倍镜分划均由 renderGun 内模板缓冲 + 原版 division/ocular 几何绘制（不再手绘黑圈/红圈）
        st.handBounds = calcHandBounds(md, W, H, root.fov);
        st.hudFrames++;
        if (tR) st.lastMs = performance.now() - tR;
      }
    }

    // 原版 GunHudOverlay：右下角竖线 + 1.5x 当前弹药 + 0.8x 备弹 + 0.5x 版本小字 + 枪械 HUD 图 + 开火模式图标
    ensure(id);
    var ammo = st.ammo[id], magS = statsOf(id).mag, cre = isCreative(), resN = reserveCount(id);
    var curText = (g.ammoCountStyle === 'PERCENT') ? (Math.round(ammo / Math.max(1, magS) * 100) + '%') : String(ammo);
    var invText = (cre || g.reloadInfinite || (isInvReloadGun(id) && hasInfiniteAmmoSource(id))) ? '∞' : String(resN);
    var ammoCol = (ammo < magS * 0.25 && ammo < 10) ? '#FF5555' : '#FFFFFF';
    var invCol = '#AAAAAA';
    var _ctx = h.ctx;
    var ammoHudBase = ammoHudRect(W, H), ammoHudLay = null, ammoHudOp = 1, ammoHudHidden = false;
    try { if (BTN_LAYOUT && typeof BTN_LAYOUT.rects === 'function') ammoHudLay = BTN_LAYOUT.rects(W, H).ammo || null; } catch (eAHL) {}
    try { if (typeof BTN_LAYOUT.opacityOf === 'function') ammoHudOp = +BTN_LAYOUT.opacityOf('ammo'); } catch (eAHO) {}
    try { if (typeof BTN_LAYOUT.hiddenOf === 'function') ammoHudHidden = !!BTN_LAYOUT.hiddenOf('ammo'); } catch (eAHH) {}
    if (!(ammoHudOp >= 0)) ammoHudOp = 1; if (ammoHudOp > 1) ammoHudOp = 1;
    var ammoHudS = 1, ammoHudTX = 0, ammoHudTY = 0;
    if (ammoHudLay && ammoHudLay.w > 0 && ammoHudBase.w > 0) {
      ammoHudS = ammoHudLay.w / ammoHudBase.w;
      if (!(ammoHudS > 0.05)) ammoHudS = 1;
      // 与布局编辑器一致：缩放围绕包围盒中心，拖动改变中心位置
      ammoHudTX = (ammoHudLay.x + ammoHudLay.w / 2) - (ammoHudBase.x + ammoHudBase.w / 2) * ammoHudS;
      ammoHudTY = (ammoHudLay.y + ammoHudLay.h / 2) - (ammoHudBase.y + ammoHudBase.h / 2) * ammoHudS;
    }
    if (!ammoHudHidden && ammoHudOp > 0 && !(g && g.melee)) {
    try {
      _ctx.save();
      _ctx.globalAlpha *= ammoHudOp;
      _ctx.translate(ammoHudTX, ammoHudTY);
      _ctx.scale(ammoHudS, ammoHudS);
      _ctx.fillStyle = '#FFFFFF';
      _ctx.fillRect(W - 75, H - 43, 1, 18);
      // 1.5x 当前弹药
      _ctx.save(); _ctx.scale(1.5, 1.5);
      Font.drawRaw(_ctx, curText, (W - 70) / 1.5, (H - 43) / 1.5, ammoCol);
      _ctx.restore();
      var curW15 = Font.width(curText) * 1.5;
      // 0.8x 备弹
      _ctx.save(); _ctx.scale(0.8, 0.8);
      Font.drawRaw(_ctx, invText, (W - 68 + curW15) / 0.8, (H - 43) / 0.8, invCol);
      _ctx.restore();
      // 0.5x 版本小字（原版 mod 版本信息）
      _ctx.save(); _ctx.scale(0.5, 0.5);
      Font.drawRaw(_ctx, '1.20.1-1.1.7', Math.floor((W - 70) / 0.5), Math.floor((H - 29) / 0.5), '#AAAAAA');
      _ctx.restore();
      // 枪械 HUD 图 39x13
      var hudPath = g.hud || ('guns/hud/' + g.model + '.png');
      var him = null; try { him = api.image(hudPath); } catch (eH1) {}
      if (him) {
        if (ammo <= 0) {
          try {
            var tc = self.__TACZ_HUD_TINT || (self.__TACZ_HUD_TINT = {});
            var tk = hudPath;
            if (!tc[tk]) {
              var cvT = document.createElement('canvas'); cvT.width = him.naturalWidth || 384; cvT.height = him.naturalHeight || 128;
              var ct = cvT.getContext('2d'); ct.drawImage(him, 0, 0, cvT.width, cvT.height);
              ct.globalCompositeOperation = 'multiply'; ct.fillStyle = '#FF4D4D'; ct.fillRect(0, 0, cvT.width, cvT.height);
              ct.globalCompositeOperation = 'destination-in'; ct.drawImage(him, 0, 0, cvT.width, cvT.height);
              tc[tk] = cvT;
            }
            _ctx.drawImage(tc[tk], W - 117, H - 44, 39, 13);
          } catch (eHT) { _ctx.drawImage(him, W - 117, H - 44, 39, 13); }
        } else _ctx.drawImage(him, W - 117, H - 44, 39, 13);
      }
      // 开火模式图标 10x10
      var mdKey = st.mode[id] === 'auto' ? 'auto' : (st.mode[id] === 'burst' ? 'burst' : 'semi');
      var fim = null; try { fim = api.image('ui/fire_mode_' + mdKey + '.png'); } catch (eH2) {}
      if (fim) _ctx.drawImage(fim, Math.floor(W - 68.5 + curW15), H - 38, 10, 10);
      _ctx.restore();
    } catch (eHud) { _ctx.restore && _ctx.restore(); }
    }

    // 触屏按钮：只给触屏模式显示（PC 模式隐藏）；位置/大小来自原版按钮布局编辑器（api.touchButtons）
    var showBtns = true;
    try { var ggH = api.raw.game; showBtns = typeof touchOn === 'function' ? !!touchOn(ggH) : true; } catch (e) {}
    if (showBtns) {
      var rects = BTN_LAYOUT.rects(W, H);
      for (var bi = 0; bi < BTN_IDS.length; bi++) {
        var bid0 = BTN_IDS[bi], rb = rects[bid0];
        if (!rb) continue;
        var hid0 = false, op0 = 1;
        try {
          if (typeof BTN_LAYOUT.hiddenOf === 'function') hid0 = !!BTN_LAYOUT.hiddenOf(bid0);
          if (typeof BTN_LAYOUT.opacityOf === 'function') op0 = BTN_LAYOUT.opacityOf(bid0);
        } catch (eBO) {}
        if (hid0) continue; // 隐藏并禁用：不绘制也不参与触摸命中
        if (!(op0 >= 0)) op0 = 1; if (op0 > 1) op0 = 1;
        BTN.push({ id: bid0, x: rb.cx, y: rb.cy, r: rb.r, w: rb.w, h: rb.h, opacity: op0 });
      }
      var label = {
        fire: '开火', reload: '装填', inspect: '检视',
        mode: (st.mode[id] === 'auto' ? '全自动' : (st.mode[id] === 'burst' ? '点射' : '半自动')), mod: '改枪',
        aim: (st.aiming || st.aimToggle) ? '关镜' : '开镜', interact: '交互', zoom: '调倍'
      };
      for (var i = 0; i < BTN.length; i++) {
        var b = BTN[i];
        var op = b.opacity == null ? 1 : b.opacity;
        if (op <= 0) continue; // 透明度 0：完全不可见，但未“隐藏并禁用”时仍可触摸
        var onAim = b.id === 'aim' && (st.aiming || st.aimToggle);
        h.ctx.save();
        h.ctx.globalAlpha = 0.5 * op;
        h.ctx.fillStyle = b.id === 'fire' ? '#C0392B' : onAim ? '#8A6D1F' : '#1B2733';
        h.ctx.beginPath(); h.ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); h.ctx.fill();
        h.ctx.globalAlpha = 0.95 * op;
        h.ctx.strokeStyle = onAim ? '#FFD24A' : '#8AB4D8'; h.ctx.lineWidth = 1.2; h.ctx.stroke();
        h.ctx.restore();
        h.ctx.save(); h.ctx.globalAlpha = op;
        h.centerText(label[b.id], b.x, b.y - 3, '#FFFFFF');
        h.ctx.restore();
      }
    }
  });

  // ---------- v39：三个原版工作台 GUI（枪械 / 配件 / 弹药工作台，按原版 GunSmithTableScreen 的标签页与配方列表翻译） ----------
  // 标签页 id / 顺序 / 名称均对照原版 tacz_default_gun/data/tacz/data/blocks/*.json 与 zh_cn.json
  var WB_TABS = {
    gun: [['pistol', '手枪'], ['sniper', '狙击枪'], ['dmr', '射手步枪'], ['rifle', '步枪'], ['shotgun', '霰弹枪'], ['smg', '冲锋枪'], ['rpg', '重型武器'], ['mg', '机枪'], ['misc', '杂项']],
    att: [['scope', '瞄具'], ['muzzle', '枪口组件'], ['stock', '枪托'], ['grip', '握把'], ['extended_mag', '扩容弹匣'], ['laser', '激光指示器'], ['adapter', '导轨适配器']],
    ammo: [['all', '弹药'], ['pd_cartridges', '个人防卫弹药'], ['ifp_rifle_cartridges', '中/全威力步枪弹药'], ['lc_specialized', '大口径专用弹药'], ['explosives', '爆炸物与发射体'], ['shotgun_shells', '霰弹弹药']]
  };
  var WB_TITLE = { gun: 'TaCZ枪械工作台', att: 'TaCZ配件工作台', ammo: 'TaCZ弹药装配台' };
  var WB_BLOCK_KEYS = { tacz_gun_smith_table: 1, tacz_attachment_workbench: 1, tacz_ammo_workbench: 1 };
  function wbCatOf(r) {
    if (!r) return 'misc';
    if (r.station === 'gun') {
      if (WB_BLOCK_KEYS[r.result]) return 'misc';
      var model = GUN_ITEMS[r.result];
      var meta = model && GUN_META[model];
      return (meta && meta.type) || 'misc';
    }
    if (r.station === 'att') {
      if (String(r.result).indexOf('tacz_adapter_') === 0) return 'adapter';
      var aid = String(r.result).replace('tacz_attachment_', '');
      return (ATT[aid] && ATT[aid].type) || 'other';
    }
    return r.group || 'all';
  }
  function wbIconTex(r) {
    var ic = (r && r.icon) || '';
    if (ic.indexOf('block_') === 0) ic = 'it_' + ic;
    return '../textures/' + ic + '.png';
  }
  function wbStackName(key) {
    try {
      var ms = makeStack(key);
      var raw = api.raw && api.raw.ITEMS;
      var it = raw && ms && raw[ms.id];
      if (it) return it.cn || it.name || it.key || key;
    } catch (e) {}
    try { var rraw = api.raw; if (rraw && rraw.ITEMS && rraw.ITEM_KEY && rraw.ITEMS[rraw.ITEM_KEY[key]]) { var it2 = rraw.ITEMS[rraw.ITEM_KEY[key]]; return it2.cn || it2.name || it2.key || key; } } catch (e2) {}
    return key;
  }
  function wbCount(key) { try { return api.player.count(key) | 0; } catch (e) { return 0; } }
  function makeWorkbenchScreen(station) {
    var Base = (typeof MenuScreen !== 'undefined' && MenuScreen) ? MenuScreen : null;
    if (!Base) return null;
    return class TaczWorkbenchScreen extends Base {
      constructor(game) {
        super(game, null);
        this.station = station;
        this.blurBg = false; this.bgDim = 0; this.pauses = game.state === 'play';
        var tabs = WB_TABS[station] || [], first = tabs.length ? tabs[0][0] : 'all';
        this.cat = first; this.page = 0; this.selIdx = 0; this.hover = -1;
        this._hit = { cats: [], rows: [], craft: null, prev: null, next: null, close: null };
        this._msg = ''; this._msgCol = '#9CFF9C'; this._msgT = 0;
        // 默认选中第一个有配方的标签
        for (var i = 0; i < tabs.length; i++) {
          if (this.listFor(tabs[i][0]).length) { this.cat = tabs[i][0]; break; }
        }
      }
      allList() { return self.__TACZ_RECIPE_UI || []; }
      listFor(cat) {
        var out = [], all = this.allList(), st = this.station;
        for (var i = 0; i < all.length; i++) {
          var r = all[i];
          if (!r || r.station !== st) continue;
          if (cat !== 'all' && wbCatOf(r) !== cat) continue;
          out.push(r);
        }
        return out;
      }
      curList() { return this.listFor(this.cat); }
      curRecipe() { var l = this.curList(); if (!l.length) return null; return l[Math.max(0, Math.min(l.length - 1, this.selIdx))]; }
      layout() {}
      notice(t, col) { this._msg = String(t); this._msgCol = col || '#9CFF9C'; this._msgT = (self.performance && performance.now) ? performance.now() : Date.now(); }
      craft() {
        var r = this.curRecipe(); if (!r) return false;
        if (!isCreative()) {
          var ing = r.ingredients || [];
          for (var i = 0; i < ing.length; i++) {
            var have = wbCount(ing[i].key), need = ing[i].count | 0;
            if (have < need) {
              this.notice('材料不足：' + wbStackName(ing[i].key) + ' 需要 ' + need + '，背包只有 ' + have, '#FF6B6B');
              snd('', 'dry', 0.5, 1);
              return false;
            }
          }
          for (var j = 0; j < ing.length; j++) {
            var took = true; try { took = api.player.take(ing[j].key, ing[j].count | 0) !== false; } catch (eT) { took = false; }
            if (!took) { this.notice('制作失败：无法扣除 ' + wbStackName(ing[j].key), '#FF6B6B'); return false; }
          }
        }
        try { api.player.give(r.result, r.count || 1); } catch (eG) {}
        this.notice('制作完成：' + r.name + ' ×' + (r.count || 1), '#9CFF9C');
        rawPlay('fire_select.ogg', 0.7, 1.05, 'workbench_craft', { station: this.station, result: r.result, count: r.count || 1, creative: isCreative() });
        return true;
      }
      draw(ui) {
        var c = ui.ctx, W = ui.w, H = ui.h;
        var pw = Math.min(420, W - 8), ph = Math.min(232, H - 8);
        var px = Math.round((W - pw) / 2), py = Math.round((H - ph) / 2);
        var mx = ui.mouse ? ui.mouse.x : -1, my = ui.mouse ? ui.mouse.y : -1;
        c.save();
        c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
        c.fillStyle = 'rgba(5,8,13,0.78)'; c.fillRect(0, 0, W, H);
        c.fillStyle = 'rgba(22,28,36,0.97)'; c.fillRect(px, py, pw, ph);
        c.strokeStyle = 'rgba(140,175,210,0.75)'; c.lineWidth = 1; c.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
        var hit = this._hit; hit.cats = []; hit.rows = []; hit.craft = null; hit.prev = null; hit.next = null;
        // 标题栏
        c.fillStyle = 'rgba(36,46,60,0.95)'; c.fillRect(px + 1, py + 1, pw - 2, 17);
        Font.draw(c, WB_TITLE[this.station] || 'TaCZ 工作台', px + 6, py + 4, '#EAF4FF');
        Font.draw(c, isCreative() ? '创造：免费制作' : '生存：消耗材料', px + 132, py + 4, isCreative() ? '#8FE3FF' : '#FFD479');
        var cx0 = px + pw - 16, cy0 = py + 2;
        c.fillStyle = rectHit(cx0, cy0, 13, 13, mx, my) ? '#A83A3A' : '#5A2A2A'; c.fillRect(cx0, cy0, 13, 13);
        c.strokeStyle = '#E8B0B0'; c.strokeRect(cx0 + 0.5, cy0 + 0.5, 12, 12);
        Font.center(c, '×', cx0 + 6.5, cy0 + 2, '#FFFFFF');
        hit.close = [cx0, cy0, 13, 13];
        // 分类标签（与原版工作台 tabs 一致）
        var tabs = WB_TABS[this.station] || [], tx = px + 4, ty = py + 20;
        for (var ti = 0; ti < tabs.length; ti++) {
          var tid = tabs[ti][0], tlabel = tabs[ti][1];
          var tw = Math.max(20, Font.width(tlabel) + 6);
          if (tx + tw > px + pw - 3) { tx = px + 4; ty += 15; }
          var on = this.cat === tid, hov = rectHit(tx, ty, tw, 13, mx, my);
          c.fillStyle = on ? '#3E6B94' : (hov ? '#33465A' : '#263340'); c.fillRect(tx, ty, tw, 13);
          c.strokeStyle = on ? '#FFD24A' : 'rgba(130,160,190,0.6)'; c.strokeRect(tx + 0.5, ty + 0.5, tw - 1, 12);
          Font.center(c, tlabel, tx + tw / 2, ty + 2, on ? '#FFFFFF' : '#CFE0F0');
          hit.cats.push([tx, ty, tw, 13, tid]);
          tx += tw + 1;
        }
        var tabsBottom = ty + 13;
        var bodyY = Math.max(py + 35, tabsBottom + 2);
        var listH = py + ph - 4 - bodyY;
        var listW = Math.round((pw - 12) * 0.57);
        var lx = px + 4, ly = bodyY;
        c.fillStyle = 'rgba(14,19,26,0.9)'; c.fillRect(lx, ly, listW, listH);
        c.strokeStyle = 'rgba(100,130,160,0.55)'; c.strokeRect(lx + 0.5, ly + 0.5, listW - 1, listH - 1);
        var list = this.curList();
        var perPage = 8, maxP = Math.max(0, Math.ceil(list.length / perPage) - 1);
        if (this.page > maxP) this.page = maxP;
        if (this.selIdx >= list.length) this.selIdx = Math.max(0, list.length - 1);
        var rowH = 20, rowTop = ly + 2;
        for (var ri = 0; ri < perPage; ri++) {
          var idx = this.page * perPage + ri;
          if (idx >= list.length) break;
          var r = list[idx], ry = rowTop + ri * rowH, rHover = rectHit(lx + 2, ry, listW - 4, rowH - 1, mx, my);
          var sel = idx === this.selIdx;
          c.fillStyle = sel ? 'rgba(62,107,148,0.72)' : (rHover ? 'rgba(45,62,82,0.75)' : 'rgba(24,32,42,0.5)');
          c.fillRect(lx + 2, ry, listW - 4, rowH - 1);
          if (sel) { c.strokeStyle = '#FFD24A'; c.strokeRect(lx + 2.5, ry + 0.5, listW - 5, rowH - 2); }
          var im = refitImg(wbIconTex(r));
          if (im) { c.imageSmoothingEnabled = false; c.drawImage(im, lx + 5, ry + 2, 16, 16); c.imageSmoothingEnabled = true; }
          else { c.fillStyle = '#5B7088'; c.fillRect(lx + 5, ry + 2, 16, 16); }
          var nm = (r.name || r.result) + ((r.count || 1) > 1 ? ' ×' + r.count : '');
          var maxNW = listW - 29;
          if (Font.width(nm) > maxNW) { while (nm.length > 1 && Font.width(nm + '…') > maxNW) nm = nm.slice(0, -1); nm += '…'; }
          Font.draw(c, nm, lx + 24, ry + 5, sel ? '#FFFFFF' : '#DCE8F5');
          hit.rows.push([lx + 2, ry, listW - 4, rowH - 1, idx]);
        }
        if (!list.length) Font.center(c, '这个分类暂时没有配方', lx + listW / 2, ly + listH / 2 - 4, '#8A9BB0');
        // 翻页
        var pvX = lx + 3, pvY = ly + listH - 16, nxX = lx + listW - 41;
        var canPrev = this.page > 0, canNext = this.page < maxP;
        c.fillStyle = canPrev ? '#2F4862' : '#1C252F'; c.fillRect(pvX, pvY, 38, 13);
        c.fillStyle = canNext ? '#2F4862' : '#1C252F'; c.fillRect(nxX, pvY, 38, 13);
        Font.center(c, '‹上页', pvX + 19, pvY + 2, canPrev ? '#FFFFFF' : '#66727E');
        Font.center(c, '下页›', nxX + 19, pvY + 2, canNext ? '#FFFFFF' : '#66727E');
        Font.center(c, (this.page + 1) + '/' + (maxP + 1) + ' 共' + list.length, lx + listW / 2, pvY + 2, '#AFC4D8');
        hit.prev = canPrev ? [pvX, pvY, 38, 13] : null; hit.next = canNext ? [nxX, pvY, 38, 13] : null;
        // 右侧详情
        var dx = lx + listW + 4, dw = px + pw - 4 - dx, dy = bodyY;
        c.fillStyle = 'rgba(14,19,26,0.9)'; c.fillRect(dx, dy, dw, listH);
        c.strokeStyle = 'rgba(100,130,160,0.55)'; c.strokeRect(dx + 0.5, dy + 0.5, dw - 1, listH - 1);
        var cur = this.curRecipe();
        if (cur) {
          var rim = refitImg(wbIconTex(cur));
          if (rim) { c.imageSmoothingEnabled = false; c.drawImage(rim, dx + 6, dy + 6, 32, 32); c.imageSmoothingEnabled = true; }
          else { c.fillStyle = '#5B7088'; c.fillRect(dx + 6, dy + 6, 32, 32); }
          var cname = cur.name || cur.result;
          var maxCN = dw - 48;
          if (Font.width(cname) > maxCN) { while (cname.length > 1 && Font.width(cname + '…') > maxCN) cname = cname.slice(0, -1); cname += '…'; }
          Font.draw(c, cname, dx + 42, dy + 8, '#FFFFFF');
          Font.draw(c, '产出 ×' + (cur.count || 1) + (isCreative() ? ' · 免费' : ''), dx + 42, dy + 20, '#9FDCFF');
          Font.draw(c, '所需材料', dx + 6, dy + 43, '#FFD24A');
          var ing = cur.ingredients || [], iy = dy + 55, maxIng = 6;
          for (var ii = 0; ii < ing.length && ii < maxIng; ii++) {
            var itx = ing[ii], hav = wbCount(itx.key), ned = itx.count | 0;
            var enough = isCreative() || hav >= ned;
            var lineTxt = wbStackName(itx.key);
            while (lineTxt.length > 1 && Font.width(lineTxt) > dw - 60) lineTxt = lineTxt.slice(0, -1);
            Font.draw(c, lineTxt, dx + 8, iy, enough ? '#E8F2FF' : '#FFB0B0');
            var cntTxt = isCreative() ? '×' + ned : (hav + '/' + ned);
            Font.draw(c, cntTxt, dx + dw - 5 - Font.width(cntTxt), iy, enough ? '#7CFF6B' : '#FF7878');
            iy += 12;
          }
          if (ing.length > maxIng) Font.draw(c, '…另 ' + (ing.length - maxIng) + ' 种', dx + 8, iy, '#9AA9B8');
          // 制作按钮
          var bw = 96, bh = 18, bx = dx + Math.round((dw - bw) / 2), by = dy + listH - 38;
          var okAll = true;
          if (!isCreative()) for (var ci = 0; ci < ing.length; ci++) if (wbCount(ing[ci].key) < (ing[ci].count | 0)) { okAll = false; break; }
          var bHov = rectHit(bx, by, bw, bh, mx, my);
          c.fillStyle = okAll ? (bHov ? '#3D8B5B' : '#2E6B46') : '#3A3F46'; c.fillRect(bx, by, bw, bh);
          c.strokeStyle = okAll ? '#8FFFB0' : '#626870'; c.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
          Font.center(c, isCreative() ? '免费制作' : (okAll ? '制作 ×' + (cur.count || 1) : '材料不足'), bx + bw / 2, by + 4, okAll ? '#FFFFFF' : '#A9B2BC');
          hit.craft = [bx, by, bw, bh];
          var nowP = (self.performance && performance.now) ? performance.now() : Date.now();
          if (this._msg && nowP - this._msgT < 3500) {
            var mt = this._msg;
            while (mt.length > 1 && Font.width(mt) > dw - 8) mt = mt.slice(0, -1);
            Font.center(c, mt, dx + dw / 2, dy + listH - 16, this._msgCol);
          }
        } else {
          Font.center(c, '请选择左侧配方', dx + dw / 2, dy + listH / 2 - 4, '#8A9BB0');
        }
        // 底部操作提示（画在列表底部空白区域上方，避免遮挡）
        c.restore();
      }
      key(ui, ev) {
        if (!ev) return false;
        if (ev.key === 'Escape') { ui.close(); return true; }
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
          var tabs = WB_TABS[this.station] || [];
          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
            var list = this.curList(), maxP = Math.max(0, Math.ceil(list.length / 8) - 1);
            if (ev.key === 'ArrowLeft' && this.page > 0) this.page--;
            if (ev.key === 'ArrowRight' && this.page < maxP) this.page++;
          } else {
            var ci = 0; for (var i = 0; i < tabs.length; i++) if (tabs[i][0] === this.cat) ci = i;
            ci = (ci + (ev.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
            this.cat = tabs[ci][0]; this.page = 0; this.selIdx = 0;
          }
          return true;
        }
        if (ev.key === 'Enter' || ev.key === ' ') { this.craft(); return true; }
        return false;
      }
      mouseDown(ui, mx, my, button) {
        if (button !== 0) return;
        var h = this._hit || {};
        if (h.close && rectHit(h.close[0], h.close[1], h.close[2], h.close[3], mx, my)) { ui.close(); return; }
        if (h.cats) for (var i = 0; i < h.cats.length; i++) { var cc = h.cats[i]; if (rectHit(cc[0], cc[1], cc[2], cc[3], mx, my)) { this.cat = cc[4]; this.page = 0; this.selIdx = 0; return; } }
        if (h.rows) for (var j = 0; j < h.rows.length; j++) { var rr = h.rows[j]; if (rectHit(rr[0], rr[1], rr[2], rr[3], mx, my)) { this.selIdx = rr[4]; return; } }
        if (h.prev && rectHit(h.prev[0], h.prev[1], h.prev[2], h.prev[3], mx, my)) { if (this.page > 0) this.page--; this.selIdx = this.page * 8; return; }
        if (h.next && rectHit(h.next[0], h.next[1], h.next[2], h.next[3], mx, my)) { var list = this.curList(), maxP = Math.max(0, Math.ceil(list.length / 8) - 1); if (this.page < maxP) this.page++; this.selIdx = this.page * 8; return; }
        if (h.craft && rectHit(h.craft[0], h.craft[1], h.craft[2], h.craft[3], mx, my)) { this.craft(); return; }
      }
      mouseMove() {}
      mouseUp() {}
    };
  }
  function openWorkbench(station) {
    if (['gun', 'att', 'ammo'].indexOf(station) < 0) return null;
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    if (!gg || !gg.ui || typeof gg.ui.open !== 'function') { taczMsg('工作台界面不可用', '#FF6B6B'); return null; }
    var C = makeWorkbenchScreen(station);
    if (!C) { taczMsg('工作台界面不可用', '#FF6B6B'); return null; }
    var scr = new C(gg); gg.ui.open(scr); return scr;
  }
  self.__TACZ_OPEN_WORKBENCH = function (station) { return openWorkbench(station); };
  self.__TACZ_CRAFT_DEBUG = function (station, result) {
    var all = self.__TACZ_RECIPE_UI || [];
    for (var i = 0; i < all.length; i++) if (all[i].station === station && (!result || all[i].result === result)) return all[i];
    return null;
  };

  // ---------- 弹药库界面（原版 AmmoStorageScreen 翻译：库存列表 + 存/取弹药） ----------
  function storageAmmoList(s) {
    var out = [];
    for (var aid in AMMO_ITEMS) out.push(aid);
    out.sort(function (a, b) {
      var na = AMMO_NAME_SAFE(ammoItemKeyOf(a)), nb = AMMO_NAME_SAFE(ammoItemKeyOf(b));
      return na < nb ? -1 : na > nb ? 1 : 0;
    });
    return out;
  }
  function makeAmmoStorageScreen(s, lvl, pk, title) {
    var Base = (typeof MenuScreen !== 'undefined' && MenuScreen) ? MenuScreen : null;
    if (!Base) return null;
    return class TaczAmmoStorageScreen extends Base {
      constructor(game) {
        super(game, null);
        this.s = s; this.level = lvl | 0; this.pk = pk; this.title = title || '弹药库';
        this.page = 0; this.sel = 0; this._msg = ''; this._msgCol = '#9CFF9C'; this._msgT = 0;
        this._hit = { rows: [], prev: null, next: null, close: null, btns: [] };
        this.blurBg = false; this.bgDim = 0; this.pauses = game.state === 'play';
      }
      notice(t, col) { this._msg = String(t); this._msgCol = col || '#9CFF9C'; this._msgT = (self.performance && performance.now) ? performance.now() : Date.now(); }
      curAmmo() { var l = storageAmmoList(this.s); return l[Math.max(0, Math.min(l.length - 1, this.sel))] || ''; }
      doDeposit(aid, all) {
        var ik = ammoItemKeyOf(aid), ss = ammoStackSizeOfItem(ik), have = 0;
        try { have = api.player.count(ik) | 0; } catch (e) { have = 0; }
        if (have <= 0) { this.notice('背包里没有 ' + AMMO_NAME_SAFE(ik), '#FF6B6B'); return; }
        var free = storageFreeFor(this.s, aid);
        if (free <= 0) { this.notice('弹药库已满（或 27 种弹药类型已用尽）', '#FF6B6B'); return; }
        var want = all ? have : Math.min(have, ss);
        var n = Math.min(want, free);
        if (n <= 0) { this.notice('弹药库已满', '#FF6B6B'); return; }
        var ok = true; try { ok = api.player.take(ik, n) !== false; } catch (e2) { ok = false; }
        if (!ok) { this.notice('扣除失败：背包弹药不足', '#FF6B6B'); return; }
        var got = storageInsert(this.s, aid, n);
        this.notice('已存入 ' + AMMO_NAME_SAFE(ik) + ' x' + got, '#9CFF9C');
        rawPlay('fire_select.ogg', 0.55, 1.06, 'ammo_storage_in', { aid: aid, n: got });
      }
      doWithdraw(aid, all) {
        var ik = ammoItemKeyOf(aid), ss = ammoStackSizeOfItem(ik), cur = Math.max(0, this.s.inv[aid] | 0);
        if (cur <= 0) { this.notice('弹药库没有 ' + AMMO_NAME_SAFE(ik), '#FF6B6B'); return; }
        var n = Math.min(cur, all ? cur : ss);
        var got = storageExtract(this.s, aid, n);
        if (got <= 0) return;
        try { api.player.give(ik, got); } catch (e3) { this.notice('取出失败', '#FF6B6B'); return; }
        this.notice('已取出 ' + AMMO_NAME_SAFE(ik) + ' x' + got, '#9CFF9C');
        rawPlay('fire_select.ogg', 0.55, 0.98, 'ammo_storage_out', { aid: aid, n: got });
      }
      draw(ui) {
        var c = ui.ctx, W = ui.w, H = ui.h;
        var pw = Math.min(430, W - 8), ph = Math.min(236, H - 8);
        var px = Math.round((W - pw) / 2), py = Math.round((H - ph) / 2);
        var mx = ui.mouse ? ui.mouse.x : -1, my = ui.mouse ? ui.mouse.y : -1;
        c.save();
        c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
        c.fillStyle = 'rgba(5,8,13,0.78)'; c.fillRect(0, 0, W, H);
        c.fillStyle = 'rgba(22,28,36,0.97)'; c.fillRect(px, py, pw, ph);
        c.strokeStyle = 'rgba(140,175,210,0.75)'; c.lineWidth = 1; c.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
        var hit = this._hit; hit.rows = []; hit.prev = null; hit.next = null; hit.close = null; hit.btns = [];
        c.fillStyle = 'rgba(36,46,60,0.95)'; c.fillRect(px + 1, py + 1, pw - 2, 17);
        Font.draw(c, this.title || '弹药库', px + 6, py + 4, '#EAF4FF');
        var meta = storageMetaOfLevel(this.level), cap = meta.capacityStacks || 216, used = storageUsedStacks(this.s);
        Font.draw(c, '容量 ' + used + '/' + cap + ' 组 · 种类 ' + storageTypeCount(this.s) + '/27', px + 92, py + 4, used >= cap ? '#FF9B9B' : '#FFD479');
        var cx0 = px + pw - 16, cy0 = py + 2;
        c.fillStyle = rectHit(cx0, cy0, 13, 13, mx, my) ? '#A83A3A' : '#5A2A2A'; c.fillRect(cx0, cy0, 13, 13);
        c.strokeStyle = '#E8B0B0'; c.strokeRect(cx0 + 0.5, cy0 + 0.5, 12, 12);
        Font.center(c, '×', cx0 + 6.5, cy0 + 2, '#FFFFFF');
        hit.close = [cx0, cy0, 13, 13];
        var bodyY = py + 21, listH = ph - 24, lx = px + 4, listW = Math.round((pw - 12) * 0.56);
        c.fillStyle = 'rgba(14,19,26,0.9)'; c.fillRect(lx, bodyY, listW, listH);
        c.strokeStyle = 'rgba(100,130,160,0.55)'; c.strokeRect(lx + 0.5, bodyY + 0.5, listW - 1, listH - 1);
        var list = storageAmmoList(this.s), perPage = 8, maxP = Math.max(0, Math.ceil(list.length / perPage) - 1);
        if (this.page > maxP) this.page = maxP;
        if (this.sel >= list.length) this.sel = Math.max(0, list.length - 1);
        var rowH = 20, rowTop = bodyY + 2;
        for (var ri = 0; ri < perPage; ri++) {
          var idx = this.page * perPage + ri; if (idx >= list.length) break;
          var aid = list[idx], ik = ammoItemKeyOf(aid), ry = rowTop + ri * rowH;
          var rHov = rectHit(lx + 2, ry, listW - 4, rowH - 1, mx, my), sel = idx === this.sel;
          c.fillStyle = sel ? 'rgba(62,107,148,0.72)' : (rHov ? 'rgba(45,62,82,0.75)' : 'rgba(24,32,42,0.5)');
          c.fillRect(lx + 2, ry, listW - 4, rowH - 1);
          if (sel) { c.strokeStyle = '#FFD24A'; c.strokeRect(lx + 2.5, ry + 0.5, listW - 5, rowH - 2); }
          try {
            var iid = api.raw.ITEM_KEY[ik];
            if (iid !== undefined) { c.imageSmoothingEnabled = false; c.drawImage(ui.itemIcon(iid), lx + 5, ry + 2, 16, 16); c.imageSmoothingEnabled = true; }
          } catch (eI) {}
          var nm = AMMO_NAME_SAFE(ik), maxNW = listW - 88;
          if (Font.width(nm) > maxNW) { while (nm.length > 1 && Font.width(nm + '…') > maxNW) nm = nm.slice(0, -1); nm += '…'; }
          Font.draw(c, nm, lx + 24, ry + 5, sel ? '#FFFFFF' : '#DCE8F5');
          var stN = Math.max(0, this.s.inv[aid] | 0), invN = 0;
          try { invN = api.player.count(ik) | 0; } catch (eC) {}
          Font.draw(c, '库' + stN, lx + listW - 27 - 26, ry + 5, stN > 0 ? '#9CFF9C' : '#6C7C8C');
          Font.draw(c, '背' + invN, lx + listW - 27, ry + 5, invN > 0 ? '#9FDCFF' : '#6C7C8C');
          hit.rows.push([lx + 2, ry, listW - 4, rowH - 1, idx]);
        }
        var pvX = lx + 3, pvY = bodyY + listH - 16, nxX = lx + listW - 41;
        var canPrev = this.page > 0, canNext = this.page < maxP;
        c.fillStyle = canPrev ? '#2F4862' : '#1C252F'; c.fillRect(pvX, pvY, 38, 13);
        c.fillStyle = canNext ? '#2F4862' : '#1C252F'; c.fillRect(nxX, pvY, 38, 13);
        Font.center(c, '‹上页', pvX + 19, pvY + 2, canPrev ? '#FFFFFF' : '#66727E');
        Font.center(c, '下页›', nxX + 19, pvY + 2, canNext ? '#FFFFFF' : '#66727E');
        Font.center(c, (this.page + 1) + '/' + (maxP + 1) + ' 共' + list.length, lx + listW / 2, pvY + 2, '#AFC4D8');
        hit.prev = canPrev ? [pvX, pvY, 38, 13] : null; hit.next = canNext ? [nxX, pvY, 38, 13] : null;
        var dx = lx + listW + 4, dw = px + pw - 4 - dx, dy = bodyY;
        c.fillStyle = 'rgba(14,19,26,0.9)'; c.fillRect(dx, dy, dw, listH);
        c.strokeStyle = 'rgba(100,130,160,0.55)'; c.strokeRect(dx + 0.5, dy + 0.5, dw - 1, listH - 1);
        var caid = this.curAmmo(), cik = ammoItemKeyOf(caid), css = ammoStackSizeOfItem(cik);
        var cst = caid ? Math.max(0, this.s.inv[caid] | 0) : 0, cinv = 0;
        try { cinv = caid ? api.player.count(cik) | 0 : 0; } catch (eC2) {}
        try {
          var cid = api.raw.ITEM_KEY[cik];
          if (cid !== undefined) { c.imageSmoothingEnabled = false; c.drawImage(ui.itemIcon(cid), dx + 6, dy + 6, 32, 32); c.imageSmoothingEnabled = true; }
        } catch (eI2) {}
        Font.draw(c, AMMO_NAME_SAFE(cik), dx + 42, dy + 8, '#FFFFFF');
        Font.draw(c, '每格堆叠 ' + css + ' 发', dx + 42, dy + 20, '#9FDCFF');
        Font.draw(c, '库存：' + cst + ' 发（' + Math.ceil(cst / css) + ' 组）', dx + 6, dy + 44, '#9CFF9C');
        Font.draw(c, '背包：' + cinv + ' 发', dx + 6, dy + 57, '#E8F2FF');
        Font.draw(c, '还能存入：' + storageFreeFor(this.s, caid) + ' 发', dx + 6, dy + 70, '#FFD479');
        var btns = [
          ['存入 1 组', 'in1', '#2E6B46'], ['存入全部', 'inall', '#2E6B46'],
          ['取出 1 组', 'out1', '#2F4862'], ['取出全部', 'outall', '#2F4862']
        ];
        var bw = Math.floor((dw - 12) / 2), bh = 18, bx0 = dx + 4, by0 = dy + listH - 78;
        for (var bi2 = 0; bi2 < btns.length; bi2++) {
          var bx = bx0 + (bi2 % 2) * (bw + 2), by = by0 + Math.floor(bi2 / 2) * (bh + 3);
          var bv = btns[bi2], bhv = rectHit(bx, by, bw, bh, mx, my);
          c.fillStyle = bhv ? '#3D6B94' : bv[2]; c.fillRect(bx, by, bw, bh);
          c.strokeStyle = 'rgba(160,190,220,0.65)'; c.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
          Font.center(c, bv[0], bx + bw / 2, by + 4, '#FFFFFF');
          hit.btns.push([bx, by, bw, bh, bv[1]]);
        }
        var nowP = (self.performance && performance.now) ? performance.now() : Date.now();
        if (this._msg && nowP - this._msgT < 3500) {
          var mt = this._msg;
          while (mt.length > 1 && Font.width(mt) > dw - 8) mt = mt.slice(0, -1);
          Font.center(c, mt, dx + dw / 2, dy + listH - 52, this._msgCol);
        }
        Font.center(c, '手持弹药盒右键弹药库：普通右键补满 / 潜行右键退回', px + pw / 2, py + ph - 10, '#8FA4B8');
        c.restore();
      }
      key(ui, ev) {
        if (!ev) return false;
        if (ev.key === 'Escape') { ui.close(); return true; }
        if (ev.key === 'ArrowRight') { var list2 = storageAmmoList(this.s), mp = Math.max(0, Math.ceil(list2.length / 8) - 1); if (this.page < mp) { this.page++; this.sel = Math.min(list2.length - 1, this.page * 8); } return true; }
        if (ev.key === 'ArrowLeft') { if (this.page > 0) { this.page--; this.sel = this.page * 8; } return true; }
        if (ev.key === 'ArrowDown') { var l3 = storageAmmoList(this.s); this.sel = Math.min(l3.length - 1, this.sel + 1); this.page = Math.floor(this.sel / 8); return true; }
        if (ev.key === 'ArrowUp') { var l4 = storageAmmoList(this.s); this.sel = Math.max(0, this.sel - 1); this.page = Math.floor(this.sel / 8); return true; }
        return false;
      }
      mouseDown(ui, mx, my, button) {
        if (button !== 0) return;
        var h = this._hit || {}, i;
        if (h.close && rectHit(h.close[0], h.close[1], h.close[2], h.close[3], mx, my)) { ui.close(); return; }
        if (h.rows) for (i = 0; i < h.rows.length; i++) { var rr = h.rows[i]; if (rectHit(rr[0], rr[1], rr[2], rr[3], mx, my)) { this.sel = rr[4]; return; } }
        if (h.prev && rectHit(h.prev[0], h.prev[1], h.prev[2], h.prev[3], mx, my)) { if (this.page > 0) { this.page--; this.sel = this.page * 8; } return; }
        if (h.next && rectHit(h.next[0], h.next[1], h.next[2], h.next[3], mx, my)) { var lst = storageAmmoList(this.s), mp2 = Math.max(0, Math.ceil(lst.length / 8) - 1); if (this.page < mp2) { this.page++; this.sel = Math.min(lst.length - 1, this.page * 8); } return; }
        if (h.btns) for (i = 0; i < h.btns.length; i++) {
          var bt = h.btns[i]; if (!rectHit(bt[0], bt[1], bt[2], bt[3], mx, my)) continue;
          var aid = this.curAmmo(); if (!aid) return;
          if (bt[4] === 'in1') this.doDeposit(aid, false);
          else if (bt[4] === 'inall') this.doDeposit(aid, true);
          else if (bt[4] === 'out1') this.doWithdraw(aid, false);
          else if (bt[4] === 'outall') this.doWithdraw(aid, true);
          return;
        }
      }
      mouseMove() {}
      mouseUp() {}
    };
  }
  function openAmmoStorage(s, lvl, pk, title) {
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    if (!gg || !gg.ui || typeof gg.ui.open !== 'function') { taczMsg('弹药库界面不可用', '#FF6B6B'); return null; }
    var C = makeAmmoStorageScreen(s, lvl, pk, title);
    if (!C) { taczMsg('弹药库界面不可用', '#FF6B6B'); return null; }
    var scr = new C(gg); gg.ui.open(scr); return scr;
  }
  self.__TACZ_OPEN_AMMO_STORAGE = function (pk, lvl, title) {
    var s = storageByPos(pk || '0,64,0', lvl || 0);
    return openAmmoStorage(s, lvl || 0, pk || '0,64,0', title || storageMetaOfLevel(lvl || 0).name);
  };
  self.__TACZ_AMMO_STORAGE_DEBUG = function (pk) { return pk ? (api.store.ammoStorages || {})[pk] || null : { boxes: AMMO_BOXES, storage: STORAGE_META, store: api.store.ammoStorages || {} }; };
  var _interactCd = 0;
  function interactKeyAction() {
    var gg = null; try { gg = api.raw.game; } catch (e) {}
    if (!gg || gg.state !== 'play') return false;
    var tg = null; try { tg = api.player.target; } catch (e2) {}
    if (!tg || !STORAGE_META[tg.block]) return false;
    var nowL = (self.performance && performance.now) ? performance.now() : Date.now();
    if (nowL - _interactCd < 250) return true;
    _interactCd = nowL;
    var id = gun();
    if (!id) { taczMsg('请手持枪械再对弹药库使用交互键', '#FF6B6B'); return true; }
    var ik = AMMO_ITEM[id]; if (!ik) return false;
    var aid = AMMO_ID_BY_ITEM[ik] || '';
    var pk = Math.floor(tg.x) + ',' + Math.floor(tg.y) + ',' + Math.floor(tg.z);
    var s = storageByPos(pk, STORAGE_META[tg.block].level || 0);
    var ss = ammoStackSizeOfItem(ik), have = Math.max(0, s.inv[aid] | 0);
    if (have <= 0) { taczMsg('缺少该弹药库存', '#FF6B6B'); return true; }
    var got = storageExtract(s, aid, Math.min(ss, have));
    try { api.player.give(ik, got); } catch (e3) {}
    taczMsg('已拾取 ' + AMMO_NAME_SAFE(ik) + ' x' + got, '#9CFF9C');
    rawPlay('fire_select.ogg', 0.6, 0.98, 'ammo_storage_pickup', { block: tg.block, aid: aid, n: got });
    return true;
  }
  // 备弹诊断：控制台执行 __TACZ_AMMO_INFO() 可看到“这把枪要什么弹、背包/弹药盒各有多少、能扣几发”
  self.__TACZ_AMMO_INFO = function (id) {
    var gid = id || gun(); if (!gid) return { err: '当前没有手持 TACZ 枪' };
    var sc = ammoBagScan(gid);
    return {
      gun: gid, gunName: (GUNS[gid] && GUNS[gid].name) || '', invGun: isInvReloadGun(gid),
      needItem: sc.need, needName: ammoNameOfItem(sc.need),
      bagRounds: sc.itemN, boxRounds: sc.boxN, infiniteBoxes: sc.infN,
      otherAmmo: sc.other, sources: ammoSources(gid).map(function (x) { return { slot: x.slot, kind: x.kind, n: x.n }; }),
      available: invAmmoCount(gid), creative: isCreative(), msg: dryAmmoMsg(gid)
    };
  };
  self.__TACZ_INTERACT_KEY = function () { return interactKeyAction(); };
  self.__TACZ_SET_HUDMSG = function (v) { return setHudMsg(v); };
  self.__TACZ_HUDMSG_ON = function () { return hudMsgOn(); };
  self.__TACZ_AMMO_API = {
    boxDataOf: boxDataOf, boxDefOfStack: boxDefOfStack, storageByPos: storageByPos,
    storageFreeFor: storageFreeFor, storageInsert: storageInsert, storageExtract: storageExtract,
    fillBoxFromStorage: fillBoxFromStorage, unloadBoxToStorage: unloadBoxToStorage,
    invAmmoCount: invAmmoCount, consumeInvRound: consumeInvRound, isInvReloadGun: isInvReloadGun,
    ammoSources: ammoSources, hasInfiniteAmmoSource: hasInfiniteAmmoSource, dryAmmoMsg: dryAmmoMsg, ammoBagScan: ammoBagScan,
    taczMsg: taczMsg, hudMsgOn: hudMsgOn, setHudMsg: setHudMsg, stackKeyOf: stackKeyOf,
    ammoItemKeyOf: ammoItemKeyOf, boxMaxRounds: boxMaxRounds
  };

  // ---------- 工作台方块 / 配件与弹药手持物品交互（原版工作台 GUI 的 TinyMC 翻译） ----------
  (function registerTaczItems() {
    var okBlocks = 0, okItems = 0;
    function safeBlock(key, fn) { try { api.onUseBlock(key, fn); okBlocks++; } catch (e) { try { console.warn('[TACZ] 注册方块交互失败', key, e); } catch (_) {} } }
    function safeItem(key, fn) { try { api.onUseItem(key, fn); okItems++; } catch (e) { try { console.warn('[TACZ] 注册物品交互失败', key, e); } catch (_) {} } }
    // 枪械工作台：原版 GunSmithTableScreen 只有在主手拿枪时打开改枪界面
    safeBlock('tacz_gun_smith_table', function (ev) { openWorkbench('gun'); });
    // 配件工作台：原版工作台 GUI（按槽位分类的配件/适配器配方列表与制作）
    safeBlock('tacz_attachment_workbench', function (ev) { openWorkbench('att'); });
    // 弹药工作台：原版工作台 GUI（按弹药种类分类的配方列表与制作）
    safeBlock('tacz_ammo_workbench', function (ev) { openWorkbench('ammo'); });
    // 弹药库方块：手持弹药盒右键 补满/退回；空手或持枪右键打开库存界面
    for (var skey in STORAGE_META) {
      (function (bkey) {
        safeBlock(bkey, function (ev) {
          var md = STORAGE_META[bkey] || {};
          var pk = Math.floor(ev.x) + ',' + Math.floor(ev.y) + ',' + Math.floor(ev.z);
          var s = storageByPos(pk, md.level || 0);
          var hs = heldStack(), bd = boxDefOfStack(hs);
          if (bd) {
            if (api.player.sneaking) unloadBoxToStorage(hs, bd, s);
            else fillBoxFromStorage(hs, bd, s);
            return;
          }
          openAmmoStorage(s, md.level || 0, pk, md.name || '弹药库');
        });
      })(skey);
    }
    // 弹药盒物品：右键世界给使用提示（物品栏内的存取由 onInventoryItemUse 处理）
    for (var bxt in AMMO_BOXES) {
      (function (tier) {
        var def = AMMO_BOXES[tier] || {}, itemKey = def.item || ('tacz_ammo_box_' + tier);
        safeItem(itemKey, function (ev) {
          taczMsg((def.name || itemKey) + '：物品栏内右键弹药存入 / 右键空格取出；对弹药库右键补满、潜行右键退回', '#9CD2FF');
        });
      })(bxt);
    }
    // 配件手持物品：右键查看可安装槽位/说明（原版配件为枪械 NBT，这里同时提供可手持物品形态）
    var attItems = (self.__TACZ_ATT_ITEMS || self.__TACZ_ATT || {});
    for (var aid in attItems) {
      (function (a) {
        var info = ATT[a] || attItems[a] || {};
        var key = 'tacz_attachment_' + a;
        safeItem(key, function (ev) {
          var slots = [], sl = info.slot || info.type || '';
          if (sl) slots.push(String(sl));
          else {
            for (var gk in (self.__TACZ_ATT_GUNS || {})) {
              var lst = self.__TACZ_ATT_GUNS[gk] || [];
              for (var i = 0; i < lst.length; i++) { var e = lst[i]; if ((Array.isArray(e) ? e[0] : (e && (e.id || e.aid || e[0]))) === a) { var t = info.type || ''; if (slots.indexOf(t) < 0) slots.push(t || 'weapon'); break; } }
            }
          }
          taczMsg((info.name || a) + '：可手持配件物品，在改枪界面选择对应槽位安装', '#9CD2FF');
        });
      })(aid);
    }
    var ad = (self.__TACZ_ADAPTERS || {});
    for (var adid in ad) {
      (function (a) {
        var info = ad[a] || {};
        safeItem('tacz_adapter_' + a, function (ev) { taczMsg((info.name || a) + '：导轨适配器，用于连接瞄具与枪械导轨', '#9CD2FF'); });
      })(adid);
    }
    var am = (self.__TACZ_AMMO_ITEMS || {}), amn = (self.__TACZ_AMMO_NAME || {});
    for (var amk in am) {
      (function (aid2, itemKey) {
        if (typeof itemKey !== 'string') itemKey = 'tacz_ammo_' + aid2;
        safeItem(itemKey, function (ev) { taczMsg((amn[itemKey] || ('弹药 ' + aid2)) + '：枪械弹药，装填时自动从背包消耗', '#9CD2FF'); });
      })(amk, am[amk]);
    }
    self.__TACZ_USEABLE = { blocks: okBlocks, items: okItems };
  })();

  // 键位（PC）
  // 说明：TinyMC 原生把 H 绑定为「游戏说明」、V 绑定为「AI 伙伴」，H 会在按键按下瞬间弹出说明界面导致模组检视键收不到；
  // 所以 TACZ 检视默认用 I（可在按键设置里改），V 留给原版 ZoomKey 同款的「切换倍率」。
  // 旧版本（≤v41）默认把检视绑在 V，若用户配置里保存过 tacz.inspect=KeyV，第一次 tick 自动迁移到 KeyI，避免和调倍冲突。
  api.key('reload', '装填（TACZ）', 'KeyR', function () { startReload(ensure(gun() || 'tacz_ak47') <= 0); });
  api.key('inspect', '检视（TACZ）', 'KeyI', function () { inspect(); });
  api.key('zoom', '切换倍率（TACZ）', 'KeyV', function () { zoomKeyAction(); });
  api.key('mode', '开火模式（TACZ）', 'KeyB', function () { switchMode(); });
  api.key('gunsmith', '改枪界面（TACZ）', 'KeyG', function () { openGunsmith(); });
  api.key('interact', '交互键（TACZ 弹药库拾取）', 'KeyO', function () { interactKeyAction(); });
  var _keyMigrated = false;
  api.on('tick', function () {
    if (_keyMigrated) return;
    try {
      var gk0 = api.raw.game; if (!gk0 || !gk0.settings) return;
      _keyMigrated = true;
      var ks = gk0.settings.keys; if (!ks || typeof ks !== 'object') ks = gk0.settings.keys = {};
      if (ks['tacz.inspect'] === 'KeyV' && ks['tacz.zoom'] === undefined) delete ks['tacz.inspect'];
    } catch (eKM) {}
  });

  // 调试/自测：渲染指定动画时间的姿态（Playwright 截图 / 数据对照用）
  self.__TACZ_DEBUG_DRAW = function (ctx, W, H, key, anim, t, ss, noHands) {
    var g = GUNS[key]; if (!g) return null;
    var md = mdOf(g.model); if (!md || !md.luts) return null;
    if (!anim) anim = 'static_idle';
    md.poseMask.fill(0);
    sampleAnim(md, anim, t || 0);
    computeMats(md, g.root);
    var t0 = (self.performance && performance.now) ? performance.now() : 0;
    var n = renderGun(ctx, W, H, md, g.root, true, ss || 1, !!noHands, key);
    var dt = t0 ? ((self.performance && performance.now) ? performance.now() : 0) - t0 : 0;
    return { polys: n, anim: md.curAnim, t: t || 0, ms: Math.round(dt * 100) / 100 };
  };

  // 调试/自测：暴露当前姿态采样值 + 骨骼矩阵（与 Python 参考渲染器做数值对照）
  self.__TACZ_POSE_DATA = function (key, anim, t) {
    var g = GUNS[key]; if (!g) return null;
    var md = mdOf(g.model); if (!md) return null;
    md.poseMask.fill(0);
    sampleAnim(md, anim, t || 0);
    computeMats(md, g.root);
    var RM = new Float32Array(12); buildRoot(g.root, RM);
    function roundArr(a, n) { var o = []; for (var i = 0; i < a.length; i++) o.push(Math.round(a[i] * n) / n); return o; }
    return { anim: md.curAnim, bones: Array.from(md.mats).map(function (v) { return Math.round(v * 1e5) / 1e5; }),
             root: Array.from(RM).map(function (v) { return Math.round(v * 1e5) / 1e5; }),
             nf: md.np, nb: md.nb, loaded: !!md.luts };
  };
  self.__TACZ_ARMS_READY = function () { return ARM_TEX.ready; };
  self.__TACZ_ARM_DEBUG = function () {
    var first = null;
    if (ARM_TEX.luts) {
      var lut = ARM_TEX.luts[0];
      for (var i = 0; i < lut.length; i++) if ((lut[i] >>> 24) > 0) {
        first = [lut[i] & 255, (lut[i] >>> 8) & 255, (lut[i] >>> 16) & 255]; break;
      }
    }
    var ag = ARM_TEX.slim ? ARM_GEO_SLIM : ARM_GEO_CLASSIC;
    return { ready: ARM_TEX.ready, slim: !!ARM_TEX.slim, srcKind: ARM_TEX.srcKind, width: ag.right.w, pivotX: ag.right.pivotX, faces: ag.right.n, color: first };
  };
  self.__TACZ_SET_RES = function (v) { return setResPct(v); };
  self.__TACZ_ATT3D_INFO = function (aid) {
    var m = attMdOf(aid);
    if (!m) return null;
    return { aid: aid, n: m.n, texLoaded: !!(m.tw && m.th && m.luts), geoLoaded: !!(m.n && m.verts), failed: !!m.failed, loading: !!m.loading, error: m.error || '', tw: m.tw, th: m.th, url: m.url };
  };
  self.__TACZ_RENDER_VIS = function (id) {
    if (!id) id = gun();
    if (!id || !GUNS[id]) return null;
    var v = gunRenderVis(id), md = mdOf(GUNS[id].model);
    var out = { ext: v.ext, hideMuzzle: v.hideMuzzle, adapter: v.adapter, adapterNodes: v.adapterNodes || [], hideStock: !!v.hideStock, effAtt: v.att, slotAdapters: (st.slotAdapters[id] || {}), atts: {}, extraPolys: md && md.exN || 0, exAdapters: md && md.exAdapters || [], adapterMeshCounts: {} };
    try { for (var _ai in ADAPTERS) { if (ADAPTERS[_ai].mesh) { var _am = attMdOf(ADAPTERS[_ai].mesh); out.adapterMeshCounts[_ai] = _am ? { n: _am.n || 0, luts: !!_am.luts, failed: !!_am.failed } : null; } } } catch (eVIS0) {}
    for (var i = 0; i < ATT_ORDER.length; i++) {
      var aid = v.att[ATT_ORDER[i]];
      if (aid) out.atts[ATT_ORDER[i]] = { id: aid, hasModel: !!ATT3D_META[aid], state: self.__TACZ_ATT3D_INFO(aid) };
    }
    return out;
  };
  self.__TACZ_TP_DEBUG = function () { return { last: TP.last, draws: TP.draws, tpGun: st.tpGun, built: Object.keys(TP.built), atts: TP.attInfo || [] }; };
  self.__TACZ_DATA_READY = function (key) {
    var g = GUNS[key]; if (!g) return false;
    var md = mdOf(g.model);
    return !!(md && md.luts && md.flash && md.smoke);
  };
  self.__TACZ_FLASH_INFO = function (key) {
    var g = GUNS[key]; if (!g) return null;
    var md = mdOf(g.model); if (!md) return null;
    return { flash: md.raw.flash, muzzle: md.raw.muzzle, tw: md.tw, th: md.th, flashTex: md.flash && [md.flash.w, md.flash.h], smokeTex: md.smoke && [md.smoke.w, md.smoke.h] };
  };


  // 调试/自测：直接在某时刻生成一组枪口粒子（冻结在指定生命进度），用于截图/对照
  self.__TACZ_DEBUG_MUZZLE = function (key, pFlash, pSmoke) {
    var g = GUNS[key]; if (!g) return null;
    var md = mdOf(g.model); if (!md) return null;
    computePose(md); computeMats(md, null);
    spawnMuzzleParticles(key);
    var n = 0;
    for (var i = 0; i < st.parts.length; i++) {
      var q = st.parts[i];
      if (q.k === 0) { q.forceLife = 99; q.forceP = pFlash == null ? 0.2 : pFlash; q.forceAge = 0; }
      else { var ps = pSmoke == null ? 0.35 : pSmoke; q.forceLife = 99; q.forceP = ps; q.forceAge = 0.18 * ps; }
      n++;
    }
    return { parts: n, flash: md.raw.flash, muzzle: md.raw.muzzle };
  };
  self.__TACZ_CLEAR_PARTS = function () { st.parts.length = 0; };

  // 桌面端：左键开火、右键开镜由 tick 读取原始鼠标按键（PC 上虚拟按钮隐藏）；
  // 拿着枪时不挖方块、不空手打怪，避免左键开火同时把准星前的地形挖掉
  api.on('worldLoad', function () { st.projectiles = []; st.projAcc = 0; st.lastExplosion = null; st.lastProjectileHit = null; });
  api.on('blockBreak', function (ev) { if (gun()) ev.cancel(); });
  api.on('attack', function (ev) { if (gun()) ev.cancel(); });

  // v52：若导入的官方 jar 较旧缺少部分枪械，进入游戏时提示缺了哪些并建议导入新版
  var __missWarned = false;
  api.on('tick', function () {
    if (__missWarned) return;
    try {
      var g = api.raw && api.raw.game;
      if (!g || g.state !== 'play' || !g.world) return;
      var cm = self.__TACZ_CACHE_META__ || {}, fm = self.__TACZ_FS_META__ || {};
      var list = (cm.missingGuns && cm.missingGuns.length) ? cm.missingGuns : (fm.missingGuns || []);
      if (!list || !list.length) { __missWarned = true; return; }
      __missWarned = true;
      var msg = '缺少枪械：' + list.join('、') + '…… 建议导入较新版本的官方 TaCZ（推荐 1.2.0-hotfix2）。';
      try { api.message(msg, '#FFAA00'); } catch (eM) {}
    } catch (eT) {}
  });
});

  }
  var __p = self.__TACZ_CACHE_READY_PROMISE__;
  if (__p && typeof __p.then === 'function') { __p.then(__taczStart__, __taczStart__); }
  else { __taczStart__(); }
})();
