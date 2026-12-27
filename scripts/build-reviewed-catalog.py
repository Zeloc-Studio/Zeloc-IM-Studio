"""只使用三个指定的本地目录。构建时复用同一资料页，运行时才解析命令。"""
import json
from pathlib import Path
import extract_nsf
import extract_testflow
import extract_vendor

BASE = Path(__file__).resolve().parents[1]
OLD = BASE.parent / 'OLD' / '参考资料' / '其他'
SOURCES = [('NSF', 'NSF解析结果', extract_nsf), ('TestFlow', 'TestFlow命令库', extract_testflow),
           ('Python', '厂商Python库', extract_vendor)]


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def build():
    groups, reports = {}, {}
    for name, folder, module in SOURCES:
        items, stats = module.extract(OLD / folder)
        reports[name] = stats
        print(name, len(items), flush=True)
        for item in items:
            rows = item['commands']
            assert item['kind'] in ('dmm', 'scope', 'supply', 'generator', 'generic')
            assert rows and all(len(row) == 5 and isinstance(row[2], int) and
                                all(isinstance(row[i], str) for i in (0, 1, 3, 4)) for row in rows)
            key = (name, item['ref'], item.get('subtype', ''), bool(item.get('series')), compact(rows))
            groups.setdefault(key, []).append([item['vendor'], item['model'], item['kind']])
    records = [dict(source=s, ref=r, subtype=t, series=series, models=models, rows=rows)
               for (s, r, t, series, rows), models in groups.items()]
    reports['groups'] = len(records)
    reports['rows'] = sum(len(json.loads(g['rows'])) for g in records)
    reports['modelRows'] = sum(len(json.loads(g['rows'])) * len(g['models']) for g in records)
    (BASE / 'docs/0.4.17-审查统计.json').write_text(
        json.dumps(reports, indent=2, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
    (BASE / 'src/reviewed.generated.json').write_text(
        '[\n' + ',\n'.join(map(compact, records)) + '\n]\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    build()
