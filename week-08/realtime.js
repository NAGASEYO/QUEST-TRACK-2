// 주고받는 코드는 모두 이 파일에 모아 둔다.
// 화면 쪽(index.html)은 여기서 내보낸 함수만 쓰고, Firebase 를 직접 부르지 않는다.
//
// 데이터 자리: apps/nagaseyo/rooms/{방 코드}/
//   owner              방을 만든 사람 uid
//   members/{uid}/name 별명
//   online/{uid}/{연결} 열려 있는 탭마다 하나 (탭을 닫으면 서버가 지운다)
//   messages/{번호}     { uid, name, text, at(서버 시각) }
//   state/quiz         지금 문제 { id, by, byName, cho(초성), len, hash, at, solved?, stopped? }
//   state/scores/{uid} 맞힌 개수
//
// 초성 퀴즈의 정답 낱말은 state 에 그대로 넣지 않는다 (방 사람 누구나 state 를 읽을 수 있으므로).
// 대신 "방 코드/문제 번호/낱말" 을 SHA-256 으로 바꾼 값(hash)만 넣고, 답을 쓴 사람의 화면이
// 같은 방법으로 바꿔서 같은지 비교한다. 맞으면 transaction 으로 "맞힘 + 점수 1" 을 한 번에 적는다.
//
// "화면에는 서버가 받아 준 값만 보인다":
//   Firebase 는 내가 쓴 값을 서버 대답 전에 먼저 알려 준다. 그래서 내가 쓴 값은
//   서버가 받아 줬다고 대답할 때까지 화면에 넘기지 않는다 (pending 으로 가려 둔다).

import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-auth.js';
import {
  getDatabase, ref, get, set, push, onValue, onChildAdded, onChildChanged, onChildRemoved,
  onDisconnect, serverTimestamp, query, limitToLast, goOffline, goOnline, runTransaction,
} from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-database.js';

// 공개해도 되는 Firebase 이름표 (선생님이 우리 반에 만들어 준 프로젝트)
const firebaseConfig = {
  apiKey: "AIzaSyBHAxOD0IbfXH7YK6uY4gI8bxf7dS3gszE",
  authDomain: "quest08-realtime-test.firebaseapp.com",
  databaseURL: "https://quest08-realtime-test-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "quest08-realtime-test",
  storageBucket: "quest08-realtime-test.firebasestorage.app",
  messagingSenderId: "318241573036",
  appId: "1:318241573036:web:ef37549ffaf0fe5adb7709"
};

// 내 방은 모두 이 아래에 만든다 (GitHub 아이디 NAGASEYO 를 소문자로)
export const APP_ID = 'nagaseyo';
const ROOMS = `apps/${APP_ID}/rooms`;

// 헷갈리는 글자(O·0·I·1)는 빼고 만든다. 보안 규칙: 대문자와 숫자 네 글자
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_RE = /^[A-Z0-9]{4}$/;
export const NAME_MAX = 10;
export const TEXT_MAX = 200;
export const WORD_RE = /^[가-힣]{2,10}$/;   // 문제 낱말: 한글 2~10글자

// 초성 뽑기: 사과 → ㅅㄱ
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
export function chosung(word) {
  return [...word].map((ch) => {
    const c = ch.charCodeAt(0) - 0xAC00;
    return c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch;
  }).join('');
}
export const cleanWord = (t) => String(t).replace(/\s+/g, '');

async function hashOf(code, quizId, word) {
  const bytes = new TextEncoder().encode(`${APP_ID}/${code}/${quizId}/${word}`);
  const h = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

let me = null;          // 로그인한 사람의 uid
let room = null;        // 들어가 있는 방 코드
let myName = '';

const roomRef = (code, ...rest) => ref(db, [ROOMS, code, ...rest].join('/'));

// ── 로그인: 익명 로그인. 같은 브라우저면 저장된 로그인을 그대로 쓴다 ──
export function start() {
  return new Promise((resolve, reject) => {
    let tried = false;
    const stop = onAuthStateChanged(auth, (user) => {
      if (user) { stop(); me = user.uid; resolve(me); return; }
      if (tried) return;
      tried = true;
      signInAnonymously(auth).catch((e) => { stop(); reject(e); });
    }, (e) => reject(e));
  });
}

export const myUid = () => me;

// ── 방 만들기: 아무도 안 쓰는 코드를 찾아 owner 칸에 내 uid 를 적는다 ──
export async function createRoom() {
  for (let i = 0; i < 8; i++) {
    let code = '';
    for (let k = 0; k < 4; k++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    const owner = await get(roomRef(code, 'owner'));
    if (owner.exists()) continue;
    try {
      await set(roomRef(code, 'owner'), me);
      return code;
    } catch (e) {
      // 그 사이에 누가 같은 코드를 가져갔으면 다른 코드로 다시
      if (!String(e && e.code || e).toUpperCase().includes('PERMISSION')) throw e;
    }
  }
  throw new Error('빈 방 코드를 찾지 못했어요. 다시 눌러 보세요.');
}

// ── 이미 이 방 사람인지 (맞으면 별명, 아니면 null) ──
export async function myNameIn(code) {
  try {
    const s = await get(roomRef(code, 'members', me, 'name'));
    return s.exists() ? s.val() : null;
  } catch (e) {
    return null;   // 방 사람이 아니면 읽기가 막힌다
  }
}

// ── 방 들어가기: 방이 있는지 보고, members 에 내 별명을 적는다 ──
export async function joinRoom(code, name) {
  const owner = await get(roomRef(code, 'owner'));
  if (!owner.exists()) {
    const err = new Error(`${code} 방이 없어요. 방 코드를 다시 확인해 보세요.`);
    err.code = 'no-room';
    throw err;
  }
  await set(roomRef(code, 'members', me), { name });
  room = code;
  myName = name;
}

// ── 방 보기: 사람·접속·대화를 받아서 화면 쪽 함수로 넘긴다 ──
// on.people([{uid, name, online, me}])  on.messages([{id, uid, name, text, at, me}])
// on.state({quiz, scores})  on.error(e)
export function watchRoom(on) {
  const code = room;
  const stops = [];
  const pending = new Set();   // 서버 대답을 아직 못 받은 내 값 (연결 번호·메시지 번호)
  let members = {};
  let online = {};
  let state = null;            // 서버가 준 state (문제·점수)
  const msgs = new Map();

  const fail = (e) => on.error(e);

  const sendPeople = () => {
    const list = Object.entries(members).map(([uid, m]) => {
      const conns = Object.keys(online[uid] || {}).filter((k) => !pending.has(k));
      return { uid, name: (m && m.name) || '(이름 없음)', online: conns.length > 0, me: uid === me };
    });
    list.sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name, 'ko'));
    on.people(list);
  };
  const sendMessages = () => {
    const list = [...msgs.entries()]
      .filter(([id]) => !pending.has(id))
      .map(([id, m]) => ({ id, uid: m.uid, name: m.name, text: m.text, at: m.at, me: m.uid === me }))
      .sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    on.messages(list);
  };

  stops.push(onValue(roomRef(code, 'members'), (s) => { members = s.val() || {}; sendPeople(); }, fail));
  stops.push(onValue(roomRef(code, 'online'), (s) => { online = s.val() || {}; sendPeople(); }, fail));

  // state 는 transaction(applyLocally:false)으로만 바꾸므로, 여기로 오는 값은 서버가 받아 준 값이다
  const sendState = () => {
    const quiz = state && state.quiz ? { ...state.quiz } : null;
    if (quiz) delete quiz.hash;
    on.state({ quiz, scores: (state && state.scores) || {} });
  };
  stops.push(onValue(roomRef(code, 'state'), (s) => { state = s.val(); sendState(); }, fail));

  const q = query(roomRef(code, 'messages'), limitToLast(200));
  stops.push(onChildAdded(q, (s) => { msgs.set(s.key, s.val()); sendMessages(); }, fail));
  stops.push(onChildChanged(q, (s) => { msgs.set(s.key, s.val()); sendMessages(); }, fail));
  stops.push(onChildRemoved(q, (s) => { msgs.delete(s.key); sendMessages(); }, fail));

  // ── 접속 표시: 연결될 때마다 online/{내 uid}/{연결 번호} 를 만들고,
  //    연결이 끊기면(탭 닫기·뒤로 가기·다른 주소) 서버가 그 칸을 지운다.
  //    탭마다 연결 번호가 따로라서, 탭 하나만 닫으면 나머지 탭 때문에 계속 들어와 있다.
  stops.push(onValue(ref(db, '.info/connected'), async (s) => {
    if (s.val() !== true) return;
    const conn = push(roomRef(code, 'online', me));
    pending.add(conn.key);
    try {
      await onDisconnect(conn).remove();
      await set(conn, true);
    } catch (e) {
      fail(e);
    } finally {
      pending.delete(conn.key);
      sendPeople();
    }
  }, fail));

  // 보내기: 서버 시각(serverTimestamp)을 at 에 넣는다. 보안 규칙이 at === now 를 확인한다.
  const send = async (text) => {
    const r = push(roomRef(code, 'messages'));
    pending.add(r.key);
    try {
      await set(r, { uid: me, name: myName, text, at: serverTimestamp() });
    } finally {
      pending.delete(r.key);
      sendMessages();
    }
  };

  const isOnline = (uid) => Object.keys(online[uid] || {}).length > 0;
  const openQuiz = (qz) => qz && !qz.solved && !qz.stopped;
  const quizNow = () => (state && state.quiz) || null;

  // ── 문제 내기: 아직 안 풀린 남의 문제가 있으면 못 낸다 (그 사람이 나갔으면 낼 수 있다) ──
  const postQuiz = async (word) => {
    const id = push(roomRef(code, 'state')).key;   // 문제 번호만 만든다 (아무것도 쓰지 않음)
    const quiz = { id, by: me, byName: myName, cho: chosung(word), len: word.length, hash: await hashOf(code, id, word), at: serverTimestamp() };
    let blockedBy = '';
    const res = await runTransaction(roomRef(code, 'state', 'quiz'), (cur) => {
      if (openQuiz(cur) && cur.by !== me && isOnline(cur.by)) { blockedBy = cur.byName || ''; return; }
      return quiz;
    }, { applyLocally: false });
    if (!res.committed) {
      const err = new Error(`${blockedBy} 님의 문제가 아직 안 풀렸어요. 풀리면 새 문제를 낼 수 있어요.`);
      err.code = 'quiz-busy';
      throw err;
    }
    try { localStorage.setItem('week08-quiz-' + id, word); } catch {}
  };

  // ── 내 문제 그만두기 (정답을 공개한다) ──
  const stopQuiz = async () => {
    const cur = quizNow();
    if (!openQuiz(cur) || cur.by !== me) return;
    let word = null;
    try { word = localStorage.getItem('week08-quiz-' + cur.id); } catch {}
    const res = await runTransaction(roomRef(code, 'state', 'quiz'), (q) => {
      if (!q || q.id !== cur.id || !openQuiz(q)) return;
      q.stopped = { word, at: serverTimestamp() };
      return q;
    }, { applyLocally: false });
    if (!res.committed) throw new Error('그만둘 수 없어요. 이미 누가 맞혔거나 새 문제가 나왔어요.');
  };

  // 지금 문제의 답과 같은지 (문제 번호와 함께 hash 를 비교)
  const matches = async (qz, text) => {
    const w = cleanWord(text);
    return !!qz && w.length === qz.len && WORD_RE.test(w) && (await hashOf(code, qz.id, w)) === qz.hash;
  };
  // 문제 낸 사람이 자기 답을 대화창에 쓰려는지
  const isMyOwnAnswer = async (text) => {
    const qz = quizNow();
    return openQuiz(qz) && qz.by === me && matches(qz, text);
  };

  // ── 답 확인: 맞으면 "맞힘 + 점수 1" 을 한 번에 적는다. 먼저 맞힌 한 사람만 된다 ──
  const tryAnswer = async (text) => {
    const qz = quizNow();
    if (!openQuiz(qz) || qz.by === me || !(await matches(qz, text))) return false;
    const word = cleanWord(text);
    const res = await runTransaction(roomRef(code, 'state'), (st) => {
      if (!st || !st.quiz || st.quiz.id !== qz.id || !openQuiz(st.quiz) || st.quiz.by === me) return;
      st.quiz.solved = { uid: me, name: myName, word, at: serverTimestamp() };
      st.scores = st.scores || {};
      st.scores[me] = (Number(st.scores[me]) || 0) + 1;
      return st;
    }, { applyLocally: false });
    return res.committed;
  };

  return { send, postQuiz, stopQuiz, tryAnswer, isMyOwnAnswer, stop: () => stops.forEach((f) => f()) };
}

// ── 페이지를 떠나면 곧바로 연결을 끊는다 (서버가 접속 칸을 바로 지우게) ──
// 뒤로 가기로 돌아와 페이지가 그대로 살아나면 다시 연결한다 (.info/connected 가 다시 접속 칸을 만든다)
addEventListener('pagehide', () => goOffline(db));
addEventListener('pageshow', (e) => { if (e.persisted) goOnline(db); });

// ── 오류를 한국어 글로 ──
export function errorText(e) {
  const code = String((e && e.code) || '');
  const msg = String((e && e.message) || e || '');
  const all = (code + ' ' + msg).toLowerCase();
  if (code === 'no-room') return msg;
  if (all.includes('operation-not-allowed') || all.includes('admin-restricted')) return '익명 로그인이 꺼져 있어요. 선생님께 Firebase 익명 로그인을 켜 달라고 말해 주세요.';
  if (all.includes('unauthorized-domain') || all.includes('requests-from-referer')) return '이 주소에서는 로그인할 수 없어요. 선생님께 이 주소를 Firebase 에 등록해 달라고 말해 주세요.';
  if (all.includes('network') || all.includes('offline') || all.includes('failed to fetch')) return '인터넷에 연결하지 못했어요. 연결을 확인하고 다시 해 보세요.';
  if (all.includes('permission')) return '서버가 허락하지 않았어요. (보안 규칙에 맞지 않는 요청이에요)';
  return '문제가 생겼어요: ' + (msg || code);
}
