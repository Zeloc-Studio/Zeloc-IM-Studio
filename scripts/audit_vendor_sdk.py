"""核验厂商包的本地清单和元数据。不解压到磁盘，不导入外部 SDK。"""

import argparse
import csv
from email.parser import BytesHeaderParser
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile

BASE = Path(__file__).resolve().parents[1]
ROOT = BASE.parent / 'OLD/参考资料/其他/厂商Python库'
OUT = BASE / 'src/vendorSdk.generated.json'
PIN = 'd3c4e0b25a0d31ce5c2ccb21b3d9bc347ee031eae91b46de3d7fb565739a1fc2'


def rows(path):
    with path.open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def verify_files(root):
    packages = {}
    for item in rows(root/'离线下载_PyPI文件清单.csv'):
        name, filename = item['包名'], item['文件名']
        path = root/'官方PyPI包'/name/filename
        if path.name != filename or path.parent.name != name or not path.resolve().is_relative_to(root.resolve()):
            raise ValueError(filename)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if path.stat().st_size != int(item['字节']) or digest != item['SHA256_官方'] or digest != item['SHA256_实际']:
            raise ValueError('文件或摘要不一致 '+filename)
        p = packages.setdefault(name, {'version':item['版本'],'files':[]})
        if p['version'] != item['版本'] or filename in p['files']:
            raise ValueError('版本或重复文件 '+filename)
        p['files'].append(filename)
        if filename.endswith('.whl'):
            with ZipFile(path) as z:
                metadata, = [k for k in z.namelist() if k.endswith('.dist-info/METADATA')]
                if z.getinfo(metadata).file_size > 3_000_000:
                    raise ValueError(filename)
                h = BytesHeaderParser().parsebytes(z.read(metadata))
                key = lambda n: re.sub('[-_.]+','-',n.lower())
                if key(h['Name']) != key(name) or h['Version'] != item['版本']:
                    raise ValueError('包元数据不一致 '+filename)
                p['python'] = h.get('Requires-Python','')
                p['platform'] = filename[:-4].rsplit('-',1)[1]
                p['license'] = h.get('License-Expression','')
                p['deps'] = [r.split(';')[0].strip() for r in h.get_all('Requires-Dist',[]) if 'extra ==' not in r]
                if name == 'RsInstrument':
                    if digest != PIN or p['license'] != 'MIT':
                        raise ValueError('RsInstrument 未审核的版本')
                    # 内置模块全部与指定版本逐字节比对，避免误将整个 SDK 和硬件访问层打入。
                    for file in ['Conversions','Properties','ScpiEnums','InstrumentErrors','Utilities','LICENSE']:
                        src = metadata.split('/')[0]+'/licenses/LICENSE' if file=='LICENSE' else 'RsInstrument/Internal/'+file+'.py'
                        if z.read(src) != (BASE/'engine/rs_scpi'/Path(src).name).read_bytes():
                            raise ValueError('本地内置模块与来源不一致 '+file)
    if 'RsInstrument' not in packages or packages['RsInstrument'].get('license') != 'MIT':
        raise ValueError('缺少已审核的 RsInstrument wheel')
    return packages


def build(root):
    packages = verify_files(root)
    catalog = {r['PyPI/安装名']:r for r in rows(root/'厂商Python库清单.csv') if r['分组']=='官方资源'}
    repos = [r for r in rows(root/'离线下载_GitHub仓库清单.csv') if r['状态']=='成功']
    for r in repos:
        path = (root.parent/r['本地路径']).resolve()
        if not path.is_relative_to((root/'官方GitHub仓库').resolve()) or not path.is_dir() or not any(path.iterdir()):
            raise ValueError('缺少本地仓库 '+r['Repo'])
    result = []
    for name,p in sorted(packages.items(),key=lambda entry:entry[0].casefold()):
        c = catalog[name]
        url = c['官方文档'] if re.fullmatch(r'https://[A-Za-z0-9./_#%+~?=&-]+', c['官方文档']) else c['PyPI链接']
        if not re.fullmatch(r'https://[A-Za-z0-9./_#%+~?=&-]+',url):
            url = 'https://pypi.org/project/'+name+'/'
        result.append(dict(name=name,vendor=c['厂商(英文)'],version=p['version'],
            license=p.get('license') or c['许可证'],models=c['支持设备/系列'],category=c['类别'],
            requires=c['通信接口/关键依赖'],python=p.get('python',''),platform=p.get('platform','sdist'),
            docs=url,bundled=name=='RsInstrument',verified=True,dependencies=p.get('deps',[])))
    count = sum(len(p['files']) for p in packages.values())
    return dict(packages=result, files=count, verifiedFiles=count, repositories=len(repos))


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=ROOT)
    parser.add_argument('--check',action='store_true')
    args = parser.parse_args()
    index = build(args.root)
    data = json.dumps(index, ensure_ascii=False, indent=2)+'\n'
    if args.check:
        if data != OUT.read_text(encoding='utf8'):
            raise SystemExit('厂商目录需要重新生成')
    else:
        OUT.write_text(data,encoding='utf8',newline='\n')
    print(len(index['packages']),index['verifiedFiles'],index['repositories'])
