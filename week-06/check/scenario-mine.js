// 내 게임(달밤의 결투) 확인 순서
// 게임 화면을 1/60초씩 직접 흘려 보내면서 키·마우스를 누르고, 장면마다 사진(snap)이나 상태(log)를 남긴다.
// 보스가 마음대로 움직이면 시험 결과가 매번 달라지므로, 대부분 보스 상태를 직접 정해 놓고 시험한다.

function state() {
  return {
    hero: `${Math.round(player.x)},${Math.round(player.y)} hp${player.hp} ${player.state} ${player.anim}${player.crouch ? ' 웅크림' : ''}`,
    boss: `${Math.round(boss.x)} hp${boss.hp} ${boss.state} ${boss.pattern}`,
    waves: waves.length,
    camX: Math.round(camX),
  };
}

function expect(ok, what) {
  if (!ok) errs.push('실패: ' + what + ' → ' + JSON.stringify(state()));
}

// 영웅과 보스를 정한 자리에 세우고, 보스는 가만히 서 있게 한다
function setup(px, bx) {
  reset();
  player.x = px;
  boss.x = bx;
  boss.state = 'idle';
  boss.stateT = -1000;
  player.face = Math.sign(bx - px);
  tick(1);
}

// 보스가 정한 패턴을 시작하게 한다
function bossDo(pattern) {
  boss.face = Math.sign(player.x - boss.x);
  startPattern(pattern);
}

// 화면에서 금색 점이 몇 개인지 센다 (패링 빛 확인용)
function goldPixels() {
  const c = document.querySelector('canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 230 && d[i + 1] > 180 && d[i + 1] < 230 && d[i + 2] < 60) n++;
  return n;
}

// 시간을 흘리되, 보스가 공격을 마치고 서면 다음 공격을 하지 않게 붙잡아 둔다
function hold(n) {
  for (let i = 0; i < n; i++) { if (boss.state === 'idle') boss.stateT = -1000; tick(1); }
}

// 보스 공격이 끝날 때까지 기다린다 (최대 3초)
function waitBoss() {
  for (let i = 0; i < 180 && boss.state !== 'idle' && boss.state !== 'stunned'; i++) tick(1);
}

function scenario() {
  // 1. 시작 화면
  tick(1); snap('01_start');
  expect(boss.state === 'intro', '시작하면 보스 등장 글자');
  expect(boss.x - camX > 20 && boss.x - camX < W - 20, '시작할 때 보스가 화면 안에 보임');

  // 2. 움직이기: D 오른쪽, A 왼쪽, W 점프, S 웅크리기
  setup(200, 600);
  down('KeyD'); tick(30); up('KeyD');
  expect(player.x > 250 && player.anim === 'hero-run', 'D 로 오른쪽 달리기');
  down('KeyA'); tick(10); up('KeyA');
  expect(player.face === -1, 'A 로 왼쪽 보기');
  press('KeyW'); tick(8);
  expect(!player.onGround && player.anim === 'hero-jump', 'W 로 점프');
  for (let i = 0; i < 90 && !player.onGround; i++) tick(1);
  down('KeyS'); tick(5);
  expect(player.crouch, 'S 로 웅크리기');
  up('KeyS'); tick(2);
  expect(!player.crouch, 'S 떼면 일어서기');

  // 3. 대쉬: Q 와 Shift 둘 다
  setup(200, 600);
  let x0 = player.x;
  press('KeyQ'); tick(15);
  expect(player.x - x0 > 50, 'Q 로 대쉬 (움직인 거리 ' + Math.round(player.x - x0) + ')');
  tick(40);
  x0 = player.x;
  press('ShiftLeft'); tick(15);
  expect(player.x - x0 > 50, 'Shift 로 대쉬 (움직인 거리 ' + Math.round(player.x - x0) + ')');

  // 4. 마우스 공격, 2연속 베기, 공격하면서 움직이기
  setup(300, 350);
  click(); tick(20); snap('02_attack');
  expect(boss.hp === BOSS_HP - 1, '클릭 공격이 보스에게 닿음');
  click();
  for (let i = 0; i < 40 && player.anim !== 'hero-attack2'; i++) tick(1);
  expect(player.anim === 'hero-attack2', '공격 중에 또 누르면 두 번째 베기');
  tick(20);
  expect(boss.hp === BOSS_HP - 2, '두 번째 베기도 닿음');
  setup(200, 600);
  x0 = player.x;
  down('KeyD'); click(); tick(15);
  expect(player.state === 'attack' && player.x - x0 > 25, '공격하면서 앞으로 움직임 (움직인 거리 ' + Math.round(player.x - x0) + ')');
  snap('03_attack_moving');
  up('KeyD'); down('KeyA'); tick(1); x0 = player.x; tick(5); up('KeyA');
  expect(player.x < x0 && player.face === 1, '공격하면서 뒤로 물러남 (보는 방향은 그대로)');

  // 5. 베기 패링 → 금색 빛, 보스 비틀거림 0.7초
  setup(300, 350);
  bossDo('slash'); tick(5); snap('04_boss_windup');
  tick(20); press('KeyF'); tick(2); snap('05_parry_pose');
  const goldBefore = goldPixels();
  for (let i = 0; i < 20 && boss.state === 'windup'; i++) tick(1);
  snap('06_parry_success');
  const goldAfter = goldPixels();
  log('금색 점 수: 패링 자세 ' + goldBefore + ' / 패링 성공 ' + goldAfter);
  expect(goldBefore > 50, '패링 자세일 때 금색으로 빛남');
  expect(goldAfter > goldBefore, '패링 성공하면 더 환하게 금색으로 빛남');
  expect(boss.state === 'stunned', '패링 성공하면 보스가 비틀거림');
  expect(player.hp === HERO_HP, '패링하면 안 다침');
  expect(boss.hp === BOSS_HP - 2, '패링하면 보스 체력 2 깎임');
  tick(33);
  expect(boss.state === 'stunned', '0.6초 뒤에는 아직 비틀거림');
  tick(12);
  expect(boss.state === 'idle', '0.8초 뒤에는 다시 일어남 (비틀거림 0.7초)');

  // 6. 베기: 패링 실패 / 맞음 / 웅크려 피하기 / 대쉬로 피하기
  setup(300, 350);
  bossDo('slash'); press('KeyF'); tick(40);
  expect(player.hp === HERO_HP - 1, '너무 일찍 F 누르면 맞음');
  setup(300, 350);
  bossDo('slash'); tick(25); player.face = -1; press('KeyF'); tick(2); snap('05b_parry_back');
  for (let i = 0; i < 20 && boss.state === 'windup'; i++) tick(1);
  expect(boss.state === 'stunned' && player.hp === HERO_HP, '보스를 등지고 F 눌러도 패링됨');
  expect(player.face === 1, '등 뒤 공격을 막으면 보스 쪽으로 돌아섬');

  // 패링 쿨타임 0.15초: 패링 자세(0.4초)가 끝나고 0.1초 뒤에는 안 되고, 0.2초 뒤에는 됨
  setup(300, 600);
  press('KeyF'); tick(24 + 6); press('KeyF');
  expect(player.state !== 'parry', '쿨타임 중(0.1초)에는 패링 안 됨');
  setup(300, 600);
  press('KeyF'); tick(24 + 12); press('KeyF');
  expect(player.state === 'parry', '쿨타임 끝나면(0.2초) 다시 패링');
  setup(300, 350);
  bossDo('slash'); tick(36); snap('07_got_hit');
  expect(player.hp === HERO_HP - 1 && player.state === 'hit', '가만히 있으면 맞음');
  setup(300, 350);
  down('KeyS'); bossDo('slash'); tick(40); up('KeyS');
  expect(player.hp === HERO_HP, '웅크리면 베기를 피함');
  setup(300, 350);
  bossDo('slash'); tick(31); press('KeyQ'); tick(10);
  expect(player.hp === HERO_HP, '칼이 닿을 때 대쉬하면 피함');

  // 7. 3연속 베기: 웅크리면 다 피함 / 첫 베기 패링은 쳐 내기만 / 마지막 베기 패링하면 비틀거림
  setup(300, 350);
  down('KeyS'); bossDo('triple'); waitBoss(); up('KeyS');
  expect(player.hp === HERO_HP && boss.step === 3, '3연속 베기를 웅크려서 다 피함');
  setup(300, 350);
  bossDo('triple'); tick(25); press('KeyF'); tick(10);
  expect(boss.state !== 'stunned' && boss.pattern === 'triple' && player.hp === HERO_HP, '첫 베기 패링: 쳐 내고 보스는 계속 벰');
  snap('08_triple');
  setup(300, 350);
  bossDo('triple');
  let hits = 0;
  for (let i = 0; i < 180 && boss.state !== 'stunned'; i++) {
    // 칼이 닿기 직전마다 F (보스를 따라 몸을 돌림)
    if (boss.state === 'windup' && windTime() - boss.stateT < 0.12 && windTime() - boss.stateT > 0.09) {
      player.face = Math.sign(boss.x - player.x); press('KeyF'); hits++;
    } else tick(1);
  }
  expect(boss.state === 'stunned' && player.hp === HERO_HP, '3연속 베기를 다 패링하면 마지막에 비틀거림 (F ' + hits + '번)');

  // 8. 돌진 베기: 서 있으면 맞고, 점프로 넘으면 안 맞고, 패링하면 비틀거림
  setup(250, 400);
  bossDo('charge'); tick(10); snap('09_charge_windup');
  waitBoss();
  expect(player.hp === HERO_HP - 1, '돌진 베기: 가만히 있으면 맞음');
  setup(250, 400);
  bossDo('charge');
  for (let i = 0; i < 120; i++) {
    if (boss.state === 'charge' && player.onGround && Math.abs(boss.x - player.x) < 95) press('KeyW');
    else tick(1);
    if (boss.state === 'charge' && !player.onGround && Math.abs(boss.x - player.x) < 40) snap('10_jump_over_charge');
  }
  expect(player.hp === HERO_HP, '돌진 베기를 점프로 넘음');
  setup(250, 400);
  bossDo('charge');
  for (let i = 0; i < 120 && boss.state !== 'stunned'; i++) {
    if (boss.state === 'charge' && Math.abs(boss.x - player.x) < 60 && player.state === 'normal') press('KeyF');
    else tick(1);
  }
  expect(boss.state === 'stunned' && player.hp === HERO_HP, '돌진 베기 패링하면 비틀거림');

  // 8-2. 거리에 상관없이 바로 공격: 걸어오거나 뒤로 뛰지 않고 그 자리에서 준비
  for (const [pat, bx] of [['slash', 450], ['triple', 450], ['charge', 330], ['wave', 330]]) {
    setup(200, bx);
    bossDo(pat); tick(1);
    expect(boss.state === 'windup', pat + ': 거리 ' + (bx - 200) + ' 에서 바로 공격 준비');
  }
  setup(200, 450);
  bossDo('slash'); tick(20); snap('10b_far_slash_glide');
  tick(16);
  expect(player.hp === HERO_HP - 1, '멀리서 베기: 미끄러져 다가와서 닿음');
  setup(200, 450);
  bossDo('slash'); tick(25); press('KeyF'); tick(12);
  expect(boss.state === 'stunned', '멀리서 베기도 패링됨');

  // 9. 검기: 서 있으면 맞고, 점프로 넘고, 패링하면 되돌아가서 보스가 3 깎임
  setup(200, 400);
  bossDo('wave');
  for (let i = 0; i < 120 && player.hp === HERO_HP; i++) { hold(1); if (waves.length && Math.abs(waves[0].x - player.x) < 60) snap('11_wave'); }
  expect(player.hp === HERO_HP - 1, '검기: 가만히 있으면 맞음');
  setup(200, 400);
  bossDo('wave');
  for (let i = 0; i < 150; i++) {
    if (waves.length && player.onGround && Math.abs(waves[0].x - player.x) < 45) press('KeyW');
    else hold(1);
  }
  expect(player.hp === HERO_HP, '검기를 점프로 넘음');
  setup(200, 400);
  bossDo('wave');
  for (let i = 0; i < 150 && !(waves[0] && waves[0].reflected); i++) {
    if (waves.length && Math.abs(waves[0].x - player.x) < 22 && player.state === 'normal') press('KeyF');
    else hold(1);
  }
  hold(4); snap('12_wave_reflect');
  for (let i = 0; i < 120 && waves.length; i++) hold(1);
  expect(boss.hp === BOSS_HP - 3 && player.hp === HERO_HP, '검기 패링하면 되돌아가서 보스 체력 3 깎임');

  // 10. 내려찍기: 웅크려도 맞고, 패링은 됨. 화나면 충격파 두 개
  function slamAt(px) {
    boss.state = 'jump'; boss.pattern = 'jump'; boss.x = px + 40; boss.y = GROUND - 2; boss.vy = 200; boss.vx = 0; boss.onGround = false;
    boss.face = -1;
  }
  setup(300, 600);
  down('KeyS'); slamAt(300); tick(10); up('KeyS');
  expect(player.hp === HERO_HP - 1, '내려찍기는 웅크려도 맞음');
  setup(300, 600);
  slamAt(300); press('KeyF'); tick(3);
  expect(boss.state === 'stunned' && player.hp === HERO_HP, '내려찍기도 패링됨');
  setup(150, 600);
  boss.hp = 10; slamAt(300); tick(15); snap('13_angry_shockwave');
  expect(waves.length === 2, '화난 보스 내려찍기는 충격파 두 개');

  // 11. 보스 쓰러뜨리기 / 영웅 쓰러짐 / R
  setup(300, 350);
  boss.hp = 1;
  click(); tick(20);
  expect(boss.state === 'dead', '체력 0 이면 보스 쓰러짐');
  tick(120); snap('14_win');
  setup(300, 350);
  player.hp = 1;
  bossDo('slash'); tick(40);
  expect(player.state === 'dead', '체력 0 이면 영웅 쓰러짐');
  tick(90); snap('15_lose');
  press('KeyR'); tick(2);
  expect(player.hp === HERO_HP && boss.hp === BOSS_HP && boss.state === 'intro' && waves.length === 0, 'R 로 처음부터');

  // 12. 배경 패럴랙스
  setup(100, 700);
  down('KeyD'); tick(240); up('KeyD');
  expect(camX > 300, '카메라가 영웅을 따라감');

  // 13. 보스가 스스로 40초 싸우게 두기 (영웅은 안 죽게 해 두고 가만히)
  reset();
  const used = {};
  const states = new Set();
  let idleRun = 0, longestIdle = 0;
  for (let i = 0; i < 2400; i++) {
    player.inv = 99;
    const was = boss.state;
    tick(1);
    // 서 있다가 움직이기 시작한 순간에 한 번 센다
    if (was === 'idle' && boss.state !== 'idle') used[boss.pattern] = (used[boss.pattern] || 0) + 1;
    states.add(boss.state);
    idleRun = boss.state === 'idle' ? idleRun + 1 : 0;
    longestIdle = Math.max(longestIdle, idleRun);
  }
  log('보스 상태들: ' + [...states].join(', ') + ' / 가장 오래 쉰 시간 ' + (longestIdle / 60).toFixed(2) + '초');
  expect(!states.has('run') && !states.has('hop'), '걸어오기·뒤로 뛰기 없이 바로 공격');
  expect(longestIdle <= 31, '공격 사이에 0.5초 넘게 쉬지 않음');
  log('보스가 40초 동안 쓴 패턴: ' + JSON.stringify(used));
  expect(Object.keys(used).length === 5, '패턴 다섯 개를 다 씀');
  snap('16_boss_ai');
}
