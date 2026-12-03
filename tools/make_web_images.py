"""games/<날짜>/ 안의 원본 사진으로 웹용 이미지를 만든다.

  games/<날짜>/web/<원본이름>.jpg   긴 변 2000px 로 줄인 사진 (라이트박스용)
  games/<날짜>/web/thumb.jpg        단체사진 정사각 썸네일 (600px)

사용법:  python tools/make_web_images.py
이미 만들어진 파일은 건너뛴다. 다시 만들려면 web 폴더를 지우고 실행.
"""
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent / "games"
GROUP_PHOTO = "단체사진"
LONG_EDGE = 2000
THUMB = 600

for game in sorted(p for p in ROOT.iterdir() if p.is_dir()):
    out = game / "web"
    out.mkdir(exist_ok=True)
    for src in sorted(game.glob("*.jpg")) + sorted(game.glob("*.jpeg")) + sorted(game.glob("*.png")):
        dst = out / (src.stem + ".jpg")
        thumb = out / "thumb.jpg"
        is_group = src.stem == GROUP_PHOTO
        if dst.exists() and (not is_group or thumb.exists()):
            continue
        img = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
        web = img.copy()
        web.thumbnail((LONG_EDGE, LONG_EDGE), Image.LANCZOS)
        web.save(dst, "JPEG", quality=82, optimize=True, progressive=True)
        print("web  ", dst.relative_to(ROOT.parent))
        if is_group:
            ImageOps.fit(img, (THUMB, THUMB), Image.LANCZOS, centering=(0.5, 0.55)).save(
                thumb, "JPEG", quality=82, optimize=True
            )
            print("thumb", thumb.relative_to(ROOT.parent))
