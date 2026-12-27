"""与 src/terminalSyntax.ts 一致的命令匹配和模板检查。"""

import re


_QUOTED = re.compile(r""""(?:""|[^"])*"|'(?:''|[^'])*'""")
_PART = re.compile(_QUOTED.pattern + r'''|[^"']+''')
_QUOTED_PLACEHOLDER = re.compile(r"#|<[\w .:-]+>|\{[\w .:-]+\}|\(value\d*\)", re.I | re.ASCII)
_PLACEHOLDER = re.compile(
    r"[<>{}\[\]|]|\.\.\."
    r"|#(?!(?:h[\da-f]+|q[0-7]+|b[01]+)(?:[\s,)]|$)|\d)"
    r"|%[-+.\d]*[sdifge]"
    r"|\(\s*(?:\\?\s*\)|\w+\s*\(|[^()@]*\b(?:value\d*|channel|selectedChannel)\b)",
    re.I | re.ASCII,
)


def reply_key(command):
    def normalize(match):
        part = match[0]
        return part if part[0] in "'\"" else part.upper()

    return _PART.sub(normalize, command.strip().removeprefix(":"))


def has_unresolved_template(command):
    # 保留通道列表、进制数、数据块和普通引号内容，拦截参考资料中的参数表达式。
    def mask(match):
        return "#" if _QUOTED_PLACEHOLDER.fullmatch(match[0][1:-1].strip()) else " "

    return bool(_PLACEHOLDER.search(_QUOTED.sub(mask, command)))
