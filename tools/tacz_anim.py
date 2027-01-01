"""Faithful port of TACZ 1.20.1 Bedrock animation evaluation
(Animations.writeBedrock* + CustomInterpolator/Linear + MathUtil.splineCurve).
"""
import json, math, bisect

D2R = math.pi / 180.0


def _to3(a):
    return [float(a[0]), float(a[1]), float(a[2])]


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
                    out += [x * D2R, y * D2R, z * D2R]
                elif kind == 'position':
                    # writeBedrockTranslation multiplies by 1/16 (blocks); listener negates y
                    out += [x / 16.0, -y / 16.0, z / 16.0]
                else:
                    out += [x, y, z]
            return out

        self.t = [k[0] for k in kfs]
        self.v = [conv(k[1]) for k in kfs]
        self.mode = [k[2] for k in kfs]

    def _get(self, idx, need_post):
        v = self.v[idx]
        is6 = len(v) == 6
        off = 3 if (need_post and is6) else 0
        return [v[off], v[off + 1], v[off + 2]]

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
            vp = self._get(prev, True)
            vf = self._get(idx_from, False)
            vt = self._get(idx_to, False)
            vn = self._get(nxt, False)
            return [self._spline([vp[k], vf[k], vt[k], vn[k]], 0.5, al) for k in range(3)]
        if idx_from == idx_to:
            return self._get(idx_to, al > 0)
        vf = self._get(idx_from, True)
        vt = self._get(idx_to, False)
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