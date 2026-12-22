"""Reads the red "25% OFF" or "$20 OFF" badge on coupon pictures.

Usage: python3 src/read-badges.py <folder of pictures> <output.json>
Writes {"<deal id>": "25%" | "$20" | null}. null means the badge was missing
or not read with certainty. Needs Pillow and Tesseract.
"""
import io
import json
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageOps

SIZE = (305, 420)


def is_red(pixel):
    r, g, b = pixel
    return r > 150 and g < 110 and b < 110


def badges(image):
    """Boxes of solid red areas the size of a badge."""
    width, height = image.size
    pixels = image.load()
    # The top and bottom strips hold the store's own red banner.
    todo = {(x, y) for y in range(36, height - 40) for x in range(width) if is_red(pixels[x, y])}
    found = []
    while todo:
        stack = [todo.pop()]
        area = []
        while stack:
            x, y = stack.pop()
            area.append((x, y))
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    near = (x + dx, y + dy)
                    if near in todo:
                        todo.remove(near)
                        stack.append(near)
        xs = [x for x, _ in area]
        ys = [y for _, y in area]
        left, top, right, bottom = min(xs), min(ys), max(xs) + 1, max(ys) + 1
        w, h = right - left, bottom - top
        if 38 <= w <= 80 and 32 <= h <= 65 and len(area) > w * h / 2:
            found.append((left, top, right, bottom))
    return found


def ocr(image):
    data = io.BytesIO()
    ImageOps.expand(image, 30, 255).save(data, "PNG")
    done = subprocess.run(
        ["tesseract", "-", "-", "--psm", "6", "-c", "tessedit_char_whitelist=0123456789%OFSAVE$"],
        input=data.getvalue(), capture_output=True, check=True)
    text = "".join(done.stdout.decode().split())
    percent = re.search(r"(?<!\d)([1-9]\d?)%OFF", text)
    dollars = re.search(r"\$([1-9]\d{0,3})OFF", text)
    if bool(percent) == bool(dollars):
        return None
    return f"{percent[1]}%" if percent else f"${dollars[1]}"


def read(path):
    image = Image.open(path).convert("RGB")
    if image.size != SIZE:
        image = image.resize(SIZE, Image.LANCZOS)
    boxes = badges(image)
    if len(boxes) != 1:
        return None
    left, top, right, bottom = boxes[0]
    # White letters on red: the green channel, inverted, gives dark on light.
    badge = ImageOps.invert(image.split()[1].crop((left + 2, top + 2, right - 2, bottom - 2)))
    answers = {ocr(badge.resize((badge.width * n, badge.height * n), Image.LANCZOS)) for n in (5, 8)}
    return answers.pop() if len(answers) == 1 else None


def main(folder, output):
    result = {}
    for path in sorted(Path(folder).glob("*.png")):
        try:
            result[path.stem] = read(path)
        except OSError as error:
            print(f"{path.stem}: {error}")
            result[path.stem] = None
    Path(output).write_text(json.dumps(result))


if __name__ == "__main__":
    main(*sys.argv[1:])
