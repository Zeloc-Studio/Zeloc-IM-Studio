"""Build the LabDeck reference index from the locally supplied instrument files."""
import argparse
import json
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "其他"
DIRECTIVE = re.compile(r"^\s*#(\w+)(?:\s+(.*))?$")
COMMAND = re.compile(r"^:?[A-Za-z*][\w:*?(\)-]*(?=\s|$)")
MODEL_FILE = re.compile(r"(?:[^/]+/)*model/[\w .+-]+\.ini$", re.I)
TYPE_MAP = {"dmm": "dmm", "bmm": "dmm", "ps": "supply", "osc": "scope", "arb": "generator"}
DMM_BRANDS = {
    "344": "Agilent", "345": "HP", "347": "HP", "349": "Agilent",
    "531": "Agilent", "538": "HP", "DMM40": "Tektronix", "DMM": "Keithley",
    "K2": "Keithley", "SDM": "SIGLENT", "R6": "Advantest", "85": "Fluke",
    "DM72": "Hioki", "35": "Hioki", "74": "ADC", "75": "Yokogawa",
    "M3500": "Picotest", "7081": "Solartron", "1281": "Datron",
}


def decode(data):
    for encoding in ("utf-8-sig", "gb18030", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeError:
            continue
    return data.decode("latin1")


def command_key(command):
    # 仅折叠头部大小写。文件名和字符串参数不能随关键字大写。
    return re.sub(r"^[^\s]+", lambda match: match[0].upper(), command)


def fragments(text):
    for item in re.split(r';(?=(?:[^"]*"[^"]*")*[^"]*$)', text):
        value = item.strip()
        if len(value) <= 180 and COMMAND.match(value) and not value.startswith(("#", "[")):
            yield value


def tc_profile(path):
    text = decode(path.read_bytes())
    meta = {}
    metadata = {}
    commands = {}
    block = ""
    context = ""
    aliases = {}
    definitions = set()
    candidates = []
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith(";"):
            continue
        tag = DIRECTIVE.match(line)
        if tag:
            directive, content = tag[1].lower(), tag[2] or ""
            if directive in ("meta", "metadef", "metasection"):
                block = ""
                meta = {}
                continue
            if directive in ("idstring", "name", "handle"):
                meta[directive] = content
                if "name" in meta:
                    aliases[meta["name"]] = meta.get("idstring", aliases.get(meta["name"], ""))
            if directive in ("port", "driver", "subdriver", "baudrate", "interfacetype", "author", "eol", "rxeol"):
                metadata.setdefault(directive, {})[content] = None
            block = directive
            if directive == "cmdmode":
                context = content.split(maxsplit=1)[0] if content else ""
            elif directive == "cmdsetup":
                context = " ".join(content.split()[1:3])
            elif directive in ("askvalues", "askmode", "preparesample", "outputoff", "initcmd", "finalcmd"):
                candidates.append((content, directive, number))
            elif directive == "interface":
                fields = content.split(maxsplit=1)
                if len(fields) == 2:
                    candidates.append((fields[1], fields[0], number))
            elif directive == "scpicmd":
                fields = content.split(maxsplit=2)
                if fields:
                    definitions.add(fields[0].upper())
                if len(fields) == 3 and re.fullmatch(r"tx\d*|txrx\d*\??", fields[1], re.I):
                    candidates.append((fields[2], fields[0], number))
            continue
        if block == "cmdsetup":
            snippet = re.match(r"^:(read|write|init|on|off):\s*(.*)$", line, re.I)
            if snippet:
                candidates.append((snippet[2], context, number))
        elif block == "cmdmode" and not line.startswith(":"):
            candidates.append((line, context, number))
    for expression, label, number in candidates:
        for command in fragments(expression):
            header = COMMAND.match(command)[0].upper()
            if header not in definitions:
                commands.setdefault(command_key(command), [command, label, number])
    kinds = [token.split(":")[0].lower() for value in metadata.get("interfacetype", {}) for token in value.split()]
    kind = next((TYPE_MAP[token] for token in kinds if token in TYPE_MAP), "generic")
    if kind == "generic" and len(re.findall(r"(?im)^\s*#cmdMode\s+\S*(?:Voltage|Resistance)", text)) >= 2:
        kind = "dmm"
    return {
        "id": "tc:" + path.stem, "source": "tc", "file": path.name,
        "name": next(iter(aliases), path.stem) if len(aliases) == 1 else path.stem,
        "aliases": list(aliases.items()), "kind": kind,
        "connection": {key: list(values) for key, values in metadata.items() if key != "interfacetype"},
        "commands": list(commands.values()),
    }


def dmm_profile(entry, text, archive):
    model = Path(entry).stem
    commands = {}
    modes = []
    nplc = []
    keys = {"read", "getconf", "getid", "geterr", "sample", "dispon", "dispoff", "getdisp",
            "clrtext", "remote", "local", "init", "end", "acal", "intemp", "abort", "trigger"}
    labels = ("Configure", "Range", "Auto range", "Auto zero", "NPLC / aperture", "Digits",
              "Input impedance", "Relative")
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith((";", "#", "[")) or "=" not in line:
            continue
        key, value = (part.strip() for part in line.split("=", 1))
        if key.isdecimal():
            columns = [column.strip() for column in value.split(",")]
            if len(columns) < 3 or columns[2] != "1":
                continue
            for label, part in zip(labels, [columns[1], *columns[3:10]]):
                for command in fragments(part):
                    commands.setdefault(command_key(command), [command, columns[0] + " / " + label, number])
            ranges = []
            for field in columns[10:]:
                try:
                    numeric = float(field)
                    if 0 < numeric < 1e20:
                        ranges.append(numeric)
                except ValueError:
                    for command in fragments(field):
                        commands.setdefault(command_key(command), [command, columns[0] + " / Offset compensation", number])
            modes.append({"id": int(key), "label": columns[0], "ranges": ranges})
        elif key.lower() == "nplc":
            for field in value.split(","):
                try:
                    numeric = float(field)
                    if 0 < numeric < 10000:
                        nplc.append(numeric)
                except ValueError:
                    continue
        elif key.lower() in keys:
            for command in fragments(value):
                commands.setdefault(command_key(command), [command, key, number])
    vendor = next((value for prefix, value in DMM_BRANDS.items() if model.upper().startswith(prefix)), "")
    return {
        "id": "dmm:" + model, "source": "dmm", "file": archive + " / " + entry,
        "name": (vendor + " " + model).strip(), "model": model, "kind": "dmm" if modes else "generic",
        "aliases": [], "connection": {}, "commands": list(commands.values()), "modes": modes, "nplc": nplc,
    }


def dmm_files(archive, password, seven_zip):
    if archive.is_dir():
        for path in sorted(archive.rglob("*.ini")):
            name = path.relative_to(archive).as_posix()
            if MODEL_FILE.fullmatch(name):
                yield name, decode(path.read_bytes())
        return
    if archive.suffix.lower() == ".zip":
        with ZipFile(archive) as bundle:
            for name in bundle.namelist():
                if MODEL_FILE.fullmatch(name):
                    yield name, decode(bundle.read(name, pwd=password.encode() if password else None))
        return
    with TemporaryDirectory(prefix="labdeck-catalog-") as temporary:
        if seven_zip:
            arguments = [str(seven_zip.resolve()), "x", str(archive.resolve()), "-y",
                         "-o" + temporary, "model/*.ini"]
            if password:
                arguments.append("-p" + password)
            subprocess.run(arguments, check=True, stdout=subprocess.DEVNULL)
        else:
            import py7zr

            with py7zr.SevenZipFile(archive, password=password) as bundle:
                names = [name for name in bundle.getnames() if MODEL_FILE.fullmatch(name)]
                bundle.extract(path=temporary, targets=names)
        for path in sorted(Path(temporary).rglob("*.ini")):
            name = path.relative_to(temporary).as_posix()
            if MODEL_FILE.fullmatch(name):
                yield name, decode(path.read_bytes())


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--dmm-archive", type=Path, action="append", required=True,
                         help="DMM archives or directories named for the original archive, highest priority first")
    options.add_argument("--password", default=None)
    options.add_argument("--7z", dest="seven_zip", type=Path, help="Optional path to 7-Zip or 7za")
    options.add_argument("--scopehal-models", type=Path, help="Optional fixed-version scopehal model index with source links")
    options.add_argument("--output", type=Path, default=ROOT / "src" / "catalog.generated.json")
    args = options.parse_args()
    tc_files = sorted((SOURCE / "TestController" / "Devices").glob("*.txt"), key=lambda path: path.name.casefold())
    profiles = [tc_profile(path) for path in tc_files]
    meter_profiles = {}
    for archive in args.dmm_archive:
        for name, content in dmm_files(archive, args.password, args.seven_zip):
            profile = dmm_profile(name, content, archive.name)
            meter_profiles.setdefault(profile["id"].casefold(), profile)
    profiles += list(meter_profiles.values())
    if not tc_files or len(profiles) == len(tc_files):
        raise SystemExit("Both TestController and DMM PC-TOOL definitions are required.")
    if args.scopehal_models:
        scopehal = json.loads(args.scopehal_models.read_text(encoding="utf-8"))
        if not isinstance(scopehal, list) or not scopehal:
            raise SystemExit("Expected a non-empty scopehal model list.")
        for index, item in enumerate(scopehal, 1):
            metadata = {"listing": [item["listing"]]}
            if item.get("note"):
                metadata["notes"] = [item["note"]]
            profiles.append({
                "id": f"scopehal:{index}", "source": "scopehal", "name": f"{item['vendor']} {item['model']}",
                "vendor": item["vendor"], "model": item["model"], "kind": item["kind"],
                "file": item["source"], "aliases": [], "commands": [],
                "connection": metadata,
            })
    args.output.write_text(json.dumps(profiles, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(profiles)} definitions, {sum(len(profile['commands']) for profile in profiles)} command entries")


if __name__ == "__main__":
    main()
