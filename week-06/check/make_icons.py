"""앱 아이콘 만들기 (파이썬 기본 기능만 사용, 설치할 것 없음)

쓰는 법 (week-06 폴더에서):  python check/make_icons.py
결과: week-06/icons/ 에 PNG 4장
  icon-192.png, icon-512.png     둥근 모서리 (일반 아이콘)
  icon-maskable-512.png          꽉 찬 사각형 (폰이 자기 모양으로 오려 내는 아이콘)
  apple-touch-icon.png (180)     아이폰 홈 화면용
그림: 파란 하늘에 해와 구름.
"""
import math
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'icons')


def clamp01(x):
    return 0.0 if x < 0 else 1.0 if x > 1 else x


def mix(c1, c2, t):
    return tuple(c1[i] + (c2[i] - c1[i]) * t for i in range(3))


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def round_rect_dist(px, py, x0, y0, x1, y1, r):
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    hx, hy = (x1 - x0) / 2 - r, (y1 - y0) / 2 - r
    qx, qy = abs(px - cx) - hx, abs(py - cy) - hy
    return math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - r


SUN = (0.40, 0.38)
CLOUD = [(0.46, 0.68, 0.12), (0.61, 0.64, 0.155), (0.75, 0.70, 0.10)]


def art(u, v, aa, scale):
    """그림 한 점의 (r, g, b, 덮는 정도). 좌표는 0~1, aa 는 한 픽셀의 크기."""
    u = (u - 0.5) / scale + 0.5
    v = (v - 0.5) / scale + 0.5
    aa = aa / scale
    layers = []
    # 해: 햇살 6개 + 동그란 해
    d_rays = 9.0
    for k in (0, 3, 4, 5, 6, 7):  # 구름에 가려지는 아래쪽 햇살(1, 2번)은 뺀다
        a = math.pi / 4 * k
        d = seg_dist(u, v, SUN[0] + 0.215 * math.cos(a), SUN[1] + 0.215 * math.sin(a),
                     SUN[0] + 0.285 * math.cos(a), SUN[1] + 0.285 * math.sin(a)) - 0.025
        d_rays = min(d_rays, d)
    layers.append(((255, 214, 64), clamp01(0.5 - d_rays / aa)))
    d_sun = math.hypot(u - SUN[0], v - SUN[1]) - 0.165
    layers.append(((255, 200, 40), clamp01(0.5 - d_sun / aa)))
    # 구름 (아래쪽에 옅은 그림자를 깔아서 해와 구분한다)
    d_cloud = round_rect_dist(u, v, 0.46, 0.68, 0.75, 0.80, 0.06)
    for cx, cy, r in CLOUD:
        d_cloud = min(d_cloud, math.hypot(u - cx, v - cy) - r)
    shadow = min(d_cloud, 9.0)
    layers.append(((70, 120, 175), clamp01(0.5 - (shadow - 0.0) / aa) * 0.0))
    layers.append(((255, 255, 255), clamp01(0.5 - d_cloud / aa)))
    r = g = b = 0.0
    cov = 0.0
    for color, a in layers:
        if a <= 0:
            continue
        r = r * (1 - a) + color[0] * a
        g = g * (1 - a) + color[1] * a
        b = b * (1 - a) + color[2] * a
        cov = cov + a * (1 - cov)
    return r, g, b, cov


def render(size, rounded, scale):
    top, bottom = (74, 155, 224), (191, 227, 251)
    aa = 1.0 / size
    rows = []
    for y in range(size):
        v = (y + 0.5) / size
        base = mix(top, bottom, v)
        row = bytearray([0])
        for x in range(size):
            u = (x + 0.5) / size
            # 바탕: 둥근 모서리면 모서리 밖은 투명
            alpha = 1.0
            if rounded:
                alpha = clamp01(0.5 - round_rect_dist(u, v, 0, 0, 1, 1, 0.22) / aa)
            r, g, b, cov = art(u, v, aa, scale)
            # 그림 위에 바탕을 섞는다 (art 의 색은 덮은 부분만큼만 쓴다)
            if cov > 0:
                # r,g,b 는 이미 cov 로 가중된 값이므로 cov 로 나눠 색을 되돌린다
                r, g, b = r / cov, g / cov, b / cov
                fr = base[0] * (1 - cov) + r * cov
                fg = base[1] * (1 - cov) + g * cov
                fb = base[2] * (1 - cov) + b * cov
            else:
                fr, fg, fb = base
            row += bytes((int(fr + 0.5), int(fg + 0.5), int(fb + 0.5), int(alpha * 255 + 0.5)))
        rows.append(bytes(row))
    return b''.join(rows)


def write_png(path, size, raw):
    def chunk(kind, data):
        c = struct.pack('>I', len(data)) + kind + data
        return c + struct.pack('>I', zlib.crc32(kind + data) & 0xFFFFFFFF)
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')
    open(path, 'wb').write(png)


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = [
        ('icon-192.png', 192, True, 0.95),
        ('icon-512.png', 512, True, 0.95),
        # 폰이 가장자리를 오려 내도 그림이 안 잘리도록 그림을 안쪽으로 줄인다 (안전 영역 가운데 80%)
        ('icon-maskable-512.png', 512, False, 0.72),
        ('apple-touch-icon.png', 180, False, 0.9),
    ]
    for name, size, rounded, scale in jobs:
        write_png(os.path.join(OUT, name), size, render(size, rounded, scale))
        print('만듦:', os.path.join(OUT, name))


if __name__ == '__main__':
    main()
