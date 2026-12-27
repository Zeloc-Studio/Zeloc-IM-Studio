"""离线回归。可单独运行，缺少 OLD 明文资料时只跳过全量检查。"""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from extract_nsf import _command, _profile, _rows, extract


ROOT = Path(__file__).resolve().parents[2] / 'OLD/参考资料/其他/NSF解析结果'


def query(syntax='*IDN?'):
    return dict(action_template=syntax, instruction_type=3, instruction_name='获取标识',
                params=[], replys=[dict(label='返回值', kind='字符串')])


class AuditTest(unittest.TestCase):
    def test_identity_and_invalid_queries(self):
        self.assertEqual(_command(query(), 8), ['*IDN?', '获取标识', 8, '', '身份字符串'])
        for syntax in ('*IDN?;*RST', '*IDN?\n', 'x=print()', ':{{cmd}}:VOLT?', '*IDN? 1',
                       'SYST:SEC?', 'CH{{chan}}:VOLT?', 'VOLT', 'MMEM:DATA?'):
            with self.subTest(syntax=syntax):
                self.assertIsInstance(_command(query(syntax), 9), str)
        self.assertEqual(_command(dict(query(), instruction_type=2), 8), 'direction')
        self.assertEqual(_command(dict(query(), replys=[]), 8), 'response')

    def test_template(self):
        row = dict(action_template='CH{{chan}}:SCAle {{scale}}', instruction_name='调整刻度',
                   instruction_type=2, replys=[], params=[
                       dict(code='chan', name='通道', is_use=True),
                       dict(code='scale', name='刻度', is_use=True, unit='V')])
        self.assertEqual(_command(row, 3)[3], 'chan 通道 · scale 刻度 V')
        row['params'][1]['is_use'] = False
        self.assertEqual(_command(row, 3), 'parameters')

    def test_models(self):
        info = dict(仪器类型='源表', 型号='MODEL 2400', 厂商='吉时利（Keithley）', 格式='未标注', 状态='解析成功')
        self.assertEqual(_profile(info)['kind'], 'generic')
        for model in ('demo2400', 'MODEL 2400【旧】', 'Ver3.9.1808', '2400/2410'):
            self.assertIsNone(_profile(dict(info, 型号=model)))

    def test_physical_lines(self):
        with TemporaryDirectory() as directory:
            file = Path(directory) / 'test.csv'
            file.write_text('name,value\n1,"x\ny"\n2,z\n', encoding='utf8')
            self.assertEqual([i for i, _ in _rows(file)], [2, 4])

    @unittest.skipUnless((ROOT / 'ATECLOUD全量').is_dir(), '无本地资料')
    def test_full_corpus(self):
        profiles, audit = extract(ROOT)
        self.assertTrue(all(v['sameCsv'] and v['sameActions'] for v in audit['samples'].values()))
        self.assertEqual(audit['commands'], sum(audit['instructionNormal'].values()))
        self.assertEqual(audit['scanned'], sum(audit['excluded'].values()) + audit['commands'])
        self.assertEqual(set(audit['kinds']), {'dmm', 'scope', 'supply', 'generator', 'generic'})
        for profile in profiles:
            commands = profile['commands']
            self.assertEqual(len({c[0].upper().lstrip(':') for c in commands}), len(commands))
            for syntax, _, line, _, reply in commands:
                self.assertNotIn(';', syntax)
                self.assertEqual('?' in syntax, bool(reply))
                self.assertGreater(line, 1)


if __name__ == '__main__':
    unittest.main()
