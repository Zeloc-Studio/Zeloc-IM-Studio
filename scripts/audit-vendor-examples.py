"""检查厂商示例快照中的固定查询。示例上下文及平台依赖不能用于自动型号绑定。"""
from pathlib import Path
import json
import re
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT.parent / 'OLD/参考资料/其他/厂商Python库'
QUERY = re.compile(rb"""(?:query|ask)\(\s*["']([:*A-Za-z][a-zA-Z0-9:*_]*\?)["']\s*\)""")
LIMIT = 3_000_000


def scan(files):
    count = calls = oversized = 0
    literals = set()
    for content in files:
        if content is None:
            oversized += 1
            continue
        count += 1
        found = QUERY.findall(content)
        calls += len(found)
        literals.update(s.upper().lstrip(b':') for s in found)
    return dict(files=count, oversized=oversized, calls=calls, distinct=len(literals))


def main():
    reports = {}
    for folder in sorted((BASE / '官方GitHub仓库').iterdir()):
        if folder.is_dir():
            reports[folder.name] = scan(
                path.read_bytes() if path.stat().st_size <= LIMIT else None
                for path in folder.rglob('*.py') if path.is_file() and not path.is_symlink())
    for path in sorted((BASE / '官方示例代码').rglob('*.zip')):
        with ZipFile(path) as z:
            reports[path.name] = scan(
                z.read(item) if item.file_size <= LIMIT else None
                for item in z.infolist() if item.filename.lower().endswith('.py'))
    totals = {key: sum(row[key] for row in reports.values()) for key in ('files', 'oversized', 'calls')}
    totals.update(sources=len(reports), withCalls=sum(bool(row['calls']) for row in reports.values()))
    (ROOT / 'docs/0.4.17-示例扫描.json').write_text(
        json.dumps(dict(summary=totals, sources=reports), ensure_ascii=False, indent=2) + '\n',
        encoding='utf8', newline='\n')
    print(totals)


if __name__ == '__main__':
    main()
