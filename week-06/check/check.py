"""날씨 앱 확인 도구

쓰는 법 (week-06 폴더에서):
    python check/check.py          (가짜 응답으로 모든 상황 확인)
    python check/check.py live     (가짜 없이 진짜 Open-Meteo 에 연결, 인터넷 필요)

1. ../index.html 을 복사해서 out/ 에 시험용 페이지를 만든다. (앱 파일은 고치지 않는다)
   시험용 페이지 맨 앞에 가짜 fetch 를 넣어서 서버 대답을 우리가 정한다.
2. 설치된 Chrome(없으면 Edge)을 화면 없이 실행해서, 화면에 뭐가 보이는지(글자·잘림)를 읽고 사진을 찍는다.
3. 상황 x 화면 폭마다 기대한 것과 맞는지 줄마다 OK / 실패로 출력한다.
사진은 shots/ 에 저장한다. (out/, shots/, profile*/ 은 커밋하지 않는다)

가짜 응답 시험 말고도 PWA 확인이 붙어 있다:
  - 파일 확인: manifest·아이콘 크기·서비스 워커 문법과 경로(상대 경로인지)
  - 오프라인 확인: 이 컴퓨터에 /week-06/ 하위 주소로 서버를 잠깐 열어 서비스 워커를 설치시킨 뒤,
    서버를 끄고 다시 열어서 앱과 저장해 둔 날씨(받은 시각 포함)가 뜨는지 본다
"""
import functools
import html
import http.server
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
WEEK = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'out')
SHOTS = os.path.join(HERE, 'shots')

BROWSERS = [
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
]

# 화면 폭 (이름, 가로, 세로)
SIZES = [('작은폰', 320, 568), ('폰', 390, 844), ('컴퓨터', 1280, 800)]

GOOD = {
    'current': {'time': '2026-11-21T14:00', 'temperature_2m': 21.4, 'weather_code': 0},
    'daily': {'temperature_2m_max': [26.7], 'temperature_2m_min': [14.2]},
}


def with_code(code):
    d = json.loads(json.dumps(GOOD))
    d['current']['weather_code'] = code
    return d


# 폰에 "마지막으로 받은 정보"가 저장돼 있는 상황 (2026-11-21 오후 2:05 에 받은 것) 을 미리 만들어 넣는 코드
SAVED_INFO = {'icon': '☀️', 'word': '맑음', 'temp': 18.4, 'hi': 23.1, 'lo': 9.6, 'time': '2026-11-21T14:00'}
SEED = ('localStorage.setItem("pyeongtaek-weather-last", JSON.stringify({info: %s, savedAt: new Date(2026, 10, 21, 14, 5).getTime()}));'
        % json.dumps(SAVED_INFO, ensure_ascii=False))

# 상황 이름 -> (가짜 fetch 코드, 보여야 할 칸, 화면에 있어야 할 글자들[, 미리 넣을 저장본 코드])
SCENARIOS = {
    'ok': (
        'async () => ({ok: true, status: 200, json: async () => (%s)})' % json.dumps(GOOD),
        'weather', ['21°', '맑음', '최고 27°', '최저 14°']),
    'rain': (
        'async () => ({ok: true, status: 200, json: async () => (%s)})' % json.dumps(with_code(63)),
        'weather', ['비']),
    'unknown-code': (
        'async () => ({ok: true, status: 200, json: async () => (%s)})' % json.dumps(with_code(1234)),
        'weather', ['알 수 없는 날씨', '1234']),
    'loading': (
        '() => new Promise(() => {})',
        'loading', ['불러오는 중']),
    'offline': (
        'async () => { throw new TypeError("Failed to fetch"); }',
        'error', ['받아 오지 못했어요', '다시 불러오기']),
    'http500': (
        'async () => ({ok: false, status: 500, json: async () => ({})})',
        'error', ['받아 오지 못했어요', '500']),
    'bad-json': (
        'async () => ({ok: true, status: 200, json: async () => { throw new Error("x"); }})',
        'error', ['읽을 수 없었어요']),
    'no-temp': (
        'async () => ({ok: true, status: 200, json: async () => ({current: {}, daily: {}})})',
        'error', ['기온이 들어 있지 않았어요']),
    # 인터넷이 끊겼고 저장본이 있을 때: 저장본 + 받은 시각 + 까닭
    'offline-saved': (
        'async () => { throw new TypeError("Failed to fetch"); }',
        'weather', ['지금 최신 날씨가 아니에요', '2026년 11월 21일 오후 2:05', '18°', '맑음', '최고 23°', '최저 10°', '다시 불러오기'], SEED),
    'http500-saved': (
        'async () => ({ok: false, status: 500, json: async () => ({})})',
        'weather', ['지금 최신 날씨가 아니에요', '500', '2026년 11월 21일 오후 2:05', '18°'], SEED),
    # 저장본이 있어도 이번에 잘 받아 왔으면 새 정보만 보이고 경고는 없어야 한다
    'ok-with-saved': (
        'async () => ({ok: true, status: 200, json: async () => (%s)})' % json.dumps(GOOD),
        'weather', ['21°', '맑음'], SEED),
}

# 시험용 페이지 끝에 붙여서 화면 상태를 읽는 코드
PROBE = r"""
<script>
addEventListener('load', () => setTimeout(() => {
  const vis = ['loading', 'error', 'weather'].filter(id => !document.getElementById(id).hidden);
  const W = innerWidth;
  const wide = [...document.querySelectorAll('body *')].filter(e => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > W + 0.5 || r.left < -0.5);
  }).map(e => e.tagName + (e.id ? '#' + e.id : ''));
  const main = document.querySelector('main').getBoundingClientRect();
  const o = {
    visible: vis,
    text: document.querySelector('main').innerText,
    scrollOverflow: document.documentElement.scrollWidth > W,
    outside: wide,
    mainWidth: Math.round(main.width),
    W: W,
    errs: window.__errs || [],
  };
  const pre = document.createElement('pre'); pre.id = '__check'; pre.style.display = 'none';
  pre.textContent = JSON.stringify(o);
  document.body.appendChild(pre);
}, 600));
</script>
"""


def find_browser():
    b = next((b for b in BROWSERS if os.path.exists(b)), None)
    if not b:
        sys.exit('Chrome 이나 Edge 를 찾지 못했어요.')
    return b


def make_page(name, mock, seed=''):
    src = open(os.path.join(WEEK, 'index.html'), encoding='utf-8').read()
    head = '<script>window.__errs=[];addEventListener("error",e=>window.__errs.push(String(e.message)));'
    # file:// 쪽 저장소는 시험끼리(그리고 지난 실행과) 섞이므로 매번 비운 뒤 필요한 저장본만 넣는다
    head += 'try{localStorage.clear();' + seed + '}catch(e){}'
    if mock:
        head += 'window.fetch=' + mock + ';'
    head += '</script>'
    src = src.replace('<head>', '<head>' + head, 1)
    src = src.replace('</body>', PROBE + '</body>', 1)
    path = os.path.join(OUT, name + '.html')
    open(path, 'w', encoding='utf-8').write(src)
    return path


WRAP = """<!doctype html><html><body style="margin:0;background:#888">
<iframe id="f" src="%s" style="width:%dpx;height:%dpx;border:0;display:block;background:#fff"></iframe>
<script>
// 화면 없는 Chrome 은 창이 500px 보다 좁아지지 않으므로, 원하는 폭의 iframe 안에서 앱을 연다
addEventListener('load', () => setTimeout(() => {
  const d = document.getElementById('f').contentDocument;
  const src = d && d.getElementById('__check');
  const pre = document.createElement('pre'); pre.id = '__check';
  pre.style.display = 'none';
  pre.textContent = src ? src.textContent : '';
  document.body.appendChild(pre);
}, 1500));
</script></body></html>"""


def make_wrapper(page, w, h):
    path = page.replace('.html', '-%dx%d.html' % (w, h))
    src = 'file:///' + page.replace(chr(92), '/')
    open(path, 'w', encoding='utf-8').write(WRAP % (src, w, h))
    return path


def chrome(browser, args, page, timeout=60, profile='profile'):
    url = page if page.startswith('http') else 'file:///' + page.replace('\\', '/')
    return subprocess.run([
        browser, '--headless=new', '--disable-gpu', '--mute-audio', '--allow-file-access-from-files',
        '--user-data-dir=' + os.path.join(HERE, profile),
    ] + args + [url], capture_output=True, timeout=timeout)


def probe(browser, page, w, h, budget):
    page = make_wrapper(page, w, h)
    r = chrome(browser, ['--virtual-time-budget=%d' % budget, '--window-size=%d,%d' % (max(w, 600), h), '--dump-dom'], page)
    dom = r.stdout.decode('utf-8', 'replace')
    m = re.search(r'<pre id="__check"[^>]*>(.*?)</pre>', dom, re.S)
    t = html.unescape(m.group(1)) if m else ''
    return json.loads(t) if t else None


def shot(browser, page, w, h, png, budget):
    page = make_wrapper(page, w, h)
    chrome(browser, ['--virtual-time-budget=%d' % budget, '--window-size=%d,%d' % (max(w, 600), h), '--screenshot=' + png], page)


def ok(cond, what, detail=''):
    print('OK  ' if cond else '실패', what, ('| ' + detail) if (detail and not cond) else '')
    return 0 if cond else 1


def png_size(path):
    d = open(path, 'rb').read(24)
    if d[:8] != b'\x89PNG\r\n\x1a\n':
        return None
    return struct.unpack('>II', d[16:24])


def static_checks():
    """파일만 보고 하는 확인: manifest 내용, 아이콘 크기, 서비스 워커 문법·경로, index.html 연결"""
    print()
    print('--- PWA 파일 확인 ---')
    f = 0
    mpath = os.path.join(WEEK, 'manifest.webmanifest')
    try:
        m = json.load(open(mpath, encoding='utf-8'))
    except Exception as e:
        print('실패 manifest 를 읽을 수 없음', e)
        return 1
    for key in ('name', 'short_name', 'start_url', 'display', 'icons', 'theme_color', 'background_color'):
        f += ok(key in m, 'manifest.%s 있음' % key)
    f += ok(m.get('display') in ('standalone', 'fullscreen', 'minimal-ui'), 'manifest.display 가 앱 모양', str(m.get('display')))
    # GitHub Pages 는 /저장소이름/week-06/ 아래에서 열리므로 / 로 시작하는 경로면 깨진다
    for key in ('start_url', 'scope'):
        v = m.get(key, '')
        f += ok(not v.startswith('/') and 'http' not in v, 'manifest.%s 가 상대 경로' % key, v)
    sizes = {}
    for ic in m.get('icons', []):
        src = ic['src']
        f += ok(not src.startswith('/'), '아이콘 경로가 상대 경로: ' + src)
        path = os.path.join(WEEK, src)
        if not os.path.exists(path):
            f += ok(False, '아이콘 파일 있음: ' + src)
            continue
        got = png_size(path)
        want = tuple(int(x) for x in ic['sizes'].split('x'))
        f += ok(got == want, '아이콘 %s 실제 크기 %s' % (src, ic['sizes']), str(got))
        sizes[(ic.get('purpose', 'any'), want[0])] = 1
    f += ok(('any', 192) in sizes and ('any', 512) in sizes, '일반 아이콘 192·512 있음')
    f += ok(('maskable', 512) in sizes, 'maskable 아이콘 512 있음')

    idx = open(os.path.join(WEEK, 'index.html'), encoding='utf-8').read()
    f += ok('rel="manifest" href="manifest.webmanifest"' in idx, 'index.html 이 manifest 를 연결')
    f += ok('theme-color' in idx, 'index.html 에 theme-color')
    f += ok('apple-touch-icon' in idx and os.path.exists(os.path.join(WEEK, 'icons', 'apple-touch-icon.png')), '아이폰 아이콘 연결')
    f += ok("register('sw.js')" in idx, 'index.html 이 sw.js 를 상대 경로로 등록')

    sw_path = os.path.join(WEEK, 'sw.js')
    sw = open(sw_path, encoding='utf-8').read()
    r = subprocess.run(['node', '--check', sw_path], capture_output=True)
    f += ok(r.returncode == 0, 'sw.js 문법', r.stderr.decode('utf-8', 'replace')[:200])
    shell = re.search(r'const SHELL = \[(.*?)\];', sw, re.S)
    files = re.findall(r"'([^']+)'", shell.group(1)) if shell else []
    f += ok(bool(files), 'sw.js 에 저장할 파일 목록이 있음')
    for name in files:
        f += ok(not name.startswith('/'), 'sw.js 경로가 상대 경로: ' + name)
        if name != './':
            f += ok(os.path.exists(os.path.join(WEEK, name)), 'sw.js 가 저장하려는 파일이 실제로 있음: ' + name)
    f += ok('index.html' in files and 'manifest.webmanifest' in files, 'sw.js 가 index.html·manifest 를 저장')
    return f


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.webmanifest': 'application/manifest+json', '.js': 'text/javascript'}

    def log_message(self, *a):
        pass

    def end_headers(self):
        # 브라우저의 일반 임시 저장(HTTP 캐시)으로 열린 것을 서비스 워커 덕분이라고 착각하지 않도록, 저장하지 말라고 알린다
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        # /__wait?ms=4000 : 일부러 늦게 답한다. 화면 없는 Chrome 이 서비스 워커 설치(따로 돌아감)가 끝나기 전에
        # 페이지를 읽어 버리지 않도록, 이 응답을 기다리는 동안 페이지의 load 가 끝나지 않게 붙잡는다.
        if self.path.startswith('/__wait'):
            ms = int(self.path.split('ms=')[-1] or 0)
            time.sleep(ms / 1000)
            self.send_response(200)
            self.send_header('Content-Type', 'image/gif')
            self.end_headers()
            self.wfile.write(b'GIF89a\x01\x00\x01\x00\x00\x00\x00;')
            return
        super().do_GET()


PWA_PROBE = """<!doctype html><meta charset="utf-8"><body><script>
(async () => {
  const o = {};
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('seed')) {
      localStorage.setItem('pyeongtaek-weather-last', JSON.stringify({info: %s, savedAt: new Date(2026, 10, 21, 14, 5).getTime()}));
      o.seeded = true;
    }
    const reg = await Promise.race([navigator.serviceWorker.getRegistration('/week-06/'), new Promise(r => setTimeout(() => r(null), 3000))]);
    o.scope = reg ? reg.scope : null;
    o.active = reg && reg.active ? reg.active.state : null;
    o.controlled = !!navigator.serviceWorker.controller;
    const keys = await caches.keys();
    o.caches = keys;
    o.cached = [];
    for (const k of keys) o.cached.push(...(await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname));
  } catch (e) { o.err = String(e); }
  const pre = document.createElement('pre'); pre.id = '__check'; pre.style.display = 'none';
  pre.textContent = JSON.stringify(o);
  document.body.appendChild(pre);
})();
</script><img src="/__wait?ms=2500">"""


def dump(browser, url, budget, extra=()):
    r = chrome(browser, ['--virtual-time-budget=%d' % budget] + list(extra) + ['--dump-dom'], url, profile='profile-pwa')
    return r.stdout.decode('utf-8', 'replace')


def pwa_checks(browser):
    """진짜 http 주소에서 서비스 워커가 설치되고, 서버가 꺼진 뒤에도 앱이 열리는지 확인한다.
    GitHub Pages 처럼 /week-06/ 하위 주소(http://localhost:포트/week-06/)로 열어서 시험한다."""
    print()
    print('--- 서비스 워커 / 오프라인 확인 (http://localhost/week-06/ 하위 주소) ---')
    f = 0
    shutil.rmtree(os.path.join(HERE, 'profile-pwa'), ignore_errors=True)
    probe_path = os.path.join(OUT, 'pwa-probe.html')
    open(probe_path, 'w', encoding='utf-8').write(PWA_PROBE % json.dumps(SAVED_INFO, ensure_ascii=False))

    root = os.path.dirname(WEEK)
    handler = functools.partial(Quiet, directory=root)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = 'http://localhost:%d/week-06/' % port
    # 서버를 제외한 바깥 주소는 모두 막아서, 시험 중에는 인터넷이 없는 것과 같게 한다 (진짜 날씨 서버에 의존하지 않기 위해)
    block = ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost']
    # 앱(index.html)을 iframe 으로 열고, 서비스 워커가 설치될 시간(4초)을 벌어 주는 시험용 페이지
    visit = os.path.join(OUT, 'pwa-visit.html')
    open(visit, 'w', encoding='utf-8').write(
        '<!doctype html><meta charset="utf-8"><iframe src="../../index.html" style="width:400px;height:400px"></iframe>'
        '<img src="/__wait?ms=4000">')
    try:
        # 1) 처음 방문: 서비스 워커가 설치되고 앱 껍데기가 저장되어야 한다
        dump(browser, base + 'check/out/pwa-visit.html', 8000, block)
        # 2) 같은 브라우저에서 상태를 읽고, 저장본(받아 둔 날씨)을 심는다
        dom = dump(browser, base + 'check/out/pwa-probe.html?seed=1', 4000, block)
        m = re.search(r'<pre id="__check"[^>]*>(.*?)</pre>', dom, re.S)
        info = json.loads(html.unescape(m.group(1))) if m else {}
        f += ok(info.get('scope') == base, '서비스 워커가 하위 주소 범위로 등록됨', str(info.get('scope')))
        f += ok(info.get('active') == 'activated', '서비스 워커가 활성화됨', str(info.get('active')))
        need = ['/week-06/index.html', '/week-06/manifest.webmanifest', '/week-06/icons/icon-192.png', '/week-06/icons/icon-512.png']
        have = info.get('cached', [])
        for n in need:
            f += ok(n in have, '앱 껍데기 저장됨: ' + n, str(have))
    finally:
        server.shutdown()
        server.server_close()
    # 3) 서버를 끈 채로 다시 연다: 서비스 워커가 화면 파일을 내주고, 인터넷이 없으므로 저장본 + 받은 시각이 떠야 한다
    dom = dump(browser, base + 'index.html', 6000, block)
    f += ok('평택시 날씨' in dom and 'id="weather"' in dom, '서버가 꺼져도 앱 화면이 열림 (서비스 워커)')
    tag = re.search(r'<div class="stale" id="stale"[^>]*>', dom)
    f += ok(bool(tag) and 'hidden' not in tag.group(0), '오프라인 안내(최신 아님) 표시')
    text = re.sub(r'<[^>]+>', ' ', dom)
    for t in ('2026년 11월 21일 오후 2:05', '18°', '맑음'):
        f += ok(t in text, '오프라인 화면에 보임: ' + t)
    return f


def main():
    live = len(sys.argv) > 1 and sys.argv[1] == 'live'
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(SHOTS, exist_ok=True)
    browser = find_browser()
    fails = 0

    if live:
        todo = {'live': (None, 'weather', ['°'])}
        budget = 8000
    else:
        todo = SCENARIOS
        budget = 3000

    for name, (mock, want_box, want_text, *rest) in todo.items():
        page = make_page(name, mock, rest[0] if rest else '')
        for size_name, w, h in SIZES:
            d = probe(browser, page, w, h, budget)
            tag = '%s / %s(%d)' % (name, size_name, w)
            if d is None:
                print('실패', tag, '→ 결과를 받지 못했어요')
                fails += 1
                continue
            problems = []
            if d['visible'] != [want_box]:
                problems.append('보이는 칸 %s (기대: %s)' % (d['visible'], want_box))
            for t in want_text:
                if t not in d['text']:
                    problems.append('글자 없음: ' + t)
            if d['scrollOverflow'] or d['outside']:
                problems.append('화면 밖으로 넘침: %s' % (d['outside'] or '가로 스크롤'))
            if d['errs']:
                problems.append('스크립트 오류: %s' % d['errs'])
            if problems:
                fails += 1
                print('실패', tag, '|', '; '.join(problems))
            else:
                print('OK  ', tag, '|', d['text'].replace('\n', ' / ')[:70])
            shot(browser, page, w, h, os.path.join(SHOTS, '%s-%s.png' % (name, size_name)), budget)

    if not live:
        fails += static_checks()
        fails += pwa_checks(browser)

    print()
    print('실패 %d 건' % fails if fails else '모두 통과')
    print('사진 폴더:', SHOTS)
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
