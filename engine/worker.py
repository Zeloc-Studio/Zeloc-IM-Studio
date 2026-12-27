"""Process simulated commands and explicit instrument diagnostics over JSON lines."""

import json
import sys
from pathlib import Path

# 可替换库仅从程序同级目录导入，不搜索启动目录，也不修改源代码模式的 Python 环境。
if getattr(sys, "frozen", False):
    sys.dont_write_bytecode = True
    sys.path.append(str(Path(sys.executable).resolve().parent / "engine-libs"))

from visa_probe import VisaError, probe_usb_visa
from instrument_sessions import InstrumentSessions, SessionLost
from instrument_discovery import discover
from scpi_syntax import reply_key


UNSUPPORTED = "该指令暂无模拟应答，可在仪器档案中添加。"


def query(request):
    command = reply_key(request["command"])
    custom = None
    for item in request["commands"]:
        if reply_key(item["command"]) != command:
            continue
        if custom is not None and custom != item["response"]:
            return {"response": UNSUPPORTED, "supported": False}
        custom = item["response"]
    if custom is not None:
        return {"response": custom, "supported": True}

    # 旧版 query_demo 不含类别和通道设置。仪器相关模拟由共用的前端引擎处理。
    replies = {
        "*IDN?": request["identity"],
        "*OPC?": "1",
        "SYST:ERR?": '0,"No error"',
        "SYST:ERR": '0,"No error"',
    }
    if command in replies:
        return {"response": replies[command], "supported": True}
    return {"response": UNSUPPORTED, "supported": False}


def main():
    # Rust 以 UTF-8 写入 JSON，Windows 管道默认编码可能无法识别 µ、μ 等单位前缀。
    if hasattr(sys.stdin, 'reconfigure'):
        sys.stdin.reconfigure(encoding='utf-8')
    if sys.argv[1:] == ["--library-info"]:
        from external_libraries import library_info
        info = library_info()
        print(json.dumps(info, ensure_ascii=True))
        if not info["ok"]:
            raise SystemExit(1)
        return
    if sys.argv[1:] == ["--visa-session"]:
        sessions = InstrumentSessions()
        try:
            for line in sys.stdin:
                try:
                    response = {"result": sessions.dispatch(json.loads(line))}
                except SessionLost as error:
                    response = {"error": str(error), "disconnected": True}
                except (VisaError, ValueError, KeyError, AttributeError, TypeError, OSError) as error:
                    response = {"error": str(error)}
                print(json.dumps(response, ensure_ascii=True, allow_nan=False), flush=True)
        finally:
            sessions.close()
        return
    for line in sys.stdin:
        try:
            request = json.loads(line)
            if isinstance(request, dict) and request.get("operation") == "parseVendorResponse":
                from vendor_sdk import parse_vendor_response
                response = parse_vendor_response(request.get("text"))
            elif isinstance(request, dict) and request.get("operation") == "workflowHttp":
                from workflow_http import workflow_http
                response = workflow_http(request)
            elif isinstance(request, dict) and request.get("operation") == "probeUsbVisa":
                response = probe_usb_visa(request.get("resource"))
            elif isinstance(request, dict) and request.get("operation") == "discoverInstrumentResources":
                response = discover(request.get("discoverLan") is True)
            else:
                response = query(request)
        except (KeyError, TypeError, ValueError):
            response = {"response": "模拟请求格式有误。", "supported": False}
        print(json.dumps(response, ensure_ascii=True), flush=True)


if __name__ == "__main__":
    main()
