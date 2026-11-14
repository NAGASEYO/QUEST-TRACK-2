// 연습 게임(practice) 확인 순서
// 게임 화면을 1/60초씩 직접 흘려 보내면서 키를 누르고, 장면마다 사진(snap)이나 상태(log)를 남긴다.
// 쓸 수 있는 것: down(키), up(키), press(키), tick(프레임 수), snap(이름), log(이름)
// 게임 안의 player, berries, score, won, TILE 같은 값도 그대로 쓸 수 있다.

// 장면마다 기록할 값
function state() {
  return { x: Math.round(player.x), y: Math.round(player.y), anim: player.anim,
    onGround: player.onGround, wall: player.wall, score, total: berries.length, won };
}

function scenario() {
  tick(1); snap('01_start');
  tick(60); snap('02_idle');
  down('ArrowRight'); tick(20); snap('03_run');
  press('Space'); tick(5); snap('04_jump');
  press('Space'); tick(3); snap('05_double_jump');
  for (let i = 0; i < 120 && !player.onGround; i++) tick(1);
  snap('06_landed');

  // 오른쪽으로 계속 가서 구멍에 빠지면 처음 자리로 돌아와야 한다
  for (let i = 0; i < 300; i++) { tick(1); if (player.anim === 'hit') break; }
  snap('07_fell_in_hole');
  up('ArrowRight');
  tick(40); log('08_after_hit');

  // 왼쪽 벽(화면 끝)에 붙어 미끄러지고, 벽 점프
  down('ArrowLeft'); tick(60); press('Space'); tick(25);
  for (let i = 0; i < 60 && !player.wall; i++) tick(1);
  snap('09_wall_slide');
  press('Space'); tick(4); log('10_wall_jump');
  up('ArrowLeft'); tick(90);

  // 딸기마다 그 옆으로 순간이동해서 다 먹기 → 이긴 화면
  // (땅·발판 속으로 들어가면 옆으로 밀려나므로, 딸기와 겹치면서 땅과는 안 겹치는 자리를 찾는다)
  for (const b of berries) {
    let ok = false;
    for (let dy = -12; dy <= 8 && !ok; dy += 2) {
      for (let dx = -10; dx <= 6 && !ok; dx += 2) {
        player.x = b.x + dx; player.y = b.y + dy;
        ok = !collides();
      }
    }
    if (!ok) errs.push('딸기 옆에 개구리를 세울 자리가 없음: ' + b.x / TILE + ',' + b.y / TILE);
    player.vx = 0; player.vy = 0;
    tick(1); log('berry ' + b.x / TILE + ',' + b.y / TILE);
  }
  snap('11_win');

  press('KeyR'); tick(30); snap('12_reset');

  // 딸기 뿌리기 확인: 15개인지, 땅 속·같은 칸에 겹친 게 없는지, R 을 누를 때마다 자리가 바뀌는지
  const where = () => berries.map(b => (b.x / TILE) + ',' + (b.y / TILE)).sort().join(' ');
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    const cells = berries.map(b => [b.x / TILE, b.y / TILE]);
    if (berries.length !== 15) errs.push('딸기 수가 15개가 아님: ' + berries.length);
    if (new Set(cells.map(String)).size !== cells.length) errs.push('같은 칸에 딸기 두 개: ' + where());
    for (const [c, r] of cells) if (solidAt(c, r)) errs.push('땅 속 딸기: ' + c + ',' + r);
    seen.add(where());
    press('KeyR'); tick(1);
  }
  log('R 20번 눌렀을 때 서로 다른 딸기 배치 수: ' + seen.size);
  snap('13_reset_again');
}
