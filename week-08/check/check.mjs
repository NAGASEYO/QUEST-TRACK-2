// 채팅방 확인 도구
//
// 쓰는 법 (week-08 폴더에서):   node check/check.mjs
//
// - 이 컴퓨터에 week-08 을 http://localhost:8808/ 로 잠깐 연다.
// - 시험용 브라우저 두 개(A, B)를 화면 없이 연다. 브라우저 폴더는 check/profile-a, check/profile-b 를
//   계속 다시 쓴다. 그래서 로그인이 저장돼 있어서 새로 로그인(새 익명 계정)하지 않는다.
// - 진짜 선생님 Firebase 에 연결해서 apps/nagaseyo/rooms 아래에 시험 방을 하나 만든다.
// - 방 만들기 → 들어가기 → 사람 목록·접속 표시 → 대화 → 탭 닫기·다른 주소·뒤로 가기·탭 두 개 → 잘못된 입력
//   을 차례로 해 보고 줄마다 OK / 실패 를 출력한다. 사진은 check/shots/ 에 남는다.
// 설치가 필요한 것 없음 (Node 에 들어 있는 WebSocket 과 이미 깔린 Chrome/Edge 만 쓴다).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEEK = path.dirname(HERE);
const SHOTS = path.join(HERE, 'shots');
const PORT = 8808;
// 주소를 붙이면 그 주소(예: GitHub Pages)에서 확인한다:  node check/check.mjs https://nagaseyo.github.io/QUEST-TRACK-2/week-08/
const BASE = process.argv[2] || `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log((cond ? 'OK  ' : '실패'), what, !cond && detail ? '| ' + detail : '');
  if (!cond) fails++;
  return cond;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 작은 시험 서버 ──
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, BASE).pathname);
  const file = path.join(WEEK, p.endsWith('/') ? p + 'index.html' : p);
  if (!file.startsWith(WEEK) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});

// ── 시험용 브라우저 ──
class Browser {
  constructor(name, port) { this.name = name; this.port = port; }
  async open() {
    const exe = BROWSERS.find((b) => fs.existsSync(b));
    if (!exe) throw new Error('Chrome 이나 Edge 를 찾지 못했어요.');
    this.proc = spawn(exe, [
      '--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check',
      `--remote-debugging-port=${this.port}`, `--user-data-dir=${path.join(HERE, 'profile-' + this.name.toLowerCase())}`,
      '--window-size=1000,800', 'about:blank',
    ], { stdio: 'ignore' });
    for (let i = 0; i < 50; i++) {
      try { await (await fetch(`http://127.0.0.1:${this.port}/json/version`)).json(); return; } catch { await sleep(200); }
    }
    throw new Error(this.name + ' 브라우저가 열리지 않았어요.');
  }
  async tab(url) {
    const t = await (await fetch(`http://127.0.0.1:${this.port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
    const tab = new Tab(this, t);
    await tab.connect();
    await tab.send('Runtime.enable');
    return tab;
  }
  close() { try { this.proc.kill(); } catch {} }
}

class Tab {
  constructor(browser, t) { this.b = browser; this.id = t.id; this.ws = t.webSocketDebuggerUrl; this.n = 0; this.wait = new Map(); this.errs = []; }
  connect() {
    return new Promise((resolve, reject) => {
      this.sock = new WebSocket(this.ws);
      this.sock.onopen = resolve;
      this.sock.onerror = reject;
      this.sock.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && this.wait.has(m.id)) { this.wait.get(m.id)(m); this.wait.delete(m.id); }
        // 페이지에서 난 오류를 모아 둔다 (실패했을 때 까닭을 보려고)
        if (m.method === 'Runtime.exceptionThrown') this.errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errs.push(m.params.args.map((a) => a.description || a.value).join(' '));
      };
    });
  }
  send(method, params = {}) {
    const id = ++this.n;
    this.sock.send(JSON.stringify({ id, method, params }));
    return new Promise((r) => this.wait.set(id, r));
  }
  async js(expr) {
    const m = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (m.result && m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.text + ' ' + expr);
    return m.result && m.result.result ? m.result.result.value : undefined;
  }
  // 조건이 참이 될 때까지 기다린 시간(ms), 끝내 안 되면 -1
  async until(expr, ms = 10000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (await this.js(expr)) return Date.now() - t0; } catch {}
      await sleep(100);
    }
    return -1;
  }
  async shot(name) {
    fs.mkdirSync(SHOTS, { recursive: true });
    const m = await this.send('Page.captureScreenshot', { format: 'png' });
    if (m.result) fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(m.result.data, 'base64'));
  }
  async close() {
    try { this.sock.close(); } catch {}
    await fetch(`http://127.0.0.1:${this.b.port}/json/close/${this.id}`);
  }
}

// 페이지 안에서 쓰는 짧은 식들
const text = (id) => `((document.getElementById(${JSON.stringify(id)})||{}).textContent||'')`;
const visible = (id) => `!document.getElementById(${JSON.stringify(id)}).classList.contains('hidden')`;
const personState = (name) => `(()=>{const li=[...document.querySelectorAll('#people li')].find(l=>l.querySelector('.pname').textContent.replace(' (나)','')===${JSON.stringify(name)});return li?li.className:'없음'})()`;
const fill = (code, name) => `(()=>{const c=document.getElementById('code'),n=document.getElementById('name');c.value=${JSON.stringify(code)};n.value=${JSON.stringify(name)};document.getElementById('joinForm').requestSubmit();return true})()`;
const say = (t) => `(()=>{document.getElementById('text').value=${JSON.stringify(t)};document.getElementById('sendForm').requestSubmit();return true})()`;
const hasMsg = (t) => `[...document.querySelectorAll('#messages .msg')].some(m=>m.querySelector('.bubble').textContent===${JSON.stringify(t)})`;
const personScore = (name) => `(()=>{const li=[...document.querySelectorAll('#people li')].find(l=>l.querySelector('.pname').textContent.replace(' (나)','')===${JSON.stringify(name)});return li?li.querySelector('.score').textContent:'없음'})()`;
const postQuiz = (w) => `(()=>{document.getElementById('word').value=${JSON.stringify(w)};document.getElementById('quizForm').requestSubmit();return true})()`;
const serverQuiz = (code) => `(async()=>{const {getApp}=await import('https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js');const d=await import('https://www.gstatic.com/firebasejs/12.7.0/firebase-database.js');const s=await d.get(d.ref(d.getDatabase(getApp()),'apps/nagaseyo/rooms/${code}/state/quiz'));return JSON.stringify(s.val())})()`;
const msgWho = (t) => `(()=>{const m=[...document.querySelectorAll('#messages .msg')].find(m=>m.querySelector('.bubble').textContent===${JSON.stringify(t)});return m?m.querySelector('.who').textContent:''})()`;

async function main() {
  await new Promise((r) => server.listen(PORT, r));
  const A = new Browser('A', 9318), B = new Browser('B', 9319);
  await A.open(); await B.open();
  try {
    // 1. 로그인 (저장된 로그인을 다시 쓰는지)
    const a = await A.tab(BASE), b = await B.tab(BASE);
    for (const [t, n] of [[a, 'A'], [b, 'B']]) {
      const w = await t.until(visible('lobby'), 20000);
      ok(w >= 0, `${n}: 페이지를 열면 저절로 로그인되고 로비가 보인다`, await t.js(text('error')) || await t.js(text('status')));
    }
    ok(await a.js(`!document.querySelector('input[type=password], input[type=email]') && ![...document.querySelectorAll('button')].some(b=>/로그인/.test(b.textContent))`),
      '로그인 단추·로그인 창이 없다');

    // 2. 방 만들기
    await a.js(`document.getElementById('createBtn').click(),true`);
    await a.until(`/^[A-Z0-9]{4}$/.test(${text('newCode')})`, 10000);
    const code = await a.js(text('newCode'));
    ok(/^[A-Z0-9]{4}$/.test(code), '① 방 만들기를 누르면 네 글자 방 코드가 나온다', code || await a.js(text('error')));
    console.log('     시험 방 코드:', code);

    // 3. 들어가기
    await a.js(fill(code, '시험A'));
    ok(await a.until(visible('room')) >= 0, '② A 가 방 코드와 별명으로 들어간다', await a.js(text('error')));
    await b.js(fill(code, '시험B'));
    ok(await b.until(visible('room')) >= 0, '② B 가 같은 방에 들어간다', await b.js(text('error')));

    // 4. 사람 목록과 접속
    ok(await a.until(`${personState('시험B')}==='on'`) >= 0, '③ A 화면에 시험B 가 "들어와 있음"', await a.js(personState('시험B')));
    ok(await b.until(`${personState('시험A')}==='on'`) >= 0, '③ B 화면에 시험A 가 "들어와 있음"', await b.js(personState('시험A')));
    ok(await b.until(`${personState('시험B')}==='on'`) >= 0, '③ B 화면에 자기 자신도 "들어와 있음"');

    // 5. 대화
    const m1 = '안녕 B ' + Date.now() % 10000;
    const t0 = Date.now();
    await a.js(say(m1));
    const wA = await a.until(hasMsg(m1)), wB = await b.until(hasMsg(m1));
    ok(wA >= 0, `④ 보낸 사람(A) 화면에 뜬다 (${wA}ms)`, await a.js(text('error')));
    ok(wB >= 0, `④ 받는 사람(B) 화면에 곧바로 뜬다 (${Date.now() - t0}ms)`);
    const who = await b.js(msgWho(m1));
    ok(/^시험A · (오전|오후) \d{1,2}:\d{2}$/.test(who), '④ 누가 보냈는지와 보낸 시각이 보인다', who);
    const m2 = '반가워 A ' + Date.now() % 10000;
    await b.js(say(m2));
    ok(await a.until(hasMsg(m2)) >= 0, '④ B 가 보낸 말이 A 화면에 뜬다');
    await a.shot('1-A-대화'); await b.shot('1-B-대화');

    // ── 같은 순간에 보낸 말의 순서 ──
    //   A 와 B 가 동시에 다섯 번씩 보낸 뒤, A·B·새로 연 화면의 말 순서와 시각을
    //   서버에 적힌 값(보낸 시각 at, 같으면 메시지 번호 순)과 비교한다
    const domList = `JSON.stringify([...document.querySelectorAll('#messages .msg')].map(m=>[m.dataset.id, Number(m.dataset.at)]))`;
    const serverList = `(async()=>{const {getApp}=await import('https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js');const d=await import('https://www.gstatic.com/firebasejs/12.7.0/firebase-database.js');const s=await d.get(d.ref(d.getDatabase(getApp()),'apps/nagaseyo/rooms/${code}/messages'));const v=s.val()||{};return JSON.stringify(Object.keys(v).map(k=>[k,v[k].at]).sort((x,y)=>(x[1]-y[1])||(x[0]<y[0]?-1:1)))})()`;
    const same = [];
    for (let i = 1; i <= 5; i++) {
      await Promise.all([a.js(say('A동시' + i)), b.js(say('B동시' + i))]);
      same.push('A동시' + i, 'B동시' + i);
    }
    const allThere = `[${same.map((t) => JSON.stringify(t)).join(',')}].every(t=>[...document.querySelectorAll('#messages .bubble')].some(b=>b.textContent===t))`;
    ok(await a.until(allThere) >= 0 && await b.until(allThere) >= 0, '동시에 보낸 말 10개가 A·B 화면에 모두 뜬다');
    await sleep(1500);
    const obs = await A.tab(BASE + '#' + code);   // 새로 연 화면 (처음부터 다시 그린 순서)
    await obs.until(allThere, 20000);
    const srv = await a.js(serverList);
    const [la, lb, lo] = [await a.js(domList), await b.js(domList), await obs.js(domList)];
    const srvAt = JSON.parse(srv);
    const sameAts = srvAt.filter((x, i) => i && x[1] === srvAt[i - 1][1]).length;
    console.log(`     (서버 시각이 바로 앞 말과 똑같은 말: ${sameAts}개)`);
    ok(la === srv, 'A 화면의 말 순서와 시각이 서버 값(보낸 시각 순)과 같다', `A ${la}\n서버 ${srv}`);
    ok(lb === srv, 'B 화면의 말 순서와 시각이 서버 값과 같다', `B ${lb}\n서버 ${srv}`);
    ok(lo === srv, '새로 연 화면의 말 순서와 시각도 서버 값과 같다', `새 화면 ${lo}\n서버 ${srv}`);
    await obs.close();
    await a.shot('5-A-동시'); await b.shot('5-B-동시');

    // ── 초성 퀴즈 ──
    await a.js(postQuiz('사과'));
    ok(await a.until(`${text('quizCho')}==='ㅅㄱ'`) >= 0, '퀴즈: A 가 "사과" 를 내면 A 화면에 초성 ㅅㄱ', await a.js(text('quizCho')) + ' ' + await a.js(text('error')));
    ok(await b.until(`${text('quizCho')}==='ㅅㄱ'`) >= 0, '퀴즈: B 화면에도 초성 ㅅㄱ 이 크게 보인다', await b.js(text('quizCho')));
    const sq = await a.js(serverQuiz(code));
    ok(sq && !sq.includes('사과') && sq.includes('ㅅㄱ'), '퀴즈: 서버 state 에는 정답 낱말이 그대로 들어 있지 않다', sq);
    await a.js(say('사과'));
    ok(await a.until(`/정답은 대화창에 쓸 수 없어요/.test(${text('error')})`, 5000) >= 0, '퀴즈: 문제 낸 A 가 정답을 쓰면 보내지 않고 오류 글', await a.js(text('error')));
    await sleep(1500);
    ok(!(await b.js(hasMsg('사과'))), '퀴즈: 그 말은 B 화면에 뜨지 않는다 (답이 새지 않음)');
    await b.js(say('수건'));
    await b.until(hasMsg('수건'));
    await sleep(1500);
    ok(!(await a.js(`/맞혔습니다/.test(${text('quizBanner')})`)), '퀴즈: 틀린 답(수건)은 맞힌 것이 아니다');
    await b.js(say('사 과'));
    let wq = await a.until(`/시험B 님이 맞혔습니다/.test(${text('quizBanner')})`);
    ok(wq >= 0, `퀴즈: B 가 맞히면 A 화면에 "시험B 님이 맞혔습니다" (${wq}ms)`, await a.js(text('quizBanner')) + ' / B 오류: ' + await b.js(text('error')));
    ok(await b.until(`/시험B 님이 맞혔습니다/.test(${text('quizBanner')})`) >= 0, '퀴즈: B 화면에도 "맞혔습니다"');
    ok(await a.until(`${personScore('시험B')}==='1점'`) >= 0 && await a.js(personScore('시험A')) === '0점', '퀴즈: 맞힌 B 만 1점, A 는 0점', await a.js(personScore('시험B')) + ' / ' + await a.js(personScore('시험A')));
    await a.shot('4-A-맞힘'); await b.shot('4-B-맞힘');
    await b.js(say('사과'));
    await sleep(2000);
    ok(await a.js(personScore('시험B')) === '1점', '퀴즈: 이미 풀린 문제를 또 써도 점수가 더 오르지 않는다', await a.js(personScore('시험B')));

    await b.js(postQuiz('바나나'));
    ok(await a.until(`${text('quizCho')}==='ㅂㄴㄴ'`) >= 0, '퀴즈: 누구나 문제를 낼 수 있다 (B 가 낸 바나나 → ㅂㄴㄴ)', await a.js(text('quizCho')) + ' ' + await b.js(text('error')));
    await a.js(postQuiz('포도'));
    ok(await a.until(`/아직 안 풀렸어요/.test(${text('error')})`, 8000) >= 0, '퀴즈: 남의 문제가 안 풀렸을 때 새 문제를 내면 오류 글', await a.js(text('error')));
    ok(await a.js(text('quizCho')) === 'ㅂㄴㄴ', '퀴즈: 그때 문제는 바뀌지 않는다');
    await a.js(postQuiz('apple'));
    ok(/한글 2~10글자/.test(await a.js(text('error'))), '퀴즈: 한글이 아닌 낱말이면 오류 글', await a.js(text('error')));
    await a.js(say('바나나'));
    ok(await b.until(`/시험A 님이 맞혔습니다/.test(${text('quizBanner')})`) >= 0, '퀴즈: A 가 바나나를 맞히면 "시험A 님이 맞혔습니다"', await b.js(text('quizBanner')));
    ok(await b.until(`${personScore('시험A')}==='1점'`) >= 0, '퀴즈: A 점수 1점', await b.js(personScore('시험A')));

    await a.js(postQuiz('기차'));
    await a.until(`${text('quizCho')}==='ㄱㅊ'`);
    await a.js(`document.getElementById('stopBtn').click(),true`);
    ok(await b.until(`${text('quizBanner')}.includes('그만뒀어요. (정답: 기차)')`) >= 0, '퀴즈: 낸 사람이 그만두면 모두에게 정답이 공개된다', await b.js(text('quizBanner')));

    // 6. 같은 사람(B)이 탭 두 개로 들어왔다가 하나만 닫기 / 둘 다 닫기
    //    (나중에 연 탭을 먼저 닫는 경우와, 먼저 연 탭을 먼저 닫는 경우를 둘 다 본다)
    const label = (name) => `(()=>{const li=[...document.querySelectorAll('#people li')].find(l=>l.querySelector('.pname').textContent.replace(' (나)','')===${JSON.stringify(name)});return li?li.querySelector('.state').textContent:'없음'})()`;
    // ms 동안 0.1초마다 A 화면을 보고, B 가 한 번이라도 "나가 있음" 으로 바뀌면 그 횟수를 센다
    const offCount = async (ms) => {
      let n = 0;
      for (const t0 = Date.now(); Date.now() - t0 < ms;) { if ((await a.js(personState('시험B'))) !== 'on') n++; await sleep(100); }
      return n;
    };
    const SOON = 3000;   // "곧바로" = 3초 안
    let w;
    const b2 = await B.tab(BASE + '#' + code);
    ok(await b2.until(visible('room'), 20000) >= 0, '같은 브라우저로 돌아오면 같은 사람으로 알아보고 방에 바로 들어간다', await b2.js(text('error')));
    ok(await b2.until(hasMsg(m1)) >= 0, '새 탭에도 지난 대화가 보인다');
    await sleep(1500);
    await b2.close();
    let n = await offCount(6000);
    ok(n === 0 && await a.js(label('시험B')) === '들어와 있음', '탭 두 개 중 나중에 연 탭만 닫으면 6초 동안 한 번도 안 바뀌고 계속 "들어와 있음"', `나가 있음으로 보인 횟수 ${n}`);
    await b.close();
    w = await a.until(`${personState('시험B')}==='off'`, 15000);
    ok(w >= 0 && w <= SOON, `남은 탭도 닫으면 A 화면에서 곧바로 "나가 있음" (${w}ms)`, await a.js(personState('시험B')));
    ok(await a.js(label('시험B')) === '나가 있음', '화면 글이 "나가 있음"', await a.js(label('시험B')));

    // 7. 다시 두 탭 → 이번엔 먼저 연 탭을 먼저 닫기
    const b4 = await B.tab(BASE + '#' + code);
    await b4.until(visible('room'), 20000);
    w = await a.until(`${personState('시험B')}==='on'`, 15000);
    ok(w >= 0, `③ B 가 돌아오면 다시 "들어와 있음" (${w}ms)`);
    const b5 = await B.tab(BASE + '#' + code);
    await b5.until(visible('room'), 20000);
    await sleep(1500);
    await b4.close();
    n = await offCount(6000);
    ok(n === 0 && await a.js(label('시험B')) === '들어와 있음', '탭 두 개 중 먼저 연 탭만 닫아도 6초 동안 계속 "들어와 있음"', `나가 있음으로 보인 횟수 ${n}`);
    await b5.close();
    w = await a.until(`${personState('시험B')}==='off'`, 15000);
    ok(w >= 0 && w <= SOON, `둘 다 닫으면 곧바로 "나가 있음" (${w}ms)`);

    // 8. 돌아오면 다시 들어옴
    let b3 = await B.tab(BASE + '#' + code);
    await b3.until(visible('room'), 20000);
    w = await a.until(`${personState('시험B')}==='on'`, 15000);
    ok(w >= 0, `③ B 가 돌아오면 다시 "들어와 있음" (${w}ms)`);

    // 9. 다른 주소로 가기 → 나가 있음, 뒤로 가기로 돌아오면 → 들어옴
    await b3.send('Page.navigate', { url: 'about:blank' });
    w = await a.until(`${personState('시험B')}==='off'`, 15000);
    ok(w >= 0, `③ B 가 다른 주소로 가면 "나가 있음" (${w}ms)`, await a.js(personState('시험B')));
    const hist = (await b3.send('Page.getNavigationHistory')).result;
    await b3.send('Page.navigateToHistoryEntry', { entryId: hist.entries[hist.currentIndex - 1].id });
    w = await a.until(`${personState('시험B')}==='on'`, 15000);
    ok(w >= 0, `③ B 가 뒤로 가기로 돌아오면 다시 "들어와 있음" (${w}ms)`);

    // 10. 뒤로 가기로 떠나기 (방 페이지 → 이전 페이지)
    await b3.send('Page.navigate', { url: 'about:blank' });
    await sleep(1000);
    await b3.send('Page.navigate', { url: BASE + '#' + code });
    await b3.until(visible('room'), 20000);
    await a.until(`${personState('시험B')}==='on'`, 15000);
    const h2 = (await b3.send('Page.getNavigationHistory')).result;
    await b3.send('Page.navigateToHistoryEntry', { entryId: h2.entries[h2.currentIndex - 1].id });
    w = await a.until(`${personState('시험B')}==='off'`, 15000);
    ok(w >= 0, `③ B 가 뒤로 가기로 방 페이지를 떠나면 "나가 있음" (${w}ms)`);
    await a.shot('2-A-B나가있음');
    await b3.close();

    // 11. 잘못된 입력과 실패
    const c = await B.tab(BASE);
    await c.until(visible('lobby'), 20000);
    await c.js(fill('ZZ', '시험B'));
    ok(/네 글자/.test(await c.js(text('error'))), '방 코드가 네 글자가 아니면 오류 글', await c.js(text('error')));
    await c.js(fill(code, ''));
    ok(/별명/.test(await c.js(text('error'))), '별명이 비면 오류 글', await c.js(text('error')));
    // 방 만들기는 O·0·I·1 을 쓰지 않으므로, 0 이 들어간 코드는 아무도 만들지 않은 방이다
    const none = 'Q0' + Array.from({ length: 2 }, () => 'WXYZ'[Math.floor(Math.random() * 4)]).join('');
    await c.js(fill(none, '시험B'));
    const e1 = await c.until(`/방이 없어요/.test(${text('error')})`, 10000);
    ok(e1 >= 0, '없는 방 코드로 들어가면 "방이 없어요" 오류 글', await c.js(text('error')));
    await c.shot('3-없는방-오류');
    await c.close();

    await a.close();
  } finally {
    A.close(); B.close(); server.close();
  }
  console.log(fails ? `\n실패 ${fails}개` : '\n모두 OK');
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error('확인 도구 오류:', e); process.exit(2); });
