"""Capture realistic HTML mockups at App Store sizes via headless Chrome/Edge."""
from __future__ import annotations

import subprocess
import tempfile
import time
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
HTML = (ROOT / "mockups.html").read_text(encoding="utf-8")
SRC = Path(r"C:\Users\hungd\.cursor\projects\c-Users-hungd-Projects-lyveeInvest\assets")

SCREENS = [
    "01-search",
    "02-chart",
    "03-scores",
    "04-verdict",
    "05-portfolio",
]

IPHONE = (1206, 2622)
IPAD = (2064, 2752)

CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
]


def find_browser() -> Path:
    for path in CHROME_CANDIDATES:
        if path.exists():
            return path
    raise SystemExit("Chrome or Edge not found")


def extract_screen(screen_id: str) -> str:
    marker = f'id="{screen_id}"'
    start = HTML.find(marker)
    if start < 0:
        raise SystemExit(f"missing {screen_id}")
    # back up to <section
    start = HTML.rfind("<section", 0, start)
    end = HTML.find("</section>", start)
    section = HTML[start : end + len("</section>")]
    # keep head styles + fonts
    head_end = HTML.find("</head>")
    head = HTML[: head_end + len("</head>")]
    return (
        f"{head}\n<body style=\"margin:0;background:#050B14\">"
        f"{section.replace('margin: 0 auto 40px;', 'margin:0;')}"
        f"</body></html>"
    )


def capture(browser: Path, html_path: Path, out_png: Path, size: tuple[int, int]) -> None:
    w, h = size
    cmd = [
        str(browser),
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        f"--window-size={w},{h}",
        f"--screenshot={out_png}",
        f"file:///{html_path.as_posix()}",
    ]
    subprocess.run(cmd, check=True, capture_output=True)
    # Give filesystem a beat on Windows
    for _ in range(20):
        if out_png.exists() and out_png.stat().st_size > 1000:
            break
        time.sleep(0.1)


def fit_cover(im: Image.Image, tw: int, th: int) -> Image.Image:
    im = im.convert("RGB")
    scale = max(tw / im.width, th / im.height)
    nw, nh = int(im.width * scale + 0.5), int(im.height * scale + 0.5)
    im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    left = max(0, (nw - tw) // 2)
    top = max(0, (nh - th) // 2)
    return im.crop((left, top, left + tw, top + th))


def main() -> None:
    browser = find_browser()
    print("browser", browser)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for screen in SCREENS:
            html_file = tmp_path / f"{screen}.html"
            html_file.write_text(extract_screen(screen), encoding="utf-8")
            raw = tmp_path / f"{screen}-raw.png"
            capture(browser, html_file, raw, IPHONE)
            im = Image.open(raw)
            phone = fit_cover(im, *IPHONE)
            tablet = fit_cover(im, *IPAD)
            phone_path = ROOT / f"{screen}.png"
            tablet_path = ROOT / f"tablet-{screen}.png"
            phone.save(phone_path, "PNG", optimize=True)
            tablet.save(tablet_path, "PNG", optimize=True)
            print("wrote", phone_path.name, phone.size, tablet_path.name, tablet.size)


if __name__ == "__main__":
    main()
