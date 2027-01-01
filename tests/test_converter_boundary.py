#!/usr/bin/env python3
"""全量转换脚本边界测试：异常 JSON / 越界与非法数值 / 路径安全 / 全量真实枪数据规范化。"""
import math, os, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import convert_tacz as ct


class ConverterBoundary(unittest.TestCase):
    def test_safe_num(self):
        self.assertEqual(ct.safe_num('3.5', 0), 3.5)
        self.assertEqual(ct.safe_num(None, 7), 7)
        self.assertEqual(ct.safe_num('abc', 7), 7)
        self.assertEqual(ct.safe_num(float('nan'), 7), 7)
        self.assertEqual(ct.safe_num(float('inf'), 7), 7)
        self.assertEqual(ct.safe_num(-1e99, 0, 0, 100), 0)
        self.assertEqual(ct.safe_num(1e99, 0, 0, 100), 100)
        self.assertEqual(ct.safe_num(True, 0), 1.0)

    def test_safe_int(self):
        self.assertEqual(ct.safe_int('12.6', 1), 13)
        self.assertEqual(ct.safe_int(1e99, 1, 1, 9999), 9999)
        self.assertEqual(ct.safe_int(-50, 5, 1, 10), 1)

    def test_safe_id_rejects_injection(self):
        for bad in ['../evil', 'a/b', 'A B', 'x' * 65, '', None, '枪', 'a.b', 'a\\b']:
            self.assertEqual(ct.safe_id(bad, 'fallback'), 'fallback', repr(bad))
        self.assertEqual(ct.safe_id('glock_17', 'x'), 'glock_17')
        self.assertEqual(ct.safe_id('a' * 64, 'x'), 'a' * 64)

    def test_jsonc_edge_cases(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'x.json'
            p.write_text('\ufeff{ // c\n "a": [1,2,], /* b */ "s":"http://x//y", }\n', encoding='utf-8')
            self.assertEqual(ct.load_jsonc(p), {'a': [1, 2], 's': 'http://x//y'})
            p.write_text('{bad json', encoding='utf-8')
            with self.assertRaises(ct.ConvertError):
                ct.load_jsonc(p)
            with self.assertRaises(ct.ConvertError):
                ct.load_jsonc(Path(d) / 'missing.json')

    def test_normalize_bad_inputs(self):
        cases = [None, [], 'x', 123, {}, {'bullet': []},
                 {'ammo_amount': -5, 'rpm': 1e12, 'fire_mode': 'auto', 'extended_mag_ammo_amount': 'oops',
                  'bullet': {'damage': float('nan'), 'pellets': -9}, 'reload': {'feed': None, 'cooldown': []}},
                 {'ammo_amount': 1e20, 'rpm': -300, 'fire_mode': ['auto', 'nope', 'burst', 'auto'],
                  'extended_mag_ammo_amount': [0, 1e20, 'x', 4],
                  'bullet': {'damage': -100, 'pellets': 9999, 'extra_damage': {'damage_adjust': [[-5, -10], [float('inf'), float('nan')]]}},
                  'reload': {'feed': {'tactical': -1, 'empty': 1e6}, 'cooldown': {'tactical': 0, 'empty': -3}},
                  'recoil': {'pitch': 'bad', 'yaw': float('inf')}}]
        for raw in cases:
            out = ct.normalize_gun_data(raw, 'gun')
            for k, v in out.items():
                if isinstance(v, (int, float)):
                    self.assertTrue(math.isfinite(v), (k, v))
            self.assertGreaterEqual(out['mag'], 1)
            self.assertGreaterEqual(out['rpm'], 1)
            self.assertLessEqual(out['rpm'], 12000)
            self.assertGreaterEqual(out['reloadCoolT'], 0.05)
            self.assertGreaterEqual(out['reloadCoolE'], 0.05)
            self.assertTrue(out['fireModes'])
            self.assertGreaterEqual(out['stand'], 0)
            self.assertGreaterEqual(out['aimInacc'], 0)
            self.assertIsInstance(out['damageAdjust'], list)

    def test_normalize_extmag_monotonic_and_modes(self):
        out = ct.normalize_gun_data({'ammo_amount': 20, 'extended_mag_ammo_amount': [5, 10], 'fire_mode': ['semi', 'burst'], 'burst_data': {'count': -3, 'bpm': 1e9}}, 'x')
        self.assertEqual(out['mag'], 20)
        self.assertTrue(all(x >= 20 for x in out['extMag']))
        self.assertEqual(out['fireModes'], ['semi', 'burst'])
        self.assertGreaterEqual(out['burst']['count'], 1)
        self.assertLessEqual(out['burst']['bpm'], 12000)

    def test_all_real_gun_data(self):
        files = sorted((ct.DEFAULT_SRC / 'data/tacz/data/guns').glob('*_data.json'))
        self.assertGreaterEqual(len(files), 60)
        for p in files:
            gid = p.name[:-len('_data.json')]
            raw = ct.load_jsonc(p)
            out = ct.normalize_gun_data(raw, gid)
            self.assertGreaterEqual(out['mag'], 1, gid)
            self.assertGreater(out['dmg'], 0, gid)
            self.assertLessEqual(out['rpm'], 12000, gid)
            self.assertGreaterEqual(out['aim'], 0.01, gid)
            self.assertGreaterEqual(out['sprint'], 0.01, gid)
            self.assertTrue(all(math.isfinite(x) for x in [out['stand'], out['moveInacc'], out['sneak'], out['lie'], out['aimInacc']]), gid)
            for pair in out['damageAdjust']:
                self.assertEqual(len(pair), 2, gid)
                self.assertTrue(math.isfinite(pair[1]), gid)

    def test_convert_error_paths_not_crash(self):
        # 非存在资源路径、空 ref 的安全行为
        self.assertIsNone(ct.res_path('', 'gun'))
        self.assertIsNone(ct.tex_ref_path(None))
        # 配方材料异常值不抛异常
        self.assertIsInstance(ct.recipe_ingredients(None), list)


if __name__ == '__main__':
    unittest.main(verbosity=2)
