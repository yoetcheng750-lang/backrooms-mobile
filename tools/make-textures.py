#!/usr/bin/env python3
"""生成 PBR 贴图（albedo + normal），纯 Pillow 实现，不依赖 numpy。

- 墙纸 / 地毯：albedo 2048 JPEG + normal 1024 PNG
- 天花板：albedo 1024 JPEG + normal 512 PNG
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/textures"
OUT.mkdir(parents=True, exist_ok=True)


def fbm(size: int, octaves: int = 5) -> Image.Image:
    """多尺度噪声叠加，模拟分形细节。"""
    acc = Image.new("L", (size, size), 0)
    amp = 1.0
    for i in range(octaves):
        s = max(2, size >> (octaves - i))
        noise = Image.effect_noise((s, s), 100).resize((size, size), Image.BICUBIC)
        scaled = noise.point(lambda v, a=amp: int(v * a))
        acc = ImageChops.add(acc, scaled)
        amp *= 0.62
    return acc


def to_normal(height: Image.Image, strength: int = 6) -> Image.Image:
    """高度图 → 法线贴图（Sobel 卷积，offset 128）"""
    kx = (3, 3), [-1, 0, 1, -2, 0, 2, -1, 0, 1]
    ky = (3, 3), [-1, -2, -1, 0, 0, 0, 1, 2, 1]
    dx = height.filter(ImageFilter.Kernel(kx[0], kx[1], scale=strength, offset=128))
    dy = height.filter(ImageFilter.Kernel(ky[0], ky[1], scale=strength, offset=128))
    nz = Image.new("L", height.size, 255)
    return Image.merge("RGB", (dx, dy, nz))


def save(img: Image.Image, name: str, quality: int = 86) -> None:
    path = OUT / name
    if name.endswith(".jpg"):
        img.convert("RGB").save(path, quality=quality, optimize=True, progressive=True)
    else:
        img.save(path, optimize=True)
    print(f"  {name:26s} {path.stat().st_size/1024/1024:6.2f} MB  {img.size[0]}x{img.size[1]}")


def wallpaper(size: int = 2048) -> None:
    print("墙纸")
    detail = fbm(size, 6)
    broad = fbm(size // 4, 3).resize((size, size), Image.BICUBIC)
    height = Image.blend(detail, broad, 0.35)

    # 竖向条纹
    stripes = Image.new("L", (size, size))
    px = stripes.load()
    for x in range(size):
        v = 200 if (x // 6) % 2 == 0 else 160
        for y in range(0, size, 1):
            px[x, y] = v
    height = Image.blend(height, stripes, 0.18)

    base = Image.new("RGB", (size, size), (206, 186, 112))
    shaded = ImageChops.multiply(base, Image.merge("RGB", (height, height, height)))
    shaded = Image.blend(shaded, base, 0.25)

    # 泛黄污渍
    stains = fbm(size // 8, 3).resize((size, size), Image.BICUBIC).point(lambda v: 255 if v > 150 else 40)
    dirt = Image.new("RGB", (size, size), (110, 88, 40))
    albedo = Image.composite(dirt, shaded, stains.point(lambda v: v // 3))
    albedo = albedo.filter(ImageFilter.GaussianBlur(1.2))

    save(albedo, "wall-albedo.jpg")
    save(to_normal(height, 7).resize((1024, 1024), Image.LANCZOS), "wall-normal.png")


def carpet(size: int = 2048) -> None:
    print("地毯")
    fibers = fbm(size, 7)
    coarse = fbm(size // 2, 3).resize((size, size), Image.BICUBIC)
    height = Image.blend(fibers, coarse, 0.4)

    base = Image.new("RGB", (size, size), (140, 120, 70))
    albedo = ImageChops.multiply(base, Image.merge("RGB", (height, height, height)))
    albedo = Image.blend(albedo, base, 0.2)

    damp = fbm(size // 16, 2).resize((size, size), Image.BICUBIC)
    dark = Image.new("RGB", (size, size), (60, 52, 26))
    albedo = Image.composite(dark, albedo, damp.point(lambda v: 160 if v > 170 else 0))
    albedo = albedo.filter(ImageFilter.GaussianBlur(1.6))

    save(albedo, "carpet-albedo.jpg")
    save(to_normal(height, 9).resize((1024, 1024), Image.LANCZOS), "carpet-normal.png")


def ceiling(size: int = 1024) -> None:
    print("天花板")
    height = fbm(size, 5)

    base = Image.new("RGB", (size, size), (180, 170, 138))
    albedo = ImageChops.multiply(base, Image.merge("RGB", (height, height, height)))
    albedo = Image.blend(albedo, base, 0.35)

    # 吸音板接缝
    step = size // 4
    px = albedo.load()
    for i in range(0, size, step):
        for k in range(3):
            for x in range(size):
                px[x, min(size - 1, i + k)] = (58, 54, 40)
                px[min(size - 1, i + k), x] = (58, 54, 40)

    save(albedo, "ceiling-albedo.jpg")
    save(to_normal(height, 4).resize((512, 512), Image.LANCZOS), "ceiling-normal.png")


def main() -> None:
    wallpaper()
    carpet()
    ceiling()
    total = sum(p.stat().st_size for p in OUT.iterdir()) / 1024 / 1024
    print(f"\n贴图总计 {total:.2f} MB")


if __name__ == "__main__":
    main()
