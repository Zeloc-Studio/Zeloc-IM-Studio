"""从 BenchMesh 的 MIT 设备定义生成 Zeloc 的四类仪器参考命令。

运行前安装 PyYAML 6.0.3。日常构建直接读取已生成的 JSON。
"""

import argparse
from collections import Counter
from itertools import product
import json
from pathlib import Path
import re
from urllib.parse import quote

import yaml


KINDS = {"DMM": "dmm", "PSU": "supply", "OSC": "scope", "AWG": "generator"}
CHANNEL_CORRECTIONS = json.loads(Path(__file__).with_name("benchmesh-channel-corrections.json").read_text(encoding="utf-8"))
PLACEHOLDER = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")
SCOPE_CHANNEL = re.compile(r"(?:C|CH|CHAN|CHANNEL)([0-9]+)", re.I)
SCPI_HEADER = re.compile(r"(?:\*[A-Za-z][A-Za-z0-9_]*|:?[A-Za-z][A-Za-z0-9_]*(?::[A-Za-z][A-Za-z0-9_]*)*)\??")
OUTPUT = Path(__file__).resolve().parents[1] / "src/benchmesh.commands.json"


class BenchMeshLoader(yaml.SafeLoader):
    """BenchMesh 将 ON/OFF 等未加引号的枚举值读取为字符串。"""


BenchMeshLoader.yaml_implicit_resolvers = {
    char: [(tag, pattern) for tag, pattern in values if tag != "tag:yaml.org,2002:bool"]
    for char, values in yaml.SafeLoader.yaml_implicit_resolvers.items()
}
BenchMeshLoader.add_implicit_resolver("tag:yaml.org,2002:bool", re.compile(r"^(?:true|false)$"), list("tf"))


def read_definition(path, schema=True):
    data = yaml.load(path.read_text(encoding="utf-8"), Loader=BenchMeshLoader)
    if not isinstance(data, dict) or schema and data.get("schema") != "benchmesh.device/v1":
        raise ValueError(f"Invalid device definition: {path}")
    return data


def merge(base, override):
    # 与 BenchMesh 的 extends 机制一致，映射递归合并，null 删除继承值。
    if not isinstance(base, dict) or not isinstance(override, dict):
        return override
    result = dict(base)
    for name, value in override.items():
        if value is None:
            result.pop(name, None)
        else:
            result[name] = merge(result.get(name), value)
    return result


def resolve(definition, bases, chain=()):
    base = definition.get("extends")
    if base is None:
        return definition
    if base in chain or base not in bases:
        raise ValueError(f"Invalid BenchMesh inheritance: {(*chain, base)}")
    return merge(resolve(bases[base], bases, (*chain, base)), definition)


def named_steps(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for step in value:
            yield from named_steps(step)
    elif isinstance(value, dict) and isinstance(value.get("cmd"), str):
        yield value["cmd"]


def class_command_names(definition, binding):
    """多功能型号按类别提取实际引用的命令。"""
    names = set(named_steps(definition.get("identify")))
    for group in binding.get("poll", []):
        names.update(named_steps(group.get("read")))
    for operation in binding.get("operations", {}).values():
        if isinstance(operation, dict):
            names.update(named_steps(operation.get("get")))
            names.update(named_steps(operation.get("set")))
    return names


def render_commands(command, channels, enum_values=None):
    template = command.get("send")
    reply = command.get("reply", "line")
    if not isinstance(template, str) or reply not in ("line", "none"):
        return
    if command.get("modbus") or command.get("before") or command.get("requires"):
        return
    if not template.isascii() or not template.isprintable() or ";" in template:
        return
    values = []
    fields = list(dict.fromkeys(PLACEHOLDER.findall(template)))
    for field in fields:
        if field == "ch":
            if not isinstance(channels, int) or not 1 <= channels <= 32:
                return
            values.append([str(number) for number in range(1, channels + 1)])
            continue
        parameter = command.get("params", {}).get(field, {})
        if parameter.get("type") != "enum" or "from" in parameter:
            return
        wire_values = list(dict.fromkeys(
            value for name, value in parameter.get("values", {}).items()
            if (enum_values is None or name in enum_values)
            if isinstance(value, str) and value.isascii() and value.isprintable() and not any(c in value for c in "{};")
        ))
        if not wire_values:
            return
        values.append(wire_values)
    # 多个自由参数属于厂商命令语法，由手册提供值及约束。
    if len([field for field in fields if field != "ch"]) > 1:
        return
    for combination in product(*values):
        wire = dict(zip(fields, combination))
        text = PLACEHOLDER.sub(lambda match: wire[match[1]], template).strip()
        if not text or len(text) > 512 or any(c in text for c in "{};"):
            continue
        header = text.partition(" ")[0]
        if SCPI_HEADER.fullmatch(header) and (header.endswith("?") == (reply == "line")):
            yield text


def addressable_channels(definition, model, class_name):
    # DP800 资料中 DP811 系列未单列通道，继承三通道基类会产生错误的 CH2/CH3 命令。
    key = f"{definition['id']}:{class_name}:{model['name']}"
    fallback = CHANNEL_CORRECTIONS.get(key, definition["classes"][class_name].get("channels"))
    return model.get("channels", {}).get(class_name, fallback)


def catalog_commands(definition, model, class_name):
    binding = definition["classes"][class_name]
    channels = addressable_channels(definition, model, class_name)
    features = merge(binding.get("features", {}), model.get("features", {}).get(class_name, {}))
    modes = features.get("modes", {})
    names = class_command_names(definition, binding) if len(definition["classes"]) > 1 else None
    identity = definition["commands"].get(definition.get("identify"), {})
    # 非查询式身份协议的收发规则与现有终端不兼容，型号作为资料保存。
    if not any(render_commands(identity, channels)):
        return []
    output = {}
    for name, command in definition["commands"].items():
        if command is None or names is not None and name not in names:
            continue
        description = " · ".join(dict.fromkeys(
            " ".join(value.split()) for field in ("description", "source")
            if isinstance(value := command.get(field), str) and value.strip()
        )) or name.replace("_", " ")
        mode_values = modes if name == "mode_set" and isinstance(modes, dict) and modes else None
        for text in render_commands(command, channels, mode_values):
            # 触发源常由系列共用的枚举展开，绕过了 {ch} 的通道限制。
            # 只检查独立的模拟通道参数，保留外触发、电源线和数字输入等选项。
            if class_name == "OSC" and type(channels) is int:
                channel = SCOPE_CHANNEL.fullmatch(text.partition(" ")[2].strip())
                if channel and not 1 <= int(channel[1]) <= channels:
                    continue
            key = re.sub(r"^[^\s]+", lambda match: match[0].casefold(), text).lstrip(":")
            output.setdefault(key, [text, description[:512]])
    return sorted(output.values(), key=lambda entry: (not entry[0].partition(" ")[0].endswith("?"), entry[0].casefold()))


def connection_metadata(definition, model, commands):
    """链接按仪器族继承。按型号说明排除不适用的链路，保留可选接口标记。"""
    family = definition["id"]
    links = dict(definition.get("link", {}))
    note = model.get("note", "").lower()
    optional = []
    if "usb virtual com only" in note:
        links.pop("usbtmc", None)
    if "usb only" in note or "lan not confirmed" in note:
        links.pop("tcp", None)
    if "lan only with" in note or "lan (socket 5025) only" in note:
        optional.append("LAN")
    if "lan and rs232 only" in note:
        optional.extend(["LAN", "COM"])

    ports = {"usbtmc": "USBTMC", "serial": "COM", "vxi11": "VXI-11"}
    connection = {"port": [ports[link] for link in links if link in ports]}
    if "tcp" in links:
        connection["port"].append(str(links["tcp"]["port"]))
    if optional:
        connection["optional"] = optional
    if family.startswith("riden_rd"):
        connection["driver"] = ["Modbus RTU"]
    elif family == "siglent_sds1000xe":
        connection["driver"] = ["SIGLENT SDS"]
    elif any(":" in cmd.split()[0] for cmd, _ in commands):
        # 仅作为库内命令语法类型，不代表通过实机认证。
        connection["driver"] = ["SCPI"]
    elif family in ("korad_ka", "tenma_72"):
        connection["driver"] = ["KORAD"]
    elif family.startswith(("tti_", "gwinstek_gpd", "feeltech_", "manson_", "juntek_", "hantek_pps")):
        connection["driver"] = ["ASCII"]
    return connection


def build(project):
    devices = project / "devices"
    bases = {path.stem: read_definition(path, schema=False) for path in sorted((devices / "bases").glob("*.yaml"))}
    profiles = []
    ids = set()
    for path in sorted(devices.glob("*.yaml")):
        definition = resolve(read_definition(path), bases)
        if not definition.get("enabled", True):
            continue
        for class_name, kind in KINDS.items():
            if class_name not in definition["classes"]:
                continue
            for model in definition["models"]:
                model_name = model["name"].strip()
                profile_id = f"benchmesh:{definition['id']}:{kind}:{quote(model_name, safe='')}"
                if profile_id.casefold() in ids:
                    raise ValueError(f"Duplicate BenchMesh model: {profile_id}")
                ids.add(profile_id.casefold())
                commands = catalog_commands(definition, model, class_name)
                profiles.append({
                    "id": profile_id, "vendor": definition["vendor"], "model": model_name, "kind": kind,
                    "file": path.relative_to(project).as_posix(),
                    "channels": addressable_channels(definition, model, class_name),
                    "connection": connection_metadata(definition, model, commands),
                    "commands": commands,
                })
    if not profiles:
        raise ValueError("No BenchMesh profiles found in the provided project.")
    return sorted(profiles, key=lambda profile: (profile["kind"], profile["vendor"].casefold(), profile["model"].casefold(), profile["id"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, help="BenchMesh 源码根目录")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    profiles = build(args.project)
    # 接口索引独立保存，更新适配说明时无需改写大体积的命令文件。
    # 通道数描述资料内的可寻址通道，不能据此授权实机写入。
    counts = []
    for profile in profiles:
        count = profile.pop("channels")
        if profile["kind"] != "dmm" and type(count) is int and count > 0:
            counts.append([profile["kind"], profile["vendor"], profile["model"], count])
    channel_file = args.output.with_name(args.output.stem.removesuffix(".commands") + ".channels.json")
    rows = (json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in counts)
    channel_file.write_text("[\n" + ",\n".join("  " + row for row in rows) + "\n]\n", encoding="utf-8", newline="\n")
    connections = {profile["id"]: profile.pop("connection") for profile in profiles}
    links = args.output.with_name(args.output.stem.removesuffix(".commands") + ".connections.json")
    rows = (json.dumps({key: value}, ensure_ascii=False, separators=(",", ":"))[1:-1] for key, value in connections.items())
    links.write_text("{\n" + ",\n".join("  " + row for row in rows) + "\n}\n", encoding="utf-8", newline="\n")
    json_rows = (json.dumps(profile, ensure_ascii=False, separators=(",", ":")) for profile in profiles)
    args.output.write_text("[\n" + ",\n".join("  " + row for row in json_rows) + "\n]\n", encoding="utf-8", newline="\n")
    for kind, count in sorted(Counter(item["kind"] for item in profiles).items()):
        profiles_of_kind = [item for item in profiles if item["kind"] == kind]
        with_commands = sum(bool(item["commands"]) for item in profiles_of_kind)
        command_count = sum(len(item["commands"]) for item in profiles_of_kind)
        print(f"{kind}: {count} ({with_commands} with commands, {command_count} command entries)")


if __name__ == "__main__":
    main()
