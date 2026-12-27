"""通过 mDNS 查找仪器明确发布的 LAN 通讯服务。"""

import asyncio
from contextlib import suppress

from visa_backends import visa_resource


HISLIP_SERVICE = "_hislip._tcp.local."
VXI11_SERVICE = "_vxi-11._tcp.local."
SERVICE_TYPES = [HISLIP_SERVICE, VXI11_SERVICE]
MAX_SERVICES = 16
DISCOVERY_SECONDS = 1.3
RESOLVE_MILLISECONDS = 650


def _instrument_address(service, host, port, properties):
    # LXI 网页和其他服务的端口不能当作 SCPI 端口。
    if not isinstance(port, int) or not 1 <= port <= 65535:
        return None
    try:
        name = properties.get(b"subaddress") or (b"hislip0" if service == HISLIP_SERVICE else b"inst0")
        name = name.decode("ascii")
    except (AttributeError, UnicodeError):
        return None
    if service == HISLIP_SERVICE:
        if not name.lower().startswith("hislip") or "," in name:
            return None
        name = f"{name},{port}"
    elif service != VXI11_SERVICE or port != 111 or name.lower().startswith("hislip"):
        # 现有 VXI-11 会话通过标准 RPC 端口映射器建立连接。
        return None
    raw_address = f"TCPIP0::{host}::{name}::INSTR"
    return raw_address if visa_resource(raw_address) else None


async def _browse():
    from zeroconf import IPVersion, ServiceStateChange
    from zeroconf.asyncio import AsyncServiceBrowser, AsyncServiceInfo, AsyncZeroconf

    addresses = set()
    resolutions = {}
    async with AsyncZeroconf(ip_version=IPVersion.V4Only) as discovery:
        async def resolve(service, name):
            info = AsyncServiceInfo(service, name)
            if await info.async_request(discovery.zeroconf, RESOLVE_MILLISECONDS):
                hosts = info.parsed_addresses(IPVersion.V4Only) or ([info.server.rstrip(".")] if info.server else [])
                for host in hosts:
                    address = _instrument_address(service, host, info.port, info.properties)
                    if address:
                        addresses.add(address)

        def found(zeroconf, service_type, name, state_change):
            # Zeroconf 按参数名传值。只解析本轮第一次收到的有限数量的服务。
            if state_change is ServiceStateChange.Added and name not in resolutions and len(resolutions) < MAX_SERVICES:
                resolutions[name] = asyncio.create_task(resolve(service_type, name))

        browser = AsyncServiceBrowser(discovery.zeroconf, SERVICE_TYPES, handlers=[found])
        try:
            await asyncio.sleep(DISCOVERY_SECONDS)
        finally:
            await browser.async_cancel()
            for task in resolutions.values():
                task.cancel()
            await asyncio.gather(*resolutions.values(), return_exceptions=True)
    return sorted(addresses, key=str.casefold)


def discover_lan_resources():
    # 网卡、系统权限或可选依赖故障时，保留其他发现结果和手动地址入口。
    with suppress(ImportError, OSError, RuntimeError):
        return asyncio.run(_browse())
    return []
