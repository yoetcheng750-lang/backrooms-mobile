#!/usr/bin/env python3
"""生成《后室》的图标：黑底 + 一张发光笑脸（Smiler）。

产出：
  android/app/src/main/res/mipmap-*/ic_launcher.png（各尺寸，带背景）
  android/app/src/main/res/mipmap-*/ic_launcher_round.png（圆形）
  android/app/src/main/res/mipmap-*/ic_launcher_foreground.png（自适应图标前景，透明）
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android/app/src/main/res"

BG = (9, 8, 5, 255)
GLOW = (255, 240, 190)

DENSITIES = {
    "mdpi": 1.0,
    "hdpi": 1.5,
    "xhdpi": 2.0,
    "xxhdpi": 3.0,
    "xxxhdpi": 4.0,
}


def draw_face(size: int, scale: float = 1.0) -> Image.Image:
    """透明画布上画一张笑脸，scale 控制脸占画布的比例。"""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    drawer = ImageDraw.Draw(layer)

    cx = size / 2
    cy = size / 2
    s = size * scale

    # 两只眼睛：向下弯的月牙
    eye_w = s * 0.16
    eye_h = s * 0.10
    for sign in (-1, 1):
        ex = cx + sign * s * 0.175
        ey = cy - s * 0.11
        drawer.ellipse(
            [ex - eye_w / 2, ey - eye_h / 2, ex + eye_w / 2, ey + eye_h / 2],
            fill=(*GLOW, 255),
        )
        # 上眼睑切掉一点，形成弯月
        drawer.ellipse(
            [ex - eye_w / 2, ey - eye_h * 1.35, ex + eye_w / 2, ey + eye_h * 0.1],
            fill=(0, 0, 0, 0),
        )

    # 咧嘴
    mouth_w = s * 0.42
    mouth_top = cy + s * 0.02
    mouth_bottom = cy + s * 0.30
    drawer.arc(
        [cx - mouth_w / 2, mouth_top, cx + mouth_w / 2, mouth_bottom],
        start=15,
        end=165,
        fill=(*GLOW, 255),
        width=max(3, int(s * 0.045)),
    )

    # 牙缝
    for i in range(1, 7):
        t = 15 + (150 * i) / 7
        from math import cos, radians, sin

        r_out = mouth_w / 2
        r_in = r_out * 0.86
        mx = cx
        my = (mouth_top + mouth_bottom) / 2
        x0 = mx + cos(radians(t)) * r_in * 1.02
        y0 = my + sin(radians(t)) * (mouth_bottom - mouth_top) / 2 * 0.98
        x1 = mx + cos(radians(t)) * r_out * 1.03
        y1 = my + sin(radians(t)) * (mouth_bottom - mouth_top) / 2 * 1.04
        drawer.line([x0, y0, x1, y1], fill=(0, 0, 0, 160), width=max(2, int(s * 0.012)))

    return layer


def compose(size: int, rounded: bool, with_bg: bool, face_scale: float) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    if with_bg:
        bg = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        bg_draw = ImageDraw.Draw(bg)
        if rounded:
            bg_draw.ellipse([0, 0, size - 1, size - 1], fill=BG)
        else:
            radius = int(size * 0.19)
            bg_draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=BG)
        canvas = Image.alpha_composite(canvas, bg)

    face = draw_face(size, face_scale)
    glow = face.filter(ImageFilter.GaussianBlur(size * 0.035))
    canvas = Image.alpha_composite(canvas, glow)
    canvas = Image.alpha_composite(canvas, face)
    return canvas


def main() -> None:
    for name, factor in DENSITIES.items():
        folder = RES / f"mipmap-{name}"
        folder.mkdir(parents=True, exist_ok=True)

        legacy = int(48 * factor)
        compose(legacy, rounded=False, with_bg=True, face_scale=0.62).save(folder / "ic_launcher.png")
        compose(legacy, rounded=True, with_bg=True, face_scale=0.62).save(folder / "ic_launcher_round.png")

        # 自适应图标前景：432dp 基准，脸只占中间 60%，留出安全区
        foreground = int(108 * factor)
        compose(foreground, rounded=False, with_bg=False, face_scale=0.46).save(
            folder / "ic_launcher_foreground.png"
        )
        print(f"mipmap-{name}: {legacy}px / 前景 {foreground}px")

    # 背景色改成深黑，避免自适应图标露白底
    (RES / "values/ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<resources>\n"
        '    <color name="ic_launcher_background">#090805</color>\n'
        "</resources>\n",
        encoding="utf-8",
    )
    print("背景色改为 #090805")


if __name__ == "__main__":
    main()
