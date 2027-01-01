"""Faithful Python port of TACZ 1.20.1 bedrock gun model pipeline
(BedrockModel.loadNewModel / BedrockPart / BedrockCubeBox / BedrockCubePerFace /
 BedrockPolygon), used to (1) verify our JS port and (2) bake data for TinyMC.

Coordinates: everything is in TACZ's "Java model space" (units/16).
"""
import json, math, base64, sys
from PIL import Image

def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return [[1, 0, 0], [0, c, -s], [0, s, c]]
def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return [[c, 0, s], [0, 1, 0], [-s, 0, c]]
def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return [[c, -s, 0], [s, c, 0], [0, 0, 1]]
def m3mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]
def m4_from(r3, t):
    return [r3[0] + [t[0]], r3[1] + [t[1]], r3[2] + [t[2]], [0, 0, 0, 1]]
def m4mul(A, B):
    return [[sum(A[i][k] * B[k][j] for k in range(4)) for j in range(4)] for i in range(4)]
def m4apply(M, p):
    return [M[i][0] * p[0] + M[i][1] * p[1] + M[i][2] * p[2] + M[i][3] for i in range(3)]
def m4dir(M, d):
    return [M[i][0] * d[0] + M[i][1] * d[1] + M[i][2] * d[2] for i in range(3)]
def ident():
    return [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]

# polygons as in BedrockCubeBox / BedrockCubePerFace constructor
POLY_ORDER = [
    # (index in polygons[], vertex indices, Direction passed to getTexturedQuad)
    (2, [6, 5, 1, 2], 'DOWN'),
    (3, [3, 4, 8, 7], 'UP'),
    (1, [1, 5, 8, 4], 'WEST'),
    (4, [2, 1, 4, 3], 'NORTH'),
    (0, [6, 2, 3, 7], 'EAST'),
    (5, [5, 6, 7, 8], 'SOUTH'),
]

class Model:
    def __init__(self, geo_path):
        g = json.load(open(geo_path))
        fm = g['minecraft:geometry'][0] if 'minecraft:geometry' in g else g['geometry']
        if isinstance(fm, list):
            fm = fm[0]
        desc = fm['description']
        self.texW = desc['texture_width']
        self.texH = desc['texture_height']
        bones = fm['bones']
        self.bones = {}
        self.roots = []
        idx = {}
        for b in bones:
            idx[b['name']] = b
            self.bones[b['name']] = {'name': b['name'], 'parent': None, 'children': [], 'rot': [0, 0, 0], 'pos': [0, 0, 0], 'cubes': [], 'poly': [],
                                      'rawPivot': list(b.get('pivot') or [0, 0, 0])[:3], 'isRoot': b.get('parent') is None}
        for b in bones:
            name = b['name']
            part = self.bones[name]
            parent = b.get('parent')
            part['parent'] = parent
            part['pos'] = [self.convert_pivot(b, idx, i) for i in range(3)]
            if b.get('rotation') is not None:
                part['rot'] = [math.radians(v) for v in b['rotation']]
            if parent is not None:
                self.bones[parent]['children'].append(part)
            else:
                self.roots.append(part)
            for cube in b.get('cubes', []):
                c = self.build_cube(b, cube, idx)
                if c:
                    part['cubes'].append(c)
            pm = b.get('poly_mesh')
            if isinstance(pm, dict) and isinstance(pm.get('positions'), list) and isinstance(pm.get('polys'), list):
                pv = list(b.get('pivot') or [0, 0, 0])[:3]
                norm_uv = pm.get('normalized_uvs', True) is not False
                pm_pos = pm['positions']; pm_uv = pm.get('uvs') or []
                out_polys = []
                for q in pm['polys']:
                    if not isinstance(q, list) or len(q) < 3:
                        continue
                    corners = [q[0], q[1], q[2], q[3] if len(q) > 3 else q[2]]
                    pts = []; uvs = []; ok = True
                    for ce in corners:
                        try:
                            pp = pm_pos[ce[0]]
                        except Exception:
                            ok = False; break
                        pts.append([pp[0] - pv[0], -(pp[1] - pv[1]), pp[2] - pv[2]])
                        ui = ce[2] if len(ce) > 2 else ce[0]
                        try:
                            uu = pm_uv[ui]
                        except Exception:
                            uu = [0, 0]
                        uvs.append([uu[0] if norm_uv else uu[0] / self.texW, uu[1] if norm_uv else uu[1] / self.texH])
                    if ok:
                        out_polys.append({'pts': pts, 'uv': [(u[0], u[1]) for u in uvs]})
                part['poly'] = out_polys

    def convert_pivot(self, bone, idx, i):
        pv = bone['pivot']
        parent = bone.get('parent')
        if parent is not None:
            pp = idx[parent]['pivot']
            return (pp[i] - pv[i]) if i == 1 else (pv[i] - pp[i])
        return (24 - pv[i]) if i == 1 else pv[i]

    def convert_pivot_cube(self, parent, cube, i):
        pp = parent['pivot']; cp = cube['pivot']
        return (pp[i] - cp[i]) if i == 1 else (cp[i] - pp[i])

    def convert_origin(self, parent_or_none, cube, i):
        if parent_or_none is None:
            ref = cube['pivot']; org = cube['origin']; sz = cube['size']
            return (ref[i] - org[i] - sz[i]) if i == 1 else (org[i] - ref[i])
        pv = parent_or_none['pivot']; org = cube['origin']; sz = cube['size']
        return (pv[i] - org[i] - sz[i]) if i == 1 else (org[i] - pv[i])

    def build_cube(self, bone, cube, idx):
        uv = cube.get('uv')
        size = cube['size']; inflate = cube.get('inflate', 0.0)
        mirror = cube.get('mirror', bone.get('mirror', False))
        crot = cube.get('rotation')
        # transform (Matrix4f):
        M = None
        if crot is not None:
            x = self.convert_origin(None, cube, 0); y = self.convert_origin(None, cube, 1); z = self.convert_origin(None, cube, 2)
            T = self.convert_pivot_cube(bone, cube, 0), self.convert_pivot_cube(bone, cube, 1), self.convert_pivot_cube(bone, cube, 2)
            R = m3mul(m3mul(rot_z(math.radians(crot[2])), rot_y(math.radians(crot[1]))), rot_x(math.radians(crot[0])))
            M = m4_from(R, list(T))
        else:
            x = self.convert_origin(bone, cube, 0); y = self.convert_origin(bone, cube, 1); z = self.convert_origin(bone, cube, 2)
        xEnd = x + size[0]; yEnd = y + size[1]; zEnd = z + size[2]
        x -= inflate; y -= inflate; z -= inflate
        xEnd += inflate; yEnd += inflate; zEnd += inflate
        if mirror:
            x, xEnd = xEnd, x
        v = [None] * 9
        v[1] = [x, y, z]; v[2] = [xEnd, y, z]; v[3] = [xEnd, yEnd, z]; v[4] = [x, yEnd, z]
        v[5] = [x, y, zEnd]; v[6] = [xEnd, y, zEnd]; v[7] = [xEnd, yEnd, zEnd]; v[8] = [x, yEnd, zEnd]
        if M is not None:
            for i in range(1, 9):
                v[i] = m4apply(M, v[i])
        polys = []
        for _, ids, direction in POLY_ORDER:
            if isinstance(uv, dict):
                # FaceUVsItem.getFace(): EAST<->west, WEST<->east, UP<->down, DOWN<->up
                look = {'EAST': 'west', 'WEST': 'east', 'UP': 'down', 'DOWN': 'up', 'NORTH': 'north', 'SOUTH': 'south'}[direction]
                face = uv.get(look)
                if face is None:
                    continue
                u1, vv1 = face['uv']; u2, vv2 = u1 + face['uv_size'][0], vv1 + face['uv_size'][1]
            else:
                # BedrockCubeBox box-UV (not generated here; kept for completeness)
                polys.extend(self.box_uv_polys(v, uv, size, mirror))
                break
            pts = [v[i] for i in ids]
            # BedrockPolygon: vertices[0]=(u2,v1) [1]=(u1,v1) [2]=(u1,v2) [3]=(u2,v2)
            U = [u2 / self.texW, u1 / self.texW, u1 / self.texW, u2 / self.texW]
            V = [vv1 / self.texH, vv1 / self.texH, vv2 / self.texH, vv2 / self.texH]
            if mirror:
                pts = pts[::-1]; U = U[::-1]; V = V[::-1]
            polys.append({'pts': [p[:] for p in pts], 'uv': list(zip(U, V))})
        return {'polys': polys}

    def box_uv_polys(self, v, uv, size, mirror):
        tx, ty = uv
        dx, dy, dz = int(size[0]), int(size[1]), int(size[2])
        p1 = tx + dz; p2 = tx + dz + dx; p3 = tx + dz + dx + dx; p4 = tx + dz + dx + dz; p5 = tx + dz + dx + dz + dx
        p6 = ty + dz; p7 = ty + dz + dy; p8 = ty; p9 = tx
        rects = {2: (p1, p8, p2, p6), 3: (p2, p6, p3, p8), 1: (p9, p6, p1, p7), 4: (p1, p6, p2, p7), 0: (p2, p6, p4, p7), 5: (p4, p6, p5, p7)}
        out = []
        for pi, ids, _ in POLY_ORDER:
            u1, v1, u2, v2 = [x / self.texW if k % 2 == 0 else x / self.texH for k, x in enumerate(rects[pi])]
            pts = [v[i][:] for i in ids]
            U = [u2, u1, u1, u2]; V = [v1, v1, v2, v2]
            if mirror:
                pts = pts[::-1]; U = U[::-1]; V = V[::-1]
            out.append({'pts': pts, 'uv': list(zip(U, V))})
        return out

    def bone_matrix(self, part, pose=None):
        """part-space -> parent-space. T * Rz * Ry * Rx, plus animation pose override."""
        p = part['pos']; rot = part['rot']
        if pose and part['name'] in pose:
            a = pose[part['name']]
            rot = [rot[0] + a[0], rot[1] + a[1], rot[2] + a[2]]
        T = [p[0] / 16.0, p[1] / 16.0, p[2] / 16.0]
        R = m3mul(m3mul(rot_z(rot[2]), rot_y(rot[1])), rot_x(rot[0]))
        return m4_from(R, T)

def load_tex(path):
    im = Image.open(path).convert('RGBA')
    return im

def render(model, tex, view, W, H, bg=None, light=(0.35, 0.75, -0.55)):
    """view: dict root(4x4 model->cam) fov(focal px f) cx cy. Returns float rows RGBA."""
    import numpy as np
    tw, th = tex.size
    ta = np.array(tex).astype(np.float32)
    img = np.zeros((H, W, 4), np.float32)
    if bg is not None:
        img[:, :, :3] = bg; img[:, :, 3] = 255
    zbuf = np.full((H, W), 1e9, np.float32)
    f = view['f']; cx = view['cx']; cy = view['cy']; rootM = view['root']
    L = np.array(light, np.float32); L /= np.linalg.norm(L)

    def walk(part, parentM, pose):
        M = m4mul(parentM, model.bone_matrix(part, pose))
        for c in part['cubes']:
            for poly in c['polys']:
                cp = []
                for p in poly['pts']:
                    w = [p[0] / 16.0, p[1] / 16.0, p[2] / 16.0]
                    m = m4apply(M, w); c2 = m4apply(rootM, m)
                    cp.append(c2)
                if min(p[2] for p in cp) <= 0.05:
                    continue
                # world normal (model space) for lighting & culling: use view-space cross
                a = [cp[1][i] - cp[0][i] for i in range(3)]
                b = [cp[2][i] - cp[0][i] for i in range(3)]
                n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
                nl = math.sqrt(sum(x * x for x in n)) or 1
                n = [x / nl for x in n]
                # face center in view space: cull faces whose normal points away from camera (+z)
                cen = [sum(p[i] for p in cp) / 4 for i in range(3)]
                if sum(n[i] * cen[i] for i in range(3)) > 0:
                    continue
                sh = 0.62 + 0.42 * abs(sum(n[i] * L[i] for i in range(3)))
                scr = [(cx + p[0] / p[2] * f, cy - p[1] / p[2] * f, p[2]) for p in cp]
                uvs = poly['uv']
                # split into two triangles (0,1,2) (0,2,3)
                for tri in ((0, 1, 2), (0, 2, 3)):
                    fill_tri(img, zbuf, [scr[i] for i in tri], [uvs[i] for i in tri], ta, tw, th, sh)
        for ch in part['children']:
            walk(ch, M, pose)

    for r in model.roots:
        walk(r, ident(), view.get('pose'))
    return img

def fill_tri(img, zbuf, P, UV, ta, tw, th, shade):
    H, W = zbuf.shape
    (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = P
    minx = max(0, int(math.floor(min(x0, x1, x2)))); maxx = min(W - 1, int(math.ceil(max(x0, x1, x2))))
    miny = max(0, int(math.floor(min(y0, y1, y2)))); maxy = min(H - 1, int(math.ceil(max(y0, y1, y2))))
    if minx > maxx or miny > maxy: return
    area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    if abs(area) < 1e-9: return
    inv = 1.0 / area
    # perspective-correct: interpolate 1/z, u/z, v/z
    for y in range(miny, maxy + 1):
        py = y + 0.5
        for x in range(minx, maxx + 1):
            px = x + 0.5
            w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv
            w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv
            w2 = 1 - w0 - w1
            if w0 < 0 or w1 < 0 or w2 < 0: continue
            iz = w0 / z0 + w1 / z1 + w2 / z2
            z = 1.0 / iz
            if z >= zbuf[y, x]: continue
            u = (w0 * UV[0][0] / z0 + w1 * UV[1][0] / z1 + w2 * UV[2][0] / z2) * z
            v = (w0 * UV[0][1] / z0 + w1 * UV[1][1] / z1 + w2 * UV[2][1] / z2) * z
            tx = int(u * tw) % tw if u >= 0 else 0
            ty = int(v * th) % th if v >= 0 else 0
            tx = min(tw - 1, max(0, int(u * tw))); ty = min(th - 1, max(0, int(v * th)))
            r, g, b, a = ta[ty, tx]
            if a < 128: continue
            zbuf[y, x] = z
            img[y, x, 0] = r * shade; img[y, x, 1] = g * shade; img[y, x, 2] = b * shade; img[y, x, 3] = 255