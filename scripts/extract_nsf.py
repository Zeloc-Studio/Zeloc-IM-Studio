"""离线核对 ATECLOUD 现成的明文表与 JSON，只输出单条命令参考。"""
from __future__ import annotations

import csv
import json
import re
from collections import Counter, defaultdict
from itertools import groupby
from pathlib import Path

KINDS = {'数字万用表': 'dmm', '直流电源': 'supply', '交流电源': 'supply', '示波器': 'scope',
         '信号源': 'generator', '射频信号源': 'generator', '函数信号发生器': 'generator',
         '射频信号发生器': 'generator'}
GENERIC = {'源表', '直流电子负载', '电子负载', '交/直流负载', '频谱分析仪', '矢量网络分析仪',
           '网络分析仪', '数据采集器', '功率计', '功率分析仪', 'LCR测试仪', 'LCR表', 'LCR数字电桥',
           '射频功率计', '频率计数器'}
ACTION = '动作模板(action_template)'
REF = 'ATECLOUD全量/全部指令.csv'
BRANDS = {'RS': 'Rohde & Schwarz', 'GWINSTEK': 'GW Instek', 'KEYSIGHT': 'Keysight',
          'FLUKE': 'Fluke', 'TELEDYNE': 'Teledyne', 'YOKOGAWA': 'Yokogawa'}
# 同一型号跨类、源表内出现 TSP 脚本、系列名称或明显归类异常时不能直接推广为设备驱动。
AMBIGUOUS = re.compile(r'^(?:MS01254HD-S|DG2072|88|4312822|DP832A-1|2400-1|SMBV100A-N5181|'
                       r'(?:UTE98|USG|MSO\d000|UPO\d000|UTD\d000|UTG\d000|AFG31000|DSG3000).*|'
                       r'33500B|U3400|RTH|648[25]|IT8600|GVM-9102)$', re.I)
TOKEN = re.compile(r'\{\{([a-zA-Z_]\w{0,39})\}\}', re.ASCII)
SCPI = re.compile(r'(?P<head>\*[A-Za-z]{3}|:?[a-zA-Z][A-Za-z0-9_]*(?::[A-Za-z][A-Za-z0-9_]*)*)'
                  r'(?P<query>\?)?(?: +(?P<args>[a-zA-Z0-9_.+\-]+(?: *, *[a-zA-Z0-9_.+\-]+)*))?')
COMMON = set('IDN? OPT? OPC? OPC RST CLS TST? TRG WAI ESE ESE? ESR? SRE SRE? STB? SAV RCL'.split())
SIMPLE = set(('VOLT VOLTAGE CURR CURRENT OUTP OUTPUT FREQ FREQUENCY READ FETC FETCH MEAS MEASURE APPL APPLY '
              'RUN STOP SING SINGLE AUTO AUTOSET INIT INITIATE ABOR ABORT INST INSTRUMENT FUNC FUNCTION '
              'CURVE CURV MODE POW POWER RES RESISTANCE INP INPUT LOAD').split())


def _rows(path):
    # 多行描述会令 CSV 记录编号与文本编辑器行号不同。
    with path.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream)
        _ = reader.fieldnames
        while True:
            line = reader.line_num + 1
            row = next(reader, None)
            if row is None:
                break
            yield line, row


def _profile(info):
    kind, model, vendor = info['仪器类型'], info['型号'].strip(), info['厂商'].strip()
    if kind not in KINDS and kind not in GENERIC:
        return
    if info['格式'] not in {'未标注', 'ascii'} or info['状态'] != '解析成功':
        return
    v = re.fullmatch(r'.*（([^（）]+)）', vendor)
    vendor = v[1] if v else vendor
    vendor = BRANDS.get(vendor, vendor)
    if vendor in ('Namisoft', 'Meta', 'ITCH') or not vendor:
        return
    if vendor == 'Keithley':
        model = re.sub('^MODEL *', '', model, flags=re.I)
        if model.startswith('26') or model == '6847':
            return
    if vendor == 'HP' and model == 'HP3458A':
        model = '3458A'
    if vendor == 'Tektronix':
        model = re.sub(r'^TDS +', 'TDS', model)
    if (not re.fullmatch(r'[A-Za-z0-9][ A-Za-z0-9+.-]{1,43}[A-Za-z0-9+]|45', model)
            or not re.search(r'\d', model) or re.search(r'^Ver\d|^LTD\.|copy|demo|old|test|sample| MY\d{5}', model, re.I)
            or AMBIGUOUS.fullmatch(model) or (kind == '直流电源' and model == 'B2902A')):
        return
    return dict(vendor=vendor, model=model, kind=KINDS.get(kind, 'generic'), subtype=kind, ref=REF)


def _text(value, limit=40):
    text = str(value or '').strip()
    if len(text) > limit or not text.isprintable() or re.search(r'[<>\\{}�]|(?:https?:|锟斤拷)', text):
        return ''
    return text


def _field(field, key):
    title = _text(field.get(key), 28)
    kind = _text(field.get('kind'), 12)
    unit = _text(field.get('unit'), 12)
    if unit in ('/', '-', '--', '无'):
        unit = ''
    return ' '.join(dict.fromkeys(v for v in (title, kind, unit) if v))


def _command(item, line):
    action = (item.get('action_template') or '').strip(' ')
    title = _text(item.get('instruction_name'), 55)
    if not title or len(action) > 200 or not action.isascii() or not action.isprintable():
        return 'invalid_text'
    if ';' in action:
        return 'chain'
    # 仅用替身判断语法，实际保留原文大小写与 {{占位符}}，不能当作已填好的实机命令。
    tokens = set(TOKEN.findall(action))
    grammar = TOKEN.sub('X', action)
    match = SCPI.fullmatch(grammar)
    if not match:
        return 'syntax'
    # 路径内只接纳附在固定助记符后的通道或序号，禁止动态替换整个子系统。
    path = action.partition(' ')[0]
    for token in TOKEN.finditer(path):
        if (not token.start() or not path[token.start()-1].isalpha()
                or path[token.end():token.end()+1] not in ('', ':', '?')
                or not re.fullmatch(r'chan|channel|ch|cn|[mn]|mn|num|trace|mk|marker|\w+_(num|index|id|number|n|idx)',
                                    token[1], re.I)):
            return 'dynamic_or_system'
    head = match['head'].lstrip(':').upper()
    reading = bool(match['query'])
    if head.startswith('*'):
        if head[1:] + ('?' if reading else '') not in COMMON:
            return 'common'
    elif ':' not in head and head not in SIMPLE:
        return 'not_scpi'
    # 任意命令路径或脚本不可由传入的参数拼装。仅保留有固定子系统的模板。
    if ':X:' in head or head.endswith(':X') or re.search(r'(?i)(?:^|:)(?:MMEM|FILE|DIAG|SYST:SEC|CAL:|CALIBR)', head):
        return 'dynamic_or_system'
    args = match['args'] or ''
    if re.search(r'^(?:[a-fA-F0-9]{2} ){2,}', grammar) or '..' in args:
        return 'syntax'
    if head.startswith('*') and bool(args) != (not reading and head in ('*ESE', '*SRE', '*SAV', '*RCL')):
        return 'parameters'
    if item.get('instruction_type') != (3 if reading else 2):
        return 'direction'
    if re.match(r'查询|获取|读取' if not reading else '设置|写入|设定', title):
        return 'direction'
    params, replies = item.get('params'), item.get('replys')
    if not isinstance(params, list) or not isinstance(replies, list) or not all(isinstance(v, dict) for v in params + replies):
        return 'metadata'
    active = [v for v in params if v.get('is_use') is True and not v.get('is_delete')]
    if tokens != {v.get('code') for v in active} or len(active) != len(tokens):
        return 'parameters'
    if reading != bool(replies) or any(v.get('is_delete') for v in replies):
        return 'response'
    if len(replies) > 1:
        return 'multi_response'
    fields = []
    for param in active:
        description = _field(param, 'name')
        if not description:
            return 'parameters'
        fields.append(param['code'] + ' ' + description)
    response = _field(replies[0], 'label') if reading else ''
    if reading and not response:
        return 'response'
    if head == '*IDN' and reading:
        response = '身份字符串'
    return [action, title, line, ' · '.join(fields), response]


def _load(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def _sample_check(root, full):
    def signature(item):
        return (item.get('instruction_code'), item.get('instruction_name'), item.get('instruction_type'),
                item.get('action_template'))
    result = {}
    for path in sorted(root.glob('*_命令库.json')):
        sample = _load(path)['instructions']
        twin = full / '命令库JSON' / path.name
        same = twin.is_file() and list(map(signature, sample)) == list(map(signature, _load(twin)['instructions']))
        csv_file = root / path.name.replace('_命令库.json', '_指令列表.csv')
        rows = [r for _, r in _rows(csv_file)] if csv_file.is_file() else []
        aligned = len(rows) == len(sample) and all(
            (r['指令代码'], r['指令名称'], r[ACTION], r['指令ID']) ==
            (v['instruction_code'], v['instruction_name'], v['action_template'] or '', v['id'])
            for r, v in zip(rows, sample)
        )
        result[path.name] = {'count': len(sample), 'sameActions': same, 'sameCsv': aligned}
    return result


def extract(root: Path):
    """root 指向 NSF解析结果。使用现成 CSV 与清理后的 JSON，不打开外部脚本或二进制。"""
    base = root / 'ATECLOUD全量'
    models = {r['资源ID']: r for _, r in _rows(base / '型号目录.csv')}
    quality = {r['资源ID']: r for _, r in _rows(base / '筛查/型号质量汇总.csv')}
    grades, high = Counter(), {}
    for _, r in _rows(base / '筛查/筛查明细_全部指令.csv'):
        grades[r['筛查等级']] += 1
        if r['筛查等级'] == '高' and not r['阻断项'] and not r['警告项']:
            high[r['唯一键']] = r['指令ID'], r[ACTION], r['指令类型显示']
    excluded = Counter()
    by_device = {}
    seen = conflicts = 0
    normal = {}
    for resource, rows in groupby(_rows(base / '全部指令.csv'), lambda pair: pair[1]['源资源ID']):
        lines = list(rows)
        seen += len(lines)
        info, review = models[resource], quality[resource]
        profile = _profile(info)
        if not profile or review['parser_info非空'] != '否' or review['疑似测试/demo/旧/副本来源名称'] != 'False':
            excluded['excluded_profile'] += len(lines)
            continue
        path = (base / info['本地命令库JSON']).resolve()
        if path.parent != (base / '命令库JSON').resolve() or path.suffix != '.json':
            raise ValueError('非预期的逐型号 JSON 路径')
        data = _load(path)
        items, model = data['instructions'], data['model_info']
        if (data['source']['source_resource_id'] != resource or model['model_name'] != info['型号']
                or model['manufacturer_name'] != info['厂商'] or model['instrument_kind'] != info['仪器类型']
                or len(items) != int(info['指令数']) or data.get('parser', {}).get('parser_info')):
            excluded['profile_mismatch'] += len(lines)
            continue
        key = tuple(re.sub(r'[^A-Z0-9+\u4e00-\u9fff]', '', profile[k].upper()) for k in ('vendor', 'model', 'kind'))
        definitions = by_device.setdefault(key, (profile, defaultdict(list)))[1]
        for line, r in lines:
            num = int(r['型号内指令序号'])
            grade = high.get(resource + '|' + str(num))
            if grade != (r['指令ID'], r[ACTION], r['指令类型']):
                excluded['not_high'] += 1
                continue
            item = items[num-1] if 1 <= num <= len(items) else None
            if (not item or not r['指令ID'] or item.get('id') != r['指令ID'] or item.get('action_template') != r[ACTION]
                    or item.get('instruction_name') != r['指令名称'] or item.get('instruction_code') != r['指令代码']
                    or any(r[k] != info[k] for k in ('型号', '厂商', '仪器类型'))):
                excluded['source_mismatch'] += 1
                continue
            entry = _command(item, line)
            if isinstance(entry, str):
                excluded[entry] += 1
                continue
            if profile['vendor'] == 'Keithley' and profile['model'].startswith('24') and (
                    '通道' in entry[1] or '通道' in entry[3]):
                excluded['channel_conflict'] += 1
                continue
            normal[line] = item.get('instruction_normal')
            definitions[entry[0].lstrip(':').upper()].append(entry)
    output = []
    for profile, definitions in by_device.values():
        commands = []
        for definitions_for_key in definitions.values():
            if len({tuple(entry[3:]) for entry in definitions_for_key}) > 1:
                conflicts += 1
                excluded['metadata_conflict'] += len(definitions_for_key)
                continue
            commands.append(definitions_for_key[0])
            excluded['duplicate'] += len(definitions_for_key)-1
        if commands:
            output.append(dict(profile, commands=commands))
    retained = [cmd for profile in output for cmd in profile['commands']]
    count = len(retained)
    flags = Counter(str(normal[cmd[2]]) for cmd in retained)
    if seen != sum(grades.values()) or seen != count + sum(excluded.values()):
        raise ValueError('原始命令数与审查记录数量不一致')
    return output, dict(resources=len(models), scanned=seen, grades=dict(grades), excluded=dict(excluded),
                        profiles=len(output), commands=count, conflicts=conflicts, instructionNormal=dict(flags),
                        templates=sum('{{' in cmd[0] for cmd in retained),
                        kinds=dict(Counter(d['kind'] for d in output)), samples=_sample_check(root, base))
