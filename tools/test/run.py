# -*- coding: utf-8 -*-
"""Run the skin's browser test suites.

    python tools/test/run.py                  every suite
    python tools/test/run.py card grinder     named suites

Each suite is a JavaScript file in tools/test/suites/. The runner builds a
throwaway copy of index.html with the harness and the suite appended, serves
it from a local http server so the skin resolves its gateway the way it does
in a browser, loads it in headless Chrome, and reads the result out of the
DOM. The throwaway copy is always removed.

A gateway is expected at 127.0.0.1:8080 (SB_HOST / SB_PORT override). The
cases put the skin into the state they assert on, so they do not care which
devices are connected -- but the page has to boot.

Decaid 0.9.5 answers a browser only from the device's own origins: the port
of the skin it is serving, the API port and the docs port. A page on this
runner's own port is refused, so when the gateway refuses it the runner points
the gateway's skin folder (webUiPath) at this repository for the run, loads the
suites from the gateway's skin port, and puts the folder back afterwards.
"""
import io
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SKIN = os.path.abspath(os.path.join(HERE, '..', '..'))
SUITES = os.path.join(HERE, 'suites')
GATEWAY = 'http://%s:%s' % (os.environ.get('SB_HOST', '127.0.0.1'),
                            os.environ.get('SB_PORT', '8080'))


def gateway(method, path, body=None, headers=None, timeout=10):
    h = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body).encode('utf-8')
        h['Content-Type'] = 'application/json'
    req = urllib.request.Request(GATEWAY + path, data=data, headers=h, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    return json.loads(raw.decode('utf-8')) if raw else None


def origin_admitted(port):
    try:
        gateway('GET', '/api/v1/manifest', headers={'Origin': 'http://127.0.0.1:%d' % port})
        return True
    except urllib.error.HTTPError as e:
        return e.code != 403
    except Exception:
        return True


def same_path(a, b):
    return os.path.normcase(os.path.abspath(a or '')) == os.path.normcase(os.path.abspath(b or ''))


class GatewayServed(object):
    """The gateway serves this repository for the run, then its own folder again."""

    def __enter__(self):
        self.was = (gateway('GET', '/api/v1/settings') or {}).get('webUiPath')
        gateway('POST', '/api/v1/settings', {'webUiPath': SKIN})
        deadline = time.time() + 20
        while time.time() < deadline:
            st = gateway('GET', '/api/v1/webui/server/status') or {}
            if st.get('serving') and st.get('port') and same_path(st.get('path'), SKIN):
                return st['port']
            time.sleep(0.5)
        self.__exit__(None, None, None)
        sys.exit('the gateway did not start serving ' + SKIN)

    def __exit__(self, *exc):
        if self.was and not same_path(self.was, SKIN):
            try:
                gateway('POST', '/api/v1/settings', {'webUiPath': self.was})
            except Exception as e:
                print('could not put the gateway skin folder back to %s: %s' % (self.was, e))
        return False

CHROME = [
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
]


def chrome():
    for c in CHROME:
        if os.path.exists(c):
            return c
    found = shutil.which('chrome') or shutil.which('google-chrome') or shutil.which('chromium')
    if found:
        return found
    sys.exit('no chrome found; set one of: ' + ', '.join(CHROME))


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def serve(directory, port):
    try:
        from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    except ImportError:
        sys.exit('python 3.7+ required')

    class Quiet(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=directory, **kw)

        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(('127.0.0.1', port), Quiet)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def build(suite_path, out_path):
    page = io.open(os.path.join(SKIN, 'index.html'), encoding='utf-8').read()
    harness = io.open(os.path.join(HERE, 'harness.js'), encoding='utf-8').read()
    suite = io.open(suite_path, encoding='utf-8').read()
    if page.count('</body>') != 1:
        sys.exit('index.html: expected exactly one </body>')
    # The fade would otherwise be caught mid-animation by a virtual clock
    # that does not drive CSS transitions.
    freeze = ('<style>.overlay,.modal{transition:none !important}'
              '.overlay.show .modal{transform:none !important}</style>')
    blob = freeze + '<script>\n' + harness + '\n</script>\n<script>\n' + suite + '\n</script>'
    io.open(out_path, 'w', encoding='utf-8', newline='').write(
        page.replace('</body>', blob + '</body>'))


def run_suite(name, port, budget=20000):
    suite_path = os.path.join(SUITES, name + '.js')
    if not os.path.exists(suite_path):
        sys.exit('no such suite: ' + name)
    out_name = '__test_%s.html' % name
    out_path = os.path.join(SKIN, out_name)
    profile = tempfile.mkdtemp(prefix='liquid-aqua-test-')
    try:
        build(suite_path, out_path)
        proc = subprocess.run(
            [chrome(), '--headless=new', '--disable-gpu', '--no-sandbox',
             '--hide-scrollbars', '--user-data-dir=' + profile,
             '--window-size=1280,800',
             '--virtual-time-budget=%d' % budget, '--dump-dom',
             'http://127.0.0.1:%d/%s' % (port, out_name)],
            capture_output=True, text=True, encoding='utf-8',
            errors='replace', timeout=180)
        dom = proc.stdout or ''
    except subprocess.TimeoutExpired:
        return name, None, 'chrome timed out'
    finally:
        if os.path.exists(out_path):
            os.remove(out_path)
        shutil.rmtree(profile, ignore_errors=True)

    m = re.search(r'<pre id="__test">BEGIN\n(.*?)\n(GREEN|RED)\nFINISH</pre>', dom, re.S)
    if not m:
        return name, None, 'suite produced no result (page failed to boot?)'
    body = m.group(1)
    # A suite that registered nothing -- a syntax error stops every test()
    # call -- reports 0/0 and green. It ran nothing, so it does not pass.
    if re.search(r'^0/0 passed', body, re.M):
        return name, False, body + '\nno tests ran (syntax error in the suite?)'
    return name, m.group(2) == 'GREEN', body


def main(argv):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding='utf-8', errors='replace')
        except AttributeError:
            pass
    if not os.path.isdir(SUITES):
        sys.exit('no suites directory at ' + SUITES)
    names = argv or sorted(
        f[:-3] for f in os.listdir(SUITES) if f.endswith('.js'))
    if not names:
        sys.exit('no suites found')

    port = free_port()
    srv = serve(SKIN, port)
    time.sleep(0.2)
    failed = []
    served = None
    try:
        if not origin_admitted(port):
            served = GatewayServed()
            port = served.__enter__()
            print('(the gateway refuses this runner\'s origin; loading suites from its skin port %d)\n' % port)
        for name in names:
            started = time.time()
            name, green, body = run_suite(name, port)
            took = time.time() - started
            print('== %s (%.1fs)' % (name, took))
            print(body)
            print('')
            if not green:
                failed.append(name)
    finally:
        if served:
            served.__exit__(None, None, None)
        srv.shutdown()

    if failed:
        print('FAILED: ' + ', '.join(failed))
        return 1
    print('all suites green')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
