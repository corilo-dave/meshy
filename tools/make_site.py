"""Makes the page on the web, in dist/site: python -m tools.make_site

For somebody who has neither Meshy nor a radio. The words are in site/index.html, and those that
Help also says are compared with it by a test. The drawings, the film and the slideshows are
Meshy's own, so there is no second copy of them. It works in any folder of a web address.
"""

import re
import shutil
from pathlib import Path

from tools.help_pictures import HONEY, SAGE, STATIC, cut

ROOT = Path(__file__).parent.parent
SITE = ROOT / "site"
OUT = ROOT / "dist" / "site"
SHOWS = ("story", "slides", "meshy")
# Only on this page, where Meshy itself cannot draw them
PICTURES = (
    ("circle", "story", "slide-got", "533 78 1700 956", HONEY),
    ("bulletins", "meshy", "slide-bulletins", "128 330 1010 570", SAGE),
    ("practise", "meshy", "slide-practise", "800 330 1120 630", SAGE),
)


def moved(text: str) -> str:
    """Addresses that begin at the folder of the page, because the site is in a folder itself."""
    text = re.sub(r'"/static/', '"static/', text)
    for show in SHOWS:
        text = text.replace(f'"/{show}"', f'"{show}.html"')
    return text.replace('href="/"', 'href="index.html"')


def main() -> None:
    shutil.rmtree(OUT, ignore_errors=True)
    (OUT / "pictures").mkdir(parents=True)
    (OUT / "static" / "vendor").mkdir(parents=True)
    page = moved((SITE / "index.html").read_text("utf-8")).replace(" data-help", "")
    (OUT / "index.html").write_text(page, "utf-8", newline="\n")
    (OUT / "site.css").write_text(moved((SITE / "site.css").read_text("utf-8")), "utf-8")
    for name in ("site.js", "share.png"):
        shutil.copy(SITE / name, OUT)
    for show in SHOWS:
        text = moved((STATIC / f"{show}.html").read_text("utf-8"))
        text = text.replace("<html ", '<html data-site="yes" ', 1)
        (OUT / f"{show}.html").write_text(text, "utf-8", newline="\n")
    styles = (STATIC / "slides.css").read_text("utf-8").replace('"/static/', '"')
    (OUT / "static" / "slides.css").write_text(styles, "utf-8", newline="\n")
    for name in ("slides.js", "icon.png", "icon-round.png", "story.mp4"):
        shutil.copy(STATIC / name, OUT / "static")
    for file in STATIC.glob("help-*.svg"):
        shutil.copy(file, OUT / "static")
    for name in ("gabarito.ttf", "gabarito-license.txt"):
        shutil.copy(STATIC / "vendor" / name, OUT / "static" / "vendor")
    for name, *where in PICTURES:
        (OUT / "pictures" / f"{name}.svg").write_text(cut(*where), "utf-8", newline="\n")
    print(OUT)


if __name__ == "__main__":
    main()
