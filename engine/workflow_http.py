"""仅在本地工作流明确发起 HTTP 节点时处理单个文本请求。"""

from http.client import HTTPException
from queue import Queue, Empty
from threading import Thread
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
import json
import time

_LIMIT = 65536


class _NoRedirect(HTTPRedirectHandler):
    # 不接受目标服务器切换 URL，包括 POST 自动转换为 GET 的情况。
    def http_error_302(self, req, fp, code, msg, headers):
        raise HTTPError(req.full_url, code, msg, headers, fp)

    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


def _single_request(request, deadline):
    try:
        opener = build_opener(ProxyHandler({}), _NoRedirect())
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return {'error': 'HTTP timeout'}
        with opener.open(request, timeout=remaining) as response:
            if not 200 <= response.status < 300:
                return {'error': f'HTTP {response.status}'}
            data = response.read(_LIMIT + 1)
            if len(data) > _LIMIT:
                return {'error': 'HTTP response exceeds 64 KiB'}
            return {'text': data.decode('utf-8-sig')}
    except HTTPError as exc:
        exc.close()
        return {'error': f'HTTP {exc.code}'}
    except UnicodeError:
        return {'error': 'HTTP requires UTF-8 text and an encoded URL'}
    except (TimeoutError, URLError, OSError, HTTPException, ValueError) as exc:
        # 错误信息不复述 URL 参数、请求正文或响应正文。
        if isinstance(exc, TimeoutError) or isinstance(getattr(exc, 'reason', None), TimeoutError):
            return {'error': 'HTTP timeout'}
        return {'error': 'HTTP request failed'}


def workflow_http(request):
    target, method = request.get('target'), request.get('method')
    body, ms = request.get('body'), request.get('timeoutMs')
    if (not isinstance(target, str) or len(target) > 4096 or not target.isascii()
            or any(ord(c) <= 32 or ord(c) == 127 for c in target) or '\\' in target
            or '#' in target or method not in ('GET', 'POST')
            or type(ms) is not int or not 50 <= ms <= 10000
            or not isinstance(body, str) or (method == 'GET' and body)):
        return {'error': 'Invalid workflow HTTP parameters'}
    try:
        url = urlsplit(target)
        if (url.scheme not in ('http', 'https') or not url.hostname
                or url.username is not None or url.password is not None or url.port == 0):
            return {'error': 'Invalid workflow HTTP URL'}
        data = body.encode('utf-8') if method == 'POST' else None
        if data and len(data) > _LIMIT:
            return {'error': 'HTTP body exceeds 64 KiB'}
        headers = {}
        if data is not None:
            try:
                json.loads(body)
                mime = 'application/json'
            except (ValueError, RecursionError):
                mime = 'text/plain'
            headers['Content-Type'] = mime + '; charset=utf-8'
        req = Request(target, data=data, method=method, headers=headers)
    except (ValueError, UnicodeError):
        return {'error': 'Invalid workflow HTTP parameters'}

    # urllib 的超时限制单次阻塞。额外限制总等待，避免慢速连续分包拖住工作流。
    # 此操作只用于一次性 worker，超时后主进程关闭管道，绝不自动重发。
    deadline = time.monotonic() + ms / 1000
    result = Queue(maxsize=1)
    thread = Thread(target=lambda: result.put(_single_request(req, deadline)), daemon=True)
    thread.start()
    try:
        return result.get(timeout=max(0, deadline-time.monotonic()))
    except Empty:
        return {'error': 'HTTP timeout'}
