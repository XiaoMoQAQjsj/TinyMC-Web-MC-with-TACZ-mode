"""Faithful port of TACZ 1.20.1 Bedrock animation evaluation
(Animations.writeBedrock* + CustomInterpolator/Linear + MathUtil.splineCurve).
"""
import json, math, bisect, re, base64, struct

D2R = math.pi / 180.0


def _compile_molang(expr):
    """把动画关键帧里的 Molang 简单表达式编译成 f(t)->float。
    只接受纯数值/数学表达式（不含属性访问、下标、__ 等），按 Minecraft Molang：
    query.anim_time 为秒，math.sin/cos/tan 的参数是角度。编译失败返回 None。"""
    import re
    s = str(expr).strip()
    if not s or '__' in s or '[' in s or ']' in s:
        return None
    # query.anim_time / q.anim_time / query.life_time -> 采样时间 t
    s = re.sub(r'\b(?:query|q)\.(?:anim_time|life_time)\b', 'T', s)
    # 只允许字母数字/运算符/空白/括号/小数点/逗号
    if not re.fullmatch(r'[0-9A-Za-z_+\-*/%.,() \t]+', s):
        return None
    # Molang 函数名 math.xxx -> m_xxx（避免直接拿到 math 模块做属性访问）
    s = re.sub(r'\bmath\.([A-Za-z_][A-Za-z0-9_]*)', r'm_\1', s)
    allowed = re.sub(r'\b(?:T|m_[A-Za-z_][A-Za-z0-9_]*)\b', '', s)
    if re.search(r'[A-Za-z_]', allowed):
        return None
    try:
        code = compile(s, '<molang>', 'eval')
    except Exception:
        return None

    def _sin(x): return math.sin(math.radians(x))
    def _cos(x): return math.cos(math.radians(x))
    def _tan(x): return math.tan(math.radians(x))
    def _asin(x): return math.degrees(math.asin(x))
    def _acos(x): return math.degrees(math.acos(x))
    def _atan(x): return math.degrees(math.atan(x))
    def _atan2(y, x): return math.degrees(math.atan2(y, x))
    def _clamp(v, lo, hi): return max(lo, min(hi, v))
    def _lerp(a, b, k): return a + (b - a) * k
    def _mod(a, b): return math.fmod(a, b)
    env = {
        'T': 0.0,
        'm_sin': _sin, 'm_cos': _cos, 'm_tan': _tan,
        'm_asin': _asin, 'm_acos': _acos, 'm_atan': _atan, 'm_atan2': _atan2,
        'm_abs': abs, 'm_sqrt': math.sqrt, 'm_pow': math.pow,
        'm_floor': math.floor, 'm_ceil': math.ceil, 'm_round': round,
        'm_trunc': math.trunc, 'm_exp': math.exp, 'm_ln': math.log,
        'm_log': math.log10, 'm_min': min, 'm_max': max,
        'm_clamp': _clamp, 'm_lerp': _lerp, 'm_mod': _mod,
        'm_pi': math.pi,
    }

    def fn(t):
        try:
            env['T'] = float(t)
            return float(eval(code, {'__builtins__': {}}, env))
        except Exception:
            return 0.0
    return fn


def _to_num(v):
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        try:
            return float(v)
        except ValueError:
            fn = _compile_molang(v)
            if fn is not None:
                return fn
            raise
    raise ValueError('动画关键帧不是数字: %r' % (v,))


def _to3(a):
    return [_to_num(a[0]), _to_num(a[1]), _to_num(a[2])]


def _scale_val(v, factor, add=0.0):
    if callable(v):
        return lambda t, _v=v, _f=factor, _a=add: _v(t) * _f + _a
    return v * factor + add


def _eval_val(v, t):
    return float(v(t)) if callable(v) else v


class Channel:
    def __init__(self, kind, kf_json):
        self.kind = kind  # 'rotation' | 'position' | 'scale'
        kfs = []
        if isinstance(kf_json, (int, float)):
            kfs.append((0.0, [float(kf_json)] * 3, 'LINEAR'))
        elif isinstance(kf_json, list):
            kfs.append((0.0, _to3(kf_json), 'LINEAR'))
        elif isinstance(kf_json, dict):
            for k, v in kf_json.items():
                try:
                    t = float(k)
                except ValueError:
                    continue
                if isinstance(v, list):
                    vals, mode = _to3(v), 'LINEAR'
                elif isinstance(v, dict):
                    mode = (v.get('lerp_mode') or 'LINEAR').upper()
                    if mode not in ('CATMULLROM', 'LINEAR'):
                        mode = 'LINEAR'
                    if v.get('pre') is not None and v.get('post') is not None:
                        vals = _to3(v['pre']) + _to3(v['post'])
                    elif v.get('pre') is not None:
                        vals = _to3(v['pre'])
                    elif v.get('post') is not None:
                        vals = _to3(v['post'])
                    else:
                        continue
                else:
                    continue
                kfs.append((t, vals, mode))
        kfs.sort(key=lambda x: x[0])

        def conv(vals):
            n = len(vals)
            out = []
            for i in range(0, n, 3):
                x, y, z = vals[i], vals[i + 1], vals[i + 2]
                if kind == 'rotation':
                    out += [_scale_val(x, D2R), _scale_val(y, D2R), _scale_val(z, D2R)]
                elif kind == 'position':
                    # writeBedrockTranslation multiplies by 1/16 (blocks); listener negates y
                    out += [_scale_val(x, 1 / 16.0), _scale_val(y, -1 / 16.0), _scale_val(z, 1 / 16.0)]
                else:
                    out += [x, y, z]
            return out

        self.t = [k[0] for k in kfs]
        self.v = [conv(k[1]) for k in kfs]
        self.mode = [k[2] for k in kfs]

    def _get(self, idx, need_post, time_s=0.0):
        v = self.v[idx]
        is6 = len(v) == 6
        off = 3 if (need_post and is6) else 0
        return [_eval_val(v[off], time_s), _eval_val(v[off + 1], time_s), _eval_val(v[off + 2], time_s)]

    def _lerp(self, a, b, al):
        return [a[i] * (1 - al) + b[i] * al for i in range(3)]

    @staticmethod
    def _spline(y, tension, alpha):
        v0 = (y[2] - y[0]) * 0.5
        v1 = (y[3] - y[1]) * 0.5
        t2 = alpha * alpha
        t3 = alpha * t2
        h1 = 2 * t3 - 3 * t2 + 1
        h2 = -2 * t3 + 3 * t2
        h3 = t3 - 2 * t2 + alpha
        h4 = t3 - t2
        return h1 * y[1] + h2 * y[2] + h3 * v0 + h4 * v1

    def sample(self, time_s):
        n = len(self.t)
        if n == 0:
            return None
        # binarySearch semantics
        i = bisect.bisect_left(self.t, time_s)
        if i < n and self.t[i] == time_s:
            idx_from = i
        else:
            idx_from = max(0, i - 1)
        idx_to = min(n - 1, idx_from + 1)
        if time_s <= self.t[0]:
            al = 0.0
        elif time_s >= self.t[-1]:
            al = 1.0
        else:
            al = (time_s - self.t[idx_from]) / (self.t[idx_to] - self.t[idx_from])
        from_cat = self.mode[idx_from] == 'CATMULLROM'
        to_cat = self.mode[idx_to] == 'CATMULLROM'
        if (from_cat or to_cat) and n > 1:
            prev = idx_from if idx_from == 0 else idx_from - 1
            nxt = idx_to if idx_to == n - 1 else idx_to + 1
            vp = self._get(prev, True, time_s)
            vf = self._get(idx_from, False, time_s)
            vt = self._get(idx_to, False, time_s)
            vn = self._get(nxt, False, time_s)
            return [self._spline([vp[k], vf[k], vt[k], vn[k]], 0.5, al) for k in range(3)]
        if idx_from == idx_to:
            return self._get(idx_to, al > 0, time_s)
        vf = self._get(idx_from, True, time_s)
        vt = self._get(idx_to, False, time_s)
        return self._lerp(vf, vt, al)


def load_anim_file(path):
    a = json.load(open(path))['animations']
    out = {}
    for name, an in a.items():
        bones = {}
        for bn, ch in an.get('bones', {}).items():
            entry = {}
            if ch.get('rotation') is not None:
                c = Channel('rotation', ch['rotation'])
                if c.t:
                    entry['r'] = c
            if ch.get('position') is not None:
                c = Channel('position', ch['position'])
                if c.t:
                    entry['p'] = c
            if ch.get('scale') is not None:
                c = Channel('scale', ch['scale'])
                if c.t:
                    entry['s'] = c
            if entry:
                bones[bn] = entry
        out[name] = {'len': an.get('animation_length'), 'loop': an.get('loop'), 'bones': bones}
    return out


def bake_anim(anims, wanted, fps_map, default_fps=30, bone_names=None):
    """Sample animations to per-bone flat arrays: {r:[f*3 deg], p:[f*3 blocks], s:[f*3]}"""
    res = {}
    for name in wanted:
        if name not in anims:
            continue
        an = anims[name]
        fps = fps_map.get(name, default_fps)
        ln = an['len']
        if ln is None or ln <= 0:
            ln = 0.1
        nf = int(math.ceil(ln * fps)) + 1
        out_bones = {}
        for bn, chs in an['bones'].items():
            if bone_names is not None and bn not in bone_names:
                continue
            rec = {}
            for ck, arrkey in (('r', 'r'), ('p', 'p'), ('s', 's')):
                if ck not in chs:
                    continue
                c = chs[ck]
                flat = []
                for f in range(nf):
                    v = c.sample(f / fps)
                    if ck == 'r':  # radians -> degrees for storage
                        v = [x / D2R for x in v]
                    if ck == 's':
                        flat += [round(v[0], 3), round(v[1], 3), round(v[2], 3)]
                    elif ck == 'r':
                        flat += [round(v[0], 2), round(v[1], 2), round(v[2], 2)]
                    else:
                        flat += [round(v[0], 4), round(v[1], 4), round(v[2], 4)]
                rec[arrkey] = flat
            if rec:
                out_bones[bn] = rec
        res[name] = {'len': ln, 'fps': fps, 'nf': nf, 'loop': an['loop'] is True, 'bones': out_bones}
    return res

# ---------------------------------------------------------------------------
# glTF 动画解析（与原版 TaCZ Animations.createControllerFromGltf 对齐，JS 端同款）
# ---------------------------------------------------------------------------
def is_gltf_anim_json(data):
    return (isinstance(data, dict) and isinstance(data.get('animations'), list)
            and isinstance(data.get('nodes'), list) and isinstance(data.get('asset'), dict))


def _gltf_quat_norm(q):
    m = math.sqrt(sum(x * x for x in q))
    return [0.0, 0.0, 0.0, 1.0] if m < 1e-12 else [x / m for x in q]


def _gltf_quat_mul(a, b):
    return [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]


def _gltf_quat_inv(q):
    m2 = sum(x * x for x in q)
    if m2 < 1e-20:
        return [0.0, 0.0, 0.0, 1.0]
    return [-q[0] / m2, -q[1] / m2, -q[2] / m2, q[3] / m2]


def _gltf_euler_to_quat(pitch, yaw, roll):
    cy, sy = math.cos(roll * 0.5), math.sin(roll * 0.5)
    cp, sp = math.cos(yaw * 0.5), math.sin(yaw * 0.5)
    cr, sr = math.cos(pitch * 0.5), math.sin(pitch * 0.5)
    return [cy * cp * sr - sy * sp * cr, sy * cp * sr + cy * sp * cr,
            sy * cp * cr - cy * sp * sr, cy * cp * cr + sy * sp * sr]


def _gltf_quat_to_euler(q):
    sinr_cosp = 2 * (q[3] * q[0] + q[1] * q[2])
    cosr_cosp = 1 - 2 * (q[0] * q[0] + q[1] * q[1])
    x = math.atan2(sinr_cosp, cosr_cosp)
    sinp = 2 * (q[3] * q[1] - q[2] * q[0])
    y = (math.copysign(1, sinp) * math.pi / 2) if abs(sinp) >= 1 else math.asin(sinp)
    siny_cosp = 2 * (q[3] * q[2] + q[1] * q[0])
    cosy_cosp = 1 - 2 * (q[1] * q[1] + q[2] * q[2])
    z = math.atan2(siny_cosp, cosy_cosp)
    return [x, y, z]


def _gltf_slerp(a, b, t):
    dot = sum(a[i] * b[i] for i in range(4))
    b = list(b)
    if dot < 0:
        dot = -dot
        b = [-x for x in b]
    if dot > 0.9995:
        return _gltf_quat_norm([a[i] + (b[i] - a[i]) * t for i in range(4)])
    th = math.acos(max(-1.0, min(1.0, dot)))
    sth = math.sin(th)
    if abs(sth) < 1e-9:
        return list(a)
    wa, wb = math.sin((1 - t) * th) / sth, math.sin(t * th) / sth
    return [a[i] * wa + b[i] * wb for i in range(4)]


_COMPONENT = {5126: ('f', 4), 5123: ('H', 2), 5121: ('B', 1), 5125: ('I', 4), 5122: ('h', 2), 5120: ('b', 1)}
_NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT2': 4, 'MAT3': 9, 'MAT4': 16}


def _gltf_accessor(gltf, idx, buf_cache):
    acc = (gltf.get('accessors') or [])[idx]
    comps = _NCOMP.get(acc.get('type'), 1)
    cnt = int(acc.get('count') or 0)
    ctype = acc.get('componentType')
    fmt, size = _COMPONENT.get(ctype, ('f', 4))
    bv = (gltf.get('bufferViews') or [])[acc.get('bufferView')]
    bi = int(bv.get('buffer') or 0)
    if bi not in buf_cache:
        uri = str((gltf.get('buffers') or [])[bi].get('uri', ''))
        if uri.startswith('data:'):
            raw = base64.b64decode(uri.split(',', 1)[1])
        else:
            raw = b''
        buf_cache[bi] = raw
    raw = buf_cache[bi]
    base = int(bv.get('byteOffset') or 0) + int(acc.get('byteOffset') or 0)
    stride = int(bv.get('byteStride') or (comps * size))
    norm = acc.get('normalized') is True
    out = []
    for i in range(cnt):
        off = base + i * stride
        row = []
        for c in range(comps):
            v = struct.unpack_from('<' + fmt, raw, off + c * size)[0]
            if norm:
                if ctype == 5123: v = v / 65535.0
                elif ctype == 5121: v = v / 255.0
                elif ctype == 5122: v = max(v / 32767.0, -1.0)
                elif ctype == 5120: v = max(v / 127.0, -1.0)
            row.append(float(v))
        out.append(row)
    return out


class _GltfChannel:
    def __init__(self, times, vals, interp, fn):
        self.times = times
        self.vals = vals
        self.interp = interp
        self.fn = fn

    def _raw(self, i):
        if len(self.vals) == len(self.times) * 3:  # SPLINE -> 取每帧主值
            return self.vals[i * 3 + 1]
        return self.vals[i]

    def _val(self, t):
        ts = self.times
        n = len(ts)
        if not n or not self.vals:
            return None
        if t <= ts[0][0]:
            return self._raw(0)
        if t >= ts[-1][0]:
            return self._raw(n - 1)
        lo, hi = 0, n - 1
        while lo + 1 < hi:
            mid = (lo + hi) // 2
            if ts[mid][0] <= t: lo = mid
            else: hi = mid
        t0, t1 = ts[lo][0], ts[hi][0]
        span = t1 - t0
        al = (t - t0) / span if span > 1e-12 else 1.0
        v0, v1 = self._raw(lo), self._raw(hi)
        if v0 is None: v0 = v1
        if v1 is None: v1 = v0
        if v0 is None: return None
        if self.interp == 'STEP' or not al:
            return v0
        if self.fn.get('quat'):
            return _gltf_slerp(_gltf_quat_norm(v0), _gltf_quat_norm(v1), al)
        return [v0[k] + (v1[k] - v0[k]) * al for k in range(len(v0))]

    def sample(self, t):
        return self.fn['sample'](self._val(t))


def _anim_wanted(name):
    n = str(name)
    if n in ('static_idle', 'static_bolt_caught', 'shoot', 'shoot_last', 'draw', 'put_away'):
        return True
    return bool(re.match(r'^(reload_|inspect|switch_|static_|shoot_|bolt|melee_|fire_select|idle$|run_|walk_|draw_|put_away_|recoil|pump|lever|charging)', n))


def load_gltf_anim_file(gltf, model_bones):
    """model_bones: {name: {'rot': radians[3], 'pos': pixels[3], 'rawPivot': pixels[3], 'isRoot': bool}}"""
    out = {}
    buf_cache = {}
    nodes = gltf.get('nodes') or []
    for an in (gltf.get('animations') or []):
        name = str(an.get('name') or '')
        if not name or not _anim_wanted(name):
            continue
        chans = []
        max_t = 0.0
        for ch in (an.get('channels') or []):
            target = ch.get('target') or {}
            ni = target.get('node')
            path = str(target.get('path') or '')
            if ni is None or path not in ('rotation', 'translation', 'scale'):
                continue
            node_name = (nodes[ni] or {}).get('name')
            if not node_name or node_name not in model_bones:
                continue
            sampler = (an.get('samplers') or [])[ch.get('sampler')]
            if not sampler:
                continue
            try:
                times = _gltf_accessor(gltf, sampler.get('input'), buf_cache)
                vals = _gltf_accessor(gltf, sampler.get('output'), buf_cache)
            except Exception:
                continue
            if not times or not vals:
                continue
            max_t = max(max_t, max(float(t[0]) for t in times))
            chans.append((node_name, path, times, vals, str(sampler.get('interpolation') or 'LINEAR').upper()))
        if not chans:
            continue
        bones = {}
        for node_name, path, times, vals, interp in chans:
            b = model_bones[node_name]
            entry = bones.setdefault(node_name, {})
            if path == 'rotation':
                inv_base = _gltf_quat_inv(_gltf_euler_to_quat(b['rot'][0], b['rot'][1], b['rot'][2]))
                def make_rot(times=times, vals=vals, interp=interp, inv_base=inv_base):
                    def sample(v):
                        if not v: return [0.0, 0.0, 0.0]
                        e = _gltf_quat_to_euler(_gltf_quat_norm(v))
                        q_adj = _gltf_euler_to_quat(-e[0], -e[1], e[2])
                        return _gltf_quat_to_euler(_gltf_quat_mul(inv_base, q_adj))
                    return _GltfChannel(times, vals, interp, {'quat': True, 'sample': sample})
                entry['r'] = make_rot()
            elif path == 'translation':
                if b['isRoot']:
                    rec = [b['rawPivot'][0] / 16.0, -b['rawPivot'][1] / 16.0, b['rawPivot'][2] / 16.0]
                else:
                    rec = [b['pos'][0] / 16.0, b['pos'][1] / 16.0, b['pos'][2] / 16.0]
                def make_pos(times=times, vals=vals, interp=interp, rec=rec):
                    def sample(v):
                        if not v: return [0.0, 0.0, 0.0]
                        return [-v[0] - rec[0], -v[1] - rec[1], v[2] - rec[2]]
                    return _GltfChannel(times, vals, interp, {'quat': False, 'sample': sample})
                entry['p'] = make_pos()
            elif path == 'scale':
                entry['s'] = _GltfChannel(times, vals, interp, {'quat': False, 'sample': lambda v: [v[0], v[1], v[2]] if v else [1.0, 1.0, 1.0]})
        if any(bool(e) for e in bones.values()):
            out[name] = {'len': max_t if max_t > 0 else 0.1, 'loop': False, 'bones': bones}
    return out


def merge_default_anims(anims_raw, default_anims):
    if not default_anims:
        return anims_raw
    for k, v in default_anims.items():
        if k not in anims_raw:
            anims_raw[k] = v
    return anims_raw
