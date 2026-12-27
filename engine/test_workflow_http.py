"""仅使用回环接口，不访问仪器或远端服务。"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from unittest import TestCase
import time
import json
import subprocess
import sys
from pathlib import Path

from workflow_http import workflow_http


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == '/redirect':
            self.send_response(302)
            self.send_header('Location', '/should-not-follow')
            self.end_headers()
            return
        if self.path == '/slow':
            time.sleep(.25)
        self.send_response(200)
        self.end_headers()
        if self.path == '/slow':
            return
        self.wfile.write({
            '/bad': b'\xff', '/too-large': b'x' * 65537,
            '/exact': b'x' * 65536,
        }.get(self.path, '响应'.encode()))

    def do_POST(self):
        data = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        self.send_response(200)
        self.end_headers()
        self.wfile.write(self.headers['Content-Type'].encode() + b'\n' + data)


class WorkflowHttpTest(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        cls.base = f'http://127.0.0.1:{cls.server.server_port}'
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(2)

    def get(self, path, timeout=1500):
        return workflow_http(dict(target=self.base + path, method='GET', body='', timeoutMs=timeout))

    def test_text_and_timeout(self):
        self.assertEqual(self.get('/')['text'], '响应')
        self.assertEqual(len(self.get('/exact')['text']), 65536)
        self.assertIn('error', self.get('/bad'))
        self.assertIn('error', self.get('/too-large'))
        self.assertEqual(self.get('/slow', 50)['error'], 'HTTP timeout')
        self.assertEqual(self.get('/redirect')['error'], 'HTTP 302')

    def test_bad_inputs(self):
        valid = dict(method='GET', body='', timeoutMs=500, target=self.base + '/')
        for change in (
            dict(method='DELETE'), dict(timeoutMs=0), dict(timeoutMs=10001), dict(method='POST', body='汉'*22000),
            dict(target='file:///x.txt'), dict(target='http://user@example.com'),
            dict(target='http://user:pass@example.com'), dict(target='http://x\\@example.com/'),
            dict(target=self.base + '#fragment'), dict(target=self.base + '\r\nHeader:invalid'),
        ):
            self.assertIn('error', workflow_http({**valid, **change}))

    def test_post_worker_utf8(self):
        for body, mime in [('档位', 'text/plain'), ('{"读数":3}', 'application/json')]:
            job = dict(operation='workflowHttp', method='POST', body=body, timeoutMs=2000, target=self.base + '/')
            output = subprocess.check_output([sys.executable, str(Path(__file__).with_name('worker.py'))],
                                             input=json.dumps(job, ensure_ascii=False).encode() + b'\n', timeout=15)
            self.assertEqual(json.loads(output)['text'], mime + '; charset=utf-8\n' + body)
