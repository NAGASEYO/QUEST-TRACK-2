// 연습 게임(practice) 확인 순서
// 게임 화면을 1/60초씩 직접 흘려 보내면서 키를 누르고, 장면마다 사진(snap)이나 상태(log)를 남긴다.
// 쓸 수 있는 것: down(키), up(키), press(키), tick(프레임 수), snap(이름), log(이름)
// 게임 안의 player, berries, score, won, TILE 같은 값도 그대로 쓸 수 있다.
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

  // 딸기마다 그 줄로 순간이동해서 다 먹기 → 이긴 화면
  for (const b of berries) {
    player.x = b.x; player.y = b.y + TILE - player.h; player.vy = 0;
    tick(1); log('berry ' + b.x + ',' + b.y);
  }
  snap('11_win');

  press('KeyR'); tick(30); snap('12_reset');
}
