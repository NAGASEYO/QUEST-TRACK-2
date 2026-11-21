"""날씨 앱 확인 도구

쓰는 법 (week-06 폴더에서):
    python check/check.py          (가짜 응답으로 모든 상황 확인)
    python check/check.py live     (가짜 없이 진짜 Open-Meteo 에 연결, 인터넷 필요)

1. ../index.html 을 복사해서 out/ 에 시험용 페이지를 만든다. (앱 파일은 고치지 않는다)
   시험용 페이지 맨 앞에 가짜 fetch 를 넣어서 서버 대답을 우리가 정한다.
2. 설치된 Chrome(없으면 Edge)을 화면 없이 실행해서, 화면에 뭐가 보이는지(글자·잘림)를 읽고 사진을 찍는다.
3. 상황 x 화면 폭마다 기대한 것과 맞는지 줄마다 OK / 실패로 출력한다.
사진은 shots/ 에 저장한다. (out/, shots/, profile/ 은 커밋하지 않는다)
"""
import html
import json
import os
import re
import subprocess
import sys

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


# 상황 이름 -> (가짜 fetch 코드, 보여야 할 칸, 화면에 있어야 할 글자들)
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


def make_page(name, mock):
    src = open(os.path.join(WEEK, 'index.html'), encoding='utf-8').read()
    head = '<script>window.__errs=[];addEventListener("error",e=>window.__errs.push(String(e.message)));'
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


def chrome(browser, args, page, timeout=60):
    return subprocess.run([
        browser, '--headless=new', '--disable-gpu', '--mute-audio', '--allow-file-access-from-files',
        '--user-data-dir=' + os.path.join(HERE, 'profile'),
    ] + args + ['file:///' + page.replace('\\', '/')], capture_output=True, timeout=timeout)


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

    for name, (mock, want_box, want_text) in todo.items():
        page = make_page(name, mock)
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

    print()
    print('실패 %d 건' % fails if fails else '모두 통과')
    print('사진 폴더:', SHOTS)
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
