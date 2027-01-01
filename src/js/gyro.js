'use strict';

// ---------------------------------------------------------------------------
// 实验性陀螺仪操控（移动端）：独立于触控事件，只按帧把设备转动增量叠加到玩家 yaw / pitch。
// - iOS Safari 13+ 需要 DeviceOrientationEvent.requestPermission()，且必须在用户点击手势里调用、页面需 HTTPS；
//   Android / 桌面浏览器直接监听 deviceorientation 即可。
// - 灵敏度与 TACZ 倍镜：读取 game.settings.gyroSens（百分比，默认 100），并通过 TinyMC._lookScale 叠加
//   当前倍镜/红点/全息的视角倍率缩放，所以与触控/鼠标共用 TACZ 分倍镜灵敏度且互不抢占事件。
// ---------------------------------------------------------------------------
(function () {
  var D2R = Math.PI / 180;
  var GYRO_BASE = 1.0; // 100% 灵敏度：设备转 1° ≈ 视角转 1°
  var MAX_STEP = 0.32; // rad，单帧上限，避免切后台回来瞬移

  function wrapPi(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  var GyroAim = {
    supported: typeof window !== 'undefined' && typeof window.DeviceOrientationEvent !== 'undefined',
    _listening: false,
    _granted: false,
    _err: '',
    _lastEv: null,
    _prev: null,
    _bound: false,

    needsPermission: function () {
      return typeof window !== 'undefined' && typeof window.DeviceOrientationEvent !== 'undefined' &&
        typeof window.DeviceOrientationEvent.requestPermission === 'function';
    },
    isEnabled: function () {
      try {
        var g = window.game, s = g && g.settings;
        if (!s) return false;
        var v = s.gyroOn;
        return !!(v === true || v === 1 || v === '1' || v === 'true' || v === 'on');
      } catch (e) { return false; }
    },
    sensPercent: function () {
      try {
        var g = window.game, s = g && g.settings;
        var v = s ? Number(s.gyroSens) : 100;
        if (!isFinite(v)) v = 100;
        return clamp(v, 0, 300);
      } catch (e) { return 100; }
    },
    statusText: function () {
      if (!this.supported) return '当前环境不支持陀螺仪';
      if (this._err) return this._err;
      if (this.needsPermission() && !this._granted) return 'iOS 需要点击开启后授权设备方向';
      return this.isEnabled() ? '已开启' : '已关闭';
    },
    _ensureListener: function () {
      if (this._listening) return;
      this._listening = true;
      var self = this;
      try {
        window.addEventListener('deviceorientation', function (ev) { self._onEvent(ev); }, true);
      } catch (e) { this._err = '无法监听陀螺仪：' + (e && e.message || e); }
    },
    _onEvent: function (ev) {
      if (!ev || ev.alpha == null || ev.beta == null || ev.gamma == null) return;
      var a = Number(ev.alpha), b = Number(ev.beta), g = Number(ev.gamma);
      if (!isFinite(a) || !isFinite(b) || !isFinite(g)) return;
      this._lastEv = { a: a, b: b, g: g };
    },
    // 由 UI 点击（用户手势）调用：iOS 的 requestPermission 必须同步在点击栈里触发。
    enableFromUI: function () {
      var self = this;
      this._err = '';
      if (!this.supported) {
        this._err = '当前环境不支持陀螺仪';
        return Promise.resolve({ ok: false, error: this._err });
      }
      var ask;
      try {
        if (this.needsPermission()) {
          if (window.isSecureContext === false) {
            this._err = 'iOS 需要 HTTPS 页面才能授权陀螺仪';
            return Promise.resolve({ ok: false, error: this._err });
          }
          ask = window.DeviceOrientationEvent.requestPermission();
        }
      } catch (e) {
        this._err = '陀螺仪授权失败：' + (e && e.message || e);
        return Promise.resolve({ ok: false, error: this._err });
      }
      var finish = function (ok, err) {
        if (!ok) {
          self._err = err || '陀螺仪权限被拒绝';
          return { ok: false, error: self._err };
        }
        self._granted = true;
        self._err = '';
        self._ensureListener();
        self._prev = null;
        try {
          var g = window.game;
          if (g) {
            if (!g.settings) g.settings = {};
            g.settings.gyroOn = true;
            g.saveSettings();
          }
        } catch (e0) {}
        return { ok: true };
      };
      if (ask && typeof ask.then === 'function') {
        return ask.then(function (res) {
          if (res === 'granted') return finish(true);
          return finish(false, '陀螺仪权限被拒绝');
        }, function (e) {
          return finish(false, '陀螺仪授权失败：' + (e && e.message || e));
        });
      }
      return Promise.resolve(finish(true));
    },
    setEnabled: function (on) {
      if (on) return this.enableFromUI();
      try {
        var g = window.game;
        if (g) {
          if (!g.settings) g.settings = {};
          g.settings.gyroOn = false;
          g.saveSettings();
        }
      } catch (e) {}
      this._prev = null;
      this._lastEv = null;
      this._err = '';
      return Promise.resolve({ ok: true });
    },
    // 设备后方摄像头（-Z）在地球系（X 东、Y 北、Z 上）的方向单位向量
    _forward: function (a, b, g) {
      var ca = Math.cos(a * D2R), sa = Math.sin(a * D2R);
      var cb = Math.cos(b * D2R), sb = Math.sin(b * D2R);
      var cg = Math.cos(g * D2R), sg = Math.sin(g * D2R);
      // R = Rz(a) * Rx(b) * Ry(g)，作用在 (0,0,-1)
      var x = -ca * sg * cb - sa * sb;
      var y = -sa * sg * cb + ca * sb;
      var z = -cg * cb;
      var len = Math.sqrt(x * x + y * y + z * z) || 1;
      return [x / len, y / len, z / len];
    },
    _applyStep: function (g) {
      var ev = this._lastEv;
      this._lastEv = null;
      if (!ev) return;
      if (!g || g.state !== 'play' || !g.player) { this._prev = null; return; }
      if (g.ui && g.ui.screen) { this._prev = null; return; }
      var f = this._forward(ev.a, ev.b, ev.g);
      var cur = { heading: Math.atan2(f[0], f[1]), elev: Math.asin(clamp(f[2], -1, 1)) };
      var prev = this._prev;
      if (!prev) { this._prev = cur; return; }
      this._prev = cur;
      var dHeading = wrapPi(cur.heading - prev.heading);
      var dPitch = cur.elev - prev.elev;
      // 设备刚取下/翻转造成异常大跳变时丢弃该帧
      if (Math.abs(dHeading) > 1.2 || Math.abs(dPitch) > 1.2) return;
      var s = g.settings || {};
      var sens = this.sensPercent() / 100 * GYRO_BASE;
      if (sens <= 0) return;
      var sx = 1, sy = 1;
      try {
        if (window.TinyMC && typeof window.TinyMC._lookScale === 'function') {
          var vx = window.TinyMC._lookScale(g, 'x');
          var vy = window.TinyMC._lookScale(g, 'y');
          if (isFinite(vx) && vx > 0) sx = vx;
          if (isFinite(vy) && vy > 0) sy = vy;
        }
      } catch (e) {}
      var invX = s.invertX ? -1 : 1;
      var invY = s.invertY ? -1 : 1;
      var p = g.player;
      var dy = clamp(dHeading, -MAX_STEP, MAX_STEP) * sens * sx * invX;
      var dp = clamp(dPitch, -MAX_STEP, MAX_STEP) * sens * sy * invY;
      // 罗盘航向顺时针增加 = 向右转；TinyMC 的 yaw 向右转是减小
      p.yaw -= dy;
      p.pitch = clamp(p.pitch + dp, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
    },
    _frame: function () {
      var self = GyroAim;
      try {
        var g = window.game;
        if (self.isEnabled()) {
          self._ensureListener();
          self._applyStep(g);
        } else {
          self._prev = null;
          self._lastEv = null;
        }
      } catch (e) {}
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(self._frame);
    },
    // 测试/调试用：把当前采样到的方向在下一帧应用
    debugStep: function () { this._applyStep(window.game); },
    debugForward: function (a, b, g) { return this._forward(a, b, g); }
  };

  window.GyroAim = GyroAim;
  if (!GyroAim._bound) {
    GyroAim._bound = true;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(GyroAim._frame);
  }
})();
