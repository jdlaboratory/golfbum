"""소셜미디어 공유용 메타 이미지(og.jpg, 1200x630)를 만든다.

사용법:  python tools/make_og_image.py [게임폴더]
게임폴더를 생략하면 가장 최근 게임의 단체사진을 쓴다.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
W, H, PANEL = 1200, 630, 470
GREEN, CREAM = (29, 75, 53), (244, 241, 228)
FONT = "C:/Windows/Fonts/malgunbd.ttf"

games = sorted(p for p in (ROOT / "games").iterdir() if p.is_dir())
game = ROOT / "games" / sys.argv[1] if len(sys.argv) > 1 else games[-1]
photo = next((p for p in (game / "단체사진.jpg", game / "web" / "단체사진.jpg") if p.exists()), None)
if photo is None:
    sys.exit(f"단체사진을 찾지 못했습니다: {game}")

canvas = Image.new("RGB", (W, H), GREEN)
img = ImageOps.exif_transpose(Image.open(photo)).convert("RGB")
# 세로 사진에서 사람들이 있는 가운데 아래쪽을 잘라 오른쪽에 채운다
canvas.paste(ImageOps.fit(img, (W - PANEL, H), Image.LANCZOS, centering=(0.5, 0.62)), (PANEL, 0))

d = ImageDraw.Draw(canvas)
font = lambda size: ImageFont.truetype(FONT, size)
x = 64
d.rectangle([x, 150, x + 6, 400], fill=CREAM)
d.text((x + 30, 150), "G O L F B U M", font=font(26), fill=(178, 199, 185))
d.text((x + 30, 205), "정기 게임", font=font(78), fill=CREAM)
d.text((x + 30, 305), "기록", font=font(78), fill=CREAM)
d.text((x + 30, 500), "날짜별 스코어 · 핸디 적용 순위", font=font(24), fill=(178, 199, 185))

canvas.save(ROOT / "og.jpg", "JPEG", quality=88, optimize=True)
print("og.jpg", canvas.size, "←", photo.relative_to(ROOT))
