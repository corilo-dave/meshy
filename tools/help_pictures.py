"""Cuts the pictures of the Help page out of the slideshows: python -m tools.help_pictures

So both have the same drawings. Run it again after changing a drawing in slides.html or meshy.html.
"""

import re
from pathlib import Path

STATIC = Path(__file__).parent.parent / "meshy" / "static"
SAGE, HONEY, NIGHT = "#e6efe3", "#fdf1d6", "#17211c"
# Its name, the slideshow, the slide, the part of it (x y width height), and the colour behind
PICTURES = (
    ("cover-story", "story", "slide-cover", "0 0 1920 1080", NIGHT),
    ("cover-pigeons", "slides", "slide-cover", "0 0 1920 1080", HONEY),
    ("cover-circle", "meshy", "slide-cover", "0 0 1920 1080", HONEY),
    ("radio", "slides", "slide-pigeon", "920 300 1000 625", HONEY),
    ("screens", "slides", "slide-phones", "128 336 782 600", SAGE),
    ("way", "slides", "slide-stops", "60 300 1800 700", HONEY),
    ("alarm", "meshy", "slide-alarm", "920 340 1000 620", NIGHT),
    ("street", "meshy", "slide-have", "60 560 1800 470", HONEY),
)


def cut(show: str, slide: str, part: str, colour: str) -> str:
    """The drawings of a part of one slide, without its words."""
    page = (STATIC / f"{show}.html").read_text("utf-8")
    section = re.search(rf'<section id="{slide}".*?</section>', page, re.S).group(0)
    scenes = re.findall(r'<svg[^>]*class="scene"[^>]*>(.*?)</svg>', section, re.S)
    drawn = re.sub(r' class="[^"]*"', "", "".join(scenes))
    symbols = dict(re.findall(r'(<symbol id="[\w-]+")(.*?</symbol>)', page, re.S))
    needed, looked = [], set()
    waiting = re.findall(r'href="#([\w-]+)"', drawn)
    while waiting:
        one = waiting.pop()
        if one in looked:
            continue
        looked.add(one)
        whole = f'<symbol id="{one}"' + symbols[f'<symbol id="{one}"']
        needed.append(whole)
        waiting += re.findall(r'href="#([\w-]+)"', whole)
    x, y, width, height = part.split()
    back = f'<rect x="{x}" y="{y}" width="{width}" height="{height}" fill="{colour}"/>'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{part}">{"".join(sorted(needed))}'
        f"{back}{drawn}</svg>\n"
    )


def main() -> None:
    for name, *where in PICTURES:
        made = cut(*where)
        file = STATIC / f"help-{name}.svg"
        file.write_text(made, "utf-8", newline="\n")
        print(file.name, len(made))


if __name__ == "__main__":
    main()
