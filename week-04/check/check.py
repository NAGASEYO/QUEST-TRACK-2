"""게임 확인 도구

쓰는 법 (week-04 폴더에서):
    python check/check.py practice   (연습 게임)
    python check/check.py mine       (내 게임)

scenario 파일에서 쓸 수 있는 것: down(키), up(키), press(키), click(), tick(프레임 수),
snap(이름), log(이름), errs.push(문장). state() 를 만들어 두면 장면마다 그 값을 기록한다.

1. ../<게임>/index.html 을 복사해서 out/ 에 시험용 페이지를 만든다. (게임 파일은 고치지 않는다)
2. 시험용 페이지 끝에 scenario-<게임>.js 의 순서를 붙인다.
3. 설치된 Chrome(없으면 Edge)을 화면 없이 실행해서 순서대로 키를 누른다.
4. 장면마다 찍은 사진은 shots/<게임>/ 에 저장하고, 상태와 오류는 화면에 출력한다.

화면 없는 Chrome 은 requestAnimationFrame 을 몇 번만 돌리고 멈추므로,
게임의 update()/draw() 를 1/60초씩 직접 불러서 시간을 흘려 보낸다.
"""
import base64
import html
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
WEEK = os.path.dirname(HERE)

BROWSERS = [
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
]

HARNESS = r"""
<script>
(function(){
  const out = [], errs = [];
  addEventListener('error', e => errs.push(String(e.message || (e.target && e.target.src))), true);
  const down = c => dispatchEvent(new KeyboardEvent('keydown', {code: c}));
  const up = c => dispatchEvent(new KeyboardEvent('keyup', {code: c}));
  const tick = n => { for (let i = 0; i < n; i++) { update(1/60); pressed = {}; } draw(); };
  const press = c => { down(c); tick(1); up(c); };
  const click = () => {
    document.querySelector('canvas').dispatchEvent(new MouseEvent('mousedown', {button: 0, bubbles: true}));
    tick(1);
  };
  // 상태 기록은 게임마다 다르므로 scenario 파일의 state() 를 쓴다
  const st = () => (typeof state === 'function' ? state() : {});
  const snap = label => out.push({label, st: st(), img: document.querySelector('canvas').toDataURL()});
  const log = label => out.push({label, st: st(), img: ''});
  /*SCENARIO*/
  function run() {
    try { scenario(); } catch (e) { errs.push('확인 도구: ' + e.stack); }
    const pre = document.createElement('pre'); pre.id = '__check_out';
    pre.textContent = JSON.stringify({errs, snaps: out});
    document.body.appendChild(pre);
  }
  addEventListener('load', () => setTimeout(() => {
    window.requestAnimationFrame = () => 0;
    setTimeout(run, 100);
  }, 300));
})();
</script>
"""


def main():
    game = sys.argv[1] if len(sys.argv) > 1 else 'practice'
    # practice = 연습 게임(week-04/practice), mine = 내 게임(week-04/index.html)
    game_dir = WEEK if game == 'mine' else os.path.join(WEEK, game)
    page = os.path.join(game_dir, 'index.html')
    scenario = os.path.join(HERE, 'scenario-' + game + '.js')
    for p in (page, scenario):
        if not os.path.exists(p):
            sys.exit('파일이 없어요: ' + p)

    browser = next((b for b in BROWSERS if os.path.exists(b)), None)
    if not browser:
        sys.exit('Chrome 이나 Edge 를 찾지 못했어요.')

    src = open(page, encoding='utf-8').read()
    base = 'file:///' + game_dir.replace('\\', '/') + '/'
    src = src.replace('<head>', '<head><base href="' + base + '">', 1)
    harness = HARNESS.replace('/*SCENARIO*/', open(scenario, encoding='utf-8').read())
    src = src.replace('</body>', harness + '</body>', 1)

    out_dir = os.path.join(HERE, 'out')
    shots = os.path.join(HERE, 'shots', game)
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(shots, exist_ok=True)
    test_page = os.path.join(out_dir, game + '.html')
    open(test_page, 'w', encoding='utf-8').write(src)

    result = subprocess.run([
        browser, '--headless=new', '--disable-gpu', '--mute-audio',
        '--allow-file-access-from-files',
        '--user-data-dir=' + os.path.join(HERE, 'profile'),
        '--virtual-time-budget=3000', '--window-size=840,560',
        '--dump-dom', 'file:///' + test_page.replace('\\', '/'),
    ], capture_output=True, timeout=90)
    dom = result.stdout.decode('utf-8', 'replace')

    m = re.search(r'<pre id="__check_out">(.*?)</pre>', dom, re.S)
    if not m:
        sys.exit('결과를 받지 못했어요. 게임이 시작되기 전에 멈췄을 수 있어요.')
    data = json.loads(html.unescape(m.group(1)))

    print('오류:', data['errs'] if data['errs'] else '없음')
    for s in data['snaps']:
        print(s['label'], s['st'])
        if s['img']:
            path = os.path.join(shots, s['label'] + '.png')
            open(path, 'wb').write(base64.b64decode(s['img'].split(',', 1)[1]))
    print('사진 폴더:', shots)


if __name__ == '__main__':
    main()
