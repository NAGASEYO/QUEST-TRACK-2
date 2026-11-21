// 서비스 워커: 앱 껍데기(화면 파일)를 폰에 저장해 두어서 인터넷이 없어도 앱이 열리게 한다.
// 날씨 정보(Open-Meteo)는 여기서 저장하지 않는다. 그건 index.html 이 localStorage 에 "받은 시각"과 함께 저장한다.
// 모든 경로는 상대 경로라서 GitHub Pages 의 /저장소이름/week-06/ 처럼 하위 주소에서도 동작한다.

const CACHE = 'pyeongtaek-weather-v1';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  // 우리 사이트의 GET 요청만 다룬다. 날씨 API 같은 바깥 요청은 그대로 인터넷으로 보낸다.
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // 네트워크 먼저, 안 되면 저장해 둔 것: 인터넷이 되면 항상 새 화면을 쓰고 끊기면 저장본으로 연다.
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('index.html'))
      )
  );
});
