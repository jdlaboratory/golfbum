"""골프공 파비콘을 만든다.

  favicon.svg            브라우저 탭 아이콘 (벡터)
  favicon-32.png         SVG 파비콘을 못 쓰는 브라우저용
  apple-touch-icon.png   홈 화면에 추가 아이콘 (180px)

사용법:  python tools/make_favicon.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
GREEN, BALL, DIMPLE, SHADE = "#1d4b35", "#ffffff", "#c9d1cb", "#143525"

# 64x64 좌표계. 공은 (32, 31) 반지름 21, 딤플은 벌집 모양으로 배치
CX, CY, R = 32, 31, 21
dimples = [
    (CX + dx + (4 if row % 2 else 0), CY + dy)
    for row, dy in enumerate(range(-14, 15, 7))
    for dx in range(-20, 21, 8)
]
dimples = [(x, y) for x, y in dimples if (x - CX) ** 2 + (y - CY) ** 2 <= 16.5 ** 2]

svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    f'<rect width="64" height="64" rx="14" fill="{GREEN}"/>',
    f'<ellipse cx="{CX}" cy="55" rx="15" ry="3.5" fill="{SHADE}"/>',
    f'<circle cx="{CX}" cy="{CY}" r="{R}" fill="{BALL}"/>',
    f'<g fill="{DIMPLE}">' + "".join(f'<circle cx="{x}" cy="{y}" r="2.1"/>' for x, y in dimples) + "</g>",
    "</svg>",
]
(ROOT / "favicon.svg").write_text("\n".join(svg) + "\n", encoding="utf-8")


def png(size, name, rounded):
    k = size * 4 / 64  # 4배로 그린 뒤 줄여서 가장자리를 매끄럽게
    big = Image.new("RGBA", (size * 4, size * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    box = [0, 0, size * 4 - 1, size * 4 - 1]
    # iOS는 모서리를 직접 깎으므로 apple-touch-icon은 꽉 찬 사각형으로 둔다
    d.rounded_rectangle(box, radius=14 * k, fill=GREEN) if rounded else d.rectangle(box, fill=GREEN)
    d.ellipse([(CX - 15) * k, 51.5 * k, (CX + 15) * k, 58.5 * k], fill=SHADE)
    d.ellipse([(CX - R) * k, (CY - R) * k, (CX + R) * k, (CY + R) * k], fill=BALL)
    for x, y in dimples:
        d.ellipse([(x - 2.1) * k, (y - 2.1) * k, (x + 2.1) * k, (y + 2.1) * k], fill=DIMPLE)
    big.resize((size, size), Image.LANCZOS).save(ROOT / name)


png(32, "favicon-32.png", rounded=True)
png(180, "apple-touch-icon.png", rounded=False)
print("favicon.svg, favicon-32.png, apple-touch-icon.png")
