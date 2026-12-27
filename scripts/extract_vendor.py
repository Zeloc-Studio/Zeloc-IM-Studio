"""离线读取厂商命令事实，禁止导入第三方代码。line 为 wheel 内的稳定编号。"""

from collections import Counter, defaultdict
import csv
import hashlib
import re
from pathlib import Path
from zipfile import ZipFile

# 主型号取 wheel METADATA 的 Summary。ScopeStudio 等软件目标不纳入仪器。
RS = {'RsSmw': ('SMW200A',), 'RsSmbv': ('SMBV100B',), 'rsmxo': ('MXO',), 'rsrtx': ('RTO', 'RTP')}
CONVERTERS = {'str_to_bool': 'bool', 'str_to_int':'int','str_to_float':'float',
              'str_to_scalar_enum':'enum','str_to_str':'str'}
GROUPS = {'SOURCE':'信号源','SOURCE1':'信号源 CH1','SOURCE2':'信号源 CH2','TRIGGER':'触发',
          'HORIZONTAL':'水平','ACQUIRE':'采集','CURSOR':'游标','DISPLAY':'显示','TIMEBASE':'时基',
          'HDEFINITION':'高分辨率','FORMAT':'格式','DATA':'数据格式','WFMOUTPRE':'波形前导',
          'WFMINPRE':'波形前导','ZOOM':'缩放','AWGCONTROL':'任意波形','AFG':'信号源'}
DENIED = {'EVENT', 'EVENTS', 'CATALOG', 'FILE', 'SAVE', 'RECALL', 'RESET', 'DELETE', 'EXECUTE',
          'INITIATE', 'ERROR', 'TEST', 'SYSTEM', 'STATUS', 'CLEAR', 'EXECUTABLE', 'DIAGNOSTIC'}
TEK_SYNTAX = re.compile(r'^\s*- ([A-Za-z][A-Za-z0-9]*(?::[A-Za-z][A-Za-z0-9]*)*\?)\s*$')
RS_SYNTAX = re.compile(r"^\s*response = self\._core\.io\.query_str\('([A-Za-z][A-Za-z0-9]*(?::[A-Za-z][A-Za-z0-9]*)*\?)'\)\s*$")


def _parse(archive, name, counts, locations):
    tek = name == 'tm_devices'
    groups = defaultdict(dict)
    for file in sorted(archive.namelist()):
        if not file.endswith('.py') or ('/gen_' if tek else '/Implementations/') not in file:
            continue
        if archive.getinfo(file).file_size > 10_000_000:
            raise ValueError(file)
        text = archive.read(file).decode('utf-8-sig')
        counts['sourceFiles'] += 1
        lines = text.splitlines()
        if tek:
            # 仅引用模块头部公开的型号与命令列表，不拼接实例变量、格式串和 TSP 代码。
            header = text.partition('"""')[2].partition('"""')[0]
            match = re.search(r'following models:\s*(.*?)\n\s*\n', header, re.S)
            if not match or 'Commands and Queries:' not in header:
                continue
            models = [s.strip() for s in match[1].split(',') if re.fullmatch(
                r'(?:AFG|AWG|DPO|DSA|LPD|MDO|MSO)[A-Z0-9]+', s.strip())]
            body = header.partition('Commands and Queries:')[2].split(chr(96)*3)
            if len(body) < 3 or not models:
                continue
            start = text[:text.index(body[1])].count('\n')
            lines = body[1].splitlines()
        else:
            models = RS[name]
            start = 0
        for idx,line in enumerate(lines):
            m = (TEK_SYNTAX if tek else RS_SYNTAX).fullmatch(line)
            if not m:
                continue
            counts['literalQueries'] += 1
            cmd = m[1]
            tokens = cmd[:-1].upper().split(':')
            if tokens[0] not in GROUPS or DENIED.intersection(tokens) or len(cmd)>110:
                continue
            response = ''
            if not tek and idx+1 < len(lines):
                convert = re.match(r'\s*return Conversions\.(\w+)\(response[,)]',lines[idx+1])
                if convert:
                    response = CONVERTERS.get(convert[1],'')
            number = len(locations)+1
            locations.append((file,start+idx+1))
            label = GROUPS[tokens[0]]+' · '+cmd[:-1].split(':')[-1]
            for model in models:
                existing = groups[model].get(cmd.upper())
                if existing is None:
                    groups[model][cmd.upper()] = [cmd,label,number,'',response]
                elif existing[4]!=response:
                    # 返回类型有冲突时，不猜测解析方式。
                    existing[4]=''
                    counts['responseDisagreements']+=1
    return groups


def extract(root: Path, trace=None):
    counts = Counter()
    result = []
    with (root/'离线下载_PyPI文件清单.csv').open(encoding='utf-8-sig',newline='') as stream:
        files = {r['包名']:r for r in csv.DictReader(stream) if r['类型']=='wheel'}
    for name in ['tm_devices',*RS]:
        item = files[name]
        path = root/'官方PyPI包'/name/item['文件名']
        if path.name != item['文件名'] or hashlib.sha256(path.read_bytes()).hexdigest()!=item['SHA256_官方']:
            raise ValueError('厂商包与本地清单不一致 '+name)
        with ZipFile(path) as archive:
            meta = archive.read(next(k for k in archive.namelist() if k.endswith('.dist-info/METADATA'))).decode()
            expected='Apache-2.0' if name=='tm_devices' else 'MIT'
            if ('License-Expression: '+expected) not in meta.splitlines():
                raise ValueError('厂商许可需重新核对 '+name)
            if name in RS and not all(any(model in l for l in meta.splitlines() if l.startswith(('Summary:','Supported instruments:'))) for model in RS[name]):
                raise ValueError('目标需重新核对 '+name)
            locations = []
            groups = _parse(archive,name,counts,locations)
            if trace is not None:
                trace[path.name]=locations
        for model, commands in sorted(groups.items()):
            result.append(dict(vendor='Tektronix' if name=='tm_devices' else 'Rohde & Schwarz',
                               model=model,series=name not in ('RsSmw','RsSmbv'),
                               kind='generator' if model.startswith(('AFG','AWG','SMW','SMBV')) else 'scope',
                               ref='官方PyPI包/'+name+'/'+path.name,commands=list(commands.values())))
    counts.update(profiles=len(result),series=sum(p['series'] for p in result),
                  commands=sum(len(p['commands']) for p in result),
                  uniqueQueries=len({c[0].upper() for p in result for c in p['commands']}))
    return result,dict(counts)


if __name__=='__main__':
    import json
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=Path(__file__).resolve().parents[2]/'OLD/参考资料/其他/厂商Python库')
    parser.add_argument('--trace',type=Path,help='输出 wheel 条目编号到文件和源码行的对照表')
    args=parser.parse_args()
    trace={}
    _,stats=extract(args.root,trace)
    if args.trace:
        args.trace.write_text(json.dumps(trace,ensure_ascii=False),encoding='utf-8')
    print(stats)
