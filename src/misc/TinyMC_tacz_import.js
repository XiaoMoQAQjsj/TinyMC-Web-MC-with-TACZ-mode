// v52：TaCZ 官方 jar / 拓展包 页面导入（保存到浏览器 IndexedDB 缓存，不写入文件夹）
(function () {
  if (window.__TACZ_IMPORT__) return;
  var DB_NAME = 'tinymc-tacz-cache';
  var STORE = 'files';
  var META_KEY = 'tinymc-tacz-cache-v1';

  function L(s) {
    try { if (window.I18N && typeof I18N.t === 'function') return I18N.t(s); } catch (e) {}
    return s;
  }

  function readCacheMeta() {
    try { var o = JSON.parse(localStorage.getItem(META_KEY) || 'null'); return (o && typeof o === 'object') ? o : null; } catch (e) { return null; }
  }
  function writeCacheMeta(o) {
    try { localStorage.setItem(META_KEY, JSON.stringify(o)); return true; }
    catch (e) { return false; }
  }
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('当前浏览器不支持 IndexedDB 缓存')); return; }
      var req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        try { var db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE); } catch (e) {}
      };
      req.onerror = function () { reject(req.error || new Error('打开浏览器缓存失败')); };
      req.onsuccess = function () { resolve(req.result); };
    });
  }
  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction(STORE, 'readonly');
          var rq = tx.objectStore(STORE).get(key);
          rq.onsuccess = function () { resolve(rq.result); };
          rq.onerror = function () { reject(rq.error); };
        } catch (e) { reject(e); }
      });
    });
  }
  function idbWrite(entries, clearFirst, baseBlob) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction(STORE, 'readwrite');
          var st = tx.objectStore(STORE);
          if (clearFirst) st.clear();
          for (var i = 0; i < entries.length; i++) st.put(entries[i][1], entries[i][0]);
          if (baseBlob) st.put(baseBlob, '__base_jar__');
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { reject(tx.error || new Error('写入浏览器缓存失败（可能空间不足）')); };
          tx.onabort = function () { reject(tx.error || new Error('写入浏览器缓存被中止')); };
        } catch (e) { reject(e); }
      });
    });
  }
  // 分批写入 IndexedDB，每批完成后回调进度（x/total），让界面能刷新进度条
  async function idbWriteProgress(entries, clearFirst, baseBlob, onProgress) {
    var total = entries.length;
    if (!total) {
      await idbWrite([], clearFirst, baseBlob);
      if (onProgress) onProgress(0, 0);
      return;
    }
    var db = await idbOpen();
    var BATCH = 256;
    for (var start = 0; start < total; start += BATCH) {
      var end = Math.min(total, start + BATCH);
      await new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction(STORE, 'readwrite');
          var st = tx.objectStore(STORE);
          if (clearFirst && start === 0) st.clear();
          for (var i = start; i < end; i++) st.put(entries[i][1], entries[i][0]);
          if (baseBlob && end === total) st.put(baseBlob, '__base_jar__');
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { reject(tx.error || new Error('写入浏览器缓存失败（可能空间不足）')); };
          tx.onabort = function () { reject(tx.error || new Error('写入浏览器缓存被中止')); };
        } catch (e) { reject(e); }
      });
      if (onProgress) onProgress(end, total);
      if (start + BATCH < total) await sleep(0);
    }
  }
  // 边解压边报告进度；不支持流式解压时回退 unzipSync
  function unzipWithProgress(u8, onProgress) {
    if (!fflate.Unzip || !fflate.UnzipInflate) {
      var z0 = fflate.unzipSync(u8);
      if (onProgress) onProgress(1);
      return Promise.resolve(z0);
    }
    return new Promise(function (resolve, reject) {
      try {
        var out = {};
        var unz = new fflate.Unzip();
        unz.register(fflate.UnzipInflate);
        unz.onfile = function (file) {
          var chunks = [], sz = 0;
          file.ondata = function (err, chunk, final) {
            if (err) { try { reject(err); } catch (e0) {} return; }
            if (chunk && chunk.length) { chunks.push(chunk); sz += chunk.length; }
            if (final) {
              var a = new Uint8Array(sz), o = 0;
              for (var i = 0; i < chunks.length; i++) { a.set(chunks[i], o); o += chunks[i].length; }
              out[file.name] = a;
            }
          };
          file.start();
        };
        var CH = 262144, off = 0;
        function step() {
          try {
            var end = Math.min(u8.length, off + CH);
            unz.push(u8.subarray(off, end), end >= u8.length);
            off = end;
            if (onProgress) onProgress(Math.min(1, off / u8.length));
            if (off < u8.length) setTimeout(step, 0);
            else resolve(out);
          } catch (e1) { reject(e1); }
        }
        step();
      } catch (e) { reject(e); }
    });
  }
  function u8ToB64(u8) {
    var s = '', n = 0x8000;
    for (var i = 0; i < u8.length; i += n) {
      s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + n, u8.length)));
    }
    return btoa(s);
  }
  function baseName(p) { return String(p).split('/').pop(); }
  function stem(p) { return baseName(p).replace(/\.[^.]+$/, ''); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function decodeTxt(u8) {
    if (typeof u8 === 'string') return u8;
    try {
      if (u8 && !(u8 instanceof Uint8Array) && u8.buffer) u8 = new Uint8Array(u8.buffer, u8.byteOffset || 0, u8.byteLength || 0);
      else if (u8 instanceof ArrayBuffer) u8 = new Uint8Array(u8);
      return new TextDecoder('utf-8').decode(u8 || new Uint8Array(0));
    } catch (e) { try { return fflate.strFromU8 ? fflate.strFromU8(u8) : ''; } catch (e2) { return ''; } }
  }


  // ============================================================
  // v53：浏览器本地解包/转换官方 TaCZ jar（不经过服务端 Python 解压/转换，可离线导入）
  // ============================================================
  var TACZ_OFFICIAL_TEXTURE_NAMES = ["ak47","deagle","ammo_762x39","ammo_50ae","awm","glock18","ammo_338","ammo_9mm","g_aa12","g_ak12","g_ak74m","g_aug","g_b93r","g_cz75","g_db_long","g_db_short","g_deagle_golden","g_fn_evolys","g_fn_fal","g_g36k","g_glock_17","g_hcar","g_hk416a5","g_hk_g3","g_hk_mk23","g_hk_mp5a5","g_hk_mp7a1","g_hm50b","g_kar98","g_lonetrail","g_m1014","g_m107","g_m16a1","g_m16a4","g_m1866","g_m1897","g_m1911","g_m249","g_m320","g_m4a1","g_m700","g_m870","g_m95","g_m9a4","g_mcx_spear_lt","g_minigun","g_mk14","g_mk18","g_mrad","g_p320","g_p90","g_pkm","g_qbz_191","g_qbz_95","g_qr_24","g_rhino357","g_rpg7","g_rpk","g_scar_h","g_scar_l","g_scar_mk20","g_sks_tactical","g_spas_12","g_spr15hb","g_springfield1873","g_svd","g_taurus500","g_taurus943","g_tec_9","g_timeless50","g_type_81","g_ump45","g_urgi","g_uzi","g_vector45","ammo_22wmr","ammo_45acp","ammo_762x25","ammo_46x30","ammo_57x28","ammo_300blk","ammo_545x39","ammo_556x45","ammo_58x42","ammo_308","ammo_68x51fury","ammo_762x54","ammo_792x57","ammo_30_06","ammo_357mag","ammo_45_70","ammo_500mag","ammo_50bmg","ammo_40mm","ammo_rpg_rocket","ammo_12g","it_ammo_mod_fmj","it_ammo_mod_he","it_ammo_mod_hp","it_ammo_mod_i","it_ammo_mod_overpressure_recoil","it_ammo_mod_slug","it_bayonet_6h3","it_bayonet_m9","it_deagle_golden_long_barrel","it_extended_mag_1","it_extended_mag_2","it_extended_mag_3","it_grip_cobra","it_grip_cqr","it_grip_magpul_afg","it_grip_magpul_afg_2","it_grip_osovets_black","it_grip_rk0","it_grip_rk1_b25u","it_grip_rk6","it_grip_se_5","it_grip_td","it_grip_troy","it_grip_vertical_military","it_grip_vertical_ranger","it_grip_vertical_talon","it_laser_compact","it_laser_lopro","it_laser_ngal","it_laser_nightstick","it_laser_peq15","it_laser_peq6","it_light_extended_mag_1","it_light_extended_mag_2","it_light_extended_mag_3","it_muzzle_brake_cthulhu","it_muzzle_brake_cyclone_d2","it_muzzle_brake_mastiff_sg","it_muzzle_brake_pioneer","it_muzzle_brake_timeless50","it_muzzle_brake_trex","it_muzzle_choke_sg","it_muzzle_compensator_trident","it_muzzle_silencer_knight_qd","it_muzzle_silencer_mirage","it_muzzle_silencer_phantom_s1","it_muzzle_silencer_ptilopsis","it_muzzle_silencer_sg","it_muzzle_silencer_socom_rc1","it_muzzle_silencer_ursus","it_muzzle_silencer_vulture","it_muzzle_silencer_wraith","it_oem_barrel_cannon","it_oem_grip_cover","it_oem_m16a1_handguard_a2","it_oem_m1897_bayonet","it_oem_side_cover","it_oem_sight_1","it_oem_sight_2","it_oem_sight_aug","it_oem_sight_hk","it_oem_stock_heavy","it_oem_stock_light","it_oem_stock_removed","it_oem_stock_tactical","it_oem_stock_unfolded","it_scope_1866_4x","it_scope_1873_6x","it_scope_98k","it_scope_acog_ta31","it_scope_amg_10","it_scope_aug_default","it_scope_c79","it_scope_contender","it_scope_elcan_4x","it_scope_hamr","it_scope_lpvo_1_6","it_scope_mk4ert","it_scope_mk5hd","it_scope_pso_1","it_scope_qmk152","it_scope_reap_ir","it_scope_retro_2x","it_scope_standard_8x","it_scope_vudu","it_scope_xl50","it_scope_xm157","it_shotgun_extended_mag_1","it_shotgun_extended_mag_2","it_shotgun_extended_mag_3","it_sight_1p87","it_sight_552","it_sight_acro_pistol","it_sight_acro_rifle","it_sight_apm4s","it_sight_coyote","it_sight_deltapoint_pistol","it_sight_deltapoint_rifle","it_sight_exp3","it_sight_fastfire_pistol","it_sight_fastfire_rifle","it_sight_infitac_fmp13","it_sight_okp7","it_sight_p90","it_sight_pk06_pistol","it_sight_pk06_rifle","it_sight_rmr_dot","it_sight_sro_dot","it_sight_srs_02","it_sight_t1","it_sight_t2","it_sight_uh1","it_sniper_extended_mag_1","it_sniper_extended_mag_2","it_sniper_extended_mag_3","it_stock_ak12","it_stock_carbon_bone_c5","it_stock_heavy_ctr","it_stock_heavy_spas_12","it_stock_hk_slim_line","it_stock_m4ss","it_stock_militech_b5","it_stock_moe","it_stock_psg","it_stock_ripstock","it_stock_sba3","it_stock_tactical_ar","it_stock_tactical_spas_12","it_adapter_riser_pistol_high","it_adapter_riser_pistol_low","it_adapter_riser_pistol_mid","it_adapter_riser_rail_high","it_adapter_riser_rail_mid","it_adapter_riser_rail_unity","block_ammo_storage_north","block_ammo_storage_east","block_ammo_storage_south","block_ammo_storage_west","block_ammo_storage_up","block_ammo_storage_down","it_block_ammo_storage","block_ammo_storage_gold_north","block_ammo_storage_gold_east","block_ammo_storage_gold_south","block_ammo_storage_gold_west","block_ammo_storage_gold_up","block_ammo_storage_gold_down","it_block_ammo_storage_gold","block_ammo_storage_diamond_north","block_ammo_storage_diamond_east","block_ammo_storage_diamond_south","block_ammo_storage_diamond_west","block_ammo_storage_diamond_up","block_ammo_storage_diamond_down","it_block_ammo_storage_diamond","block_gun_smith_table","wbtex_gun_smith_table_0_0","wbtex_gun_smith_table_0_1","wbtex_gun_smith_table_0_2","wbtex_gun_smith_table_0_3","wbtex_gun_smith_table_0_4","wbtex_gun_smith_table_0_5","wbtex_gun_smith_table_0_6","wbtex_gun_smith_table_1_0","wbtex_gun_smith_table_1_1","wbtex_gun_smith_table_1_2","wbtex_gun_smith_table_1_3","wbtex_gun_smith_table_1_4","wbtex_gun_smith_table_1_5","wbtex_gun_smith_table_1_6","wbtex_gun_smith_table_2_0","wbtex_gun_smith_table_2_1","wbtex_gun_smith_table_2_2","wbtex_gun_smith_table_2_3","wbtex_gun_smith_table_2_4","wbtex_gun_smith_table_2_5","wbtex_gun_smith_table_2_6","wbtex_gun_smith_table_3_0","wbtex_gun_smith_table_3_1","wbtex_gun_smith_table_3_2","wbtex_gun_smith_table_3_3","wbtex_gun_smith_table_3_4","wbtex_gun_smith_table_3_5","wbtex_gun_smith_table_3_6","wbtex_gun_smith_table_4_0","wbtex_gun_smith_table_4_1","wbtex_gun_smith_table_4_2","wbtex_gun_smith_table_4_3","wbtex_gun_smith_table_4_4","wbtex_gun_smith_table_4_5","wbtex_gun_smith_table_4_6","wbtex_gun_smith_table_5_0","wbtex_gun_smith_table_5_1","wbtex_gun_smith_table_5_2","wbtex_gun_smith_table_5_3","wbtex_gun_smith_table_5_4","wbtex_gun_smith_table_5_5","wbtex_gun_smith_table_5_6","wbtex_gun_smith_table_6_0","wbtex_gun_smith_table_6_1","wbtex_gun_smith_table_6_2","wbtex_gun_smith_table_6_3","wbtex_gun_smith_table_6_4","wbtex_gun_smith_table_6_5","wbtex_gun_smith_table_6_6","it_block_gun_smith_table","block_attachment_workbench","wbtex_attachment_workbench_0_0","wbtex_attachment_workbench_0_1","wbtex_attachment_workbench_0_2","wbtex_attachment_workbench_0_3","wbtex_attachment_workbench_0_4","wbtex_attachment_workbench_0_5","wbtex_attachment_workbench_0_6","wbtex_attachment_workbench_1_0","wbtex_attachment_workbench_1_1","wbtex_attachment_workbench_1_2","wbtex_attachment_workbench_1_3","wbtex_attachment_workbench_1_4","wbtex_attachment_workbench_1_5","wbtex_attachment_workbench_1_6","wbtex_attachment_workbench_2_0","wbtex_attachment_workbench_2_1","wbtex_attachment_workbench_2_2","wbtex_attachment_workbench_2_3","wbtex_attachment_workbench_2_4","wbtex_attachment_workbench_2_5","wbtex_attachment_workbench_2_6","wbtex_attachment_workbench_3_0","wbtex_attachment_workbench_3_1","wbtex_attachment_workbench_3_2","wbtex_attachment_workbench_3_3","wbtex_attachment_workbench_3_4","wbtex_attachment_workbench_3_5","wbtex_attachment_workbench_3_6","wbtex_attachment_workbench_4_0","wbtex_attachment_workbench_4_1","wbtex_attachment_workbench_4_2","wbtex_attachment_workbench_4_3","wbtex_attachment_workbench_4_4","wbtex_attachment_workbench_4_5","wbtex_attachment_workbench_4_6","wbtex_attachment_workbench_5_0","wbtex_attachment_workbench_5_1","wbtex_attachment_workbench_5_2","wbtex_attachment_workbench_5_3","wbtex_attachment_workbench_5_4","wbtex_attachment_workbench_5_5","wbtex_attachment_workbench_5_6","wbtex_attachment_workbench_6_0","wbtex_attachment_workbench_6_1","wbtex_attachment_workbench_6_2","wbtex_attachment_workbench_6_3","wbtex_attachment_workbench_6_4","wbtex_attachment_workbench_6_5","wbtex_attachment_workbench_6_6","wbtex_attachment_workbench_7_4","wbtex_attachment_workbench_7_5","wbtex_attachment_workbench_7_6","wbtex_attachment_workbench_7_7","it_block_attachment_workbench","block_ammo_workbench","wbtex_ammo_workbench_0_0","wbtex_ammo_workbench_0_1","wbtex_ammo_workbench_0_2","wbtex_ammo_workbench_0_3","wbtex_ammo_workbench_0_4","wbtex_ammo_workbench_1_0","wbtex_ammo_workbench_1_1","wbtex_ammo_workbench_1_2","wbtex_ammo_workbench_1_3","wbtex_ammo_workbench_1_4","wbtex_ammo_workbench_2_0","wbtex_ammo_workbench_2_1","wbtex_ammo_workbench_2_2","wbtex_ammo_workbench_2_3","wbtex_ammo_workbench_2_4","wbtex_ammo_workbench_3_0","wbtex_ammo_workbench_3_1","wbtex_ammo_workbench_3_2","wbtex_ammo_workbench_3_3","wbtex_ammo_workbench_3_4","wbtex_ammo_workbench_4_0","wbtex_ammo_workbench_4_1","wbtex_ammo_workbench_4_2","wbtex_ammo_workbench_4_3","wbtex_ammo_workbench_4_4","it_block_ammo_workbench","it_ammo_box_iron","it_ammo_box_gold","it_ammo_box_diamond","it_ammo_box_creative","it_ammo_box_all_type_creative","wbtex_tacz_target_0_0","wbtex_tacz_target_0_1","wbtex_tacz_target_0_2","wbtex_tacz_target_0_3","wbtex_tacz_target_1_0","wbtex_tacz_target_1_1","wbtex_tacz_target_1_2","wbtex_tacz_target_2_0","wbtex_tacz_target_2_1","wbtex_tacz_target_2_2","wbtex_tacz_target_3_0","tacz_target_icon"];
  var OFFICIAL_MANUAL_HINT = '无法直接解析这个 jar/zip 压缩包。请先把文件手动解压成文件夹，再把里面的内容重新压缩成 .zip（可保留外层文件夹，浏览器会自动寻找模组根目录 assets/tacz 与 data/tacz），然后重新导入。';
  function stripJsonc(text) {
    var s = String(text || ''), out = [], i = 0, n = s.length, ins = false, esc = false;
    while (i < n) {
      var c = s[i];
      if (ins) {
        out.push(c);
        if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') ins = false;
        i++; continue;
      }
      if (c === '"') { ins = true; out.push(c); i++; continue; }
      if (c === '/' && s[i + 1] === '/') { i += 2; while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
      if (c === '/' && s[i + 1] === '*') { i += 2; while (i + 1 < n && !(s[i] === '*' && s[i + 1] === '/')) i++; i += 2; continue; }
      out.push(c); i++;
    }
    var t = out.join(''), res = [], j = 0, m = t.length; ins = false; esc = false;
    while (j < m) {
      var d = t[j];
      if (ins) {
        res.push(d);
        if (esc) esc = false; else if (d === '\\') esc = true; else if (d === '"') ins = false;
        j++; continue;
      }
      if (d === '"') { ins = true; res.push(d); j++; continue; }
      if (d === ',') {
        var k = j + 1; while (k < m && (t[k] === ' ' || t[k] === '\t' || t[k] === '\r' || t[k] === '\n')) k++;
        if (k < m && (t[k] === '}' || t[k] === ']')) { j++; continue; }
      }
      res.push(d); j++;
    }
    return res.join('');
  }
  function parseJsonc(u8) {
    var txt = decodeTxt(u8 || new Uint8Array(0)).replace(/^\uFEFF/, '');
    return JSON.parse(stripJsonc(txt));
  }
  function normZipPath(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.\//, ''); }
  function readPngSize(u8) {
    if (u8 && u8.length >= 24 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) {
      var dv = new DataView(u8.buffer, u8.byteOffset || 0, u8.byteLength);
      return [dv.getUint32(16, false), dv.getUint32(20, false)];
    }
    return [0, 0];
  }
  function safeNum(v, dflt, lo, hi) {
    var x = Number(v); if (v === null || v === undefined || v === '' || !isFinite(x)) x = Number(dflt);
    if (lo !== undefined && x < lo) x = lo;
    if (hi !== undefined && x > hi) x = hi;
    return x;
  }
  function safeInt(v, dflt, lo, hi) { return Math.round(safeNum(v, dflt, lo, hi)); }
  function safeId(s, dflt) { s = String(s === null || s === undefined ? '' : s); return /^[a-z0-9_]{1,64}$/.test(s) ? s : (dflt || ''); }
  function roundN(x, n) { var p = Math.pow(10, n); var v = Math.round(x * p) / p; return isFinite(v) ? v : 0; }
  function r4(x) { return roundN(x, 4); }
  function r5(x) { return roundN(x, 5); }
  function r3(x) { return roundN(x, 3); }
  function r2(x) { return roundN(x, 2); }
  function m4ident() { return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
  function m4mul(A, B) {
    var o = new Array(16);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
      o[i * 4 + j] = A[i * 4] * B[j] + A[i * 4 + 1] * B[4 + j] + A[i * 4 + 2] * B[8 + j] + A[i * 4 + 3] * B[12 + j];
    }
    return o;
  }
  function m4apply(M, p) {
    return [M[0]*p[0]+M[1]*p[1]+M[2]*p[2]+M[3], M[4]*p[0]+M[5]*p[1]+M[6]*p[2]+M[7], M[8]*p[0]+M[9]*p[1]+M[10]*p[2]+M[11]];
  }
  function m3mul(a, b) {
    var o = [];
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) o.push(a[i*3]*b[j] + a[i*3+1]*b[3+j] + a[i*3+2]*b[6+j]);
    return o;
  }
  function m4From(r, t) { return [r[0],r[1],r[2],t[0], r[3],r[4],r[5],t[1], r[6],r[7],r[8],t[2], 0,0,0,1]; }
  function rotX(a) { var c = Math.cos(a), s = Math.sin(a); return [1,0,0, 0,c,-s, 0,s,c]; }
  function rotY(a) { var c = Math.cos(a), s = Math.sin(a); return [c,0,s, 0,1,0, -s,0,c]; }
  function rotZ(a) { var c = Math.cos(a), s = Math.sin(a); return [c,-s,0, s,c,0, 0,0,1]; }
  function diagScaleY() { return [1,0,0,0, 0,1,0,0, 0,0,-1,0, 0,0,0,1]; }

  var POLY_ORDER = [[2,[6,5,1,2],'DOWN'],[3,[3,4,8,7],'UP'],[1,[1,5,8,4],'WEST'],[4,[2,1,4,3],'NORTH'],[0,[6,2,3,7],'EAST'],[5,[5,6,7,8],'SOUTH']];
  function parseBedrockModel(g) {
    var fm = g['minecraft:geometry'] ? g['minecraft:geometry'][0] : g['geometry'];
    if (Array.isArray(fm)) fm = fm[0];
    if (!fm || !fm.bones) throw new Error('模型 JSON 缺少 bones');
    var desc = fm.description || {};
    var texW = desc.texture_width || 16, texH = desc.texture_height || 16;
    var bonesArr = fm.bones, bones = {}, roots = [], order = [], idx = {};
    for (var i = 0; i < bonesArr.length; i++) {
      var b = bonesArr[i], nm = b.name;
      idx[nm] = b;
      bones[nm] = { name: nm, parent: null, children: [], rot: [0,0,0], pos: [0,0,0], cubes: [], poly: [],
        rawPivot: Array.isArray(b.pivot) ? b.pivot.slice(0, 3) : [0, 0, 0], isRoot: b.parent === undefined || b.parent === null };
      order.push(nm);
    }
    var selfM = {
      texW: texW, texH: texH, bones: bones, roots: roots, order: order,
      boneMatrix: function (p) {
        var T = [p.pos[0] / 16, p.pos[1] / 16, p.pos[2] / 16];
        var R = m3mul(m3mul(rotZ(p.rot[2]), rotY(p.rot[1])), rotX(p.rot[0]));
        return m4From(R, T);
      }
    };
    function convPivot(bone, i) {
      var pv = bone.pivot || [0,0,0], p = bone.parent;
      if (p !== null && p !== undefined) {
        var pp = idx[p].pivot || [0,0,0];
        return i === 1 ? (pp[i] - pv[i]) : (pv[i] - pp[i]);
      }
      return i === 1 ? (24 - pv[i]) : pv[i];
    }
    function convPivotCube(parent, cube, i) {
      var pp = parent.pivot || [0,0,0], cp = cube.pivot || [0,0,0];
      return i === 1 ? (pp[i] - cp[i]) : (cp[i] - pp[i]);
    }
    function convOrigin(parent, cube, i) {
      var org = cube.origin || [0,0,0], sz = cube.size || [0,0,0];
      if (parent === null || parent === undefined) {
        var ref = cube.pivot || [0,0,0];
        return i === 1 ? (ref[i] - org[i] - sz[i]) : (org[i] - ref[i]);
      }
      var pv = parent.pivot || [0,0,0];
      return i === 1 ? (pv[i] - org[i] - sz[i]) : (org[i] - pv[i]);
    }
    function boxUvPolys(v, uv, size, mirror) {
      var tx = uv[0], ty = uv[1], dx = Math.floor(size[0]), dy = Math.floor(size[1]), dz = Math.floor(size[2]);
      var p1 = tx + dz, p2 = tx + dz + dx, p3 = tx + dz + dx + dx, p4 = tx + dz + dx + dz, p5 = tx + dz + dx + dz + dx;
      var p6 = ty + dz, p7 = ty + dz + dy, p8 = ty, p9 = tx;
      var rects = { 2: [p1,p8,p2,p6], 3: [p2,p6,p3,p8], 1: [p9,p6,p1,p7], 4: [p1,p6,p2,p7], 0: [p2,p6,p4,p7], 5: [p4,p6,p5,p7] };
      var out = [];
      for (var q = 0; q < POLY_ORDER.length; q++) {
        var pi = POLY_ORDER[q][0], ids = POLY_ORDER[q][1], rc = rects[pi];
        var u1 = rc[0] / selfM.texW, v1 = rc[1] / selfM.texH, u2 = rc[2] / selfM.texW, v2 = rc[3] / selfM.texH;
        var pts = ids.map(function (ii) { return v[ii].slice(); });
        var U = [u2, u1, u1, u2], V = [v1, v1, v2, v2];
        if (mirror) { pts.reverse(); U.reverse(); V.reverse(); }
        var uvs = []; for (var t = 0; t < 4; t++) uvs.push([U[t], V[t]]);
        out.push({ pts: pts, uv: uvs });
      }
      return out;
    }
    function buildCube(bone, cube) {
      var uv = cube.uv, size = cube.size || [0,0,0], inflate = cube.inflate === undefined ? 0 : Number(cube.inflate) || 0;
      var mirror = cube.mirror !== undefined ? !!cube.mirror : !!bone.mirror;
      var crot = cube.rotation || null;
      var x, y, z, M = null;
      if (crot) {
        x = convOrigin(null, cube, 0); y = convOrigin(null, cube, 1); z = convOrigin(null, cube, 2);
        var T = [convPivotCube(bone, cube, 0), convPivotCube(bone, cube, 1), convPivotCube(bone, cube, 2)];
        var R = m3mul(m3mul(rotZ(crot[2] * Math.PI / 180), rotY(crot[1] * Math.PI / 180)), rotX(crot[0] * Math.PI / 180));
        M = m4From(R, T);
      } else {
        x = convOrigin(bone, cube, 0); y = convOrigin(bone, cube, 1); z = convOrigin(bone, cube, 2);
      }
      var xEnd = x + size[0], yEnd = y + size[1], zEnd = z + size[2];
      x -= inflate; y -= inflate; z -= inflate; xEnd += inflate; yEnd += inflate; zEnd += inflate;
      if (mirror) { var tmp = x; x = xEnd; xEnd = tmp; }
      var v = [null]; v[1] = [x,y,z]; v[2] = [xEnd,y,z]; v[3] = [xEnd,yEnd,z]; v[4] = [x,yEnd,z];
      v[5] = [x,y,zEnd]; v[6] = [xEnd,y,zEnd]; v[7] = [xEnd,yEnd,zEnd]; v[8] = [x,yEnd,zEnd];
      if (M) for (var i = 1; i <= 8; i++) v[i] = m4apply(M, v[i]);
      var polys = [];
      if (uv && typeof uv === 'object' && !Array.isArray(uv)) {
        for (var q = 0; q < POLY_ORDER.length; q++) {
          var ids = POLY_ORDER[q][1], direction = POLY_ORDER[q][2];
          var look = { EAST: 'west', WEST: 'east', UP: 'down', DOWN: 'up', NORTH: 'north', SOUTH: 'south' }[direction];
          var face = uv[look]; if (!face) continue;
          var u1 = face.uv[0], vv1 = face.uv[1], u2 = u1 + face.uv_size[0], vv2 = vv1 + face.uv_size[1];
          var pts = []; for (var ii = 0; ii < 4; ii++) pts.push(v[ids[ii]].slice());
          var U = [u2 / texW, u1 / texW, u1 / texW, u2 / texW], V = [vv1 / texH, vv1 / texH, vv2 / texH, vv2 / texH];
          if (mirror) { pts.reverse(); U.reverse(); V.reverse(); }
          var uvs = []; for (var t = 0; t < 4; t++) uvs.push([U[t], V[t]]);
          polys.push({ pts: pts, uv: uvs });
        }
      } else if (uv) {
        polys = boxUvPolys(v, uv, size, mirror);
      }
      return { polys: polys };
    }
    for (var b2 = 0; b2 < bonesArr.length; b2++) {
      var raw = bonesArr[b2], nm = raw.name, part = bones[nm], parent = raw.parent === undefined ? null : raw.parent;
      part.parent = parent;
      part.rawPivot = Array.isArray(raw.pivot) ? raw.pivot.slice(0, 3) : [0, 0, 0];
      part.isRoot = parent === null || parent === undefined;
      part.pos = [convPivot(raw, 0), convPivot(raw, 1), convPivot(raw, 2)];
      if (raw.rotation) part.rot = [raw.rotation[0] * Math.PI / 180, raw.rotation[1] * Math.PI / 180, raw.rotation[2] * Math.PI / 180];
      if (parent !== null && bones[parent]) bones[parent].children.push(part); else roots.push(part);
      var cubes = raw.cubes || [];
      for (var ci = 0; ci < cubes.length; ci++) {
        try { part.cubes.push(buildCube(raw, cubes[ci])); } catch (eC) {}
      }
      // TACZ/Blockbench 网格模型：骨骼上的 poly_mesh（positions/normals/uvs/polys）不是 cubes，原逻辑漏掉会导致只显示手部方块
      if (raw.poly_mesh && Array.isArray(raw.poly_mesh.positions) && Array.isArray(raw.poly_mesh.polys)) {
        try {
          var pm = raw.poly_mesh, pmPos = pm.positions, pmUv = pm.uvs || [], pmPolys = pm.polys;
          var pv = raw.pivot || [0, 0, 0], normUv = pm.normalized_uvs !== false;
          var polyList = [];
          for (var pi = 0; pi < pmPolys.length; pi++) {
            var q = pmPolys[pi]; if (!q || q.length < 3) continue;
            // 每个角 [posIdx, normalIdx, uvIdx]（与 Blockbench Bedrock poly_mesh 导出顺序一致）
            var c0 = q[0], c1 = q[1], c2 = q[2], c3 = q.length > 3 ? q[3] : q[2];
            var corners = [c0, c1, c2, c3], pts = [], uv = [], ok = true;
            for (var ck = 0; ck < 4; ck++) {
              var ce = corners[ck] || corners[0];
              var pp = pmPos[ce[0]];
              if (!pp) { ok = false; break; }
              pts.push([pp[0] - pv[0], -(pp[1] - pv[1]), pp[2] - pv[2]]);
              var ui = ce.length > 2 ? ce[2] : ce[0];
              var uu = pmUv[ui] || [0, 0];
              uv.push([normUv ? uu[0] : (uu[0] / texW), normUv ? uu[1] : (uu[1] / texH)]);
            }
            if (ok) polyList.push({ pts: pts, uv: uv });
          }
          part.poly = polyList;
        } catch (ePM) { part.poly = []; }
      }
    }
    return selfM;
  }

  // ---- Molang / Bedrock 动画采样（与 tacz_anim.py 对齐）----
  var D2R = Math.PI / 180;
  function compileMolang(expr) {
    var s = String(expr).trim();
    if (!s || s.indexOf('__') >= 0 || /[\[\]]/.test(s)) return null;
    s = s.replace(/\b(?:query|q)\.(?:anim_time|life_time)\b/g, 'T');
    if (!/^[0-9A-Za-z_+\-*/%.,() \t]+$/.test(s)) return null;
    s = s.replace(/\bmath\.([A-Za-z_][A-Za-z0-9_]*)/g, 'M_$1');
    var allowed = s.replace(/\b(?:T|M_[A-Za-z_][A-Za-z0-9_]*)\b/g, '');
    if (/[A-Za-z_]/.test(allowed)) return null;
    var names = ['M_sin','M_cos','M_tan','M_asin','M_acos','M_atan','M_atan2','M_abs','M_sqrt','M_pow','M_floor','M_ceil','M_round','M_trunc','M_exp','M_ln','M_log','M_min','M_max','M_clamp','M_lerp','M_mod','M_pi'];
    var fn;
    try { fn = new Function('T', names.join(','), 'return (' + s + ');'); } catch (e) { return null; }
    function sinD(x) { return Math.sin(x * D2R); }
    function cosD(x) { return Math.cos(x * D2R); }
    function tanD(x) { return Math.tan(x * D2R); }
    function asinD(x) { return Math.asin(x) / D2R; }
    function acosD(x) { return Math.acos(x) / D2R; }
    function atanD(x) { return Math.atan(x) / D2R; }
    function atan2D(y, x) { return Math.atan2(y, x) / D2R; }
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function lerp(a, b, k) { return a + (b - a) * k; }
    function mod(a, b) { var r = a % b; return r; }
    return function (t) {
      try {
        return Number(fn(t, sinD, cosD, tanD, asinD, acosD, atanD, atan2D, Math.abs, Math.sqrt, Math.pow, Math.floor, Math.ceil, Math.round, Math.trunc, Math.exp, Math.log, Math.log10, Math.min, Math.max, clamp, lerp, mod, Math.PI));
      } catch (eE) { return 0; }
    };
  }
  function animToNum(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
      var x = Number(v); if (isFinite(x) && v.trim() !== '') return x;
      var fn = compileMolang(v); if (fn) return fn;
      throw new Error('动画关键帧不是数字');
    }
    throw new Error('动画关键帧不是数字');
  }
  function animTo3(a) { return [animToNum(a[0]), animToNum(a[1]), animToNum(a[2])]; }
  function scaleVal(v, factor, add) {
    add = add || 0;
    if (typeof v === 'function') return function (t) { return v(t) * factor + add; };
    return v * factor + add;
  }
  function evalVal(v, t) { return typeof v === 'function' ? Number(v(t)) : v; }
  function AnimChannel(kind, kfJson) {
    var kfs = [];
    if (typeof kfJson === 'number') kfs.push([0, [kfJson, kfJson, kfJson], 'LINEAR']);
    else if (Array.isArray(kfJson)) kfs.push([0, animTo3(kfJson), 'LINEAR']);
    else if (kfJson && typeof kfJson === 'object') {
      for (var k in kfJson) {
        var t = Number(k); if (k === '' || !isFinite(t)) continue;
        var v = kfJson[k], vals = null, mode = 'LINEAR';
        if (Array.isArray(v)) { vals = animTo3(v); }
        else if (v && typeof v === 'object') {
          mode = String(v.lerp_mode || 'LINEAR').toUpperCase();
          if (mode !== 'CATMULLROM' && mode !== 'LINEAR') mode = 'LINEAR';
          if (v.pre !== undefined && v.pre !== null && v.post !== undefined && v.post !== null) vals = animTo3(v.pre).concat(animTo3(v.post));
          else if (v.pre !== undefined && v.pre !== null) vals = animTo3(v.pre);
          else if (v.post !== undefined && v.post !== null) vals = animTo3(v.post);
          else continue;
        } else continue;
        kfs.push([t, vals, mode]);
      }
    }
    kfs.sort(function (a, b) { return a[0] - b[0]; });
    function conv(vals) {
      var out = [];
      for (var i = 0; i < vals.length; i += 3) {
        var x = vals[i], y = vals[i + 1], z = vals[i + 2];
        if (kind === 'rotation') out = out.concat([scaleVal(x, D2R), scaleVal(y, D2R), scaleVal(z, D2R)]);
        else if (kind === 'position') out = out.concat([scaleVal(x, 1 / 16), scaleVal(y, -1 / 16), scaleVal(z, 1 / 16)]);
        else out = out.concat([x, y, z]);
      }
      return out;
    }
    this.t = []; this.v = []; this.mode = [];
    for (var i = 0; i < kfs.length; i++) { this.t.push(kfs[i][0]); this.v.push(conv(kfs[i][1])); this.mode.push(kfs[i][2]); }
  }
  AnimChannel.prototype._get = function (idx, needPost, timeS) {
    var v = this.v[idx], is6 = v.length === 6, off = (needPost && is6) ? 3 : 0;
    return [evalVal(v[off], timeS), evalVal(v[off + 1], timeS), evalVal(v[off + 2], timeS)];
  };
  AnimChannel.prototype._spline = function (y, tension, alpha) {
    var v0 = (y[2] - y[0]) * 0.5, v1 = (y[3] - y[1]) * 0.5, t2 = alpha * alpha, t3 = alpha * t2;
    var h1 = 2 * t3 - 3 * t2 + 1, h2 = -2 * t3 + 3 * t2, h3 = t3 - 2 * t2 + alpha, h4 = t3 - t2;
    return h1 * y[1] + h2 * y[2] + h3 * v0 + h4 * v1;
  };
  AnimChannel.prototype.sample = function (timeS) {
    var n = this.t.length; if (!n) return null;
    var lo = 0, hi = n;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (this.t[mid] < timeS) lo = mid + 1; else hi = mid; }
    var i = lo, idxFrom;
    if (i < n && this.t[i] === timeS) idxFrom = i; else idxFrom = Math.max(0, i - 1);
    var idxTo = Math.min(n - 1, idxFrom + 1), al;
    if (timeS <= this.t[0]) al = 0; else if (timeS >= this.t[n - 1]) al = 1;
    else al = (timeS - this.t[idxFrom]) / (this.t[idxTo] - this.t[idxFrom]);
    var fromCat = this.mode[idxFrom] === 'CATMULLROM', toCat = this.mode[idxTo] === 'CATMULLROM';
    if ((fromCat || toCat) && n > 1) {
      var prev = idxFrom === 0 ? idxFrom : idxFrom - 1, nxt = idxTo === n - 1 ? idxTo : idxTo + 1;
      var vp = this._get(prev, true, timeS), vf = this._get(idxFrom, false, timeS), vt = this._get(idxTo, false, timeS), vn = this._get(nxt, false, timeS);
      return [0,1,2].map(function (k) { return this._spline([vp[k], vf[k], vt[k], vn[k]], 0.5, al); }, this);
    }
    if (idxFrom === idxTo) return this._get(idxTo, al > 0, timeS);
    var vf2 = this._get(idxFrom, true, timeS), vt2 = this._get(idxTo, false, timeS);
    return [vf2[0]*(1-al)+vt2[0]*al, vf2[1]*(1-al)+vt2[1]*al, vf2[2]*(1-al)+vt2[2]*al];
  };
  function animWanted(name) {
    var n = String(name);
    if (n === 'static_idle' || n === 'static_bolt_caught' || n === 'shoot' || n === 'shoot_last' || n === 'draw' || n === 'put_away') return true;
    return /^(reload_|inspect|switch_|static_|shoot_|bolt|melee_|fire_select|idle$|run_|walk_|draw_|put_away_|recoil|pump|lever|charging)/.test(n);
  }
  function loadAnimFile(animJson) {
    var a = (animJson && animJson.animations) || {}, out = {};
    for (var name in a) {
      var an = a[name] || {}, bones = {}, srcBones = an.bones || {};
      for (var bn in srcBones) {
        var ch = srcBones[bn] || {}, entry = {};
        try { if (ch.rotation !== undefined && ch.rotation !== null) { var c = new AnimChannel('rotation', ch.rotation); if (c.t.length) entry.r = c; } } catch (e1) {}
        try { if (ch.position !== undefined && ch.position !== null) { var c2 = new AnimChannel('position', ch.position); if (c2.t.length) entry.p = c2; } } catch (e2) {}
        try { if (ch.scale !== undefined && ch.scale !== null) { var c3 = new AnimChannel('scale', ch.scale); if (c3.t.length) entry.s = c3; } } catch (e3) {}
        if (Object.keys(entry).length) bones[bn] = entry;
      }
      out[name] = { len: an.animation_length, loop: an.loop, bones: bones };
    }
    return out;
  }
  // ============================================================
  // glTF 动画解析（对齐原版 TaCZ Animations.createControllerFromGltf）
  // 原版 GunDisplay.animation 指向 ResourceLocation：先找 animations/<id>.animation.json，
  // 找不到再找 animations/<id>.gltf（GltfManager），并按原版算法把 glTF 节点轨道
  // 转成相对 Bedrock 模型骨骼的旋转/位移/缩放。
  // ============================================================
  function isGltfAnimJson(j) {
    return !!(j && typeof j === 'object' && Array.isArray(j.animations) && Array.isArray(j.nodes) && j.asset && !Array.isArray(j.animations[0] && j.animations[0].bones));
  }
  function gltfReadBuffer(gltf, bufIdx, cache) {
    if (cache[bufIdx]) return cache[bufIdx];
    var bufDef = (gltf.buffers || [])[bufIdx] || {};
    var uri = String(bufDef.uri || '');
    var u8;
    if (uri.indexOf('data:') === 0) {
      var comma = uri.indexOf(',');
      u8 = dataB64ToU8(uri.slice(comma + 1));
    } else if (typeof uri === 'string' && uri.length) {
      // 相对路径 .bin：调用方如需支持可在 gltf.__extFiles 里预先放入
      var ext = gltf.__extFiles && gltf.__extFiles[uri];
      if (!ext) throw new Error('glTF 外部 buffer 不支持: ' + uri.slice(0, 60));
      u8 = ext;
    } else {
      u8 = new Uint8Array(0);
    }
    cache[bufIdx] = u8;
    return u8;
  }
  function gltfReadAccessor(gltf, accIdx, bufCache) {
    var acc = (gltf.accessors || [])[accIdx];
    if (!acc) return [];
    var comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }[acc.type] || 1;
    var count = acc.count || 0;
    var type = acc.componentType;
    var size = type === 5126 || type === 5125 ? 4 : (type === 5123 || type === 5122 ? 2 : 1);
    var bv = (gltf.bufferViews || [])[acc.bufferView];
    if (!bv) return [];
    var u8 = gltfReadBuffer(gltf, bv.buffer || 0, bufCache);
    var base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    var stride = bv.byteStride || (comps * size);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var norm = acc.normalized === true, out = [];
    function readOne(off) {
      var v;
      if (type === 5126) v = dv.getFloat32(off, true);
      else if (type === 5123) v = dv.getUint16(off, true);
      else if (type === 5121) v = dv.getUint8(off);
      else if (type === 5125) v = dv.getUint32(off, true);
      else if (type === 5122) v = dv.getInt16(off, true);
      else v = dv.getInt8(off);
      if (norm) {
        if (type === 5123) v = v / 65535;
        else if (type === 5121) v = v / 255;
        else if (type === 5122) v = Math.max(v / 32767, -1);
        else if (type === 5120) v = Math.max(v / 127, -1);
      }
      return v;
    }
    for (var i = 0; i < count; i++) {
      var row = [], off0 = base + i * stride;
      for (var c = 0; c < comps; c++) row.push(readOne(off0 + c * size));
      out.push(row);
    }
    return out;
  }
  function gltfQuatNormalize(q) {
    var m = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    if (m < 1e-12) return [0, 0, 0, 1];
    return [q[0] / m, q[1] / m, q[2] / m, q[3] / m];
  }
  function gltfQuatMul(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
    ];
  }
  function gltfQuatInv(q) {
    var m2 = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3];
    if (m2 < 1e-20) return [0, 0, 0, 1];
    return [-q[0] / m2, -q[1] / m2, -q[2] / m2, q[3] / m2];
  }
  function gltfEulerToQuat(pitch, yaw, roll) {
    // 与 MathUtil.toQuaternion(pitch, yaw, roll) 完全一致：Z(roll) * Y(yaw) * X(pitch)
    var cy = Math.cos(roll * 0.5), sy = Math.sin(roll * 0.5);
    var cp = Math.cos(yaw * 0.5), sp = Math.sin(yaw * 0.5);
    var cr = Math.cos(pitch * 0.5), sr = Math.sin(pitch * 0.5);
    return [cy * cp * sr - sy * sp * cr, sy * cp * sr + cy * sp * cr, sy * cp * cr - cy * sp * sr, cy * cp * cr + sy * sp * sr];
  }
  function gltfQuatToEuler(q) {
    // 与 MathUtil.toEulerAngles(float[]) 完全一致
    var sinrCosp = 2 * (q[3] * q[0] + q[1] * q[2]);
    var cosrCosp = 1 - 2 * (q[0] * q[0] + q[1] * q[1]);
    var x = Math.atan2(sinrCosp, cosrCosp);
    var sinp = 2 * (q[3] * q[1] - q[2] * q[0]);
    var y = Math.abs(sinp) >= 1 ? (sinp < 0 ? -1 : 1) * Math.PI / 2 : Math.asin(sinp);
    var sinyCosp = 2 * (q[3] * q[2] + q[1] * q[0]);
    var cosyCosp = 1 - 2 * (q[1] * q[1] + q[2] * q[2]);
    var z = Math.atan2(sinyCosp, cosyCosp);
    return [x, y, z];
  }
  function gltfSlerp(a, b, t) {
    var dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    var bx = b[0], by = b[1], bz = b[2], bw = b[3];
    if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    if (dot > 0.9995) {
      return gltfQuatNormalize([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
    }
    var th = Math.acos(Math.max(-1, Math.min(1, dot)));
    var sth = Math.sin(th);
    if (Math.abs(sth) < 1e-9) return [a[0], a[1], a[2], a[3]];
    var wa = Math.sin((1 - t) * th) / sth, wb = Math.sin(t * th) / sth;
    return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
  }
  function gltfSampleChannel(times, vals, interp, isQuat, t) {
    var n = times.length;
    if (!n || !vals.length) return null;
    // SPLINE 输出为 每关键帧 3 组（入切线/值/出切线）；原版也只按关键帧取值，这里取中间主值并按线性处理
    var spline = false;
    if (vals.length === n * 3) { spline = true; }
    function raw(i) {
      if (!spline) return vals[i] || null;
      return vals[i * 3 + 1] || null;
    }
    if (t <= times[0][0]) return raw(0);
    if (t >= times[n - 1][0]) return raw(n - 1);
    var lo = 0, hi = n - 1;
    while (lo + 1 < hi) { var mid = (lo + hi) >> 1; if (times[mid][0] <= t) lo = mid; else hi = mid; }
    var t0 = times[lo][0], t1 = times[hi][0];
    var span = t1 - t0, al = span > 1e-12 ? (t - t0) / span : 1;
    var v0 = raw(lo), v1 = raw(hi);
    if (!v0) v0 = v1; if (!v1) v1 = v0;
    if (!v0 || !v1) return null;
    if (interp === 'STEP' || !al) return v0;
    if (isQuat) return gltfSlerp(gltfQuatNormalize(v0), gltfQuatNormalize(v1), al);
    var out = [];
    for (var k = 0; k < v0.length; k++) out.push(v0[k] + (v1[k] - v0[k]) * al);
    return out;
  }
  function loadGltfAnimFile(gltf, modelInfo) {
    var out = {}, bufCache = {}, nodes = gltf.nodes || [];
    var anims = gltf.animations || [];
    for (var ai = 0; ai < anims.length; ai++) {
      var an = anims[ai] || {}, name = String(an.name || '');
      if (!name || !animWanted(name)) continue;
      var chans = [], maxT = 0;
      var rawChannels = Array.isArray(an.channels) ? an.channels : [];
      for (var ci = 0; ci < rawChannels.length; ci++) {
        var ch = rawChannels[ci] || {}, target = ch.target || {};
        var nodeIdx = target.node, path = String(target.path || '');
        if (nodeIdx === undefined || nodeIdx === null) continue;
        if (path !== 'rotation' && path !== 'translation' && path !== 'scale') continue;
        var nodeName = (nodes[nodeIdx] || {}).name;
        if (!nodeName || !modelInfo.bones[nodeName]) continue;
        var sampler = (an.samplers || [])[ch.sampler];
        if (!sampler) continue;
        var times, vals;
        try { times = gltfReadAccessor(gltf, sampler.input, bufCache); vals = gltfReadAccessor(gltf, sampler.output, bufCache); } catch (eAcc) { continue; }
        if (!times.length || !vals.length) continue;
        for (var ti = 0; ti < times.length; ti++) { var tv = Number(times[ti][0]); if (finiteNum(tv) && tv > maxT) maxT = tv; }
        chans.push({ node: nodeName, path: path, times: times, vals: vals, interp: String(sampler.interpolation || 'LINEAR').toUpperCase() });
      }
      if (!chans.length) continue;
      var len = maxT > 0 ? maxT : 0.1;
      var bones = {};
      for (var cj = 0; cj < chans.length; cj++) {
        (function (ch) {
          var boneName = ch.node, bInfo = modelInfo.bones[boneName], entry = bones[boneName] || (bones[boneName] = {});
          if (ch.path === 'rotation') {
            var invBase = gltfQuatInv(gltfEulerToQuat(bInfo.rot[0], bInfo.rot[1], bInfo.rot[2]));
            entry.r = { sample: function (t) {
              var q = gltfSampleChannel(ch.times, ch.vals, ch.interp, true, t);
              if (!q) return [0, 0, 0];
              var e = gltfQuatToEuler(q);
              var qAdj = gltfEulerToQuat(-e[0], -e[1], e[2]);
              var qf = gltfQuatMul(invBase, qAdj);
              return gltfQuatToEuler(qf); // radians；bakeAnim 会转成度
            } };
          } else if (ch.path === 'translation') {
            var rec;
            if (bInfo.isRoot) rec = [bInfo.rawPivot[0] / 16, -bInfo.rawPivot[1] / 16, bInfo.rawPivot[2] / 16];
            else rec = [bInfo.pos[0] / 16, bInfo.pos[1] / 16, bInfo.pos[2] / 16];
            entry.p = { sample: function (t) {
              var v = gltfSampleChannel(ch.times, ch.vals, ch.interp, false, t);
              if (!v) return [0, 0, 0];
              return [-v[0] - rec[0], -v[1] - rec[1], v[2] - rec[2]]; // 对齐 ModelTranslateListener.initialValue/update
            } };
          } else if (ch.path === 'scale') {
            entry.s = { sample: function (t) {
              var v = gltfSampleChannel(ch.times, ch.vals, ch.interp, false, t);
              return v ? [v[0], v[1], v[2]] : [1, 1, 1];
            } };
          }
        })(chans[cj]);
      }
      var hasBone = false;
      for (var bnk in bones) { var be = bones[bnk]; if (be.r || be.p || be.s) { hasBone = true; break; } }
      if (hasBone) out[name] = { len: len, loop: false, bones: bones };
    }
    return out;
  }
  function finiteNum(v) { return typeof v === 'number' && isFinite(v); }

  var ANIM_FPS = { shoot: 60, shoot_last: 60, inspect: 15, inspect_empty: 15 };
  function bakeAnim(anims, wanted, boneSet) {
    var res = {};
    for (var wi = 0; wi < wanted.length; wi++) {
      var name = wanted[wi], an = anims[name]; if (!an) continue;
      var fps = ANIM_FPS[name] || 30, ln = an.len;
      if (ln === null || ln === undefined || ln <= 0) ln = 0.1;
      var nf = Math.ceil(ln * fps) + 1, outBones = {};
      for (var bn in an.bones) {
        if (boneSet && !boneSet[bn]) continue;
        var chs = an.bones[bn], rec = {};
        for (var ci = 0; ci < 3; ci++) {
          var ck = ['r','p','s'][ci]; if (!chs[ck]) continue;
          var c = chs[ck], flat = [];
          for (var f = 0; f < nf; f++) {
            var v = c.sample(f / fps) || [0,0,0];
            if (ck === 's') flat.push(r3(v[0]), r3(v[1]), r3(v[2]));
            else if (ck === 'r') flat.push(r2(v[0] / D2R), r2(v[1] / D2R), r2(v[2] / D2R));
            else flat.push(r4(v[0]), r4(v[1]), r4(v[2]));
          }
          rec[ck] = flat;
        }
        if (Object.keys(rec).length) outBones[bn] = rec;
      }
      res[name] = { len: r4(safeNum(ln, 0.1, 0.001, 120)), fps: safeInt(fps, 30, 1, 120), nf: safeInt(nf, 1, 1, 100000), loop: an.loop === true, bones: outBones };
    }
    return res;
  }

  var HIDE_BONES = { stock_pos:1, muzzle_pos:1, scope_pos:1, shell:1, muzzle_flash:1, mount:1, mag_extended_1:1, mag_extended_2:1, mag_extended_3:1, additional_magazine:1, lefthand_pos:1, righthand_pos:1, handguard_tactical:1 };
  var AMMO_BONES = { bullet_in_mag:1, bullet_in_barrel:1, bullet_in_bolt:1, bullet_chain:1, bullet:1, '762x2':1, '762x3':1, '762x4':1 };
  function bakeGunAsset(modelName, geoObj, animJson, disp, texW, texH, defaultAnimJson) {
    var m = parseBedrockModel(geoObj), order = [];
    function visit(p) { order.push(p); for (var i = 0; i < p.children.length; i++) visit(p.children[i]); }
    for (var ri = 0; ri < m.roots.length; ri++) visit(m.roots[ri]);
    if (!order.length) throw new Error('空模型');
    var index = {}; for (var i = 0; i < order.length; i++) index[order[i].name] = i;
    var hidden = {}; for (var hk in HIDE_BONES) hidden[hk] = true;
    for (var oi = 0; oi < order.length; oi++) {
      if (order[oi].name === 'attachment_adapter') for (var ch = 0; ch < order[oi].children.length; ch++) hidden[order[oi].children[ch].name] = true;
    }
    var world = {};
    function W(p) {
      var M = p.parent !== null && p.parent !== undefined ? m4mul(world[p.parent], m.boneMatrix(p)) : m.boneMatrix(p);
      world[p.name] = M; return M;
    }
    for (var w = 0; w < order.length; w++) W(order[w]);
    var polys = [];
    function walk(p, hid, ammoCtx) {
      var h = hid || !!hidden[p.name]; if (h) return;
      var bi = index[p.name], ammo = ammoCtx || !!AMMO_BONES[p.name];
      function emitPoly(poly) {
        var row = [bi, ammo ? 1 : 0];
        for (var qi = 0; qi < 4; qi++) row.push(r4(poly.pts[qi][0] / 16), r4(poly.pts[qi][1] / 16), r4(poly.pts[qi][2] / 16));
        for (var ui = 0; ui < 4; ui++) row.push(r4(poly.uv[ui][0]), r4(poly.uv[ui][1]));
        polys.push(row);
      }
      for (var ci = 0; ci < p.cubes.length; ci++) {
        var cube = p.cubes[ci];
        for (var pi = 0; pi < cube.polys.length; pi++) emitPoly(cube.polys[pi]);
      }
      if (p.poly && p.poly.length) for (var pmi = 0; pmi < p.poly.length; pmi++) emitPoly(p.poly[pmi]);
      for (var c = 0; c < p.children.length; c++) walk(p.children[c], h, ammo);
    }
    for (var r = 0; r < order.length; r++) if (order[r].parent === null || order[r].parent === undefined) walk(order[r], false, false);
    var bones = [];
    for (var bi2 = 0; bi2 < order.length; bi2++) {
      var p = order[bi2], par = p.parent !== null && p.parent !== undefined ? index[p.parent] : -1;
      bones.push([par, r5(p.pos[0] / 16), r5(p.pos[1] / 16), r5(p.pos[2] / 16), r5(p.rot[0]), r5(p.rot[1]), r5(p.rot[2])]);
    }
    function anchor(boneName) {
      if (!(boneName in index)) return null;
      var b = m.bones[boneName], Wm = world[boneName], pt = [Wm[3], Wm[7], Wm[11]];
      if (b.parent === null || b.parent === undefined) return { bone: index[boneName], p: [r4(pt[0] / 16), r4(pt[1] / 16), r4(pt[2] / 16)] };
      var WP = world[b.parent], R = [WP[0],WP[1],WP[2], WP[4],WP[5],WP[6], WP[8],WP[9],WP[10]], t = [WP[3],WP[7],WP[11]];
      var d = [pt[0]-t[0], pt[1]-t[1], pt[2]-t[2]];
      var loc = [
        R[0]*d[0] + R[1]*d[1] + R[2]*d[2],
        R[3]*d[0] + R[4]*d[1] + R[5]*d[2],
        R[6]*d[0] + R[7]*d[1] + R[8]*d[2]
      ];
      return { bone: index[b.parent], p: [r4(loc[0]), r4(loc[1]), r4(loc[2])] };
    }
    var muzzle = null, mcs = ['muzzle_flash', 'muzzle_pos', 'muzzle_default'];
    for (var mi = 0; mi < mcs.length; mi++) { muzzle = anchor(mcs[mi]); if (muzzle) break; }
    if (!muzzle) muzzle = { bone: 0, p: [0,0,0] };
    var animsRaw = {};
    if (animJson) {
      try { animsRaw = isGltfAnimJson(animJson) ? loadGltfAnimFile(animJson, m) : loadAnimFile(animJson); }
      catch (eA) { animsRaw = {}; }
    }
    // 原版 GunDisplay.checkAnimation：default_animation / use_default_animation(rifle|pistol)
    // 只补齐主动画文件里不存在的动画原型（providePrototypeIfAbsent）
    if (defaultAnimJson) {
      try {
        var defsRaw = isGltfAnimJson(defaultAnimJson) ? loadGltfAnimFile(defaultAnimJson, m) : loadAnimFile(defaultAnimJson);
        for (var dk in defsRaw) if (!Object.prototype.hasOwnProperty.call(animsRaw, dk)) animsRaw[dk] = defsRaw[dk];
      } catch (eDef) {}
    }
    var wanted = [], anims = {}, boneSet = {};
    for (var ok in animsRaw) if (animWanted(ok)) wanted.push(ok);
    wanted.sort();
    for (var oi2 = 0; oi2 < order.length; oi2++) boneSet[order[oi2].name] = true;
    if (wanted.length) {
      var baked = {};
      try { baked = bakeAnim(animsRaw, wanted, boneSet); } catch (eB) { baked = {}; }
      for (var an in baked) {
        var a = baked[an], bn = {}, srcB = a.bones || {};
        for (var bname in srcB) {
          if (!(bname in index)) continue;
          var e = {}, sh = srcB[bname];
          for (var kk = 0; kk < 3; kk++) { var key = ['r','p','s'][kk]; if (sh[key]) e[key] = sh[key]; }
          if (Object.keys(e).length) bn[String(index[bname])] = e;
        }
        if (Object.keys(bn).length) anims[an] = { len: a.len, fps: a.fps, nf: a.nf, loop: a.loop, bones: bn };
      }
    }
    var mf = (disp && disp.muzzle_flash && typeof disp.muzzle_flash === 'object') ? disp.muzzle_flash : {};
    var flash = {
      scale: safeNum(mf.scale, 1, 0.05, 10), smoke_scale: safeNum(mf.smoke_scale, 1, 0.05, 10),
      initial_speed_scale: safeNum(mf.initial_speed_scale, 1, 0.05, 10),
      smoke_particle_count: safeInt(mf.smoke_particle_count, 15, 0, 200)
    };
    var out = { bones: bones, polys: polys, tex: 'guns/tex/' + modelName + '.png', tw: texW, th: texH, muzzle: muzzle, anims: anims, flash: flash,
      flashTex: 'guns/flash.png', smokeTex: 'guns/smoke.png', names: order.map(function (p) { return p.name; }) };
    var ex = [];
    function emitSub(rootName, tag) {
      if (!(rootName in m.bones)) return;
      var seq = [];
      (function dfs(n) { seq.push(n); var chs = m.bones[n].children || []; for (var i = 0; i < chs.length; i++) dfs(chs[i].name); })(rootName);
      for (var si = 0; si < seq.length; si++) {
        var bn2 = seq[si]; if (!(bn2 in index)) continue;
        var bi3 = index[bn2], cubes = m.bones[bn2].cubes || [];
        var subPolys = [];
        for (var ci2 = 0; ci2 < cubes.length; ci2++) for (var pi2 = 0; pi2 < cubes[ci2].polys.length; pi2++) subPolys.push(cubes[ci2].polys[pi2]);
        var bPoly = m.bones[bn2].poly || [];
        for (var pmi2 = 0; pmi2 < bPoly.length; pmi2++) subPolys.push(bPoly[pmi2]);
        for (var spi = 0; spi < subPolys.length; spi++) {
          var poly = subPolys[spi], row = [bi3, 0];
          for (var qi2 = 0; qi2 < 4; qi2++) row.push(r4(poly.pts[qi2][0] / 16), r4(poly.pts[qi2][1] / 16), r4(poly.pts[qi2][2] / 16));
          for (var ui2 = 0; ui2 < 4; ui2++) row.push(r4(poly.uv[ui2][0]), r4(poly.uv[ui2][1]));
          row.push(tag); ex.push(row);
        }
      }
    }
    for (var em = 1; em <= 3; em++) emitSub('mag_extended_' + em, em);
    if ('mount' in m.bones) emitSub('mount', 20);
    var adapterNames = [];
    if ('attachment_adapter' in m.bones) {
      var chs2 = m.bones.attachment_adapter.children || [];
      for (var ac = 0; ac < chs2.length; ac++) {
        var cn = chs2[ac].name; if (!cn || adapterNames.indexOf(cn) >= 0) continue;
        emitSub(cn, 10 + adapterNames.length); adapterNames.push(cn);
      }
    }
    out.extra = { polys: ex, adapters: adapterNames };
    return out;
  }

  // ---- 配件 3D 烘焙（与 bake_att3d_asset 对齐）----
  var OCULAR_RE = /^(ocular|ocular_sight|ocular_scope)(_(\d+))?$/;
  var DIV_RE = /^division(_\d+)?$/;
  var ATT_HIDE_RE = /^(bb_main|division(_\d+)?|scope_view(_\d+)?|laser_beam(_\d+)?|flash(_\d+)?)$/;
  function attEmitBones(mm, wm, names, M0) {
    var verts = [], uvs = [], nameSet = {};
    for (var i = 0; i < names.length; i++) nameSet[names[i]] = true;
    for (var b in mm.bones) {
      if (!nameSet[b]) continue;
      var M = m4mul(M0, wm[b]), cubes = mm.bones[b].cubes || [];
      for (var ci = 0; ci < cubes.length; ci++) for (var pi = 0; pi < cubes[ci].polys.length; pi++) {
        var poly = cubes[ci].polys[pi];
        for (var qi = 0; qi < 4; qi++) {
          var q = poly.pts[qi], w = m4apply(M, [q[0] / 16, q[1] / 16, q[2] / 16]);
          verts.push(r4(w[0]), r4(w[1]), r4(w[2]));
        }
        for (var ui = 0; ui < 4; ui++) uvs.push(r4(poly.uv[ui][0]), r4(poly.uv[ui][1]));
      }
    }
    return { v: verts, u: uvs, n: verts.length / 12 };
  }
  function invNodes(nodes) {
    var M = m4ident();
    for (var i = nodes.length - 1; i >= 0; i--) {
      var nd = nodes[i], par = nd[0], px = nd[1], py = nd[2], pz = nd[3], rx = nd[4], ry = nd[5], rz = nd[6];
      function rot4(R3) { return [R3[0],R3[1],R3[2],0, R3[3],R3[4],R3[5],0, R3[6],R3[7],R3[8],0, 0,0,0,1]; }
      M = m4mul(M, rot4(rotX(-rx))); M = m4mul(M, rot4(rotY(-ry))); M = m4mul(M, rot4(rotZ(-rz)));
      var TY = par < 0 ? (1.5 - py) : -py;
      M = m4mul(M, [1,0,0,-px, 0,1,0,TY, 0,0,1,-pz, 0,0,0,1]);
    }
    return M;
  }
  function bakeAtt3d(aid, disp, geoObj, texW, texH, withMeta) {
    var mm = parseBedrockModel(geoObj), M0 = [1,0,0,0, 0,1,0,-1.5, 0,0,1,0, 0,0,0,1];
    var wm = {};
    function W(p) {
      if (wm[p.name]) return wm[p.name];
      var M = mm.boneMatrix(p);
      if (p.parent !== null && p.parent !== undefined) M = m4mul(W(mm.bones[p.parent]), M);
      wm[p.name] = M; return M;
    }
    for (var b in mm.bones) W(mm.bones[b]);
    function classify(name) {
      var n = name;
      while (n !== null && n !== undefined && mm.bones[n]) {
        if (n === 'ocular_ring') return ['ring', null];
        if (OCULAR_RE.test(n)) return ['ocular', n];
        if (DIV_RE.test(n)) return ['division', n];
        if (n === 'scope_body') return ['body', null];
        if (n === 'scope_view' || /^scope_view_\d+$/.test(n)) return ['hidden', null];
        n = mm.bones[n].parent;
      }
      return [null, null];
    }
    function ancHidden(name) {
      var n = name;
      while (n !== null && n !== undefined && mm.bones[n]) {
        if (n === 'bb_main') return name === 'bb_main';
        if (ATT_HIDE_RE.test(n)) return true;
        n = mm.bones[n].parent;
      }
      return false;
    }
    var groups = { ring: [], body: [], ocular: {}, division: {} };
    for (var bn in mm.bones) {
      var cl = classify(bn), g = cl[0], root = cl[1];
      if (g === 'ring') groups.ring.push(bn);
      else if (g === 'body') groups.body.push(bn);
      else if (g === 'ocular') { if (!groups.ocular[root]) groups.ocular[root] = []; groups.ocular[root].push(bn); }
      else if (g === 'division') { if (!groups.division[root]) groups.division[root] = []; groups.division[root].push(bn); }
      else if (g === 'hidden' || ancHidden(bn)) continue;
      else groups.body.push(bn);
    }
    var body = attEmitBones(mm, wm, groups.body, M0), ring = attEmitBones(mm, wm, groups.ring, M0);
    var j = { n: (body.v.length + ring.v.length) / 12, verts: body.v.concat(ring.v), uvs: body.u.concat(ring.u), tw: texW, th: texH,
      adapter: disp.adapter || null, show_muzzle: !!disp.show_muzzle };
    var meta = {};
    var sightMode = !!(disp.scope || disp.sight || Object.keys(groups.ocular).length || Object.keys(groups.division).length || ('scope_view' in mm.bones) || ('scope_body' in mm.bones));
    if (sightMode && (Object.keys(groups.ocular).length || Object.keys(groups.division).length || groups.ring.length || groups.body.length)) {
      function nodeKey(k) { var m = /\_(\d+)$/.exec(k); return [m ? parseInt(m[1],10) : 0, k]; }
      function cmpKey(a, b) { return a[0] !== b[0] ? a[0] - b[0] : (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0); }
      var ocRoots = Object.keys(groups.ocular).sort(function (a,b){ var ka=nodeKey(a),kb=nodeKey(b); return cmpKey(ka,kb); });
      var oc = [];
      for (var oi = 0; oi < ocRoots.length; oi++) {
        var root = ocRoots[oi], e = attEmitBones(mm, wm, groups.ocular[root], M0); if (e.n <= 0) continue;
        var M = m4mul(M0, wm[root]);
        oc.push({ v: e.v, u: e.u, scope: root.indexOf('ocular_scope') >= 0, name: root, pivot: [r5(M[3]), r5(M[7]), r5(M[11])] });
      }
      var divRoots = Object.keys(groups.division).sort(function (a,b){ var ka=nodeKey(a),kb=nodeKey(b); return cmpKey(ka,kb); });
      var div = [];
      for (var di = 0; di < divRoots.length; di++) {
        var dr = divRoots[di], ed = attEmitBones(mm, wm, groups.division[dr], M0); if (ed.n > 0) div.push({ v: ed.v, u: ed.u, name: dr });
      }
      var sight = { oc: oc, div: div, ring: ring.n > 0 ? { v: ring.v, u: ring.u, n: ring.n } : null, body: { v: body.v, u: body.u, n: body.n } };
      j.sight = sight;
      var views = disp.views || [1];
      if (Array.isArray(views)) meta.views = views.slice(0, 4).map(function (x) { return safeInt(x, 1, 1, 99); });
      function viewInv(vname) {
        var chain = [], n = vname;
        while (n !== null && n !== undefined && mm.bones[n]) { chain.push(mm.bones[n]); n = mm.bones[n].parent; }
        chain.reverse();
        var nodes = chain.map(function (bb) {
          return [bb.parent === null || bb.parent === undefined ? -1 : 0, bb.pos[0] / 16, bb.pos[1] / 16, bb.pos[2] / 16, bb.rot[0], bb.rot[1], bb.rot[2]];
        });
        var inv = invNodes(nodes);
        var invFlat = [];
        for (var rr = 0; rr < 3; rr++) for (var cc = 0; cc < 4; cc++) invFlat.push(r5(inv[rr * 4 + cc]));
        return [invFlat, [r5(-inv[3]), r5(-inv[7]), r5(-inv[11])]];
      }
      var viewNames = [];
      if ('scope_view' in mm.bones) viewNames.push('scope_view');
      for (var vi = 2; vi < 10; vi++) if (('scope_view_' + vi) in mm.bones) viewNames.push('scope_view_' + vi);
      var firstView = safeInt(Array.isArray(views) && views.length ? views[0] : 1, 1, 1, 99);
      var vname = firstView <= 1 ? 'scope_view' : ('scope_view_' + firstView);
      if (!(vname in mm.bones)) {
        if ('scope_view' in mm.bones) vname = 'scope_view';
        else if ('scope_view_2' in mm.bones) vname = 'scope_view_2';
        else vname = '';
      }
      if (vname) { var res = viewInv(vname); meta.view_inv = res[0]; meta.view_pt = res[1]; }
      if (viewNames.length > 1) {
        var invs = [], pts = [];
        for (var vn = 0; vn < viewNames.length; vn++) { var r2v = viewInv(viewNames[vn]); invs.push(r2v[0]); pts.push(r2v[1]); }
        meta.view_invs = invs; meta.view_pts = pts;
      }
      if (div.length) {
        var allv = div[0].v, mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];
        for (var q = 0; q < allv.length; q += 3) for (var qq = 0; qq < 3; qq++) { if (allv[q+qq] < mn[qq]) mn[qq] = allv[q+qq]; if (allv[q+qq] > mx[qq]) mx[qq] = allv[q+qq]; }
        meta.reticle_pt = [r5((mn[0]+mx[0])/2), r5((mn[1]+mx[1])/2), r5((mn[2]+mx[2])/2)];
      } else if (meta.view_pt) meta.reticle_pt = meta.view_pt.slice();
      // 注意：运行时优先使用 data.js 的 __TACZ_ATT3D_META；这里保留与 Python 相同的计算，便于调试
    }
    function _attList(v, count) { try { if (Array.isArray(v)) return v.slice(0, count || 4); } catch (e0) {} return null; }
    if ('zoom' in disp) {
      if (Array.isArray(disp.zoom)) meta.zoom = disp.zoom.slice(0, 4).map(function (x) { return safeNum(x, 1.5, 1, 100); });
      else meta.zoom = [safeNum(disp.zoom, 1.5, 1, 100)];
    }
    if (Array.isArray(disp.views_fov)) meta.views_fov = disp.views_fov.slice(0, 4).map(function (x) { return safeNum(x, 45, 1, 170); });
    if ('fov' in disp) meta.fov = safeNum(disp.fov, 45, 1, 170);
    if ('scope' in disp) meta.scope = !!disp.scope;
    if ('sight' in disp) meta.sight = !!disp.sight;
    if ('scope_lens' in disp && disp.scope_lens && typeof disp.scope_lens === 'object' && !Array.isArray(disp.scope_lens)) meta.scope_lens = disp.scope_lens;
    // 原版 BeamRenderer：激光束发射点来自配件模型自身的 laser_beam(_n) 骨骼路径（不是枪身 laser_pos）；
    // 以该骨骼在「配件模型空间（含 -1.5 烘焙偏移）」的原点与 -Z 方向记录，运行时随槽位骨骼/配件姿态变换。
    var beams = [];
    for (var bnm in mm.bones) {
      if (!/^laser_beam(_\d+)?$/.test(bnm)) continue;
      var Mw = wm[bnm]; if (!Mw) continue;
      var bo = m4apply(M0, [Mw[3], Mw[7], Mw[11]]);
      var bd = [-Mw[2], -Mw[6], -Mw[10]], bdl = Math.hypot(bd[0], bd[1], bd[2]) || 1;
      beams.push([r4(bo[0]), r4(bo[1]), r4(bo[2]), r4(bd[0] / bdl), r4(bd[1] / bdl), r4(bd[2] / bdl)]);
    }
    if (beams.length) j.beam = beams;
    if (disp && disp.laser && typeof disp.laser === 'object') {
      var dl = disp.laser, lcol = '#FF0000', lcs = String(dl.default_color || '').trim().replace(/^#/, '').replace(/^0x/i, '');
      if (/^[0-9a-fA-F]{6}$/.test(lcs)) lcol = '#' + lcs.toUpperCase();
      meta.laser = { len: safeNum(dl.length, 2, 0.01, 500), width: safeNum(dl.width, 0.008, 0.0005, 1), color: lcol };
    }
    if (withMeta) return { j: j, meta: meta };
    return j;
  }

  function findOfficialRoot(files) {
    var keys = Object.keys(files), cands = {};
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var m = /^(.*?)data\/tacz\/index\/guns\/[^\/]+\.json$/.exec(k);
      if (m) cands[m[1]] = 1;
      var m2 = /^(.*?)assets\/tacz\/custom\/tacz_default_gun\//.exec(k);
      if (m2) cands[m2[1]] = 1;
    }
    var pref = Object.keys(cands);
    pref.sort(function (a, b) { return a.length - b.length; });
    for (var j = 0; j < pref.length; j++) {
      var r = pref[j], hasGuns = false, hasAssets = false;
      var preG = r + 'data/tacz/index/guns/';
      for (var q = 0; q < keys.length; q++) {
        if (keys[q].indexOf(preG) === 0) { hasGuns = true; break; }
      }
      if (hasGuns) {
        var preA = r + 'assets/tacz/';
        for (var q2 = 0; q2 < keys.length; q2++) if (keys[q2].indexOf(preA) === 0) { hasAssets = true; break; }
        if (hasAssets) return r;
      }
    }
    return null;
  }
  function cleanRef(ref) {
    var s = String(ref === null || ref === undefined ? '' : ref).replace(/^tacz:/, '');
    if (s.indexOf('tacz/') === 0) s = s.slice(5);
    return s;
  }

  // 原版 GunDisplay.checkAnimation：按 display.animation 的后备规则读取 .animation.json 或 .gltf；
  // default_animation / use_default_animation 只补齐主动画中缺失的动画名。
  function loadGunAnimJsonRef(animRef, loadByPath) {
    var ref = cleanRef(animRef).split('/').pop();
    if (!ref) return null;
    try {
      var j = loadByPath('assets/tacz/animations/' + ref + '.animation.json');
      if (j) return j;
    } catch (e1) {}
    try {
      var g = loadByPath('assets/tacz/animations/' + ref + '.gltf');
      if (g) return g;
    } catch (e2) {}
    return null;
  }
  function resolveGunDefaultAnim(disp, loadByPath, defs) {
    if (!disp || typeof disp !== 'object') return null;
    defs = defs && typeof defs === 'object' ? defs : {};
    var da = cleanRef(disp.default_animation === undefined || disp.default_animation === null ? '' : disp.default_animation).split('/').pop();
    if (da) {
      var j = loadGunAnimJsonRef(da, loadByPath);
      if (j) return j;
      if (defs[da]) return defs[da];
      return null;
    }
    var t = String(disp.use_default_animation === undefined || disp.use_default_animation === null ? '' : disp.use_default_animation).toLowerCase();
    if (t === 'rifle' || t === 'pistol') {
      var key = t + '_default';
      var j2 = loadGunAnimJsonRef(key, loadByPath);
      if (j2) return j2;
      if (defs[key]) return defs[key];
    }
    return null;
  }
  var CRC_TABLE = null;
  function crc32Bytes(u8, start, end) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Int32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c;
      }
    }
    var crc = -1;
    for (var i = start; i < end; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ u8[i]) & 0xff];
    return (crc ^ -1) >>> 0;
  }
  function pngChunkBytes(type, data) {
    var out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    var crc = 0xffffffff;
    if (!CRC_TABLE) crc32Bytes(new Uint8Array(0), 0, 0);
    var c = -1;
    for (var j = 4; j < 8 + data.length; j++) c = (c >>> 8) ^ CRC_TABLE[(c ^ out[j]) & 0xff];
    dv.setUint32(8 + data.length, (c ^ -1) >>> 0, false);
    return out;
  }
  function concatU8(list) {
    var n = 0, i; for (i = 0; i < list.length; i++) n += list[i].length;
    var out = new Uint8Array(n), o = 0; for (i = 0; i < list.length; i++) { out.set(list[i], o); o += list[i].length; }
    return out;
  }
  function pngDecodeRGBA(u8) {
    try {
      if (!u8 || u8.length < 33 || u8[0] !== 0x89 || u8[1] !== 0x50) return null;
      var dv = new DataView(u8.buffer, u8.byteOffset || 0, u8.byteLength);
      var pos = 8, w = 0, h = 0, bit = 0, ct = 0, inter = 0, idat = [];
      while (pos + 12 <= u8.length) {
        var len = dv.getUint32(pos, false), typ = String.fromCharCode(u8[pos+4], u8[pos+5], u8[pos+6], u8[pos+7]);
        if (pos + 12 + len > u8.length) break;
        if (typ === 'IHDR') {
          w = dv.getUint32(pos + 8, false); h = dv.getUint32(pos + 12, false); bit = u8[pos + 16]; ct = u8[pos + 17]; inter = u8[pos + 20];
        } else if (typ === 'IDAT') {
          idat.push(u8.subarray(pos + 8, pos + 8 + len));
        } else if (typ === 'IEND') break;
        pos += 12 + len;
      }
      if (!w || !h || bit !== 8 || inter !== 0 || (ct !== 6 && ct !== 2 && ct !== 0)) return null;
      if (w > 4096 || h > 4096) return null;
      var ch = ct === 6 ? 4 : (ct === 2 ? 3 : 1);
      var raw = fflate.unzlibSync(concatU8(idat));
      var stride = w * ch;
      if (raw.length < (stride + 1) * h) return null;
      var pix = new Uint8Array(stride * h);
      var prev = new Uint8Array(stride), p = 0;
      for (var y = 0; y < h; y++) {
        var ft = raw[p++], row = pix.subarray(y * stride, (y + 1) * stride);
        for (var x = 0; x < stride; x++) {
          var v = raw[p++];
          if (ft === 1) { v = (v + (x >= ch ? row[x - ch] : 0)) & 255; }
          else if (ft === 2) { v = (v + prev[x]) & 255; }
          else if (ft === 3) { v = (v + (((x >= ch ? row[x - ch] : 0) + prev[x]) >> 1)) & 255; }
          else if (ft === 4) {
            var a = x >= ch ? row[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
            var pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
            var pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
            v = (v + pr) & 255;
          }
          row[x] = v;
        }
        prev = row;
      }
      if (ch === 4) return { w: w, h: h, data: pix };
      var rgba = new Uint8Array(w * h * 4);
      if (ch === 3) {
        for (var i = 0, j = 0; i < pix.length; i += 3, j += 4) { rgba[j] = pix[i]; rgba[j+1] = pix[i+1]; rgba[j+2] = pix[i+2]; rgba[j+3] = 255; }
      } else {
        for (var i2 = 0, j2 = 0; i2 < pix.length; i2++, j2 += 4) { var g = pix[i2]; rgba[j2] = g; rgba[j2+1] = g; rgba[j2+2] = g; rgba[j2+3] = 255; }
      }
      return { w: w, h: h, data: rgba };
    } catch (e) { return null; }
  }
  function pngResizeToB64(dec, size, crop) {
    try {
      var sw = dec.w, sh = dec.h, sx = 0, sy = 0, data = dec.data;
      if (crop) {
        sx = Math.max(0, Math.floor(crop[0])); sy = Math.max(0, Math.floor(crop[1]));
        var cw = Math.min(sw - sx, Math.max(1, Math.floor(crop[2]))), chh = Math.min(sh - sy, Math.max(1, Math.floor(crop[3])));
        if (cw <= 0 || chh <= 0) return null;
        sw = cw; sh = chh;
      }
      var out = new Uint8Array(size * size * 4);
      for (var dy = 0; dy < size; dy++) for (var dx = 0; dx < size; dx++) {
        var x0 = dx * sw / size, x1 = (dx + 1) * sw / size, y0 = dy * sh / size, y1 = (dy + 1) * sh / size;
        var xa = Math.floor(x0), xb = Math.max(xa + 1, Math.ceil(x1));
        var ya = Math.floor(y0), yb = Math.max(ya + 1, Math.ceil(y1));
        if (xb > sw) xb = sw; if (yb > sh) yb = sh;
        var sr = 0, sg = 0, sb = 0, sa = 0, wsum = 0;
        for (var py = ya; py < yb; py++) {
          var wy = Math.min(py + 1, y1) - Math.max(py, y0); if (wy <= 0) continue;
          for (var px = xa; px < xb; px++) {
            var wx = Math.min(px + 1, x1) - Math.max(px, x0); if (wx <= 0) continue;
            var wt = wx * wy, si = ((sy + py) * dec.w + (sx + px)) * 4, alpha = data[si+3];
            sr += data[si] * alpha * wt; sg += data[si+1] * alpha * wt; sb += data[si+2] * alpha * wt; sa += alpha * wt; wsum += wt;
          }
        }
        var oi = (dy * size + dx) * 4;
        if (wsum > 0 && sa > 0) {
          out[oi] = Math.round(sr / sa); out[oi+1] = Math.round(sg / sa); out[oi+2] = Math.round(sb / sa); out[oi+3] = Math.round(sa / wsum);
        }
      }
      return encodePngRGBA(out, size, size);
    } catch (e) { return null; }
  }
  function opaqueResizeB64(dec, size) {
    try {
      if (!dec) return null;
      var out = new Uint8Array(size * size * 4), sw = dec.w, sh = dec.h, data = dec.data;
      for (var dy = 0; dy < size; dy++) for (var dx = 0; dx < size; dx++) {
        var x0 = dx * sw / size, x1 = (dx + 1) * sw / size, y0 = dy * sh / size, y1 = (dy + 1) * sh / size;
        var xa = Math.floor(x0), xb = Math.max(xa + 1, Math.ceil(x1)), ya = Math.floor(y0), yb = Math.max(ya + 1, Math.ceil(y1));
        if (xb > sw) xb = sw; if (yb > sh) yb = sh;
        var sr = 0, sg = 0, sb = 0, wsum = 0;
        for (var py = ya; py < yb; py++) {
          var wy = Math.min(py + 1, y1) - Math.max(py, y0); if (wy <= 0) continue;
          for (var px = xa; px < xb; px++) {
            var wx = Math.min(px + 1, x1) - Math.max(px, x0); if (wx <= 0) continue;
            var wt = wx * wy, si = (py * sw + px) * 4;
            sr += data[si] * wt; sg += data[si+1] * wt; sb += data[si+2] * wt; wsum += wt;
          }
        }
        var oi = (dy * size + dx) * 4;
        if (wsum > 0) { out[oi] = Math.round(sr / wsum); out[oi+1] = Math.round(sg / wsum); out[oi+2] = Math.round(sb / wsum); out[oi+3] = 255; }
      }
      return encodePngRGBA(out, size, size);
    } catch (e) { return null; }
  }
  function encodePngRGBA(rgba, w, h) {
    var raw = new Uint8Array((w * 4 + 1) * h);
    for (var y = 0; y < h; y++) {
      raw[y * (w * 4 + 1)] = 0;
      raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
    }
    var z = fflate.zlibSync(raw, { level: 4 });
    var ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w, false); dv.setUint32(4, h, false); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    var png = concatU8([new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), pngChunkBytes('IHDR', ihdr), pngChunkBytes('IDAT', z), pngChunkBytes('IEND', new Uint8Array(0))]);
    return u8ToB64(png);
  }
  var _placeholderB64 = null;
  function placeholderB64() {
    if (_placeholderB64 === null) {
      try {
        var a = new Uint8Array(16 * 16 * 4);
        for (var i = 0; i < a.length; i += 4) { a[i] = 120; a[i+1] = 120; a[i+2] = 120; a[i+3] = 180; }
        _placeholderB64 = encodePngRGBA(a, 16, 16);
      } catch (e) { _placeholderB64 = ''; }
    }
    return _placeholderB64;
  }
  async function textureIconB64(u8, size, crop) {
    if (!u8) return null;
    try {
      var dec = pngDecodeRGBA(u8);
      if (dec) return pngResizeToB64(dec, size || 16, crop);
    } catch (e) {}
    // 非 8 位 RGBA/RGB PNG 再退回浏览器 Canvas
    try {
      var sz = readPngSize(u8);
      if (!crop && sz[0] === (size || 16) && sz[1] === (size || 16)) return u8ToB64(u8);
      if (typeof createImageBitmap === 'function') {
        var blob = new Blob([u8], { type: 'image/png' });
        var bmp = await createImageBitmap(blob);
        var cv = document.createElement('canvas'); cv.width = size || 16; cv.height = size || 16;
        var ctx = cv.getContext('2d'); ctx.clearRect(0, 0, cv.width, cv.height);
        if (crop) ctx.drawImage(bmp, crop[0], crop[1], crop[2], crop[3], 0, 0, cv.width, cv.height); else ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
        try { bmp.close(); } catch (eB) {}
        var outBlob = await new Promise(function (resolve) { cv.toBlob(resolve, 'image/png'); });
        if (!outBlob) return null;
        return u8ToB64(new Uint8Array(await outBlob.arrayBuffer()));
      }
    } catch (e2) {}
    return null;
  }
  function dataB64ToU8(b64) {
    if (!b64) return new Uint8Array(0);
    var s = atob(b64), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }

  // 用 Web Worker + 页面内已有的 fflate 解压，避免游戏渲染占满主线程导致解压很慢
  function findFflateScriptText() {
    try {
      var ss = document.querySelectorAll('script');
      for (var i = 0; i < ss.length; i++) {
        var tx = ss[i].textContent || '';
        if (tx.length > 15000 && tx.length < 60000 && tx.indexOf('UnzipInflate') >= 0 && tx.indexOf('function') >= 0) return tx;
      }
    } catch (e) {}
    return '';
  }
  function taczUnzipWorkerOnMessage(ev) {
    try {
      var u8 = new Uint8Array(ev.data), out = {}, F = self.fflate || fflate;
      var unz = new F.Unzip();
      unz.register(F.UnzipInflate);
      unz.onfile = function (file) {
        var chunks = [], sz = 0;
        file.ondata = function (err, chunk, final) {
          if (err) { self.postMessage({ err: String((err && err.message) || err) }); return; }
          if (chunk && chunk.length) { chunks.push(chunk); sz += chunk.length; }
          if (final) {
            var a = new Uint8Array(sz), o = 0;
            for (var i = 0; i < chunks.length; i++) { a.set(chunks[i], o); o += chunks[i].length; }
            var nm = file.name.split('\\').join('/').replace(/^\.\//, '');
            if (nm && nm.charAt(nm.length - 1) !== '/' && (/\.(json|jsonc|png|ogg|txt|mf|gltf|glb|bin|lang|properties)$/i.test(nm) || nm.indexOf('META-INF/MANIFEST.MF') >= 0)) out[nm] = a;
          }
        };
        file.start();
      };
      var CH = 524288, off = 0, lastP = 0;
      (function step() {
        var end = Math.min(u8.length, off + CH);
        unz.push(u8.subarray(off, end), end >= u8.length);
        off = end;
        var p = off / Math.max(1, u8.length);
        if (p - lastP >= 0.03 || off >= u8.length) { lastP = p; self.postMessage({ p: p }); }
        if (off < u8.length) setTimeout(step, 0);
        else {
          var list = [], tr = [];
          for (var k in out) { list.push([k, out[k]]); tr.push(out[k].buffer); }
          self.postMessage({ done: list }, tr);
        }
      })();
    } catch (e) { self.postMessage({ err: String((e && e.message) || e) }); }
  }
  function unzipInWorker(u8, onProgress) {
    return new Promise(function (resolve, reject) {
      var src = findFflateScriptText();
      if (!src || typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) { reject(new Error('worker-unavailable')); return; }
      var workerCode = 'self.window=self;\n' + src + '\nself.onmessage=' + taczUnzipWorkerOnMessage.toString() + ';';
      var w = null;
      try { w = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }))); }
      catch (eW) { reject(new Error('worker-failed')); return; }
      var settled = false;
      var timer = setTimeout(function () { if (!settled) { settled = true; try { w.terminate(); } catch (eT) {} reject(new Error('worker-timeout')); } }, 90000);
      w.onerror = function (ev) {
        if (!settled) { settled = true; clearTimeout(timer); try { w.terminate(); } catch (eT) {} reject(new Error('worker-error')); }
      };
      w.onmessage = function (ev) {
        var d = ev.data || {};
        if (d.err) { if (!settled) { settled = true; clearTimeout(timer); try { w.terminate(); } catch (eT) {} reject(new Error(d.err)); } return; }
        if (typeof d.p === 'number') { if (onProgress) onProgress(Math.max(0.01, Math.min(0.99, d.p))); return; }
        if (d.done) {
          if (settled) return; settled = true; clearTimeout(timer); try { w.terminate(); } catch (eT) {}
          var files = {};
          for (var i = 0; i < d.done.length; i++) files[d.done[i][0]] = d.done[i][1];
          resolve(files);
        }
      };
      try { w.postMessage(u8.buffer.slice(0)); }
      catch (eP) { settled = true; clearTimeout(timer); try { w.terminate(); } catch (eT) {} reject(new Error('worker-post')); }
    });
  }

  // ---------- 方块/工作台/弹药盒/适配器图标与网格烘焙（与 Python tacz_kit/convert_tacz.py 保持一致） ----------
  function _m4FromR(R) { return [R[0],R[1],R[2],0, R[3],R[4],R[5],0, R[6],R[7],R[8],0, 0,0,0,1]; }
  function _m4T(x, y, z) { return [1,0,0,x, 0,1,0,y, 0,0,1,z, 0,0,0,1]; }
  function _rasterQuadsIconB64(quads, texDraw, size, pad, lightFlag, threshold) {
    size = size || 64; pad = pad == null ? 4 : pad;
    if (!quads || !quads.length) return placeholderB64();
    var nq = quads.length, i, j, q;
    var mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
    for (i = 0; i < nq; i++) {
      q = quads[i];
      for (j = 0; j < 4; j++) {
        var pp = q.p[j];
        if (pp[0] < mnx) mnx = pp[0]; if (pp[0] > mxx) mxx = pp[0];
        if (pp[1] < mny) mny = pp[1]; if (pp[1] > mxy) mxy = pp[1];
        if (pp[2] < mnz) mnz = pp[2]; if (pp[2] > mxz) mxz = pp[2];
      }
    }
    var ctrx = (mnx + mxx) / 2, ctry = (mny + mxy) / 2, ctrz = (mnz + mxz) / 2;
    var ext = Math.max(Math.max(mxx - mnx, mxy - mny), Math.max(mxz - mnz, 1e-6)); if (ext < 1e-6) ext = 1e-6;
    var yaw = -35 * Math.PI / 180, pitch = 25 * Math.PI / 180;
    var cyw = Math.cos(yaw), syw = Math.sin(yaw), cpt = Math.cos(pitch), spt = Math.sin(pitch);
    var V = [], P = [];
    for (i = 0; i < nq; i++) {
      q = quads[i]; var vv = [], pp2 = [];
      for (j = 0; j < 4; j++) {
        var pt = q.p[j];
        var x = (pt[0] - ctrx) / ext, y = (pt[1] - ctry) / ext, z = (pt[2] - ctrz) / ext;
        vv.push([x, y, z]);
        var x1 = cyw * x + syw * z, y1 = y, z1 = -syw * x + cyw * z;
        var y2 = cpt * y1 - spt * z1, z2 = spt * y1 + cpt * z1;
        pp2.push([x1, y2, z2]);
      }
      V.push(vv); P.push(pp2);
    }
    var pminx = 1e9, pminy = 1e9, pmaxx = -1e9, pmaxy = -1e9;
    for (i = 0; i < nq; i++) for (j = 0; j < 4; j++) {
      var pj = P[i][j];
      if (pj[0] < pminx) pminx = pj[0]; if (pj[0] > pmaxx) pmaxx = pj[0];
      if (pj[1] < pminy) pminy = pj[1]; if (pj[1] > pmaxy) pmaxy = pj[1];
    }
    var pw = Math.max(pmaxx - pminx, 1e-6), ph = Math.max(pmaxy - pminy, 1e-6);
    var pcx = (pminx + pmaxx) / 2, pcy = (pminy + pmaxy) / 2;
    var usable = Math.max(1, size - 2 * pad), psc = usable / Math.max(pw, ph);
    var sx = [], sy = [], sz = [];
    for (i = 0; i < nq; i++) {
      var sxi = [], syi = [], szi = [];
      for (j = 0; j < 4; j++) {
        var pj2 = P[i][j];
        sxi.push((pj2[0] - pcx) * psc + size / 2);
        syi.push(-(pj2[1] - pcy) * psc + size / 2);
        szi.push(pj2[2]);
      }
      sx.push(sxi); sy.push(syi); sz.push(szi);
    }
    var canvas = new Float32Array(size * size * 4);
    var zbuf = new Float32Array(size * size);
    for (i = 0; i < zbuf.length; i++) zbuf[i] = -1e9;
    var lightDir = [0.35, 0.8, 0.5], ldn = Math.sqrt(0.35*0.35 + 0.8*0.8 + 0.5*0.5);
    ldn = ldn || 1; lightDir = [0.35/ldn, 0.8/ldn, 0.5/ldn];
    var tris = [[0,1,2],[0,2,3]];
    for (i = 0; i < nq; i++) {
      var qq = quads[i], vqi = V[i];
      var light = 1;
      if (lightFlag) {
        var e1x = vqi[1][0]-vqi[0][0], e1y = vqi[1][1]-vqi[0][1], e1z = vqi[1][2]-vqi[0][2];
        var e2x = vqi[2][0]-vqi[0][0], e2y = vqi[2][1]-vqi[0][1], e2z = vqi[2][2]-vqi[0][2];
        var nx = e1y*e2z - e1z*e2y, ny = e1z*e2x - e1x*e2z, nz = e1x*e2y - e1y*e2x;
        var nl = Math.sqrt(nx*nx + ny*ny + nz*nz);
        if (nl > 1e-9) { nx/=nl; ny/=nl; nz/=nl; light = 0.55 + 0.45 * Math.abs(nx*lightDir[0] + ny*lightDir[1] + nz*lightDir[2]); }
        else light = 0.85;
      }
      var tx0 = qq.tex, tw = tx0.w, th = tx0.h, td = tx0.data;
      for (var ti = 0; ti < 2; ti++) {
        var id0 = tris[ti][0], id1 = tris[ti][1], id2 = tris[ti][2];
        var x0 = sx[i][id0], x1 = sx[i][id1], x2 = sx[i][id2];
        var y0 = sy[i][id0], y1 = sy[i][id1], y2 = sy[i][id2];
        var z0 = sz[i][id0], z1 = sz[i][id1], z2 = sz[i][id2];
        var minx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
        var maxx = Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2)));
        var miny = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
        var maxy = Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2)));
        if (minx > maxx || miny > maxy) continue;
        var den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
        if (Math.abs(den) < 1e-9) continue;
        var uv0 = qq.uv[id0], uv1 = qq.uv[id1], uv2 = qq.uv[id2];
        for (var py = miny; py <= maxy; py++) {
          var Y = py + 0.5;
          for (var px = minx; px <= maxx; px++) {
            var X = px + 0.5;
            var w0 = ((y1 - y2) * (X - x2) + (x2 - x1) * (Y - y2)) / den;
            var w1 = ((y2 - y0) * (X - x2) + (x0 - x2) * (Y - y2)) / den;
            var w2 = 1 - w0 - w1;
            if (w0 < -0.01 || w1 < -0.01 || w2 < -0.01) continue;
            var Z = w0 * z0 + w1 * z1 + w2 * z2;
            var bi = py * size + px;
            if (Z <= zbuf[bi]) continue;
            var u = w0 * uv0[0] + w1 * uv1[0] + w2 * uv2[0];
            var v = w0 * uv0[1] + w1 * uv1[1] + w2 * uv2[1];
            var tx = Math.floor(u * tw); if (tx < 0) tx = 0; else if (tx >= tw) tx = tw - 1;
            var ty = Math.floor(v * th); if (ty < 0) ty = 0; else if (ty >= th) ty = th - 1;
            var si = (ty * tw + tx) * 4, ci = bi * 4;
            canvas[ci] = td[si] * light; canvas[ci+1] = td[si+1] * light; canvas[ci+2] = td[si+2] * light; canvas[ci+3] = td[si+3];
            zbuf[bi] = Z;
          }
        }
      }
    }
    var OUTS = 16, ratio = size / OUTS, r2 = Math.max(1, Math.round(ratio));
    var out = new Uint8Array(OUTS * OUTS * 4);
    for (var dy = 0; dy < OUTS; dy++) for (var dx = 0; dx < OUTS; dx++) {
      var sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0;
      for (var yy = dy * r2; yy < (dy + 1) * r2 && yy < size; yy++) for (var xx = dx * r2; xx < (dx + 1) * r2 && xx < size; xx++) {
        var cidx = (yy * size + xx) * 4;
        sr += canvas[cidx]; sg += canvas[cidx+1]; sb += canvas[cidx+2]; sa += canvas[cidx+3]; cnt++;
      }
      if (!cnt) cnt = 1;
      var oi = (dy * OUTS + dx) * 4;
      var aa = Math.round(sa / cnt);
      if (threshold != null) {
        if (aa >= threshold) { out[oi] = Math.round(sr / cnt); out[oi+1] = Math.round(sg / cnt); out[oi+2] = Math.round(sb / cnt); out[oi+3] = 255; }
      } else {
        var af = sa / cnt;
        out[oi] = Math.round(sr / cnt); out[oi+1] = Math.round(sg / cnt); out[oi+2] = Math.round(sb / cnt); out[oi+3] = Math.round(af);
      }
    }
    return encodePngRGBA(out, OUTS, OUTS);
  }
  function _blockGeoQuads(geoObj) {
    var mm = parseBedrockModel(geoObj), wm = {};
    function W(p) {
      if (wm[p.name]) return wm[p.name];
      var M = mm.boneMatrix(p);
      if (p.parent !== null && p.parent !== undefined) M = m4mul(W(mm.bones[p.parent]), M);
      wm[p.name] = M; return M;
    }
    for (var bn in mm.bones) W(mm.bones[bn]);
    var OUT = m4mul(m4mul(_m4T(0.5, 1.5, 0.5), _m4FromR(rotZ(Math.PI))), _m4FromR(rotY(Math.PI)));
    var raw = [];
    for (var name in mm.bones) {
      var p = mm.bones[name], M2 = m4mul(OUT, wm[name]);
      for (var ci = 0; ci < p.cubes.length; ci++) {
        var cube = p.cubes[ci];
        for (var pi = 0; pi < cube.polys.length; pi++) {
          var poly = cube.polys[pi], pts = [];
          for (var qi = 0; qi < 4; qi++) { var q = poly.pts[qi]; pts.push(m4apply(M2, [q[0] / 16, q[1] / 16, q[2] / 16])); }
          var e1x = pts[1][0]-pts[0][0], e1y = pts[1][1]-pts[0][1], e1z = pts[1][2]-pts[0][2];
          var e2x = pts[2][0]-pts[0][0], e2y = pts[2][1]-pts[0][1], e2z = pts[2][2]-pts[0][2];
          var cx = e1y*e2z - e1z*e2y, cy = e1z*e2x - e1x*e2z, cz = e1x*e2y - e1y*e2x;
          if (Math.sqrt(cx*cx + cy*cy + cz*cz) < 1e-8) continue;
          var uvs = [];
          for (var ui = 0; ui < 4; ui++) uvs.push([poly.uv[ui][0], poly.uv[ui][1]]);
          raw.push({ p: pts, uv: uvs });
        }
      }
    }
    return raw;
  }
  function _adapterMesh(geoObj, texW, texH) {
    var mm = parseBedrockModel(geoObj), wm = {};
    function W(p) {
      if (wm[p.name]) return wm[p.name];
      var M = mm.boneMatrix(p);
      if (p.parent !== null && p.parent !== undefined) M = m4mul(W(mm.bones[p.parent]), M);
      wm[p.name] = M; return M;
    }
    for (var bn in mm.bones) W(mm.bones[bn]);
    var M0 = _m4T(0, -1.5, 0), verts = [], uvs = [];
    for (var name in mm.bones) {
      var p = mm.bones[name], M = m4mul(M0, wm[name]);
      for (var ci = 0; ci < p.cubes.length; ci++) {
        var cube = p.cubes[ci];
        for (var pi = 0; pi < cube.polys.length; pi++) {
          var poly = cube.polys[pi];
          for (var qi = 0; qi < 4; qi++) {
            var q = poly.pts[qi], w = m4apply(M, [q[0] / 16, q[1] / 16, q[2] / 16]);
            verts.push(r4(w[0]), r4(w[1]), r4(w[2]));
          }
          for (var ui = 0; ui < 4; ui++) uvs.push(r4(poly.uv[ui][0]), r4(poly.uv[ui][1]));
        }
      }
    }
    if (!verts.length) return null;
    return { n: verts.length / 12, verts: verts, uvs: uvs, tw: texW, th: texH };
  }
  function _makeAmmoBoxIcon(key, fn, tex1, tex2, bhas, bget) {
    var mp = 'assets/tacz/models/item/ammo_box/' + fn;
    if (!bhas(mp)) return placeholderB64();
    var md; try { md = parseJsonc(bget(mp)); } catch (e) { return placeholderB64(); }
    var texs = {};
    function getTex(tref) {
      var r = String(tref || '').replace(/^#/, '');
      var raw = String((md.textures || {})[r] || (r === '1' ? tex1 : tex2)).replace(/^tacz:/, '');
      var path;
      if (raw.indexOf('item/ammo_box/') === 0 || raw === 'item/ammo_box') path = 'assets/tacz/textures/' + raw + '.png';
      else path = 'assets/tacz/textures/item/ammo_box/' + raw.split('/').pop().replace(/_n/g, '').replace(/_s/g, '') + '.png';
      if (!bhas(path)) path = 'assets/tacz/textures/item/ammo_box.png';
      if (!texs[path]) texs[path] = pngDecodeRGBA(bget(path));
      return texs[path];
    }
    function px(v) { return Math.max(0, Math.min(1, v / 16)); }
    var corner = {
      north: function (x0,y0,z0,x1,y1,z1) { return [[x1,y1,z0],[x0,y1,z0],[x0,y0,z0],[x1,y0,z0]]; },
      south: function (x0,y0,z0,x1,y1,z1) { return [[x0,y1,z1],[x1,y1,z1],[x1,y0,z1],[x0,y0,z1]]; },
      east: function (x0,y0,z0,x1,y1,z1) { return [[x1,y1,z1],[x1,y1,z0],[x1,y0,z0],[x1,y0,z1]]; },
      west: function (x0,y0,z0,x1,y1,z1) { return [[x0,y1,z0],[x0,y1,z1],[x0,y0,z1],[x0,y0,z0]]; },
      up: function (x0,y0,z0,x1,y1,z1) { return [[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]]; },
      down: function (x0,y0,z0,x1,y1,z1) { return [[x0,y0,z1],[x1,y0,z1],[x1,y0,z0],[x0,y0,z0]]; }
    };
    var quads = [], els = md.elements || [];
    for (var ei = 0; ei < els.length; ei++) {
      var el = els[ei], fr = el.from || [0,0,0], to = el.to || [0,0,0];
      var x0 = Number(fr[0]), y0 = Number(fr[1]), z0 = Number(fr[2]);
      var x1 = Number(to[0]), y1 = Number(to[1]), z1 = Number(to[2]);
      var faces = el.faces || {};
      for (var fnm in faces) {
        var fd = faces[fnm]; if (!fd || !corner[fnm]) continue;
        var uv = fd.uv || [0,0,16,16];
        var u0 = px(uv[0]), v0 = px(uv[1]), u1 = px(uv[2]), v1 = px(uv[3]);
        var tex = getTex(fd.texture); if (!tex) continue;
        quads.push({ p: corner[fnm](x0,y0,z0,x1,y1,z1), uv: [[u0,v0],[u1,v0],[u1,v1],[u0,v1]], tex: tex });
      }
    }
    if (!quads.length) return placeholderB64();
    return _rasterQuadsIconB64(quads, true, 64, 5, false, 48);
  }

  async function unzipOfficialWithProgress(u8) {
    try {
      return await unzipInWorker(u8, function (f) { setStep1(f); });
    } catch (eW) {
      try { return await unzipWithProgress(u8, function (f) { setStep1(f); }); }
      catch (eU) { throw new Error(L(OFFICIAL_MANUAL_HINT)); }
    }
  }

  // 浏览器本地把官方 TaCZ jar/zip 转换成缓存条目（不经过服务端）
  async function convertOfficialLocal(file, u8, setPhase, progressCb) {
    setPhase('unzip');
    var files = await unzipOfficialWithProgress(u8);
    if (!files || !Object.keys(files).length) throw new Error(L(OFFICIAL_MANUAL_HINT));
    setStep1(1);
    var root = findOfficialRoot(files);
    if (!root) throw new Error(L(OFFICIAL_MANUAL_HINT));
    // 官方 jar 的基础资源（GUI、方块贴图、弹药盒模型等）在 jar 根 assets/tacz/ 下，
    // 而枪械默认包在 assets/tacz/custom/tacz_default_gun/ 下，二者前缀不同。
    var baseRoot = '';
    try {
      var bestLen = 1e9;
      for (var bk in files) {
        var bm = /^(.*?)assets\/tacz\/(?!custom\/)/.exec(bk);
        if (bm && bm[1].length < bestLen) { bestLen = bm[1].length; baseRoot = bm[1]; }
      }
    } catch (eBR) { baseRoot = ''; }
    var entries = [], icons = {}, models = [], gunErrors = [];
    function fp(rel) { return root + rel; }
    function has(rel) { return !!files[fp(rel)]; }
    function get(rel) { return files[fp(rel)]; }
    function bhas(rel) { return !!files[baseRoot + rel]; }
    function bget(rel) { return files[baseRoot + rel]; }
    function btex(rel) { return bhas('assets/tacz/textures/' + rel) ? bget('assets/tacz/textures/' + rel) : null; }
    async function iconFrom(rel, fallbackB64) {
      var b = has(rel) ? await textureIconB64(get(rel), 16) : null;
      return b || fallbackB64 || placeholderB64();
    }
    // 1) 枪械
    setPhase('guns');
    var gdir = fp('data/tacz/index/guns/'), gids = [];
    for (var k in files) {
      if (k.indexOf(gdir) === 0) {
        var rest = k.slice(gdir.length);
        if (rest && rest.indexOf('/') < 0 && /\.json$/i.test(rest)) gids.push(rest.replace(/\.json$/i, ''));
      }
    }
    gids.sort();
    var totalSteps = gids.length;
    for (var gi = 0; gi < gids.length; gi++) {
      var gid = gids[gi];
      try {
        var idx = parseJsonc(get('data/tacz/index/guns/' + gid + '.json'));
        var dispRef = cleanRef(idx.display || (gid + '_display'));
        var dispPath = 'assets/tacz/display/guns/' + dispRef + '.json';
        if (!has(dispPath)) { gunErrors.push(gid + ': 缺少 display'); continue; }
        var disp = parseJsonc(get(dispPath));
        var modelRef = cleanRef(disp.model || ('gun/' + gid + '_geo'));
        var geoPath = 'assets/tacz/geo_models/' + modelRef + '.json';
        var model = safeId(modelRef.split('/').pop().replace(/_geo$/, ''));
        if (!model) { gunErrors.push(gid + ': 模型名为空'); continue; }
        if (!has(geoPath)) { gunErrors.push(gid + ': 找不到模型 ' + geoPath); continue; }
        var texRef = cleanRef(disp.texture || '');
        var texPath = 'assets/tacz/textures/' + texRef + '.png';
        if (!texRef || !has(texPath)) { gunErrors.push(gid + ': 找不到贴图 ' + (texRef || '(空)')); continue; }
        var loadAnimByPath = function (p) { if (!has(p)) return null; try { return parseJsonc(get(p)); } catch (eL) { return null; } };
        var animJson = loadGunAnimJsonRef(disp.animation || gid, loadAnimByPath);
        var defaultAnimJson = resolveGunDefaultAnim(disp, loadAnimByPath, null);
        var texU8 = get(texPath), sz = readPngSize(texU8);
        var baked = bakeGunAsset(model, parseJsonc(get(geoPath)), animJson, disp, sz[0] || 16, sz[1] || 16, defaultAnimJson);
        entries.push(['assets/guns/' + model + '.json', new Blob([JSON.stringify(baked)], { type: 'application/json' })]);
        entries.push(['assets/guns/tex/' + model + '.png', new Blob([texU8], { type: 'image/png' })]);
        if (models.indexOf(model) < 0) models.push(model);
        var slotRef = cleanRef(disp.slot || '');
        var iconB64 = null;
        if (slotRef && has('assets/tacz/textures/' + slotRef + '.png')) iconB64 = await textureIconB64(get('assets/tacz/textures/' + slotRef + '.png'), 16);
        if (!iconB64) iconB64 = await textureIconB64(texU8, 16);
        icons['g_' + model] = iconB64 || placeholderB64();
        var hudRef = cleanRef(disp.hud || '');
        if (hudRef && has('assets/tacz/textures/' + hudRef + '.png')) {
          entries.push(['assets/guns/hud/' + model + '.png', new Blob([get('assets/tacz/textures/' + hudRef + '.png')], { type: 'image/png' })]);
        }
        var hudEmptyRef = cleanRef(disp.hud_empty || '');
        if (hudEmptyRef && has('assets/tacz/textures/' + hudEmptyRef + '.png')) {
          entries.push(['assets/guns/hud/' + model + '_empty.png', new Blob([get('assets/tacz/textures/' + hudEmptyRef + '.png')], { type: 'image/png' })]);
        }
      } catch (eG) { gunErrors.push(gid + ': ' + (eG && eG.message || eG)); }
      progressCb(gi + 1, gids.length, 'gun');
      if (gi % 10 === 0) await sleep(0);
    }
    // 旧四枪别名图标 & g18c 兜底
    var oldMap = { ak47: 'ak47', deagle: 'deagle', ai_awp: 'awm', g18c: 'glock18' };
    for (var om in oldMap) if (icons['g_' + om]) icons[oldMap[om]] = icons['g_' + om];
    if (models.indexOf('g18c') < 0 && models.indexOf('glock_17') >= 0) {
      // 从已生成条目里找 glock_17.json
      var gj = null, gt = null, gh = null;
      for (var ei = 0; ei < entries.length; ei++) {
        if (entries[ei][0] === 'assets/guns/glock_17.json') gj = entries[ei][1];
        if (entries[ei][0] === 'assets/guns/tex/glock_17.png') gt = entries[ei][1];
        if (entries[ei][0] === 'assets/guns/hud/glock_17.png') gh = entries[ei][1];
      }
      if (gj) {
        var gjText = await gj.text();
        var gjObj = JSON.parse(gjText); gjObj.tex = 'guns/tex/g18c.png';
        entries.push(['assets/guns/g18c.json', new Blob([JSON.stringify(gjObj)], { type: 'application/json' })]);
        if (gt) entries.push(['assets/guns/tex/g18c.png', gt]);
        if (gh) entries.push(['assets/guns/hud/g18c.png', gh]);
        models.push('g18c');
        icons['g_g18c'] = icons['g_glock_17'] || placeholderB64();
        if (!icons['glock18']) icons['glock18'] = icons['g_g18c'];
      }
    }
    if (!models.length) throw new Error(L('没有成功解析出任何枪械模型，请确认这是 TaCZ 1.20.1 官方模组 jar（推荐 1.2.0-hotfix2）。') + ' [' + gunErrors.slice(0,3).join(' | ') + ']');
    // 2) 配件
    setPhase('attachments');
    var adir = fp('data/tacz/index/attachments/'), aids = [];
    for (var k2 in files) {
      if (k2.indexOf(adir) === 0) {
        var rr = k2.slice(adir.length);
        if (rr && rr.indexOf('/') < 0 && /\.json$/i.test(rr)) aids.push(rr.replace(/\.json$/i, ''));
      }
    }
    aids.sort();
    var attDone = 0;
    for (var ai = 0; ai < aids.length; ai++) {
      var aid = aids[ai];
      try {
        var aidx = parseJsonc(get('data/tacz/index/attachments/' + aid + '.json'));
        var adispRef = cleanRef(aidx.display || (aid + '_display'));
        var adispPath = 'assets/tacz/display/attachments/' + adispRef + '.json';
        if (!has(adispPath)) continue;
        var adisp = parseJsonc(get(adispPath));
        var slotName = cleanRef(adisp.slot || '').split('/').pop();
        var slotU8 = null;
        var cands = [];
        if (slotName) cands.push('assets/tacz/textures/attachment/slot/' + slotName + '.png');
        cands.push('assets/tacz/textures/attachment/slot/' + aid + '.png');
        for (var ci = 0; ci < cands.length; ci++) if (has(cands[ci])) { slotU8 = get(cands[ci]); break; }
        if (slotU8) entries.push(['assets/att/' + aid + '.png', new Blob([slotU8], { type: 'image/png' })]);
        icons['it_' + aid] = slotU8 ? ((await textureIconB64(slotU8, 16)) || placeholderB64()) : placeholderB64();
        if (adisp.model) {
          var amref = cleanRef(adisp.model);
          var ageo = 'assets/tacz/geo_models/' + amref + '.json';
          var atref = cleanRef(adisp.texture || '');
          var atex = 'assets/tacz/textures/' + atref + '.png';
          if (has(ageo) && atref && has(atex)) {
            var atexU8 = get(atex), asz = readPngSize(atexU8);
            var aj = bakeAtt3d(aid, adisp, parseJsonc(get(ageo)), asz[0] || 16, asz[1] || 16);
            entries.push(['assets/att3d/' + aid + '.json', new Blob([JSON.stringify(aj)], { type: 'application/json' })]);
            entries.push(['assets/att3d/tex/' + aid + '.png', new Blob([atexU8], { type: 'image/png' })]);
          }
        }
      } catch (eAt) {}
      attDone++;
      if (ai % 10 === 0) await sleep(0);
    }
    // 2b) 槽位导轨适配器（slot_adapters）：原版 3D 模型 + 图标
    try {
      var sadir = fp('data/tacz/index/slot_adapters/'), saids = [];
      for (var sk0 in files) {
        if (sk0.indexOf(sadir) === 0) {
          var srest = sk0.slice(sadir.length);
          if (srest && srest.indexOf('/') < 0 && /\.json$/i.test(srest)) saids.push(srest.replace(/\.json$/i, ''));
        }
      }
      saids.sort();
      for (var sai = 0; sai < saids.length; sai++) {
        var said = saids[sai];
        try {
          var saIdx = parseJsonc(get('data/tacz/index/slot_adapters/' + said + '.json'));
          var saDispRef = cleanRef(saIdx.display || (said + '_adapter_display'));
          var saDispPath = 'assets/tacz/display/slot_adapters/' + saDispRef + '.json';
          if (!has(saDispPath)) continue;
          var saDisp = parseJsonc(get(saDispPath));
          var saMref = cleanRef(saDisp.model || '');
          var saTref = cleanRef(saDisp.texture || '');
          var saGeoPath = 'assets/tacz/geo_models/' + saMref + '.json';
          var saTexPath = 'assets/tacz/textures/' + saTref + '.png';
          if (!saMref || !saTref || !has(saGeoPath)) continue;
          var saTexU8 = has(saTexPath) ? get(saTexPath) : btex(saTref + '.png');
          if (!saTexU8) continue;
          var saSz = readPngSize(saTexU8);
          var saMesh = _adapterMesh(parseJsonc(get(saGeoPath)), saSz[0] || 16, saSz[1] || 16);
          if (!saMesh) continue;
          entries.push(['assets/att3d/adapter_' + said + '.json', new Blob([JSON.stringify(saMesh)], { type: 'application/json' })]);
          entries.push(['assets/att3d/tex/adapter_' + said + '.png', new Blob([saTexU8], { type: 'image/png' })]);
          var saDec = pngDecodeRGBA(saTexU8);
          if (saDec) {
            var saQuads = [];
            for (var sqi = 0; sqi < saMesh.n; sqi++) {
              var sqp = [], squv = [];
              for (var sqj = 0; sqj < 4; sqj++) {
                var sb = (sqi * 4 + sqj) * 3, su = (sqi * 4 + sqj) * 2;
                sqp.push([saMesh.verts[sb], saMesh.verts[sb+1], saMesh.verts[sb+2]]);
                squv.push([saMesh.uvs[su], saMesh.uvs[su+1]]);
              }
              saQuads.push({ p: sqp, uv: squv, tex: saDec });
            }
            icons['it_adapter_' + said] = _rasterQuadsIconB64(saQuads, true, 64, 3, true, 40);
          } else icons['it_adapter_' + said] = placeholderB64();
        } catch (eSA) {}
      }
    } catch (eSAL) {}
    progressCb(attDone, aids.length, 'att');
    // 3) 音效（原样复制所有 tacz_sounds）
    setPhase('sounds');
    var sndPrefix = fp('assets/tacz/tacz_sounds/'), sndList = [];
    for (var sk in files) {
      if (sk.indexOf(sndPrefix) === 0) {
        var sr = sk.slice(sndPrefix.length);
        if (sr && /\.ogg$/i.test(sr)) { entries.push(['assets/audio/' + sr, new Blob([files[sk]], { type: 'application/octet-stream' })]); sndList.push(sr); }
      }
    }
    function addAliasAudio(srcRel, dstRel) {
      if (!files[sndPrefix + srcRel]) return;
      entries.push(['assets/audio/' + dstRel, new Blob([files[sndPrefix + srcRel]], { type: 'application/octet-stream' })]);
    }
    for (var si = 0; si < sndList.length; si++) {
      var sr2 = sndList[si], parts = sr2.split('/');
      if (parts.length === 2 && parts[1].slice(-4).toLowerCase() === '.ogg') {
        if (parts[0] === 'ak47') addAliasAudio(sr2, 'ak/' + parts[1]);
        else if (parts[0] === 'deagle') addAliasAudio(sr2, 'de/' + parts[1]);
        else if (parts[0] === 'ai_awp') addAliasAudio(sr2, 'awm/' + parts[1]);
      }
    }
    var g18Pairs = {
      'g18c_shoot.ogg': ['glock17_shoot.ogg'], 'g18c_silence.ogg': ['glock17_silence.ogg'],
      'g18c_draw.ogg': ['glock17_draw.ogg'], 'usp_put_away.ogg': ['glock17_draw.ogg', 'glock17_reload_start.ogg'],
      'g18c_inspect.ogg': ['glock17_inspect_raise.ogg', 'glock17_inspect_turn.ogg'],
      'g18c_inspect_empty.ogg': ['glock17_inspect_empty_start.ogg', 'glock17_inspect_empty_rackcheck.ogg'],
      'g18c_reload_tactical.ogg': ['glock17_reload_tactical.ogg', 'glock17_reload_start.ogg'],
      'g18c_reload_empty.ogg': ['glock17_reload_empty.ogg', 'glock17_reload_empty_charge.ogg']
    };
    for (var g18n in g18Pairs) {
      for (var c18 = 0; c18 < g18Pairs[g18n].length; c18++) {
        if (files[sndPrefix + 'glock_17/' + g18Pairs[g18n][c18]]) { addAliasAudio('glock_17/' + g18Pairs[g18n][c18], 'g18/' + g18n); break; }
      }
    }
    // 4) 枪口火焰/烟雾、UI 图片
    function findFirst(suffixList, re) {
      for (var i2 = 0; i2 < suffixList.length; i2++) { var p = fp('assets/tacz/textures/') + suffixList[i2]; if (has('assets/tacz/textures/' + suffixList[i2])) return get('assets/tacz/textures/' + suffixList[i2]); }
      if (re) {
        var pre = fp('assets/tacz/textures/');
        for (var fk in files) if (fk.indexOf(pre) === 0 && re.test(fk)) return files[fk];
      }
      return null;
    }
    var flashU8 = findFirst(['flash.png'], /common_muzzle_flash\.png$/i) || findFirst([], /muzzle.*flash.*\.png$/i);
    if (flashU8) entries.push(['assets/guns/flash.png', new Blob([flashU8], { type: 'image/png' })]);
    var smokeU8 = findFirst(['smoke.png'], /smoke_strip\.png$/i) || findFirst([], /smoke.*\.png$/i);
    if (smokeU8) entries.push(['assets/guns/smoke.png', new Blob([smokeU8], { type: 'image/png' })]);
    var uiFiles = ['refit_slot.png','refit_slot_icons.png','refit_turn_page.png','refit_unload.png'];
    for (var ui = 0; ui < uiFiles.length; ui++) {
      var uiU8 = btex('gui/' + uiFiles[ui]) || (has('assets/tacz/textures/gui/' + uiFiles[ui]) ? get('assets/tacz/textures/gui/' + uiFiles[ui]) : null);
      if (uiU8) entries.push(['assets/ui/' + uiFiles[ui], new Blob([uiU8], { type: 'image/png' })]);
    }
    var hudUi = ['fire_mode_auto.png','fire_mode_burst.png','fire_mode_semi.png'];
    for (var hi = 0; hi < hudUi.length; hi++) {
      var hdU8 = btex('hud/' + hudUi[hi]) || (has('assets/tacz/textures/hud/' + hudUi[hi]) ? get('assets/tacz/textures/hud/' + hudUi[hi]) : null);
      if (hdU8) entries.push(['assets/ui/' + hudUi[hi], new Blob([hdU8], { type: 'image/png' })]);
    }
    // 5) 根目录图标贴图（模组加载器要求 def.textures 中每个名字都有图标）
    setPhase('icons');
    var needTex = [];
    try {
      for (var dt0 = 0; dt0 < TACZ_OFFICIAL_TEXTURE_NAMES.length; dt0++) needTex.push(TACZ_OFFICIAL_TEXTURE_NAMES[dt0]);
      var tmObj = (typeof TinyMC !== 'undefined' && TinyMC) || window.TinyMC || null;
      var defTex = (tmObj && tmObj.mods && tmObj.mods.tacz && tmObj.mods.tacz.def && tmObj.mods.tacz.def.textures) || [];
      for (var dt = 0; dt < defTex.length; dt++) needTex.push(defTex[dt]);
    } catch (eT) {}
    var extraNames = [];
    try { for (var gmKey in (window.__TACZ_GUN_META || {})) { var gm = window.__TACZ_GUN_META[gmKey]; if (gm && gm.texture) extraNames.push(gm.texture); if (gm && gm.icon) extraNames.push(gm.icon); } } catch (eGM) {}
    for (var en = 0; en < extraNames.length; en++) needTex.push(extraNames[en]);
    try { for (var attK in (window.__TACZ_ATT || {})) { var aobj = (window.__TACZ_ATT || {})[attK]; if (aobj && aobj.icon) needTex.push(String(aobj.icon).replace(/^att\//, 'it_')); } } catch (eATT) {}
    needTex.push('ak47','deagle','awm','glock18');
    var seenTex = {}, iconJobs = [];
    function jarTex(rel) { return has('assets/tacz/textures/' + rel) ? get('assets/tacz/textures/' + rel) : btex(rel); }
    // 5b) 原版工作台方块瓦片/图标、弹药盒图标、靶子瓦片/图标（严格按原版转换逻辑）
    try {
      var wbBids = ['gun_smith_table','attachment_workbench','ammo_workbench'];
      var wbWanted = {};
      for (var wt0 = 0; wt0 < needTex.length; wt0++) wbWanted[String(needTex[wt0] || '').replace(/\.png$/i, '')] = 1;
      for (var wbi = 0; wbi < wbBids.length; wbi++) {
        var bid = wbBids[wbi];
        try {
          var wbDispPath = 'assets/tacz/display/blocks/' + bid + '.json';
          var wbDisp = has(wbDispPath) ? parseJsonc(get(wbDispPath)) : {};
          var wbMref = cleanRef(wbDisp.model || ('block/' + bid));
          var wbTref = cleanRef(wbDisp.texture || ('block/uv/' + bid));
          var wbGeoPath = 'assets/tacz/geo_models/' + wbMref + '.json';
          var wbAtlas = has('assets/tacz/textures/' + wbTref + '.png') ? get('assets/tacz/textures/' + wbTref + '.png') : btex(wbTref + '.png');
          if (!wbAtlas) wbAtlas = jarTex('block/uv/' + bid + '.png');
          if (!wbAtlas) continue;
          var wbDec = pngDecodeRGBA(wbAtlas);
          icons['block_' + bid] = (wbDec && opaqueResizeB64(wbDec, 16)) || placeholderB64();
          if (wbDec) {
            var wbCols = Math.max(1, Math.floor(wbDec.w / 16)), wbRows = Math.max(1, Math.floor(wbDec.h / 16));
            for (var wbc = 0; wbc < wbCols; wbc++) for (var wbr = 0; wbr < wbRows; wbr++) {
              var wtn = 'wbtex_' + bid + '_' + wbc + '_' + wbr;
              if (!wbWanted[wtn]) continue;
              icons[wtn] = pngResizeToB64(wbDec, 16, [wbc * 16, wbr * 16, 16, 16]) || placeholderB64();
            }
          }
          if (has(wbGeoPath) && wbDec) {
            try {
              var wbQuads = _blockGeoQuads(parseJsonc(get(wbGeoPath)));
              for (var wq = 0; wq < wbQuads.length; wq++) wbQuads[wq].tex = wbDec;
              icons['it_block_' + bid] = _rasterQuadsIconB64(wbQuads, true, 64, 3, true, 40);
            } catch (eWBG) { icons['it_block_' + bid] = placeholderB64(); }
          }
        } catch (eWB) {}
      }
      // 靶子方块：base assets/tacz/textures/block/target.png 按 4x4 切 16px 瓦片
      var tgU8 = btex('block/target.png');
      if (tgU8) {
        var tgDec = pngDecodeRGBA(tgU8);
        if (tgDec) {
          var tgCols = Math.floor(tgDec.w / 16), tgRows = Math.floor(tgDec.h / 16);
          for (var tgc = 0; tgc < tgCols; tgc++) for (var tgr = 0; tgr < tgRows; tgr++) {
            var tgn = 'wbtex_tacz_target_' + tgc + '_' + tgr;
            if (!wbWanted[tgn]) continue;
            icons[tgn] = pngResizeToB64(tgDec, 16, [tgc * 16, tgr * 16, 16, 16]) || placeholderB64();
          }
          icons['tacz_target_icon'] = pngResizeToB64(tgDec, 16) || placeholderB64();
        }
      }
      // 弹药盒物品图标（Blockbench 模型正交渲染）
      var boxDefs = [
        ['iron', 'iron_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/upgrade_ring_iron'],
        ['gold', 'gold_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/upgrade_ring_gold'],
        ['diamond', 'diamond_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/upgrade_ring_diamond'],
        ['creative', 'creative_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/creative_unitary_ring'],
        ['all_type_creative', 'all_type_creative_ammo_box.json', 'item/ammo_box', 'item/ammo_box/creative_universal_ring']
      ];
      for (var bdi = 0; bdi < boxDefs.length; bdi++) {
        var bd = boxDefs[bdi], boxKey = 'it_ammo_box_' + bd[0];
        if (wbWanted[boxKey] !== 1 && icons[boxKey]) continue;
        try { icons[boxKey] = _makeAmmoBoxIcon(bd[0], bd[1], bd[2], bd[3], bhas, bget); }
        catch (eAB) { icons[boxKey] = placeholderB64(); }
      }
    } catch (eSpec) {}
    function mkPlaceholderBlob() {
      var b64 = placeholderB64(); return b64 ? new Blob([dataB64ToU8(b64)], { type: 'image/png' }) : new Blob([new Uint8Array(0)], { type: 'image/png' });
    }
    for (var ni = 0; ni < needTex.length; ni++) {
      var tn = String(needTex[ni] || '').replace(/\.png$/i, '');
      if (!tn || seenTex[tn] || icons[tn]) continue;
      seenTex[tn] = 1;
      (function (tn2) {
        iconJobs.push((async function () {
          try {
            var b64 = null, src = null, crop = null;
            if (/^g_/.test(tn2)) { b64 = icons[tn2] || null; }
            if (!b64 && /^ammo_/.test(tn2)) {
              src = jarTex('ammo/slot/' + tn2.slice(5) + '.png');
              if (src) b64 = await textureIconB64(src, 16);
            }
            if (!b64 && /^block_ammo_storage_/.test(tn2)) {
              var part = tn2.slice('block_ammo_storage_'.length), face = '', baseName2 = 'ammo_storage';
              var mface = /^(.*)_(north|east|south|west|up|down)$/.exec(part);
              if (mface) { baseName2 = 'ammo_storage' + (mface[1] ? '_' + mface[1] : ''); face = mface[2]; }
              else if (/^(north|east|south|west|up|down)$/.test(part)) { face = part; }
              var atlas = jarTex('block/' + baseName2 + '.png');
              var cropMap = { north: [0,0,16,16], east: [0,16,16,16], south: [16,0,16,16], west: [16,16,16,16], up: [0,32,16,16], down: [32,0,16,16] };
              if (atlas && cropMap[face]) b64 = await textureIconB64(atlas, 16, cropMap[face]);
              else if (atlas) b64 = await textureIconB64(atlas, 16);
            }
            if (!b64 && /^block_/.test(tn2)) {
              var bname = tn2.slice(6);
              src = jarTex('block/uv/' + bname + '.png') || jarTex('block/' + bname + '.png');
              if (src) b64 = await textureIconB64(src, 16);
            }
            if (!b64 && /^wbtex_/.test(tn2)) {
              var restW = tn2.slice(6), baseW = restW.replace(/_\d+_\d+$/, '');
              src = jarTex('block/uv/' + baseW + '.png') || jarTex('block/target.png');
              if (src) b64 = await textureIconB64(src, 16);
            }
            if (!b64 && /^tacz_target/.test(tn2)) { src = jarTex('block/target.png'); if (src) b64 = await textureIconB64(src, 16); }
            if (!b64 && /^it_/.test(tn2)) {
              var iname = tn2.slice(3);
              if (/^block_/.test(iname)) {
                var bbas = iname.slice(6);
                var bmap = { ammo_storage: 'ammo_storage.png', ammo_storage_gold: 'ammo_storage_gold.png', ammo_storage_diamond: 'ammo_storage_diamond.png', gun_smith_table: 'uv/gun_smith_table.png', attachment_workbench: 'uv/attachment_workbench.png', ammo_workbench: 'uv/ammo_workbench.png' };
                src = jarTex('block/' + (bmap[bbas] || (bbas + '.png')));
              } else {
                src = jarTex('attachment/slot/' + iname + '.png') || jarTex('item/' + iname + '.png') || jarTex('item/ammo_box/' + iname + '.png');
                if (!src && /^ammo_box_/.test(iname)) src = jarTex('item/ammo_box/upgrade_ring_' + iname.slice(9) + '.png');
                if (!src && /^ammo_box_creative$/.test(iname)) src = jarTex('item/ammo_box/creative_unitary_ring.png');
                if (!src && /^ammo_box_all_type_creative$/.test(iname)) src = jarTex('item/ammo_box/creative_universal_ring.png');
                if (!src) src = jarTex('item/ammo_box.png') || jarTex('item/statue.png');
              }
              if (src) b64 = await textureIconB64(src, 16);
            }
            if (!b64) { src = jarTex('item/' + tn2 + '.png'); if (src) b64 = await textureIconB64(src, 16); }
            icons[tn2] = b64 || placeholderB64();
          } catch (eI) { icons[tn2] = placeholderB64(); }
        })());
      })(tn);
    }
    for (var ij = 0; ij < iconJobs.length; ij += 16) {
      await Promise.all(iconJobs.slice(ij, ij + 16));
      if (ij % 64 === 0) await sleep(0);
    }
    // 6) 版本号 & 缺失枪械
    var version = '';
    try {
      var mfU8 = files['META-INF/MANIFEST.MF'] || null;
      if (mfU8) { var mt = decodeTxt(mfU8), mm = /Implementation-Version:\s*([^\r\n]+)/.exec(mt); if (mm) version = mm[1].trim(); }
    } catch (eV) {}
    var expected = {};
    try { for (var emk in (window.__TACZ_GUN_META || {})) { var emv = window.__TACZ_GUN_META[emk]; expected[emk] = (emv && emv.name) || emk; } } catch (eE2) {}
    var missing = [], missingGuns = [];
    for (var mk in expected) if (models.indexOf(mk) < 0) { missing.push(mk); missingGuns.push(expected[mk]); }
    models.sort();
    // 去重 entries（同 key 用后者覆盖，例如别名）
    var emap = {}, orderKeys = [];
    for (var q = 0; q < entries.length; q++) { if (!emap[entries[q][0]]) orderKeys.push(entries[q][0]); emap[entries[q][0]] = entries[q][1]; }
    var finalEntries = orderKeys.map(function (key) { return [key, emap[key]]; });
    // 供拓展包本地转换复用的官方基础参考信息（音效列表 + 配件 tag），避免每次导入拓展包重复解压 60MB+ 的官方 jar
    try {
      var brSnd = [], brTags = {};
      var sndBasePrefix = root + 'assets/tacz/tacz_sounds/';
      var tagBasePrefix = root + 'data/tacz/tacz_tags/attachments/';
      for (var brk in files) {
        if (brk.indexOf(sndBasePrefix) === 0 && /\.ogg$/i.test(brk)) brSnd.push(brk.slice(sndBasePrefix.length, -4));
        else if (brk.indexOf(tagBasePrefix) === 0 && /\.json$/i.test(brk)) {
          try {
            var tarr = parseJsonc(files[brk]);
            if (Array.isArray(tarr)) brTags[brk.slice(tagBasePrefix.length, -5)] = tarr;
          } catch (eTg) {}
        }
      }
      brSnd.sort();
      var brDefs = {};
      var defNames = ['rifle_default', 'pistol_default'];
      for (var dni = 0; dni < defNames.length; dni++) {
        try {
          var dn = defNames[dni];
          // 原版默认动画位于 jar 根的 assets/tacz/animations/（不是 custom/tacz_default_gun 下）
          var dp = baseRoot + 'assets/tacz/animations/' + dn + '.animation.json';
          if (files[dp]) brDefs[dn] = parseJsonc(files[dp]);
        } catch (eDef0) {}
      }
      finalEntries.push(['__base_ref__', new Blob([JSON.stringify({ v: 1, snd: brSnd, tags: brTags, defs: brDefs })], { type: 'application/json' })]);
    } catch (eBR2) {}
    return { entries: finalEntries, icons: icons, models: models, missingModels: missing, missingGuns: missingGuns, version: version, gunErrors: gunErrors.slice(0, 20) };
  }

  // ============================================================
  // v53：浏览器本地转换 TaCZ 拓展包（fflate 解压 + 本地解析 + IndexedDB 缓存，不经过服务端）
  // 与 tacz_kit/extract_core.py::convert_addon 对齐；只转换拓展包自己的 id
  // ============================================================
  var ADDON_COLOR_MAP = { '6': '#FFAA00', '5': '#AA00AA', 'b': '#55FFFF', 'a': '#55FF55', '9': '#5555FF', 'c': '#FF5555',
    'e': '#FFFF55', 'd': '#FF55FF', '7': '#AAAAAA', 'f': '#FFFFFF', '2': '#00AA00', '1': '#0000AA',
    '3': '#00AAAA', '4': '#AA0000', '0': '#000000', '8': '#555555' };
  var ADDON_FORGE_MAP = {
    'forge:ingots/iron': 'iron_ingot', 'forge:ingots/gold': 'gold_ingot', 'forge:ingots/copper': 'copper_ingot',
    'forge:ingots/netherite': 'netherite_ingot', 'forge:nuggets/iron': 'iron_nugget', 'forge:nuggets/gold': 'gold_nugget',
    'forge:dusts/redstone': 'redstone', 'forge:dusts/glowstone': 'glowstone_dust', 'forge:dusts/gunpowder': 'gunpowder',
    'forge:gunpowder': 'gunpowder', 'forge:gems/lapis': 'lapis_lazuli', 'forge:gems/diamond': 'diamond',
    'forge:gems/amethyst': 'amethyst_shard', 'forge:gems/quartz': 'quartz', 'forge:gems/emerald': 'emerald',
    'forge:leather': 'leather', 'forge:rods/blaze': 'blaze_rod', 'forge:rods/wooden': 'stick',
    'forge:glass': 'glass', 'minecraft:logs': 'oak_log', 'minecraft:planks': 'oak_planks', 'minecraft:wool': 'white_wool'
  };
  function addonStripColors(s) { return String(s === null || s === undefined ? '' : s).replace(/§[0-9a-fk-or]/g, '').trim(); }
  function addonCleanText(s) { return addonStripColors(s); }
  function addonParseLangName(raw, fallback) {
    var r = String((raw === null || raw === undefined || raw === '') ? (fallback || '') : raw);
    var m = /§([0-9a-fk-or])/.exec(r);
    return [addonStripColors(r) || addonStripColors(fallback), m ? (ADDON_COLOR_MAP[m[1]] || '#FFFFFF') : '#FFFFFF'];
  }
  function addonMapMaterial(it) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return null;
    var s = null;
    if (typeof it.item === 'string') s = it.item;
    else if (typeof it.tag === 'string') s = it.tag.charAt(0) === '#' ? it.tag : ('#' + it.tag);
    else return null;
    if (s.charAt(0) === '#') {
      var t = s.slice(1);
      if (Object.prototype.hasOwnProperty.call(ADDON_FORGE_MAP, t)) return ADDON_FORGE_MAP[t];
      for (var k in ADDON_FORGE_MAP) {
        var tailK = k.split('/').pop();
        var tTail = t.split(':').pop().split('/').pop();
        if (t.slice(-tailK.length) === tailK || k.indexOf(tTail) >= 0) return ADDON_FORGE_MAP[k];
      }
      return t.split('/').pop().replace(/ingots/g, 'ingot').replace(/gems/g, '').replace(/^_+|_+$/g, '') || 'iron_ingot';
    }
    if (s.indexOf('minecraft:') === 0) return s.slice(10);
    if (s.indexOf('tacz:') === 0) return null;
    return s;
  }
  function addonExactIngredients(mats) {
    var agg = {}, order = [];
    if (!Array.isArray(mats)) return [];
    for (var i = 0; i < mats.length; i++) {
      var m = mats[i];
      if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
      var item = addonMapMaterial(m.item);
      var cnt = safeInt(m.count === undefined ? 1 : m.count, 1, 1, 100000);
      if (!item) continue;
      if (!Object.prototype.hasOwnProperty.call(agg, item)) { agg[item] = 0; order.push(item); }
      agg[item] += cnt;
    }
    var out = [];
    for (var j = 0; j < order.length; j++) out.push({ key: order[j], count: agg[order[j]] });
    return out;
  }
  function addonNormalizeDamageAdjust(bd, baseDmg) {
    var arr = [];
    var src = null;
    try { src = bd && bd.extra_damage && bd.extra_damage.damage_adjust; } catch (e0) { src = null; }
    if (!Array.isArray(src)) return arr;
    for (var i = 0; i < src.length; i++) {
      var it = src[i];
      if (!it || typeof it !== 'object') continue;
      var d = it.distance === undefined ? 'infinite' : it.distance;
      var dist;
      if (typeof d === 'string') dist = d.toLowerCase().indexOf('infinite') >= 0 ? -1.0 : safeNum(d, 30, 0, 10000);
      else dist = safeNum(d, 30, 0, 10000);
      var dmg = safeNum(it.damage === undefined ? baseDmg : it.damage, baseDmg, 0, 100000);
      arr.push([dist, dmg]);
    }
    return arr;
  }
  function addonParseBuiltinAttachments(raw) {
    var out = {};
    var b = raw ? raw.builtin_attachments : null;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return out;
    for (var k in b) {
      var typ = safeId(String(k).replace(/^tacz:/, ''));
      if (!typ) continue;
      var v = b[k], cand = '';
      if (typeof v === 'string') cand = v;
      else if (v && typeof v === 'object') cand = v.default_attached || v.default || v.display_attachment || '';
      out[typ] = cand ? safeId(String(cand).replace(/^tacz:/, '')) : '';
    }
    return out;
  }
  function addonParseBuiltinCandidates(raw) {
    var out = {};
    var b = raw ? raw.builtin_attachments : null;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return out;
    for (var k in b) {
      var typ = safeId(String(k).replace(/^tacz:/, ''));
      if (!typ) continue;
      var v = b[k], vals = [];
      if (typeof v === 'string') vals.push(v);
      else if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) if (typeof v[i] === 'string') vals.push(v[i]); }
      else if (v && typeof v === 'object') {
        if (Array.isArray(v.attachments)) { for (var ai = 0; ai < v.attachments.length; ai++) if (typeof v.attachments[ai] === 'string') vals.push(v.attachments[ai]); }
        var kkList = ['default_attached', 'default', 'display_attachment'];
        for (var kk = 0; kk < kkList.length; kk++) if (typeof v[kkList[kk]] === 'string') vals.push(v[kkList[kk]]);
      }
      var ids = [];
      for (var vi = 0; vi < vals.length; vi++) {
        var sid = safeId(String(vals[vi]).replace(/^tacz:/, ''));
        if (sid && ids.indexOf(sid) < 0) ids.push(sid);
      }
      if (ids.length) out[typ] = ids;
    }
    return out;
  }
  function addonCurvePeak(arr, lo, hi) {
    if (!Array.isArray(arr)) return roundN(safeNum(arr, 1.0, lo, hi), 4);
    var peak = 0.0;
    for (var i = 0; i < arr.length; i++) {
      var k = arr[i];
      var v = (k && typeof k === 'object' && !Array.isArray(k)) ? k.value : k;
      if (Array.isArray(v)) {
        for (var j = 0; j < v.length; j++) peak = Math.max(peak, Math.abs(safeNum(v[j], 0, -hi, hi)));
      } else peak = Math.max(peak, Math.abs(safeNum(v, 0, -hi, hi)));
    }
    return roundN(safeNum(peak > 0 ? peak : 1.0, 1.0, lo, hi), 4);
  }
  function addonNormalizeGunData(raw, gid) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
    var b = (raw.bullet && typeof raw.bullet === 'object') ? raw.bullet : {};
    var baseDmg = safeNum(b.damage === undefined ? 5 : b.damage, 5, 0.01, 1000000);
    var mag = safeInt(raw.ammo_amount === undefined ? 30 : raw.ammo_amount, 30, 1, 9999);
    var ext = raw.extended_mag_ammo_amount, extOut = [];
    if (Array.isArray(ext)) {
      for (var ei = 0; ei < Math.min(3, ext.length); ei++) extOut.push(safeInt(ext[ei], mag, mag, 99999));
    }
    while (extOut.length < 3) extOut.push(Math.min(99999, mag + (extOut.length + 1) * Math.max(1, Math.floor(mag / 5))));
    var rpm = safeInt(raw.rpm === undefined ? 300 : raw.rpm, 300, 1, 12000);
    var ALLOWED = ['auto', 'semi', 'burst'];
    var rawModes = Array.isArray(raw.fire_mode) ? raw.fire_mode : [];
    var modes = [];
    for (var mi = 0; mi < rawModes.length; mi++) if (ALLOWED.indexOf(rawModes[mi]) >= 0 && modes.indexOf(rawModes[mi]) < 0) modes.push(rawModes[mi]);
    if (!modes.length) modes = ['semi'];
    var burst = (raw.burst_data && typeof raw.burst_data === 'object') ? raw.burst_data : {};
    var reloadRaw = (raw.reload && typeof raw.reload === 'object') ? raw.reload : {};
    var feed = (reloadRaw.feed && typeof reloadRaw.feed === 'object') ? reloadRaw.feed : {};
    var cool = (reloadRaw.cooldown && typeof reloadRaw.cooldown === 'object') ? reloadRaw.cooldown : {};
    var sp = (raw.script_param && typeof raw.script_param === 'object') ? raw.script_param : {};
    var feedT = safeNum(feed.tactical === undefined ? (sp.reload_feed === undefined ? 1.0 : sp.reload_feed) : feed.tactical, 1.0, 0.05, 120);
    var feedE = safeNum(feed.empty === undefined ? (sp.empty_feed === undefined ? feedT : sp.empty_feed) : feed.empty, feedT, 0.05, 120);
    var coolT = safeNum(cool.tactical === undefined ? (sp.reload_cooldown === undefined ? feedT + 0.3 : sp.reload_cooldown) : cool.tactical, feedT + 0.05, 0.05, 120);
    var coolE = safeNum(cool.empty === undefined ? (sp.empty_cooldown === undefined ? feedE + 0.3 : sp.empty_cooldown) : cool.empty, feedE + 0.05, 0.05, 120);
    if (coolT < feedT) coolT = feedT;
    if (coolE < feedE) coolE = feedE;
    var xm = {};
    for (var xi = 1; xi <= 3; xi++) {
      var kt = 'reload_xmag_' + xi, ke = 'empty_xmag_' + xi;
      if (Object.prototype.hasOwnProperty.call(sp, kt + '_feed') || Object.prototype.hasOwnProperty.call(sp, ke + '_feed')) {
        var ft = safeNum(sp[kt + '_feed'] === undefined ? feedT : sp[kt + '_feed'], feedT, 0.05, 120);
        var fe = safeNum(sp[ke + '_feed'] === undefined ? feedE : sp[ke + '_feed'], feedE, 0.05, 120);
        var ct = safeNum(sp[kt + '_cooldown'] === undefined ? ft + 0.3 : sp[kt + '_cooldown'], ft, ft, 120);
        var ce = safeNum(sp[ke + '_cooldown'] === undefined ? fe + 0.3 : sp[ke + '_cooldown'], fe, fe, 120);
        xm[String(xi)] = { tf: roundN(ft, 3), tc: roundN(Math.max(ft, ct), 3), ef: roundN(fe, 3), ec: roundN(Math.max(fe, ce), 3) };
      }
    }
    var inacc = (raw.inaccuracy && typeof raw.inaccuracy === 'object') ? raw.inaccuracy : {};
    var recoil = (raw.recoil && typeof raw.recoil === 'object') ? raw.recoil : {};
    var move = (raw.movement_speed && typeof raw.movement_speed === 'object') ? raw.movement_speed : {};
    var ed = (b.extra_damage && typeof b.extra_damage === 'object') ? b.extra_damage : {};
    var ignite = b.ignite;
    var igniteEntity = !!(ignite && typeof ignite === 'object' && ignite.entity) || ignite === true;
    var explode = (b.explosion && typeof b.explosion === 'object') ? b.explosion : {};
    var rtype = String(reloadRaw.type === undefined ? 'magazine' : reloadRaw.type);
    var script = String(raw.script || '').replace(/tacz:/g, '');
    var scriptParam = {};
    for (var sk in sp) if (typeof sp[sk] === 'number' && isFinite(sp[sk])) scriptParam[sk] = safeNum(sp[sk], 0, -1000, 1000);
    var allowTypes = [];
    if (Array.isArray(raw.allow_attachment_types)) for (var ati = 0; ati < raw.allow_attachment_types.length; ati++) if (typeof raw.allow_attachment_types[ati] === 'string') allowTypes.push(raw.allow_attachment_types[ati]);
    var exclusive = [];
    if (Array.isArray(raw.exclusive_attachments)) for (var exi = 0; exi < raw.exclusive_attachments.length; exi++) if (typeof raw.exclusive_attachments[exi] === 'string') {
      var exid = safeId(raw.exclusive_attachments[exi].replace(/^tacz:/, ''));
      if (exid) exclusive.push(exid);
    }
    return {
      'mag': mag, 'extMag': extOut, 'rpm': rpm,
      'dmg': roundN(baseDmg, 4),
      'pellets': safeInt(b.bullet_amount === undefined ? 1 : b.bullet_amount, 1, 1, 100),
      'life': safeNum(b.life === undefined ? 0.8 : b.life, 0.8, 0.01, 60),
      'speed': safeNum(b.speed === undefined ? 250 : b.speed, 250, 0.1, 100000),
      'gravity': safeNum(b.gravity === undefined ? 0.15 : b.gravity, 0.15, 0, 100),
      'knockback': safeNum(b.knockback === undefined ? 0 : b.knockback, 0, 0, 100),
      'friction': safeNum(b.friction === undefined ? 0.02 : b.friction, 0.02, 0, 100),
      'pierce': safeInt(b.pierce === undefined ? 1 : b.pierce, 1, 0, 100),
      'armorIgnore': safeNum(ed.armor_ignore === undefined ? 0 : ed.armor_ignore, 0, 0, 1),
      'headShot': safeNum(ed.head_shot_multiplier === undefined ? 1.0 : ed.head_shot_multiplier, 1.0, 0.01, 100),
      'damageAdjust': addonNormalizeDamageAdjust(b, baseDmg),
      'igniteEntity': igniteEntity,
      'igniteTime': safeNum(b.ignite_entity_time === undefined ? 2 : b.ignite_entity_time, 2, 0, 600),
      'explosion': { 'explode': !!explode.explode, 'damage': safeNum(explode.damage === undefined ? 0 : explode.damage, 0, 0, 100000),
        'radius': safeNum(explode.radius === undefined ? 0 : explode.radius, 0, 0, 100), 'knockback': !!explode.knockback,
        'destroy_block': !!explode.destroy_block, 'delay': safeNum(explode.delay === undefined ? 0 : explode.delay, 0, 0, 600) },
      'fireModes': modes, 'auto': modes.indexOf('auto') >= 0,
      'burst': { 'continuous': !!burst.continuous_shoot, 'count': safeInt(burst.count === undefined ? 3 : burst.count, 3, 1, 100),
        'bpm': safeInt(burst.bpm === undefined ? 900 : burst.bpm, 900, 1, 12000),
        'minInterval': safeNum(burst.min_interval === undefined ? 0.3 : burst.min_interval, 0.3, 0, 60) },
      'reloadType': rtype,
      'reloadInfinite': !!reloadRaw.infinite,
      'reloadFeedT': roundN(feedT, 3), 'reloadFeedE': roundN(feedE, 3),
      'reloadCoolT': roundN(coolT, 3), 'reloadCoolE': roundN(coolE, 3),
      'xmag': xm,
      'draw': roundN(safeNum(raw.draw_time === undefined ? 0.35 : raw.draw_time, 0.35, 0.01, 30), 3),
      'putAway': roundN(safeNum(raw.put_away_time === undefined ? 0.4 : raw.put_away_time, 0.4, 0.01, 30), 3),
      'aim': roundN(safeNum(raw.aim_time === undefined ? 0.22 : raw.aim_time, 0.22, 0.01, 10), 3),
      'sprint': roundN(safeNum(raw.sprint_time === undefined ? 0.15 : raw.sprint_time, 0.15, 0.01, 10), 3),
      'weight': roundN(safeNum(raw.weight === undefined ? 3 : raw.weight, 3, 0, 200), 3),
      'moveBase': roundN(safeNum(move.base === undefined ? 0 : move.base, 0, -0.9, 10), 4),
      'moveAim': roundN(safeNum(move.aim === undefined ? -0.1 : move.aim, -0.1, -0.9, 10), 4),
      'moveReload': roundN(safeNum(move.reload === undefined ? 0 : move.reload, 0, -0.9, 10), 4),
      'recoilPitch': addonCurvePeak(recoil.pitch, 0.01, 100),
      'recoilYaw': addonCurvePeak(recoil.yaw, 0.01, 100),
      'stand': roundN(safeNum(inacc.stand === undefined ? 3 : inacc.stand, 3, 0, 180), 4),
      'moveInacc': roundN(safeNum(inacc.move === undefined ? 4 : inacc.move, 4, 0, 180), 4),
      'sneak': roundN(safeNum(inacc.sneak === undefined ? 2 : inacc.sneak, 2, 0, 180), 4),
      'lie': roundN(safeNum(inacc.lie === undefined ? 2.5 : inacc.lie, 2.5, 0, 180), 4),
      'aimInacc': roundN(safeNum(inacc.aim === undefined ? 0.2 : inacc.aim, 0.2, 0, 180), 4),
      'bolt': String(raw.bolt === undefined || raw.bolt === null || raw.bolt === '' ? 'closed_bolt' : raw.bolt),
      'script': script, 'scriptParam': scriptParam,
      'allowTypes': allowTypes, 'exclusive': exclusive,
      'builtin': addonParseBuiltinAttachments(raw), 'builtinCandidates': addonParseBuiltinCandidates(raw)
    };
  }

  function addonAsU8(v) {
    try {
      if (typeof v === 'string') return addonEncodeTxt(v);
      if (v instanceof Uint8Array) return v;
      if (v instanceof ArrayBuffer) return new Uint8Array(v);
      if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset || 0, v.byteLength || 0);
      if (v && typeof v === 'object' && v.buffer) return new Uint8Array(v.buffer, v.byteOffset || 0, v.byteLength || 0);
    } catch (e0) {}
    return new Uint8Array(0);
  }
  function addonNormFiles(src) {
    var out = {};
    for (var k in src) {
      var nk = normZipPath(k);
      if (nk && nk.charAt(nk.length - 1) !== '/') out[nk] = addonAsU8(src[k]);
    }
    return out;
  }
  function addonUnzip(u8) {
    return (async function () {
      try { return await unzipInWorker(u8, function (f) { setStep1(f); }); }
      catch (eW) {
        try { return await unzipWithProgress(u8, function (f) { setStep1(f); }); }
        catch (eU) { throw new Error(L('文件损坏或不是有效的压缩包')); }
      }
    })();
  }
  function addonFindRoots(afiles) {
    var keys = Object.keys(afiles), i, k, roots = [], seen = {};
    // 官方模组 jar 明确拒绝
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      if (/(^|\/)assets\/tacz\/custom\/tacz_default_gun\/(data\/tacz\/index\/guns|assets\/tacz)\//.test(k))
        throw new Error('这是 TaCZ 官方模组 jar，请在 TACZ 设置中点击「重新导入 TaCZ（官方 jar）」导入；拓展包导入请选择 TACZ 拓展包/枪包');
    }
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      if (/(^|\/)gunpack\.meta\.json$/i.test(k)) {
        var idx = k.lastIndexOf('/');
        var r = idx < 0 ? '' : k.slice(0, idx + 1);
        if (!seen[r]) { seen[r] = 1; roots.push(r); }
      }
    }
    if (roots.length) { roots.sort(); return roots; }
    // 回退：data/<ns>/index/... 与 assets/<ns>/ 同前缀
    var cand = {}, cOrder = [];
    for (i = 0; i < keys.length; i++) {
      var m = /^(.*?)data\/([^\/]+)\/index\/(guns|attachments|ammo|slot_adapters|melee)\/[^\/]+\.json$/.exec(keys[i]);
      if (!m) continue;
      var p = m[1], ns = m[2];
      var pre = p + 'assets/' + ns + '/';
      var hasA = false;
      for (var j = 0; j < keys.length; j++) if (keys[j].indexOf(pre) === 0) { hasA = true; break; }
      if (!hasA) continue;
      if (!cand[p]) { cand[p] = 1; cOrder.push(p); }
    }
    if (cOrder.length) { cOrder.sort(); return cOrder; }
    // 回退：.../custom/<pack>/ 下有 data 或 assets
    var customRoots = [], cseen = {};
    for (i = 0; i < keys.length; i++) {
      var mc = /^(.*?custom\/[^\/]+)\/(data|assets)\//.exec(keys[i]);
      if (mc && !cseen[mc[1]]) { cseen[mc[1]] = 1; customRoots.push(mc[1] + '/'); }
    }
    customRoots.sort();
    return customRoots;
  }
  function addonRewriteNsText(txt, ns) {
    if (!ns || ns === 'tacz') return txt;
    return txt.replace(new RegExp('"' + ns + ':', 'g'), '"tacz:').replace(new RegExp('"' + ns + '/', 'g'), '"tacz/');
  }
  function addonEncodeTxt(txt) {
    try { return new TextEncoder().encode(txt); } catch (e) { return fflate.strToU8(txt); }
  }
  function addonBaseRootOf(bfiles) {
    var bestLen = 1e9, baseRoot = '';
    for (var k in bfiles) {
      var m = /^(.*?)assets\/tacz\/(?!custom\/)/.exec(k);
      if (m && m[1].length < bestLen) { bestLen = m[1].length; baseRoot = m[1]; }
    }
    return baseRoot;
  }

  async function convertAddonLocal(file, addonU8, baseU8, setPhase, progressCb) {
    var cm0 = readCacheMeta() || {};
    // 1) 解压拓展包
    setPhase('unzip-addon');
    var afiles = addonNormFiles(await addonUnzip(addonU8));
    if (!afiles || !Object.keys(afiles).length) throw new Error(L('文件损坏或不是有效的压缩包'));
    var roots = addonFindRoots(afiles);
    if (!roots.length) {
      for (var rk in afiles) {
        if (/(^|\/)assets\/tacz\/(custom\/tacz_default_gun\/)?data\/tacz\/index\/guns\//.test(rk) && /tacz_default_gun/.test(rk))
          throw new Error('这是 TaCZ 官方模组 jar，请在 TACZ 设置中点击「重新导入 TaCZ（官方 jar）」导入；拓展包导入请选择 TACZ 拓展包/枪包');
      }
      throw new Error('不是 TaCZ 拓展包/枪包，请导入有效的 TACZ 拓展包（若你是想导入官方模组，请点击「重新导入 TaCZ（官方 jar）」）');
    }
    setStep1(1);
    // 2) 取官方基础参考（优先读取官方导入时保存的 __base_ref__，无需重复解压 60MB+ 官方 jar）
    setPhase('unzip-base');
    var baseRef = null, bfiles = {}, baseRoot = null, baseAssetsRoot = '';
    try {
      var brBlob = await idbGet('__base_ref__');
      if (brBlob && typeof brBlob.text === 'function') baseRef = JSON.parse(await brBlob.text());
      else if (typeof brBlob === 'string') baseRef = JSON.parse(brBlob);
    } catch (eBR3) { baseRef = null; }
    if (!baseRef || typeof baseRef !== 'object') {
      baseRef = { v: 1, snd: [], tags: {} };
      // 旧缓存没有 __base_ref__：此时才解压一次官方 jar 生成（并写回缓存，下次不再解压）
      if (!baseU8 || !baseU8.length) throw new Error(L('未找到已导入的官方 TaCZ jar 缓存，请先重新导入官方 jar，再导入拓展包'));
      var bf = addonNormFiles(await addonUnzip(baseU8));
      var brRoot = findOfficialRoot(bf);
      if (!brRoot) throw new Error(L('缓存的官方 TaCZ jar 无效或不是官方模组，请先重新导入官方 jar'));
      var sbp = brRoot + 'assets/tacz/tacz_sounds/', tbp = brRoot + 'data/tacz/tacz_tags/attachments/';
      for (var bfk in bf) {
        if (bfk.indexOf(sbp) === 0 && /\.ogg$/i.test(bfk)) baseRef.snd.push(bfk.slice(sbp.length, -4));
        else if (bfk.indexOf(tbp) === 0 && /\.json$/i.test(bfk)) {
          try { var bta = parseJsonc(bf[bfk]); if (Array.isArray(bta)) baseRef.tags[bfk.slice(tbp.length, -5)] = bta; } catch (eBT) {}
        }
      }
      baseRef.snd.sort();
      try { await idbWriteProgress([['__base_ref__', new Blob([JSON.stringify(baseRef)], { type: 'application/json' })]], false, null, null); } catch (eBRS) {}
      bf = null;
    }
    baseRef.snd = Array.isArray(baseRef.snd) ? baseRef.snd : [];
    baseRef.tags = (baseRef.tags && typeof baseRef.tags === 'object') ? baseRef.tags : {};
    // 兼容旧版官方缓存：__base_ref__ 里没有默认动画时，用已缓存的官方 jar 补提取一次并写回
    if (!baseRef.defs || typeof baseRef.defs !== 'object' || !Object.keys(baseRef.defs).length) {
      baseRef.defs = {};
      if (baseU8 && baseU8.length) {
        try {
          var bf2 = addonNormFiles(await addonUnzip(baseU8));
          var br2 = findOfficialRoot(bf2), baseRoot2 = '';
          if (br2) {
            var best2 = 1e9;
            for (var bk2 in bf2) {
              var bm2 = /^(.*?)assets\/tacz\/(?!custom\/)/.exec(bk2);
              if (bm2 && bm2[1].length < best2) { best2 = bm2[1].length; baseRoot2 = bm2[1]; }
            }
            var dns2 = ['rifle_default', 'pistol_default'];
            for (var d2i = 0; d2i < dns2.length; d2i++) {
              var dp2 = baseRoot2 + 'assets/tacz/animations/' + dns2[d2i] + '.animation.json';
              if (bf2[dp2]) { try { baseRef.defs[dns2[d2i]] = parseJsonc(bf2[dp2]); } catch (eD2) {} }
            }
            // 顺便补齐旧缓存缺失的音效列表/配件 tag
            if (!baseRef.snd.length) {
              var sbp2 = br2 + 'assets/tacz/tacz_sounds/';
              for (var bfk2 in bf2) if (bfk2.indexOf(sbp2) === 0 && /\.ogg$/i.test(bfk2)) baseRef.snd.push(bfk2.slice(sbp2.length, -4));
              baseRef.snd.sort();
            }
            if (!Object.keys(baseRef.tags).length) {
              var tbp2 = br2 + 'data/tacz/tacz_tags/attachments/';
              for (var bfk3 in bf2) if (bfk3.indexOf(tbp2) === 0 && /\.json$/i.test(bfk3)) {
                try { var bta2 = parseJsonc(bf2[bfk3]); if (Array.isArray(bta2)) baseRef.tags[bfk3.slice(tbp2.length, -5)] = bta2; } catch (eBT2) {}
              }
            }
          }
          bf2 = null;
          try { await idbWriteProgress([['__base_ref__', new Blob([JSON.stringify(baseRef)], { type: 'application/json' })]], false, null, null); } catch (eBRS2) {}
        } catch (eDefLazy) {}
      }
    }
    setStep1(1);

    // 3) 建虚拟 stage：base（默认包 root）+ addon（覆盖；命名空间统一改 tacz）
    var overlay = {}, overlayNs = {};
    var ownGuns = {}, ownGunNs = {}, ownAtts = {}, ownAmmo = {}, ownAdapters = {}, ownMelee = {};
    for (var ri = 0; ri < roots.length; ri++) {
      var root = roots[ri];
      // 收集 addon 自己的 id
      var preLen = root.length;
      for (var key in afiles) {
        if (root && key.indexOf(root) !== 0) continue;
        var rel = key.slice(preLen);
        var mi = /^data\/([^\/]+)\/index\/(guns|attachments|ammo|slot_adapters|melee)\/([^\/]+)\.json$/.exec(rel);
        if (mi) {
          var nsId = mi[1], kind = mi[2], id = mi[3];
          if (kind === 'guns') { ownGuns[id] = 1; ownGunNs[id] = nsId; }
          else if (kind === 'attachments') ownAtts[id] = 1;
          else if (kind === 'ammo') ownAmmo[id] = 1;
          else if (kind === 'slot_adapters') ownAdapters[id] = 1;
          else if (kind === 'melee') ownMelee[id] = nsId;
        }
      }
      // 映射 data/assets 到 tacz 命名空间
      for (var key2 in afiles) {
        if (root && key2.indexOf(root) !== 0) continue;
        var rel2 = key2.slice(preLen);
        var mm = /^(data|assets)\/([^\/]+)\/(.*)$/.exec(rel2);
        if (!mm) continue;
        var ns = mm[2], rest = mm[3];
        if (rest.indexOf('lang/') === 0 && mm[1] === 'assets') continue; // 语言单独合并
        var stagePath = mm[1] + '/tacz/' + rest;
        var u8 = afiles[key2];
        if (ns !== 'tacz' && /\.jsonc?$/i.test(rest)) {
          try { u8 = addonEncodeTxt(addonRewriteNsText(decodeTxt(u8), ns)); } catch (eRw) {}
        }
        overlay[stagePath] = u8;
        overlayNs[stagePath] = ns;
      }
    }
    function vhas(p) {
      if (Object.prototype.hasOwnProperty.call(overlay, p)) return true;
      if (baseRoot !== null) {
        if (bfiles[baseRoot + p]) return true;
        if (baseAssetsRoot && p.indexOf('assets/tacz/') === 0 && bfiles[baseAssetsRoot + p]) return true;
        if (baseRoot === '' && bfiles[p]) return true;
      }
      return false;
    }
    function vget(p) {
      if (Object.prototype.hasOwnProperty.call(overlay, p)) return overlay[p];
      if (baseRoot !== null) {
        if (bfiles[baseRoot + p]) return bfiles[baseRoot + p];
        if (baseAssetsRoot && p.indexOf('assets/tacz/') === 0 && bfiles[baseAssetsRoot + p]) return bfiles[baseAssetsRoot + p];
        if (baseRoot === '' && bfiles[p]) return bfiles[p];
      }
      return null;
    }
    function vjson(p) {
      var u = vget(p); if (!u) return null;
      return parseJsonc(decodeTxt(u));
    }
    // 原始包内 JSONC（保留命名空间重写）
    function ajsonKey(key, ns) {
      var u = afiles[key]; if (!u) return null;
      var txt = decodeTxt(u);
      try { txt = addonRewriteNsText(txt, ns); } catch (e0) {}
      return parseJsonc(txt);
    }
    // 语言包
    var rawLangs = {};
    for (var lk in afiles) {
      var lm = /(^|\/)assets\/([^\/]+)\/lang\/([^\/]+)\.json$/i.exec(lk);
      if (!lm) continue;
      var lc = lm[3].toLowerCase();
      try {
        var ld = parseJsonc(decodeTxt(afiles[lk]));
        if (ld && typeof ld === 'object' && !Array.isArray(ld)) {
          if (!rawLangs[lc]) rawLangs[lc] = {};
          for (var lkey in ld) rawLangs[lc][lkey] = ld[lkey];
        }
      } catch (eL) {}
    }
    var zhMerged = {};
    (function () {
      var en = rawLangs['en_us'] || {}, zh = rawLangs['zh_cn'] || {};
      for (var k in en) zhMerged[k] = en[k];
      for (var k2 in zh) zhMerged[k2] = zh[k2];
      for (var lc2 in rawLangs) {
        if (lc2 === 'en_us' || lc2 === 'zh_cn') continue;
        var dd = rawLangs[lc2];
        for (var k3 in dd) if (!Object.prototype.hasOwnProperty.call(zhMerged, k3)) zhMerged[k3] = dd[k3];
      }
    })();
    function langVal(key) {
      if (!key) return '';
      var v = zhMerged[key];
      return (v === undefined || v === null) ? '' : String(v);
    }
    function pickLangName(key, fallback) {
      var k = String(key || '');
      var order = ['zh_cn', 'en_us'];
      for (var oi = 0; oi < order.length; oi++) {
        var d = rawLangs[order[oi]] || {};
        var v = d[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      for (var lc in rawLangs) {
        var dd = rawLangs[lc] || {};
        var vv = dd[k];
        if (typeof vv === 'string' && vv.trim()) return vv.trim();
      }
      return String(k || fallback || '');
    }

    // 音效索引（stage 虚拟路径：基础包 + 拓展包）
    var sndIndex = {};
    (function () {
      for (var si0 = 0; si0 < baseRef.snd.length; si0++) sndIndex[String(baseRef.snd[si0])] = '@base';
      var op = 'assets/tacz/tacz_sounds/';
      for (var k2 in overlay) {
        if (k2.indexOf(op) === 0 && /\.ogg$/i.test(k2)) sndIndex[k2.slice(op.length, -4)] = k2;
      }
    })();
    function sndBytesByKey(key) {
      if (key === '@base') return null;
      if (Object.prototype.hasOwnProperty.call(overlay, key)) return overlay[key];
      if (bfiles[key]) return bfiles[key];
      return null;
    }
    var copiedSnd = {}, copiedSndOrder = [];
    function recordSndRel(rel) {
      if (!Object.prototype.hasOwnProperty.call(copiedSnd, rel)) { copiedSnd[rel] = 1; copiedSndOrder.push(rel); }
    }
    function copyGunSnd(rel) {
      rel = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (rel.split('/').indexOf('..') >= 0 || rel.indexOf('audio/') === 0) return null;
      if (!Object.prototype.hasOwnProperty.call(sndIndex, rel)) return null;
      recordSndRel(rel);
      return rel + '.ogg';
    }
    function resolveGunSound(effect, soundDir) {
      if (typeof effect !== 'string' || !effect.trim()) return null;
      var raw = effect.trim().replace(/tacz:/g, '');
      if (raw.indexOf('/') >= 0) {
        var rel = raw;
        if (rel.indexOf('audio/') === 0) rel = rel.slice(6);
        return copyGunSnd(rel);
      }
      var cands = [];
      if (soundDir) cands.push(soundDir + '/' + raw);
      cands.push(raw);
      for (var i = 0; i < cands.length; i++) if (Object.prototype.hasOwnProperty.call(sndIndex, cands[i])) return copyGunSnd(cands[i]);
      var hit = [];
      for (var r in sndIndex) if (r.split('/').pop() === raw) hit.push(r);
      if (hit.length === 1) return copyGunSnd(hit[0]);
      return null;
    }
    function buildGunSoundsAddon(model, disp, animRaw, soundDir) {
      var sounds = (disp && disp.sounds && typeof disp.sounds === 'object' && !Array.isArray(disp.sounds)) ? disp.sounds : {};
      var smap = {};
      var keys = ['shoot', 'silence', 'draw', 'shoot_3p', 'silence_3p', 'reload', 'bolt', 'inspect', 'inspect_empty', 'reload_empty', 'reload_tactical', 'reload_empty_1', 'reload_tactical_1'];
      for (var ki = 0; ki < keys.length; ki++) {
        var key = keys[ki], eff = sounds[key];
        var p = eff ? resolveGunSound(eff, soundDir) : null;
        if (p) smap[key] = p;
      }
      var animations = (animRaw && typeof animRaw === 'object' && animRaw.animations && typeof animRaw.animations === 'object') ? animRaw.animations : {};
      function firstAnimSound(an) {
        var ad = animations[an];
        var se = (ad && typeof ad === 'object') ? ad.sound_effects : null;
        if (!se || typeof se !== 'object' || Array.isArray(se)) return null;
        var tks = Object.keys(se).sort(function (a, b) { return safeNum(a, 0, 0, 999) - safeNum(b, 0, 0, 999); });
        for (var i = 0; i < tks.length; i++) {
          var v = se[tks[i]], eff2 = (v && typeof v === 'object') ? v.effect : v;
          var pp = resolveGunSound(eff2, soundDir);
          if (pp) return pp;
        }
        return null;
      }
      if (!smap.put_away) {
        var pPut = firstAnimSound('put_away');
        if (!pPut && soundDir) {
          var candsPut = [soundDir + '_put_away', 'put_away'];
          for (var pi = 0; pi < candsPut.length && !pPut; pi++) if (Object.prototype.hasOwnProperty.call(sndIndex, candsPut[pi])) pPut = copyGunSnd(candsPut[pi]);
          if (!pPut) {
            var hitsP = [];
            for (var rp in sndIndex) if (rp.indexOf(soundDir + '/') === 0 && rp.indexOf('put_away') >= 0) hitsP.push(rp);
            hitsP.sort();
            if (hitsP.length) pPut = copyGunSnd(hitsP[0]);
          }
        }
        if (pPut) smap.put_away = pPut;
      }
      if (!smap.draw) {
        var pDraw = firstAnimSound('draw');
        if (!pDraw && soundDir) {
          var hitsD = [];
          for (var rd in sndIndex) if (rd.indexOf(soundDir + '/') === 0 && (rd.indexOf('_draw') >= 0 || /\/draw$/.test(rd))) hitsD.push(rd);
          hitsD.sort();
          if (hitsD.length) pDraw = copyGunSnd(hitsD[0]);
        }
        if (pDraw) smap.draw = pDraw;
      }
      if (!smap.shoot && soundDir) {
        var hitsS = [];
        for (var rs in sndIndex) if (rs.indexOf(soundDir + '/') === 0 && /_shoot$/.test(rs)) hitsS.push(rs);
        if (!hitsS.length) for (var rs2 in sndIndex) if (rs2.indexOf(soundDir + '/') === 0 && rs2.indexOf('shoot') >= 0) hitsS.push(rs2);
        hitsS.sort();
        if (hitsS.length) smap.shoot = copyGunSnd(hitsS[0]);
      }
      if (!smap.bolt) {
        var pBolt = firstAnimSound('bolt');
        if (pBolt) smap.bolt = pBolt;
      }
      var fb = [['inspect', ['inspect']], ['inspect_empty', ['inspect_empty', 'inspect']], ['reload_tactical', ['reload_tactical', 'reload_tactical_1']], ['reload_empty', ['reload_empty', 'reload_empty_1']]];
      for (var fi = 0; fi < fb.length; fi++) {
        var fkey = fb[fi][0], fAnims = fb[fi][1];
        if (!smap[fkey]) {
          for (var fa = 0; fa < fAnims.length; fa++) {
            var fp = firstAnimSound(fAnims[fa]);
            if (fp) { smap[fkey] = fp; break; }
          }
        }
      }
      var tl = {};
      for (var an in animations) {
        var ad2 = animations[an];
        if (!ad2 || typeof ad2 !== 'object' || Array.isArray(ad2)) continue;
        if (!animWanted(an)) continue;
        var se2 = ad2.sound_effects;
        if (!se2 || typeof se2 !== 'object' || Array.isArray(se2)) continue;
        var cues = [];
        for (var tk in se2) {
          var t = safeNum(tk, -1, -1, 999);
          if (t < 0) continue;
          var v2 = se2[tk], eff3 = (v2 && typeof v2 === 'object') ? v2.effect : v2;
          var p3 = resolveGunSound(eff3, soundDir);
          if (p3) {
            var vol = (v2 && typeof v2 === 'object') ? safeNum(v2.volume === undefined ? 1.0 : v2.volume, 1.0, 0, 2) : 1.0;
            cues.push([roundN(t, 3), 'audio/' + p3, roundN(vol, 3)]);
          }
        }
        if (cues.length) {
          cues.sort(function (a, b) { return a[0] - b[0]; });
          tl[an] = cues;
        }
      }
      return { smap: smap, tl: tl };
    }
    function soundDirHas(dir) {
      if (!dir) return false;
      var pre = dir + '/';
      for (var r in sndIndex) if (r.indexOf(pre) === 0) return true;
      return false;
    }

    var entries = [], icons = {}, newTextures = [], gunErrors = [];
    var gunMeta = {}, gunItems = {}, sndMap = {}, sndTl = {}, defItems = {};
    var deltaAtt = {}, deltaAtt3d = {}, deltaAdapters = {}, deltaAmmo = {}, deltaRecipes = [], deltaMelee = [];
    var errors = [], deferredAttTex = [];
    function addEntry(path, blob) { entries.push([path, blob]); }
    function jsonBlob(obj) { return new Blob([JSON.stringify(obj)], { type: 'application/json' }); }
    function pngBlob(u8) { return new Blob([u8], { type: 'image/png' }); }
    function audioBlob(u8) { return new Blob([u8], { type: 'application/octet-stream' }); }
    // 仅以官方主包的模型/物品作为重名基准（不能把已加载的其它拓展包算进去，否则重复导入会被再次改名）
    var baseModels = {}, officialModelSet = {};
    if (Array.isArray(cm0.models)) for (var bmi = 0; bmi < cm0.models.length; bmi++) { baseModels[cm0.models[bmi]] = 1; officialModelSet[cm0.models[bmi]] = 1; }
    var baseItems = {};
    try {
      var gmetaAll = window.__TACZ_GUN_META || {}, gitemsAll = window.__TACZ_GUN_ITEMS || {};
      if (Object.keys(officialModelSet).length) {
        for (var biK in gitemsAll) { var biModel = gitemsAll[biK]; if (biModel && officialModelSet[biModel]) baseItems[biK] = 1; }
      }
    } catch (eBI) {}

    // ---------- 1) 枪械 ----------
    setPhase('guns');
    var gids = Object.keys(ownGuns).sort();
    for (var gi = 0; gi < gids.length; gi++) {
      var gid = gids[gi];
      try {
        var idx = vjson('data/tacz/index/guns/' + gid + '.json');
        if (!idx || typeof idx !== 'object' || Array.isArray(idx)) throw new Error('index 非对象');
        var dispRef = cleanRef(idx.display === undefined ? (gid + '_display') : idx.display);
        var disp = vjson('assets/tacz/display/guns/' + dispRef + '.json');
        if (!disp || typeof disp !== 'object' || Array.isArray(disp)) throw new Error('缺少 display');
        var dataRef = cleanRef(idx.data === undefined ? (gid + '_data') : idx.data);
        var raw = null;
        try { raw = vjson('data/tacz/data/guns/' + dataRef + '.json'); } catch (eRaw) {}
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
        var stats = addonNormalizeGunData(raw, gid);
        var modelRef = cleanRef(disp.model === undefined ? ('gun/' + gid + '_geo') : disp.model);
        if (modelRef.indexOf('tacz/') === 0) modelRef = modelRef.slice(5);
        var model = safeId(modelRef.split('/').pop().replace(/_geo$/, ''));
        if (!model) throw new Error('模型名为空');
        var geoPath = 'assets/tacz/geo_models/' + modelRef + '.json';
        if (!vhas(geoPath)) throw new Error('找不到模型 ' + geoPath);
        var texRef = cleanRef(disp.texture === undefined ? '' : disp.texture);
        var texPath = 'assets/tacz/textures/' + texRef + '.png';
        if (!texRef || !vhas(texPath)) throw new Error('找不到贴图 ' + (texRef || '(空)'));
        var loadAnimByPath = function (p) { if (!vhas(p)) return null; try { return vjson(p); } catch (eL) { return null; } };
        var animJson = loadGunAnimJsonRef(disp.animation === undefined ? gid : (disp.animation || gid), loadAnimByPath);
        var defaultAnimJson = resolveGunDefaultAnim(disp, loadAnimByPath, baseRef.defs);
        var texU8 = vget(texPath), sz = readPngSize(texU8);
        // 模型重名（与官方或其他枪冲突）自动加命名空间前缀，必须在烘焙前改名
        if (Object.prototype.hasOwnProperty.call(gunMeta, model) || baseModels[model]) {
          var nsG = ownGunNs[gid] || 'addon';
          var nsKey = nsG.toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'addon';
          var cand = (nsKey + '_' + gid).toLowerCase().replace(/[^a-z0-9_]/g, '_');
          if (!/^[a-z]/.test(cand)) cand = 'gun_' + cand;
          var baseCand = cand, nn = 2;
          while (Object.prototype.hasOwnProperty.call(gunMeta, cand) || baseModels[cand] || !/^[a-z0-9_]{1,64}$/.test(cand)) {
            cand = baseCand + '_' + nn; nn++;
          }
          model = cand;
        }
        var baked = bakeGunAsset(model, parseJsonc(decodeTxt(vget(geoPath))), animJson, disp, sz[0] || 16, sz[1] || 16, defaultAnimJson);
        addEntry('assets/guns/' + model + '.json', jsonBlob(baked));
        addEntry('assets/guns/tex/' + model + '.png', pngBlob(texU8));
        // 图标
        var txKey = 'g_' + model;
        var slotRef = cleanRef(disp.slot === undefined ? '' : disp.slot);
        var iconB64 = null;
        if (slotRef && vhas('assets/tacz/textures/' + slotRef + '.png')) iconB64 = await textureIconB64(vget('assets/tacz/textures/' + slotRef + '.png'), 16);
        if (!iconB64) iconB64 = await textureIconB64(texU8, 16);
        icons[txKey] = iconB64 || placeholderB64();
        if (newTextures.indexOf(txKey) < 0) newTextures.push(txKey);
        // HUD
        var hudRef = cleanRef(disp.hud === undefined ? '' : disp.hud);
        var hudRel = '';
        if (hudRef && vhas('assets/tacz/textures/' + hudRef + '.png')) {
          addEntry('assets/guns/hud/' + model + '.png', pngBlob(vget('assets/tacz/textures/' + hudRef + '.png')));
          hudRel = 'guns/hud/' + model + '.png';
        }
        var hudEmptyRef = cleanRef(disp.hud_empty === undefined ? '' : disp.hud_empty);
        var hudEmptyRel = '';
        if (hudEmptyRef && vhas('assets/tacz/textures/' + hudEmptyRef + '.png')) {
          addEntry('assets/guns/hud/' + model + '_empty.png', pngBlob(vget('assets/tacz/textures/' + hudEmptyRef + '.png')));
          hudEmptyRel = 'guns/hud/' + model + '_empty.png';
        }
        // 名称 / 基础 meta
        var nk = (idx && idx.name) || '';
        var nmRaw = pickLangName(nk, (idx && idx.name) || gid);
        var nmClean = addonStripColors(nmRaw) || model;
        var kind = String(idx.type === undefined || idx.type === '' ? 'rifle' : idx.type);
        var rarity = (kind === 'sniper' || kind === 'sniper_rifle' || kind === 'heavy' || kind === 'rpg') ? 'epic'
          : ((kind === 'shotgun' || kind === 'machine_gun' || kind === 'smg') ? 'rare' : 'uncommon');
        var soundDir = cleanRef(disp.animation === undefined ? gid : (disp.animation || gid)).split('/').pop();
        if (!soundDirHas(soundDir)) soundDir = soundDirHas(model) ? model : gid;
        var sndRes = buildGunSoundsAddon(model, disp, animJson, soundDir);
        var item = 'tacz_' + gid;
        if (item in gunItems || baseItems[item] || Object.prototype.hasOwnProperty.call(gunMeta, model)) {
          item = 'tacz_' + model;
          var baseItem = item, n2 = 2;
          while (item in gunItems || baseItems[item]) { item = baseItem + '_' + n2; n2++; }
        }
        var animNames = [];
        try { animNames = Object.keys(baked.anims || {}).sort(); } catch (eAn) {}
        // 注意：Python gun_meta 的 src 为 MODEL_TO_SRC.get(model, gid)
        var metaSrc = (model === 'ai_awp' || model === 'ak47' || model === 'deagle') ? model : gid;
        var metaObj = {
          'item': item, 'model': model, 'src': metaSrc, 'name': nmClean, 'type': kind, 'rarity': rarity,
          'icon': txKey, 'texture': txKey, 'hud': hudRel || '',
          'hudEmpty': hudEmptyRel || '',
          'ammoCountStyle': String(disp.ammo_count_style === undefined ? 'NORMAL' : disp.ammo_count_style).toUpperCase(),
          'ammoId': cleanRef(raw.ammo === undefined ? '' : raw.ammo),
          'ironZoom': roundN(safeNum(disp.iron_zoom === undefined ? 1.2 : disp.iron_zoom, 1.2, 1, 10), 3),
          'modelFov': roundN(safeNum(disp.model_fov === undefined ? 70 : disp.model_fov, 70, 10, 120), 2),
          'zoomFov': roundN(safeNum(disp.zoom_model_fov === undefined ? 45 : disp.zoom_model_fov, 45, 5, 120), 2),
          'adsPreset': cleanRef(disp.ads_preset === undefined || disp.ads_preset === null || disp.ads_preset === '' ? 'renew' : disp.ads_preset),
          'anim': cleanRef(disp.animation === undefined ? gid : (disp.animation || gid)),
          'animSet': animNames,
          'soundDir': soundDir
        };
        for (var stK in stats) metaObj[stK] = stats[stK];
        gunMeta[model] = metaObj;
        gunItems[item] = model;
        sndMap[model] = sndRes.smap;
        sndTl[model] = sndRes.tl;
        defItems[item] = { 'name': nmClean, 'texture': txKey, 'stack': 1, 'rarity': rarity };
      } catch (eG) {
        errors.push(gid + ': ' + ((eG && eG.message) || eG));
      }
      progressCb(gi + 1, gids.length, 'gun');
      if (gi % 4 === 0) await sleep(0);
    }

    // ---------- 2) 配件 ----------
    setPhase('attachments');
    var aids = Object.keys(ownAtts).sort();
    for (var ai = 0; ai < aids.length; ai++) {
      var aid = aids[ai];
      try {
        var aidx = vjson('data/tacz/index/attachments/' + aid + '.json');
        if (!aidx || typeof aidx !== 'object' || Array.isArray(aidx)) throw new Error('index 非对象');
        var adispRef = cleanRef(aidx.display === undefined ? (aid + '_display') : aidx.display);
        var adisp = vjson('assets/tacz/display/attachments/' + adispRef + '.json');
        if (!adisp || typeof adisp !== 'object' || Array.isArray(adisp)) throw new Error('缺少 display');
        var adat = null;
        try { adat = vjson('data/tacz/data/attachments/' + cleanRef(aidx.data === undefined ? (aid + '_data') : aidx.data) + '.json'); } catch (eAd) {}
        if (!adat || typeof adat !== 'object' || Array.isArray(adat)) adat = {};
        var aNk = aidx.name || '';
        var aNameParsed = addonParseLangName(langVal(aNk), aid);
        var aNmPick = pickLangName(aNk, aNameParsed[0] || aid);
        var aNm = addonStripColors(aNmPick) || aid;
        var att = { 'id': aid, 'type': String(aidx.type === undefined || aidx.type === '' ? 'scope' : aidx.type), 'name': aNm, 'color': aNameParsed[1],
          'icon': 'att/' + aid + '.png', 'sort': safeNum(aidx.sort === undefined ? 0 : aidx.sort, 0, -10000, 10000), 'mods': adat };
        if (aidx.builtin_attachment) att.builtin_attachment = true;
        if (aidx.hidden) att.hidden = true;
        var adRef = cleanRef(adisp.adapter === undefined || adisp.adapter === null ? '' : adisp.adapter);
        if (adRef) { var adId = safeId(adRef); if (adId) att.adapter = adId; }
        // 图标：display.slot 可能指向 attachment/slot/... 也可能复用枪械贴图 gun/slot/...，先按完整相对路径找
        var aSlotRef = adisp.slot ? cleanRef(adisp.slot) : '';
        var aSlotName = aSlotRef ? aSlotRef.split('/').pop() : '';
        var aSlotU8 = null, aCands = [];
        if (aSlotRef) aCands.push('assets/tacz/textures/' + aSlotRef + '.png');
        if (aSlotName) aCands.push('assets/tacz/textures/attachment/slot/' + aSlotName + '.png');
        aCands.push('assets/tacz/textures/attachment/slot/' + aid + '.png');
        for (var aci = 0; aci < aCands.length; aci++) if (vhas(aCands[aci])) { aSlotU8 = vget(aCands[aci]); break; }
        if (aSlotU8) addEntry('assets/att/' + aid + '.png', pngBlob(aSlotU8));
        icons['it_' + aid] = aSlotU8 ? ((await textureIconB64(aSlotU8, 16)) || placeholderB64()) : placeholderB64();
        deferredAttTex.push('it_' + aid);
        // 配件物品定义：原版主包 data.items 里每个配件都有 tacz_attachment_<id>，拓展包也必须补上，
        // 否则运行时注册交互会报「没有这个物品」且创造栏配件条目/配方产物缺物品定义。
        var attItemId = 'tacz_attachment_' + aid;
        if (!defItems[attItemId]) defItems[attItemId] = { 'name': aNm || aid, 'texture': 'it_' + aid, 'stack': 64, 'rarity': 'common' };
        // 3D
        var aMeta = { 'adapter': adisp.adapter || null, 'show_mount': adisp.show_mount === undefined ? true : !!adisp.show_mount,
          'muzzle_flash_offset': safeNum(adisp.muzzle_flash_offset === undefined ? 0.0 : adisp.muzzle_flash_offset, 0.0, -100, 100) };
        if (adisp.model) {
          var amref = cleanRef(adisp.model);
          if (amref.indexOf('tacz/') === 0) amref = amref.slice(5);
          var ageoPath = 'assets/tacz/geo_models/' + amref + '.json';
          var atref = cleanRef(adisp.texture === undefined ? '' : adisp.texture);
          var atexPath = 'assets/tacz/textures/' + atref + '.png';
          if (vhas(ageoPath) && atref && vhas(atexPath)) {
            var atexU8 = vget(atexPath), asz = readPngSize(atexU8);
            var bakedAtt = bakeAtt3d(aid, adisp, parseJsonc(decodeTxt(vget(ageoPath))), asz[0] || 16, asz[1] || 16, true);
            var aj = bakedAtt.j, am = bakedAtt.meta || {};
            for (var amk in am) if (!Object.prototype.hasOwnProperty.call(aMeta, amk)) aMeta[amk] = am[amk];
            addEntry('assets/att3d/' + aid + '.json', jsonBlob(aj));
            addEntry('assets/att3d/tex/' + aid + '.png', pngBlob(atexU8));
            // 包内没有配件 slot 图标时，用配件 3D 模型+贴图渲染一个备用图标，避免改枪/创造栏图标缺失
            if (!aSlotU8 && aj && aj.n) {
              try {
                var aDecIcon = pngDecodeRGBA(atexU8);
                if (aDecIcon) {
                  var aQuads = [];
                  for (var aqi = 0; aqi < aj.n; aqi++) {
                    var aqp = [], aquv = [];
                    for (var aqj = 0; aqj < 4; aqj++) {
                      var ab = (aqi * 4 + aqj) * 3, auv = (aqi * 4 + aqj) * 2;
                      aqp.push([aj.verts[ab], aj.verts[ab+1], aj.verts[ab+2]]);
                      aquv.push([aj.uvs[auv], aj.uvs[auv+1]]);
                    }
                    aQuads.push({ p: aqp, uv: aquv, tex: aDecIcon });
                  }
                  var aIcon64 = _rasterQuadsIconB64(aQuads, true, 64, 3, true, 40);
                  var aDec64 = aIcon64 ? pngDecodeRGBA(dataB64ToU8(aIcon64)) : null;
                  if (aDec64) {
                    icons['it_' + aid] = pngResizeToB64(aDec64, 16) || placeholderB64();
                    addEntry('assets/att/' + aid + '.png', new Blob([dataB64ToU8(aIcon64)], { type: 'image/png' }));
                  }
                }
              } catch (eAI) {}
            }
          }
        }
        deltaAtt[aid] = att;
        deltaAtt3d[aid] = aMeta;
      } catch (eAt) {
        errors.push('att ' + aid + ': ' + ((eAt && eAt.message) || eAt));
      }
      if (ai % 4 === 0) await sleep(0);
    }
    progressCb(Object.keys(ownAtts).length, Object.keys(ownAtts).length, 'att');

    // ---------- 2b) 导轨适配器 ----------
    var saids = Object.keys(ownAdapters).sort();
    if (saids.length) {
      function resolveTag(tag, depth) {
        depth = depth || 0;
        if (depth > 12) return [];
        tag = String(tag || '').replace(/#tacz:/g, '').replace(/tacz:/g, '');
        var tp = 'data/tacz/tacz_tags/attachments/' + tag + '.json';
        var out = [];
        var arrT = null;
        if (vhas(tp)) { try { arrT = vjson(tp); } catch (eTag0) { arrT = null; } }
        else if (baseRef.tags && Object.prototype.hasOwnProperty.call(baseRef.tags, tag)) arrT = baseRef.tags[tag];
        if (true) {
          var arr = arrT;
          if (Array.isArray(arr)) {
            for (var ti = 0; ti < arr.length; ti++) {
              var ref = arr[ti];
              if (typeof ref !== 'string') continue;
              if (ref.charAt(0) === '#') {
                var sub = resolveTag(ref, depth + 1);
                for (var si = 0; si < sub.length; si++) out.push(sub[si]);
              } else {
                var sid = safeId(ref.replace(/^tacz:/, ''));
                if (sid) out.push(sid);
              }
            }
          }
        }
        return out;
      }
      for (var sai = 0; sai < saids.length; sai++) {
        var said = saids[sai];
        try {
          var saIdx = vjson('data/tacz/index/slot_adapters/' + said + '.json');
          if (!saIdx || typeof saIdx !== 'object') throw new Error('index 非对象');
          var saDispRef = cleanRef(saIdx.display === undefined ? (said + '_adapter_display') : saIdx.display);
          var saDisp = vjson('assets/tacz/display/slot_adapters/' + saDispRef + '.json');
          if (!saDisp || typeof saDisp !== 'object') saDisp = {};
          var saNameKey = saIdx.name === undefined ? ('tacz.slot_adapter.' + said + '.name') : saIdx.name;
          var saNm = addonParseLangName(langVal(saNameKey), addonCleanText(saNameKey) || said)[0];
          if (saNm === saNameKey) {
            saNm = String(said).split('_').map(function (w) { return w ? w.charAt(0).toUpperCase() + w.slice(1) : w; }).join(' ');
          }
          var saIconKey = 'it_adapter_' + said;
          var saMref = cleanRef(saDisp.model === undefined ? '' : saDisp.model);
          if (saMref.indexOf('tacz/') === 0) saMref = saMref.slice(5);
          var saTref = cleanRef(saDisp.texture === undefined ? '' : saDisp.texture);
          var saGeoPath = saMref ? ('assets/tacz/geo_models/' + saMref + '.json') : '';
          var saTexPath = saTref ? ('assets/tacz/textures/' + saTref + '.png') : '';
          var saMeshKey = '';
          if (saGeoPath && vhas(saGeoPath) && saTexPath && vhas(saTexPath)) {
            try {
              var saTexU8 = vget(saTexPath), saSz = readPngSize(saTexU8);
              var saMesh = _adapterMesh(parseJsonc(decodeTxt(vget(saGeoPath))), saSz[0] || 16, saSz[1] || 16);
              if (saMesh) {
                addEntry('assets/att3d/adapter_' + said + '.json', jsonBlob(saMesh));
                addEntry('assets/att3d/tex/adapter_' + said + '.png', pngBlob(saTexU8));
                saMeshKey = 'adapter_' + said;
                var saDec = pngDecodeRGBA(saTexU8);
                if (saDec) {
                  var saQuads = [];
                  for (var sqi = 0; sqi < saMesh.n; sqi++) {
                    var sqp = [], squv = [];
                    for (var sqj = 0; sqj < 4; sqj++) {
                      var sb = (sqi * 4 + sqj) * 3, su = (sqi * 4 + sqj) * 2;
                      sqp.push([saMesh.verts[sb], saMesh.verts[sb+1], saMesh.verts[sb+2]]);
                      squv.push([saMesh.uvs[su], saMesh.uvs[su+1]]);
                    }
                    saQuads.push({ p: sqp, uv: squv, tex: saDec });
                  }
                  var icon64 = _rasterQuadsIconB64(saQuads, true, 64, 3, true, 40);
                  var dec64 = pngDecodeRGBA(dataB64ToU8(icon64));
                  icons[saIconKey] = dec64 ? (pngResizeToB64(dec64, 16) || placeholderB64()) : placeholderB64();
                } else icons[saIconKey] = placeholderB64();
              }
            } catch (eSAB) { icons[saIconKey] = icons[saIconKey] || placeholderB64(); }
          }
          if (!icons[saIconKey]) icons[saIconKey] = placeholderB64();
          var saAllowed = [];
          var saAllowedRefs = Array.isArray(saIdx.allowed_attachments) ? saIdx.allowed_attachments : [];
          for (var sar = 0; sar < saAllowedRefs.length; sar++) {
            var refA = saAllowedRefs[sar];
            if (typeof refA !== 'string') continue;
            if (refA.charAt(0) === '#') {
              var rts = resolveTag(refA, 0);
              for (var rti = 0; rti < rts.length; rti++) if (saAllowed.indexOf(rts[rti]) < 0) saAllowed.push(rts[rti]);
            } else {
              var saAid = safeId(refA.replace(/^tacz:/, ''));
              if (saAid && saAllowed.indexOf(saAid) < 0) saAllowed.push(saAid);
            }
          }
          var mo = Array.isArray(saDisp.mount_offset) ? saDisp.mount_offset : [];
          var saMount = [];
          for (var moi = 0; moi < 3; moi++) saMount.push(safeNum(moi < mo.length ? mo[moi] : 0, 0, -100, 100));
          deltaAdapters[said] = { 'id': said, 'item': 'tacz_adapter_' + said, 'name': saNm, 'texture': saIconKey,
            'sort': safeNum(saIdx.sort === undefined ? 0 : saIdx.sort, 0, -10000, 10000), 'slot': saIdx.slot === undefined ? 'scope' : saIdx.slot,
            'allowed': saAllowed, 'mount': saMount, 'mesh': saMeshKey };
          deltaAtt3d['adapter_' + said] = { 'adapter': null, 'show_mount': false, 'slot_adapter': said };
          var saTx = deltaAdapters[said]['texture'];
          if (newTextures.indexOf(saTx) < 0) newTextures.push(saTx);
          var saItem = deltaAdapters[said]['item'];
          defItems[saItem] = { 'name': saNm || said, 'texture': saTx, 'stack': 64, 'rarity': 'uncommon' };
        } catch (eSA) {
          errors.push('adapter ' + said + ': ' + ((eSA && eSA.message) || eSA));
        }
      }
    }

    // ---------- 3) 弹药 ----------
    var ammoIds = Object.keys(ownAmmo).sort();
    for (var ami = 0; ami < ammoIds.length; ami++) {
      var ammoId = ammoIds[ami];
      try {
        var amIdx = vjson('data/tacz/index/ammo/' + ammoId + '.json');
        if (!amIdx || typeof amIdx !== 'object' || Array.isArray(amIdx)) amIdx = {};
        var amDispRef = cleanRef(amIdx.display === undefined ? (ammoId + '_display') : amIdx.display);
        var amDisp = null;
        try { amDisp = vjson('assets/tacz/display/ammo/' + amDispRef + '.json'); } catch (eAmD) {}
        if (!amDisp || typeof amDisp !== 'object') amDisp = {};
        var amNk = amIdx.name || '';
        var amParsed = addonParseLangName(langVal(amNk) || addonCleanText(amNk) || ammoId, ammoId);
        var amNm = addonStripColors(pickLangName(amNk, amParsed[0] || ammoId)) || ammoId;
        var amStack = safeInt(amIdx.stack_size === undefined ? 60 : amIdx.stack_size, 60, 1, 64);
        var amSlotRef = (amDisp.slot ? amDisp.slot : '') || ('tacz:ammo/slot/' + ammoId);
        var amSpRef = cleanRef(amSlotRef);
        if (amSpRef.indexOf('tacz/') === 0) amSpRef = amSpRef.slice(5);
        var amSpPath = 'assets/tacz/textures/' + amSpRef + '.png';
        var amTexKey = 'ammo_' + ammoId;
        if (vhas(amSpPath)) {
          icons[amTexKey] = (await textureIconB64(vget(amSpPath), 16)) || placeholderB64();
        } else icons[amTexKey] = placeholderB64();
        if (newTextures.indexOf(amTexKey) < 0) newTextures.push(amTexKey);
        deltaAmmo[ammoId] = { 'id': ammoId, 'item': 'tacz_ammo_' + ammoId, 'name': amNm, 'color': amParsed[1], 'stack': amStack,
          'texture': amTexKey, 'sort': safeNum(amIdx.sort === undefined ? 0 : amIdx.sort, 0, -10000, 10000) };
        defItems[deltaAmmo[ammoId]['item']] = { 'name': amNm, 'texture': amTexKey, 'stack': amStack, 'rarity': 'common' };
      } catch (eAm) {
        errors.push('ammo ' + ammoId + ': ' + ((eAm && eAm.message) || eAm));
      }
    }

    // ---------- 4) 配方 ----------
    var have = {};
    var recipeFiles = [];
    for (var rri = 0; rri < roots.length; rri++) {
      var rroot = roots[rri], rpre = rroot.length;
      for (var rk2 in afiles) {
        if (rroot && rk2.indexOf(rroot) !== 0) continue;
        var rrel = rk2.slice(rpre);
        var rmm = /^data\/([^\/]+)\/recipes\/(gun|attachments|ammo)\/([^\/]+)\.json$/.exec(rrel);
        if (rmm) recipeFiles.push({ key: rk2, ns: rmm[1], sub: rmm[2], file: rmm[3] });
      }
    }
    var _subRank = { 'gun': 0, 'attachments': 1, 'ammo': 2 };
    recipeFiles.sort(function (a, b) {
      var ra = _subRank[a.sub] || 0, rb = _subRank[b.sub] || 0;
      if (ra !== rb) return ra - rb;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    for (var rfi = 0; rfi < recipeFiles.length; rfi++) {
      try {
        var rf = recipeFiles[rfi];
        var rr = ajsonKey(rf.key, rf.ns);
        if (!rr || typeof rr !== 'object' || Array.isArray(rr)) continue;
        var resObj = (rr.result && typeof rr.result === 'object' && !Array.isArray(rr.result)) ? rr.result : {};
        var rid = String(resObj.id || '').split(':').pop();
        if (!rid) continue;
        var exact = addonExactIngredients(rr.materials);
        if (!exact.length) continue;
        var sub = rf.sub, rItem = '', rStation = '', rIcon = '', rNm = '';
        if (sub === 'gun') {
          var hit = null;
          for (var gmK in gunMeta) { if (gmK === rid || gunMeta[gmK].src === rid) { hit = gmK; break; } }
          if (!hit) continue;
          var hmeta = gunMeta[hit];
          rItem = hmeta.item; rStation = 'gun'; rIcon = hmeta.texture; rNm = hmeta.name;
        } else if (sub === 'ammo') {
          if (!deltaAmmo[rid]) continue;
          rItem = deltaAmmo[rid].item; rStation = 'ammo'; rIcon = deltaAmmo[rid].texture; rNm = deltaAmmo[rid].name;
        } else {
          if (!deltaAtt[rid]) continue;
          rItem = 'tacz_attachment_' + rid; rStation = 'att'; rIcon = 'it_' + rid; rNm = deltaAtt[rid].name;
        }
        if (!rItem || have[rItem]) continue;
        have[rItem] = 1;
        deltaRecipes.push({ 'station': rStation, 'result': rItem, 'count': 1, 'name': rNm || rItem, 'icon': rIcon || '', 'group': '', 'ingredients': exact });
      } catch (eRec) {}
    }
    for (var daK in deltaAdapters) {
      var daA = deltaAdapters[daK];
      var daItem = daA.item || ('tacz_adapter_' + daK);
      if (!have[daItem]) {
        have[daItem] = 1;
        deltaRecipes.push({ 'station': 'gun', 'result': daItem, 'count': 1, 'name': daA.name || daK,
          'icon': daA.texture || ('it_adapter_' + daK), 'group': '', 'ingredients': [{ 'key': 'iron_ingot', 'count': 1 }, { 'key': 'glass', 'count': 1 }] });
      }
    }

    // ---------- 5) 近战武器 ----------
    var meleeIds = Object.keys(ownMelee).sort();
    if (meleeIds.length) {
      var copiedMelee = {};
      function copyMeleeSnd(rel) {
        rel = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (rel.split('/').indexOf('..') >= 0 || !Object.prototype.hasOwnProperty.call(sndIndex, rel)) return null;
        if (!Object.prototype.hasOwnProperty.call(copiedMelee, rel)) {
          recordSndRel(rel);
          copiedMelee[rel] = 'audio/' + rel + '.ogg';
        }
        return copiedMelee[rel];
      }
      function resolveMeleeSnd(effect, wid) {
        if (effect && typeof effect === 'object') effect = effect.effect;
        if (typeof effect !== 'string' || !effect.trim()) return null;
        var raw = effect.trim().replace(/\\/g, '/');
        if (raw.indexOf('tacz_sounds/') === 0) raw = raw.slice('tacz_sounds/'.length);
        if (raw.indexOf(':') >= 0) raw = raw.split(':').slice(1).join(':');
        raw = raw.replace(/^\/+/, '');
        if (/\.ogg$/i.test(raw)) raw = raw.slice(0, -4);
        var cands = [raw];
        if (raw.indexOf('melee/') !== 0) cands.push('melee/' + raw);
        if (wid) cands.push('melee/' + wid + '/' + raw.split('/').pop());
        for (var i = 0; i < cands.length; i++) {
          if (Object.prototype.hasOwnProperty.call(sndIndex, cands[i])) {
            var got = copyMeleeSnd(cands[i]);
            if (got) return got;
          }
        }
        return null;
      }
      for (var mvi = 0; mvi < meleeIds.length; mvi++) {
        var wid = meleeIds[mvi], mns = ownMelee[wid];
        try {
          var idxKey = null;
          for (var mri = 0; mri < roots.length; mri++) {
            var ck = roots[mri] + 'data/' + mns + '/index/melee/' + wid + '.json';
            if (afiles[ck]) { idxKey = ck; break; }
          }
          if (!idxKey) continue;
          var idxAll = ajsonKey(idxKey, mns) || {};
          var ix = (idxAll.data && typeof idxAll.data === 'object' && !Array.isArray(idxAll.data)) ? idxAll.data : idxAll;
          var mdispPath = 'assets/tacz/display/melee/' + wid + '.json';
          if (!vhas(mdispPath)) { errors.push('melee ' + wid + ': 缺少 display/melee/' + wid + '.json'); continue; }
          var mdisp = vjson(mdispPath);
          if (!mdisp || typeof mdisp !== 'object') mdisp = {};
          var ar = String(mdisp.animation || '').trim();
          var arRef = ar ? (ar.indexOf(':') >= 0 ? ar.split(':').slice(1).join(':') : ar) : '';
          arRef = arRef.replace(/^\/+|\/+$/g, '');
          var fam = arRef ? arRef.split('/').pop() : wid;
          function stripRef(v, ext) {
            var ref = String(v === undefined || v === null ? '' : v).trim().replace(/\\/g, '/');
            if (ref.indexOf(':') >= 0) ref = ref.split(':').slice(1).join(':');
            ref = ref.replace(/^\/+/, '');
            if (ext && ref.toLowerCase().slice(-ext.length) === ext) ref = ref.slice(0, -ext.length);
            return ref;
          }
          var geoRel = stripRef(mdisp.model, '.json');
          var texRel = stripRef(mdisp.texture, '.png');
          var slotRel = stripRef(mdisp.slot_texture, '.png');
          var geoCands = [];
          if (geoRel) { geoCands.push('assets/tacz/geo_models/' + geoRel + '.json'); geoCands.push('assets/tacz/' + geoRel + '.json'); }
          geoCands.push('assets/tacz/geo_models/melee/' + wid + '_geo.json');
          geoCands.push('assets/tacz/geo_models/melee/' + wid + '.geo.json');
          geoCands.push('assets/tacz/geo_models/melee/' + wid + '.json');
          var texCands = [];
          if (texRel) {
            texCands.push('assets/tacz/textures/' + texRel + '.png');
            if (texRel.indexOf('textures/') === 0) texCands.push('assets/tacz/' + texRel + '.png');
          }
          texCands.push('assets/tacz/textures/melee/' + wid + '_uv.png');
          texCands.push('assets/tacz/textures/melee/' + fam + '_uv.png');
          texCands.push('assets/tacz/textures/melee/' + wid + '.png');
          var animCands = [];
          if (arRef) { animCands.push('assets/tacz/animations/' + arRef + '.animation.json'); animCands.push('assets/tacz/animations/' + arRef + '.gltf'); }
          animCands.push('assets/tacz/animations/melee/' + fam + '.animation.json'); animCands.push('assets/tacz/animations/melee/' + fam + '.gltf');
          animCands.push('assets/tacz/animations/melee/' + wid + '.animation.json'); animCands.push('assets/tacz/animations/melee/' + wid + '.gltf');
          var geoPath = null, texPath = null, animPathM = null;
          for (var gci = 0; gci < geoCands.length; gci++) if (vhas(geoCands[gci])) { geoPath = geoCands[gci]; break; }
          for (var tci = 0; tci < texCands.length; tci++) if (vhas(texCands[tci])) { texPath = texCands[tci]; break; }
          for (var aci2 = 0; aci2 < animCands.length; aci2++) if (vhas(animCands[aci2])) { animPathM = animCands[aci2]; break; }
          if (!geoPath || !texPath) {
            var miss = [];
            if (!geoPath) miss.push('模型（model=' + (mdisp.model || (wid + '_geo')) + '）');
            if (!texPath) miss.push('贴图（texture=' + (mdisp.texture || (wid + '_uv')) + '）');
            errors.push('melee ' + wid + ': 缺少' + miss.join('、'));
            continue;
          }
          var mModel = (mns === 'delta_wt') ? ('knife_df_' + wid) : ('knife_' + mns.toLowerCase().replace(/[^a-z0-9_]/g, '_') + '_' + wid);
          var mItem = 'tacz_' + mModel;
          var mnk = idxAll.name || '';
          var mNmRaw = pickLangName(mnk, ix.name || wid);
          var mNm = addonStripColors(mNmRaw) || wid;
          var mtexU8 = vget(texPath), msz = readPngSize(mtexU8);
          var mAnimJson = null;
          try { if (animPathM) mAnimJson = vjson(animPathM); } catch (eMA) { mAnimJson = null; }
          var mBaked = bakeGunAsset(mModel, parseJsonc(decodeTxt(vget(geoPath))), mAnimJson, mdisp, msz[0] || 16, msz[1] || 16);
          addEntry('assets/guns/' + mModel + '.json', jsonBlob(mBaked));
          addEntry('assets/guns/tex/' + mModel + '.png', pngBlob(mtexU8));
          // 物品栏图标：裁透明边等比居中塞进 16x16
          var iconCands = [];
          if (slotRel) {
            iconCands.push('assets/tacz/textures/' + slotRel + '.png');
            if (slotRel.indexOf('textures/') === 0) iconCands.push('assets/tacz/' + slotRel + '.png');
          }
          iconCands.push('assets/tacz/textures/melee/slot/' + wid + '.png');
          iconCands.push('assets/tacz/textures/melee/' + wid + '_slot.png');
          var mIconPath = null;
          for (var mii = 0; mii < iconCands.length; mii++) if (vhas(iconCands[mii])) { mIconPath = iconCands[mii]; break; }
          icons[mModel] = mIconPath ? (makeKnifeIconB64(vget(mIconPath)) || placeholderB64()) : placeholderB64();
          if (newTextures.indexOf(mModel) < 0) newTextures.push(mModel);
          // 音效
          var mSmap = {};
          var dsounds = (mdisp.sounds && typeof mdisp.sounds === 'object' && !Array.isArray(mdisp.sounds)) ? mdisp.sounds : {};
          var dKeys = ['draw', 'put_away', 'inspect', 'inspect_empty', 'shoot', 'melee_1', 'melee_2', 'melee_3'];
          for (var dki = 0; dki < dKeys.length; dki++) {
            var dk = dKeys[dki];
            if (Object.prototype.hasOwnProperty.call(dsounds, dk)) {
              var gotS = resolveMeleeSnd(dsounds[dk], wid);
              if (gotS) mSmap[dk] = gotS;
            }
          }
          var rawAnim = {};
          try { if (mAnimJson && typeof mAnimJson === 'object') { var anProbe = (mAnimJson.animations && typeof mAnimJson.animations === 'object') ? mAnimJson.animations : {}; rawAnim = anProbe; } } catch (eRan) { rawAnim = {}; }
          var mTl = {};
          for (var man in rawAnim) {
            var mad = rawAnim[man];
            if (!mad || typeof mad !== 'object' || Array.isArray(mad)) continue;
            if (!(man === 'draw' || man === 'put_away' || man === 'inspect' || man === 'static_idle' || man === 'melee_1' || man === 'melee_2' || man === 'melee_3' || man.indexOf('inspect') === 0 || man.indexOf('melee') === 0)) continue;
            var mse = mad.sound_effects;
            if (!mse || typeof mse !== 'object' || Array.isArray(mse)) continue;
            var mcues = [];
            for (var mtk in mse) {
              var mt = Number(mtk);
              if (!isFinite(mt)) continue;
              var mv = mse[mtk];
              var mp = resolveMeleeSnd(mv, wid);
              if (!mp) continue;
              var mvol = 1.0;
              if (mv && typeof mv === 'object') { try { mvol = Math.max(0.0, Math.min(2.0, safeNum(mv.volume === undefined ? 1.0 : mv.volume, 1.0, -1e9, 1e9))); } catch (eMv) { mvol = 1.0; } }
              mcues.push([roundN(mt, 3), mp, roundN(mvol, 3)]);
            }
            if (mcues.length) { mcues.sort(function (a, b) { return a[0] - b[0]; }); mTl[man] = mcues; }
          }
          var mFb = [['draw', 'draw'], ['put_away', 'put_away'], ['inspect', 'inspect'], ['shoot', 'melee_1']];
          for (var mfi = 0; mfi < mFb.length; mfi++) {
            var mk2 = mFb[mfi][0], man2 = mFb[mfi][1];
            if (!Object.prototype.hasOwnProperty.call(mSmap, mk2) && mTl[man2] && mTl[man2].length) mSmap[mk2] = mTl[man2][0][1];
          }
          // 近战数值
          var atk = (ix.attack && typeof ix.attack === 'object' && !Array.isArray(ix.attack)) ? ix.attack : {};
          var lf = (atk.attack_left && typeof atk.attack_left === 'object' && !Array.isArray(atk.attack_left)) ? atk.attack_left : {};
          var rt = (atk.attack_right && typeof atk.attack_right === 'object' && !Array.isArray(atk.attack_right)) ? atk.attack_right : {};
          var hb = (lf.hitbox && typeof lf.hitbox === 'object' && !Array.isArray(lf.hitbox)) ? lf.hitbox : {};
          var rhb = (rt.hitbox && typeof rt.hitbox === 'object' && !Array.isArray(rt.hitbox)) ? rt.hitbox : {};
          var attrs = (ix.attributes && typeof ix.attributes === 'object' && !Array.isArray(ix.attributes)) ? ix.attributes : {};
          var dmgRaw = attrs['generic.attack_damage'];
          if (dmgRaw === undefined) dmgRaw = attrs['minecraft:generic.attack_damage'];
          if (dmgRaw === undefined) dmgRaw = 6;
          var mdmg = Number(dmgRaw); if (!isFinite(mdmg)) mdmg = 6; mdmg = Math.round(mdmg * 100) / 100;
          // 配方材料
          var ings = [];
          var recKey = null;
          for (var rci = 0; rci < roots.length; rci++) {
            var rkk = roots[rci] + 'data/' + mns + '/recipes/melee/' + wid + '.json';
            if (afiles[rkk]) { recKey = rkk; break; }
          }
          if (recKey) { try { var rrM = ajsonKey(recKey, mns) || {}; ings = addonExactIngredients(rrM.materials); } catch (eRm) { ings = []; } }
          var mRec = { 'id': wid, 'item': mItem, 'model': mModel, 'texture': mModel, 'name': mNm, 'cn': mNm, 'icon': mModel,
            'dmg': mdmg, 'drawT': safeInt(ix.draw_time === undefined || ix.draw_time === null || ix.draw_time === 0 ? 18 : ix.draw_time, 18, -1e9, 1e9),
            'left': { 'factor': lf.factor === undefined ? 1 : lf.factor, 'cooldown': lf.cooldown === undefined ? 10 : lf.cooldown,
              'delay': lf.delay === undefined ? 3 : lf.delay, 'range': hb.max_range === undefined ? 3 : hb.max_range,
              'angle': hb.max_angle === undefined ? 60 : hb.max_angle, 'kb': lf.knockback === undefined ? 0.1 : lf.knockback },
            'right': { 'factor': rt.factor === undefined ? 1.5 : rt.factor, 'cooldown': rt.cooldown === undefined ? 20 : rt.cooldown,
              'delay': rt.delay === undefined ? 4 : rt.delay, 'range': rhb.max_range === undefined ? 3 : rhb.max_range,
              'angle': rhb.max_angle === undefined ? 45 : rhb.max_angle, 'kb': rt.knockback === undefined ? 0.15 : rt.knockback },
            'ings': ings, 'snd': mSmap, 'tl': mTl, 'src': mns };
          deltaMelee.push(mRec);
          defItems[mItem] = { 'name': mNm, 'texture': mModel, 'stack': 1, 'rarity': 'rare' };
          if (ings.length) deltaRecipes.push({ 'station': 'gun', 'result': mItem, 'count': 1, 'name': mNm, 'icon': mModel, 'group': '近战武器', 'ingredients': ings });
          if (Object.keys(mSmap).length) sndMap[mModel] = mSmap;
          if (Object.keys(mTl).length) sndTl[mModel] = mTl;
        } catch (eM) {
          errors.push('melee ' + wid + ': ' + ((eM && eM.message) || eM));
        }
        progressCb(mvi + 1, meleeIds.length, 'melee');
        if (mvi % 4 === 0) await sleep(0);
      }
    }

    // 汇总复制的音效文件
    for (var csi = 0; csi < copiedSndOrder.length; csi++) {
      var srel = copiedSndOrder[csi];
      if (Object.prototype.hasOwnProperty.call(sndIndex, srel)) {
        var su8 = sndBytesByKey(sndIndex[srel]);
        if (su8) addEntry('assets/audio/' + srel + '.ogg', audioBlob(su8)); // 官方基础音效已在官方缓存中，无需重复写入
      }
    }
    // 包标题
    var packTitle = '';
    try {
      var giObj = null;
      for (var pri = 0; pri < roots.length; pri++) {
        var prroot = roots[pri], prpre = prroot.length;
        for (var pkey in afiles) {
          if (prroot && pkey.indexOf(prroot) !== 0) continue;
          var prel = pkey.slice(prpre);
          var pim = /^assets\/([^\/]+)\/gunpack_info\.json$/i.exec(prel);
          if (pim) { try { giObj = ajsonKey(pkey, pim[1]); } catch (eGi) {} }
        }
      }
      if (giObj && typeof giObj === 'object') {
        var rawNm = String(giObj.name || giObj.pack_name || '');
        if (rawNm) {
          var picked = pickLangName(rawNm, '');
          if (picked && picked !== rawNm) packTitle = picked;
          else if (rawNm.indexOf('.') >= 0) packTitle = '';
          else packTitle = rawNm;
        }
      }
    } catch (eTitle) {}

    // 去重 entries（后者覆盖）
    var emap = {}, eorder = [];
    for (var ei = 0; ei < entries.length; ei++) {
      var ep = entries[ei][0];
      if (!emap[ep]) eorder.push(ep);
      emap[ep] = entries[ei][1];
    }
    var finalEntries = [];
    for (var eoi = 0; eoi < eorder.length; eoi++) finalEntries.push([eorder[eoi], emap[eorder[eoi]]]);
    deferredAttTex.sort();
    for (var dti = 0; dti < deferredAttTex.length; dti++) {
      if (newTextures.indexOf(deferredAttTex[dti]) < 0) newTextures.push(deferredAttTex[dti]);
    }
    // 保证 def.textures 的每个名字都有图标
    for (var nti = 0; nti < newTextures.length; nti++) {
      var tnm = newTextures[nti];
      if (!icons[tnm]) icons[tnm] = placeholderB64();
    }
    var delta = {
      'def': { 'textures': newTextures, 'items': defItems, 'creativeTabs': [], 'recipes': [] },
      'meta': { 'gunMeta': gunMeta, 'gunItems': gunItems, 'sndMap': sndMap, 'sndTl': sndTl,
        'att': deltaAtt, 'att3d': deltaAtt3d, 'adapters': deltaAdapters, 'ammo': deltaAmmo,
        'ammoItems': {}, 'ammoStack': {}, 'ammoName': {}, 'recipeUi': deltaRecipes, 'melee': deltaMelee },
      'icons': icons,
      'info': { 'name': packTitle, 'gunCount': Object.keys(gunMeta).length, 'attCount': Object.keys(deltaAtt).length,
        'ammoCount': Object.keys(deltaAmmo).length, 'meleeCount': deltaMelee.length,
        'recipeCount': deltaRecipes.length, 'errors': errors.slice(0, 30) }
    };
    for (var amK in deltaAmmo) {
      var aa = deltaAmmo[amK];
      delta.meta.ammoItems[amK] = aa.item;
      delta.meta.ammoStack[amK] = aa.stack === undefined ? 60 : aa.stack;
      delta.meta.ammoName[aa.item] = aa.name;
    }
    return { delta: delta, entries: finalEntries, errors: errors, info: delta.info };
  }
  // 近战图标：裁剪透明边后等比居中放进 16x16（与 Python _make_knife_icon 对齐）
  function makeKnifeIconB64(u8) {
    try {
      var dec = pngDecodeRGBA(u8);
      if (!dec) return null;
      var w = dec.w, h = dec.h, d = dec.data;
      var x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < x0 || y1 < y0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; }
      var cw = x1 - x0 + 1, ch = y1 - y0 + 1;
      var sc = Math.min(16.0 / Math.max(1, cw), 16.0 / Math.max(1, ch));
      var nw = Math.max(1, Math.round(cw * sc)), nh = Math.max(1, Math.round(ch * sc));
      var out = new Uint8Array(16 * 16 * 4);
      var ox = Math.floor((16 - nw) / 2), oy = Math.floor((16 - nh) / 2);
      for (var dy = 0; dy < nh; dy++) for (var dx = 0; dx < nw; dx++) {
        var sx0 = x0 + dx * cw / nw, sx1 = x0 + (dx + 1) * cw / nw, sy0 = y0 + dy * ch / nh, sy1 = y0 + (dy + 1) * ch / nh;
        var xa = Math.floor(sx0), xb = Math.max(xa + 1, Math.ceil(sx1)), ya = Math.floor(sy0), yb = Math.max(ya + 1, Math.ceil(sy1));
        if (xb > x1 + 1) xb = x1 + 1; if (yb > y1 + 1) yb = y1 + 1;
        var sr = 0, sg = 0, sb = 0, sa = 0, wsum = 0;
        for (var py = ya; py < yb; py++) {
          var wy = Math.min(py + 1, sy1) - Math.max(py, sy0); if (wy <= 0) continue;
          for (var pxx = xa; pxx < xb; pxx++) {
            var wx = Math.min(pxx + 1, sx1) - Math.max(pxx, sx0); if (wx <= 0) continue;
            var wt = wx * wy, si = (py * w + pxx) * 4, al = d[si + 3];
            sr += d[si] * al * wt; sg += d[si + 1] * al * wt; sb += d[si + 2] * al * wt; sa += al * wt; wsum += wt;
          }
        }
        var oi = ((oy + dy) * 16 + (ox + dx)) * 4;
        if (wsum > 0 && sa > 0) {
          out[oi] = Math.round(sr / sa); out[oi + 1] = Math.round(sg / sa); out[oi + 2] = Math.round(sb / sa); out[oi + 3] = Math.round(sa / wsum);
        }
      }
      return encodePngRGBA(out, 16, 16);
    } catch (eK) { return null; }
  }

  var mask = null, els = null, currentKind = 'official', busy = false;
  var crawlTimer = null, crawlVal = 0;

  function buildModal() {
    if (mask) return;
    mask = document.createElement('div');
    mask.id = 'tacz-import-mask';
    mask.style.cssText = 'position:fixed;inset:0;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,.7);z-index:2147483000;display:none;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;';
    mask.innerHTML = '' +
      '<div id="tacz-imp-box" style="background:#1e1e1e;color:#f0f0f0;border:2px solid #777;border-radius:10px;max-width:480px;width:92%;max-height:90%;overflow:auto;padding:16px 16px 14px;box-shadow:0 10px 40px rgba(0,0,0,.6);">' +
      '<div id="tacz-imp-title" style="font-size:17px;font-weight:bold;margin-bottom:8px;color:#fff;"></div>' +
      '<div id="tacz-imp-desc" style="font-size:12px;line-height:1.7;color:#c8c8c8;white-space:pre-line;"></div>' +
      '<input id="tacz-imp-file" type="file" style="display:block;width:100%;margin:12px 0 8px;font-size:13px;color:#ddd;background:#2a2a2a;border:1px solid #555;border-radius:6px;padding:8px;box-sizing:border-box;">' +
      '<label style="display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:1.5;margin:6px 0 4px;cursor:pointer;color:#e6e6e6;">' +
      '<input id="tacz-imp-check" type="checkbox" style="width:18px;height:18px;flex:none;margin-top:1px;accent-color:#4caf50;">' +
      '<span id="tacz-imp-checktext"></span></label>' +
      '<div id="tacz-imp-steps" style="display:none;margin:10px 0 2px;">' +
      '<div style="display:flex;justify-content:space-between;font-size:12px;line-height:1.5;color:#e6e6e6;"><span id="tacz-imp-l1"></span><span id="tacz-imp-p1">0%</span></div>' +
      '<div style="height:8px;background:#333;border:1px solid #555;border-radius:4px;overflow:hidden;margin:3px 0 8px;"><div id="tacz-imp-b1" style="height:100%;width:0%;background:#4caf50;transition:width .1s linear;"></div></div>' +
      '<div style="display:flex;justify-content:space-between;font-size:12px;line-height:1.5;color:#e6e6e6;"><span id="tacz-imp-l2"></span><span id="tacz-imp-p2">0%</span></div>' +
      '<div style="height:8px;background:#333;border:1px solid #555;border-radius:4px;overflow:hidden;margin:3px 0 0;"><div id="tacz-imp-b2" style="height:100%;width:0%;background:#4caf50;transition:width .1s linear;"></div></div>' +
      '</div>' +
      '<div id="tacz-imp-status" style="min-height:22px;margin-top:8px;font-size:12px;line-height:1.6;white-space:pre-wrap;color:#ffd060;"></div>' +
      '<div style="display:flex;gap:10px;margin-top:10px;">' +
      '<button id="tacz-imp-ok" disabled style="flex:1;padding:11px 8px;font-size:14px;border-radius:6px;border:1px solid #777;background:#3a3a3a;color:#bbb;cursor:not-allowed;"></button>' +
      '<button id="tacz-imp-cancel" style="flex:1;padding:11px 8px;font-size:14px;border-radius:6px;border:1px solid #888;background:#444;color:#fff;cursor:pointer;"></button>' +
      '</div></div>';
    document.body.appendChild(mask);
    els = {
      box: mask.querySelector('#tacz-imp-box'), title: mask.querySelector('#tacz-imp-title'), desc: mask.querySelector('#tacz-imp-desc'),
      file: mask.querySelector('#tacz-imp-file'), check: mask.querySelector('#tacz-imp-check'),
      checktext: mask.querySelector('#tacz-imp-checktext'), status: mask.querySelector('#tacz-imp-status'),
      ok: mask.querySelector('#tacz-imp-ok'), cancel: mask.querySelector('#tacz-imp-cancel'),
      steps: mask.querySelector('#tacz-imp-steps'),
      l1: mask.querySelector('#tacz-imp-l1'), p1: mask.querySelector('#tacz-imp-p1'), b1: mask.querySelector('#tacz-imp-b1'),
      l2: mask.querySelector('#tacz-imp-l2'), p2: mask.querySelector('#tacz-imp-p2'), b2: mask.querySelector('#tacz-imp-b2')
    };
    function refresh() {
      var ready = !busy && !!els.check.checked && !!(els.file.files && els.file.files[0]);
      els.ok.disabled = !ready;
      els.ok.style.background = ready ? '#2e7d32' : '#3a3a3a';
      els.ok.style.color = ready ? '#fff' : '#bbb';
      els.ok.style.cursor = ready ? 'pointer' : 'not-allowed';
      els.ok.style.borderColor = ready ? '#66bb6a' : '#777';
    }
    els.file.addEventListener('change', refresh);
    els.check.addEventListener('change', refresh);
    els.cancel.addEventListener('click', function () { if (!busy) close(); });
    els.ok.addEventListener('click', function () {
      if (busy || els.ok.disabled) return;
      var f = els.file.files && els.file.files[0];
      if (!f) return;
      if (!els.check.checked) { setStatus(L('请先勾选“我确保我合法拥有该文件，并遵守相关协议或规定”。'), '#ff8080'); return; }
      startImport(currentKind, f);
    });
    mask.addEventListener('click', function (ev) { if (ev.target === mask && !busy) close(); });
    [mask].forEach(function (el) {
      ['mousedown', 'touchstart', 'pointerdown', 'wheel', 'keydown'].forEach(function (evt) {
        el.addEventListener(evt, function (ev) { ev.stopPropagation(); }, { passive: true });
      });
    });
    mask._taczRefresh = refresh;
  }
  function setStatus(t, color) {
    if (!els) return;
    var s = t || '';
    els.status.textContent = '';
    var re = /(https?:\/\/[^\s，。）]+)/g, last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) els.status.appendChild(document.createTextNode(s.slice(last, m.index)));
      var a = document.createElement('a');
      a.href = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.textContent = m[0]; a.style.color = '#7fc8ff'; a.style.wordBreak = 'break-all';
      els.status.appendChild(a);
      last = m.index + m[0].length;
    }
    if (last < s.length) els.status.appendChild(document.createTextNode(s.slice(last)));
    els.status.style.color = color || '#ffd060';
  }
  function setStep1(frac) {
    if (!els) return;
    var p = Math.max(0, Math.min(100, Math.round((+frac || 0) * 100)));
    els.l1.textContent = L('正在解压');
    els.p1.textContent = p + '%';
    els.b1.style.width = p + '%';
  }
  function setStep2(cur, total, label) {
    if (!els) return;
    cur = Math.max(0, cur | 0); total = Math.max(0, total | 0);
    var p = total > 0 ? Math.round(cur / total * 100) : 0;
    els.l2.textContent = (label || L('正在导入')) + ' ' + cur + '/' + total;
    els.p2.textContent = p + '%';
    els.b2.style.width = p + '%';
  }
  function resetSteps() {
    if (crawlTimer) { clearInterval(crawlTimer); crawlTimer = null; }
    if (!els) return;
    els.steps.style.display = 'none';
    els.b1.style.width = '0%'; els.p1.textContent = '0%';
    els.b2.style.width = '0%'; els.p2.textContent = '0%';
    els.l1.textContent = L('正在解压'); els.l2.textContent = L('正在导入') + ' 0/0';
  }
  function startSteps() {
    if (!els) return;
    els.steps.style.display = 'block';
    setStep1(0);
    setStep2(0, 0);
  }
  function startStep1Crawl() {
    if (crawlTimer) clearInterval(crawlTimer);
    crawlVal = 0.02;
    setStep1(crawlVal);
    crawlTimer = setInterval(function () {
      crawlVal = Math.min(0.7, crawlVal + Math.max(0.002, (0.7 - crawlVal) * 0.015));
      setStep1(crawlVal);
    }, 150);
  }
  function stopStep1Crawl() {
    if (crawlTimer) { clearInterval(crawlTimer); crawlTimer = null; }
  }
  function close() {
    if (!mask) return;
    stopStep1Crawl();
    mask.style.display = 'none'; busy = false;
    if (els) { els.file.value = ''; els.check.checked = false; els.status.textContent = ''; resetSteps(); }
  }
  function open(kind) {
    buildModal();
    currentKind = kind === 'addon' ? 'addon' : 'official';
    busy = false;
    stopStep1Crawl();
    els.file.value = ''; els.check.checked = false; els.status.textContent = ''; resetSteps();
    els.checktext.textContent = L('我确保我合法拥有该文件，并遵守相关协议或规定。');
    els.ok.textContent = L('开始导入');
    els.cancel.disabled = false; els.cancel.style.opacity = '1';
    els.cancel.textContent = L('取消');
    if (currentKind === 'official') {
      els.title.textContent = L('导入官方 TaCZ jar');
      els.desc.textContent = L('选择你合法拥有的官方 TaCZ 1.20.1 模组 jar（推荐 1.2.0-hotfix2）。') + '\n' +
        L('浏览器直接解压并解析 jar/zip（无需服务端转换），资源保存在浏览器缓存（IndexedDB）；也可导入手动解压后重新打包的 .zip。') + '\n' +
        L('页面导入模式下为保证资源相同，不支持局域网联机。');
      els.file.accept = '*/*';
    } else {
      els.title.textContent = L('导入 TaCZ 拓展包');
      els.desc.textContent = L('选择 TaCZ 拓展包 / 枪包（.jar 或 .zip）。') + '\n' +
        L('浏览器直接解压并解析拓展包（无需服务端转换，离线也可导入），自动识别 gunpack.meta.json / 嵌套文件夹 / assets 与 data 根目录；若 jar 无法解析，可手动解压后重新打包成 .zip 再导入。') + '\n' +
        L('需要先在本机导入过官方 TaCZ jar（浏览器缓存中的官方主包作为参考资源）；拓展包内枪械会使用其自带的中英文或其他语言名称，没有翻译则保留原始名称。') + '\n' +
        L('导入后保存在浏览器缓存，刷新页面生效；损坏或不含枪械数据的包会被拒绝。');
      els.file.accept = '*/*';
    }
    mask.style.display = 'flex';
    if (mask._taczRefresh) mask._taczRefresh();
    refreshCancelMode();
  }
  function refreshCancelMode() {
    if (!els) return;
    els.cancel.onclick = function () { if (busy) { setStatus(L('正在导入，请稍候…'), '#ffd060'); return; } close(); };
  }
  function disableUI(flag) {
    busy = flag;
    els.file.disabled = flag; els.check.disabled = flag;
    els.cancel.disabled = false;
    els.cancel.textContent = flag ? L('请稍候…') : L('取消');
    var ready = !flag && !!(els.check.checked && els.file.files && els.file.files[0]);
    els.ok.disabled = !ready;
    els.ok.style.background = ready ? '#2e7d32' : '#3a3a3a';
    els.ok.style.color = ready ? '#fff' : '#bbb';
    els.ok.style.cursor = ready ? 'pointer' : 'not-allowed';
    els.ok.style.borderColor = ready ? '#66bb6a' : '#777';
  }

  async function startImport(kind, file) {
    busy = true; disableUI(true);
    startSteps();
    try {
      if (!window.fflate || (typeof fflate.unzipSync !== 'function' && typeof fflate.Unzip !== 'function')) throw new Error(L('页面缺少 zip 解包组件，无法导入'));
      var cm0 = readCacheMeta();
      if (kind === 'official') {
        // v53：浏览器本地直接解压并解析官方 jar/zip，不经过服务端转换（可离线、网络差也快）
        setStatus(L('正在浏览器本地解压并解析（无需服务端，首次约几十秒，请勿关闭页面）…'), '#ffd060');
        await sleep(30);
        var u8 = new Uint8Array(await file.arrayBuffer());
        var res = await convertOfficialLocal(file, u8, function (phase) {
          if (phase === 'guns') setStatus(L('正在解析枪械模型与动画（浏览器本地）…'), '#ffd060');
          else if (phase === 'attachments') setStatus(L('正在解析配件模型（浏览器本地）…'), '#ffd060');
          else if (phase === 'sounds') setStatus(L('正在整理音效（浏览器本地）…'), '#ffd060');
          else if (phase === 'icons') setStatus(L('正在生成图标（浏览器本地）…'), '#ffd060');
        }, function (cur, total, typ) {
          if (typ === 'gun') setStep2(cur, total, L('正在解析枪械'));
          else if (typ === 'att') setStep2(cur, total, L('正在解析配件'));
          if (cur === 1 || cur % 5 === 0) { /* 让界面刷新 */ }
        });
        var entries = res.entries, icons = res.icons;
        setStatus(L('正在写入浏览器缓存（{0} 个资源文件）…').replace('{0}', entries.length), '#ffd060');
        setStep2(0, entries.length, L('正在写入缓存'));
        await sleep(30);
        await idbWriteProgress(entries, true, file, function (cur, total) { setStep2(cur, total, L('正在写入缓存')); });
        setStep2(entries.length, entries.length, L('正在写入缓存'));
        var newMeta = {
          v: 1, baseSource: 'cache', version: res.version || '', models: res.models || [],
          missingModels: res.missingModels || [], missingGuns: res.missingGuns || [],
          icons: icons, extraPacks: [], generatedAt: Date.now()
        };
        if (!writeCacheMeta(newMeta)) throw new Error(L('浏览器本地存储空间不足，无法保存导入信息'));
        setStatus(L('导入成功！TaCZ 版本：{0}，可用枪械模型 {1} 个。').replace('{0}', res.version || L('未知')).replace('{1}', (res.models || []).length) +
          ((res.missingGuns && res.missingGuns.length) ? ('\n' + L('缺少枪械：{0}……（进入游戏时会提示，建议导入新版）').replace('{0}', res.missingGuns.join('、'))) : '') +
          '\n' + L('正在刷新页面…'), '#7dff7d');
        setTimeout(function () { try { location.reload(); } catch (e) {} }, 900);
        return;
      }
      // v53：拓展包同样在浏览器本地解压 + 解析 + 烘焙（不再上传到本机启动器 Python 转换），离线可用
      setStatus(L('正在浏览器本地解压并解析拓展包（无需服务端）…'), '#ffd060');
      await sleep(30);
      var baseBlob = null, baseRefProbe = null;
      try { baseBlob = await idbGet('__base_jar__'); } catch (eBaseGet) {}
      try { baseRefProbe = await idbGet('__base_ref__'); } catch (eBaseRef) {}
      if (!baseBlob && !baseRefProbe) throw new Error(L('未找到已导入的官方 TaCZ jar 缓存，请先在模组设置中点击「重新导入 TaCZ（官方 jar）」导入官方主包，再导入拓展包'));
      var addonU8 = new Uint8Array(await file.arrayBuffer());
      var baseU8 = baseBlob ? new Uint8Array(await baseBlob.arrayBuffer()) : new Uint8Array(0);
      var ares = await convertAddonLocal(file, addonU8, baseU8, function (phase) {
        if (phase === 'unzip-addon') setStatus(L('正在解压拓展包…'), '#ffd060');
        else if (phase === 'unzip-base') setStatus(L('正在读取官方主包参考缓存…'), '#ffd060');
        else if (phase === 'guns') setStatus(L('正在解析拓展包枪械模型与动画（浏览器本地）…'), '#ffd060');
        else if (phase === 'attachments') setStatus(L('正在解析拓展包配件模型（浏览器本地）…'), '#ffd060');
      }, function (cur, total, typ) {
        if (typ === 'gun') setStep2(cur, total, L('正在解析枪械'));
        else if (typ === 'att') setStep2(cur, total, L('正在解析配件'));
        else if (typ === 'melee') setStep2(cur, total, L('正在解析近战武器'));
      });
      var aDelta = ares.delta;
      var aMeta = (aDelta && aDelta.meta) || {};
      if (!aDelta || !((aMeta.gunMeta && Object.keys(aMeta.gunMeta).length) || (aMeta.melee && aMeta.melee.length))) {
        var errTxt = (ares.errors && ares.errors.length) ? (' ' + ares.errors.slice(0, 3).join(' | ')) : '';
        throw new Error(L('拓展包内没有可导入的枪械/近战武器内容') + errTxt);
      }
      setStatus(L('正在写入浏览器缓存（{0} 个资源文件）…').replace('{0}', ares.entries.length), '#ffd060');
      setStep2(0, ares.entries.length, L('正在写入缓存'));
      await sleep(30);
      await idbWriteProgress(ares.entries, false, null, function (cur, total) { setStep2(cur, total, L('正在写入缓存')); });
      setStep2(ares.entries.length, ares.entries.length, L('正在写入缓存'));
      var acm = readCacheMeta();
      if (!acm) acm = { v: 1, baseSource: window.__TACZ_FS_ART__ ? 'folder-assist' : 'none', icons: {}, extraPacks: [] };
      if (!acm.icons) acm.icons = {};
      if (!acm.extraPacks) acm.extraPacks = [];
      var adi = aDelta.icons || {};
      for (var aik in adi) acm.icons[aik] = adi[aik];
      aDelta.packId = aDelta.packId || ('p' + Date.now().toString(36));
      acm.extraPacks.push(aDelta);
      if (!writeCacheMeta(acm)) throw new Error(L('浏览器本地存储空间不足，无法保存拓展包数据（可减少已导入拓展包数量）'));
      var ainfo = aDelta.info || {};
      var abits = [];
      abits.push(L('枪械 {0} 把').replace('{0}', ainfo.gunCount || Object.keys(aMeta.gunMeta || {}).length));
      if (ainfo.meleeCount) abits.push(L('近战武器 {0} 把').replace('{0}', ainfo.meleeCount));
      if (ainfo.attCount) abits.push(L('配件 {0} 个').replace('{0}', ainfo.attCount));
      if (ainfo.ammoCount) abits.push(L('弹药 {0} 种').replace('{0}', ainfo.ammoCount));
      var azhMode = !(window.I18N && I18N.code && I18N.code !== 'zh_cn');
      var asep = azhMode ? '、' : ', ';
      var ahead = ainfo.name ? L('导入成功！拓展包：{0}').replace('{0}', ainfo.name) : L('导入成功！');
      var aerrWarn = (ares.errors && ares.errors.length) ? ('\n' + L('有 {0} 项转换警告（不影响已导入内容）：{1}').replace('{0}', ares.errors.length).replace('{1}', ares.errors.slice(0, 2).join(' | '))) : '';
      setStatus(ahead + (abits.length ? (azhMode ? '，' : ', ') + abits.join(asep) : '') + (azhMode ? '。' : '.') + aerrWarn + '\n' + L('正在刷新页面…'), '#7dff7d');
      setTimeout(function () { try { location.reload(); } catch (e) {} }, 900);
      return;
      // 旧版：上传到本机启动器（保留给异常回退代码路径，当前不会执行）
      setStatus(L('正在上传到本机启动器并校验转换，首次约 20~40 秒，请勿关闭页面…'), '#ffd060');
      startStep1Crawl();
      await sleep(30);
      var fd = new FormData();
      fd.append('file', file, file.name || (kind === 'official' ? 'tacz.jar' : 'pack.zip'));
      if (kind === 'addon' && baseBlob) fd.append('base', baseBlob, 'tacz_base.jar');
      var resp;
      try {
        resp = await fetch('/api/tacz/import?kind=' + encodeURIComponent(kind), { method: 'POST', body: fd });
      } catch (eNet) {
        stopStep1Crawl();
        throw new Error(L('无法连接本机启动器（请确认是通过 python tinymc-lan-server.py 启动的页面）：') + (eNet && eNet.message || eNet));
      }
      if (!resp.ok) {
        stopStep1Crawl();
        var txt = '';
        try { txt = await resp.text(); } catch (e) {}
        var j = null; try { j = JSON.parse(txt); } catch (e) {}
        throw new Error((j && (j.error || j.message)) || txt || (L('服务端返回 HTTP') + ' ' + resp.status));
      }
      stopStep1Crawl();
      setStep1(0.72);
      setStatus(L('转换完成，正在读取资源包…'), '#ffd060');
      var buf = await resp.arrayBuffer();
      await sleep(30);
      setStatus(L('正在解压并写入浏览器缓存（资源较大，请稍候）…'), '#ffd060');
      await sleep(30);
      var zip;
      try {
        zip = await unzipWithProgress(new Uint8Array(buf), function (f) { setStep1(0.72 + 0.28 * f); });
      } catch (eU) {
        zip = fflate.unzipSync(new Uint8Array(buf));
      }
      setStep1(1);
      var entries = [], icons = {}, ex = null;
      if (kind === 'official') {
        if (!zip['meta.json']) throw new Error(L('服务端返回的资源包缺少 meta.json'));
        ex = JSON.parse(decodeTxt(zip['meta.json']));
        for (var name in zip) {
          if (name === 'meta.json') continue;
          if (name.indexOf('assets/') === 0) {
            entries.push([name, new Blob([zip[name]])]);
          } else if (name.indexOf('textures/') === 0 && /\.png$/i.test(name)) {
            icons[stem(name)] = u8ToB64(zip[name]);
          }
        }
        setStatus(L('正在写入浏览器缓存（{0} 个资源文件）…').replace('{0}', entries.length), '#ffd060');
        setStep2(0, entries.length);
        await sleep(30);
        await idbWriteProgress(entries, true, file, function (cur, total) { setStep2(cur, total); });
        setStep2(entries.length, entries.length);
        var newMeta = {
          v: 1, baseSource: 'cache', version: ex.version || '', models: ex.models || [],
          missingModels: ex.missingModels || [], missingGuns: ex.missingGuns || [],
          icons: icons, extraPacks: [], generatedAt: Date.now()
        };
        if (!writeCacheMeta(newMeta)) throw new Error(L('浏览器本地存储空间不足，无法保存导入信息'));
        setStatus(L('导入成功！TaCZ 版本：{0}，可用枪械模型 {1} 个。').replace('{0}', ex.version || L('未知')).replace('{1}', (ex.models || []).length) +
          ((ex.missingGuns && ex.missingGuns.length) ? ('\n' + L('缺少枪械：{0}……（进入游戏时会提示，建议导入新版）').replace('{0}', ex.missingGuns.join('、'))) : '') +
          '\n' + L('正在刷新页面…'), '#7dff7d');
        setTimeout(function () { try { location.reload(); } catch (e) {} }, 900);
      } else {
        if (!zip['delta.json']) throw new Error(L('服务端返回的资源包缺少 delta.json'));
        var delta = JSON.parse(decodeTxt(zip['delta.json']));
        var __m0 = (delta && delta.meta) || {};
        if (!delta || !((__m0.gunMeta && Object.keys(__m0.gunMeta).length) || (__m0.melee && __m0.melee.length))) throw new Error(L('拓展包内没有可导入的枪械/近战武器内容'));
        for (var name2 in zip) {
          if (name2.indexOf('assets/') === 0) entries.push([name2, new Blob([zip[name2]])]);
          else if (name2.indexOf('textures/') === 0 && /\.png$/i.test(name2)) {
            if (!delta.icons) delta.icons = {};
            var k2 = stem(name2);
            if (!delta.icons[k2]) delta.icons[k2] = u8ToB64(zip[name2]);
          }
        }
        setStatus(L('正在写入浏览器缓存（{0} 个资源文件）…').replace('{0}', entries.length), '#ffd060');
        setStep2(0, entries.length);
        await sleep(30);
        await idbWriteProgress(entries, false, null, function (cur, total) { setStep2(cur, total); });
        setStep2(entries.length, entries.length);
        var cm = readCacheMeta();
        if (!cm) cm = { v: 1, baseSource: window.__TACZ_FS_ART__ ? 'folder-assist' : 'none', icons: {}, extraPacks: [] };
        if (!cm.icons) cm.icons = {};
        if (!cm.extraPacks) cm.extraPacks = [];
        var di = delta.icons || {};
        for (var ik in di) cm.icons[ik] = di[ik];
        delta.packId = delta.packId || ('p' + Date.now().toString(36));
        cm.extraPacks.push(delta);
        if (!writeCacheMeta(cm)) throw new Error(L('浏览器本地存储空间不足，无法保存拓展包数据（可减少已导入拓展包数量）'));
        var info = delta.info || {};
        var bits = [];
        bits.push(L('枪械 {0} 把').replace('{0}', info.gunCount || Object.keys(__m0.gunMeta || {}).length));
        if (info.meleeCount) bits.push(L('近战武器 {0} 把').replace('{0}', info.meleeCount));
        if (info.attCount) bits.push(L('配件 {0} 个').replace('{0}', info.attCount));
        if (info.ammoCount) bits.push(L('弹药 {0} 种').replace('{0}', info.ammoCount));
        var zhMode = !(window.I18N && I18N.code && I18N.code !== 'zh_cn');
        var sep = zhMode ? '、' : ', ';
        var head = info.name ? L('导入成功！拓展包：{0}').replace('{0}', info.name) : L('导入成功！');
        setStatus(head + (bits.length ? (zhMode ? '，' : ', ') + bits.join(sep) : '') + (zhMode ? '。' : '.') + '\n' + L('正在刷新页面…'), '#7dff7d');
        setTimeout(function () { try { location.reload(); } catch (e) {} }, 900);
      }
    } catch (e) {
      stopStep1Crawl();
      var msg = (e && e.message) ? e.message : String(e);
      if (/Invalid|zip|inflate|invalid/i.test(msg) && msg.length > 80) msg = L('文件损坏或不是有效的压缩包');
      setStatus(L('导入失败：') + msg, '#ff7070');
      busy = false; disableUI(false);
      try { if (els.cancel) { els.cancel.textContent = L('关闭'); } } catch (e2) {}
    }
  }

  window.__TACZ_IMPORT__ = { open: open, close: function () { if (!busy) close(); }, _readCacheMeta: readCacheMeta };
})();
