"""Link previews: what a shared Gridcast link shows in Instagram, iMessage, WhatsApp, Discord, X and the rest.

Those apps don't run the site's JavaScript. They read <meta> tags from the page's HTML and fetch the
image the tags point at. So when one of their link-preview fetchers asks for a page, Vercel sends the
request here instead of to the site (see vercel.json), and the reply is a small HTML page carrying that
page's title, description and an image drawn for it: the page's own headline over its circuit at
night, in the site's type and colours. Everyone else gets the site itself. The site's own index.html
carries a default card too, for any fetcher this doesn't recognise.

Images: GET /api/og/<page>.png (e.g. /api/og/race/2026/23.png, /api/og/index.png for the homepage).
"""

from __future__ import annotations

import html
import io
import json
import logging
import math
import os
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException, Request
from fastapi.responses import HTMLResponse, Response
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

log = logging.getLogger(__name__)

ASSETS = Path(__file__).parent / "assets"
W, H = 1200, 630

NIGHT = (5, 6, 8)
PAINT = (241, 240, 234)
SOFT = (184, 188, 196)
GREY = (138, 144, 153)
PURPLE = (179, 107, 255)

# The link-preview fetchers of the apps people share links in. Kept in step with the rewrite in
# vercel.json, which is what actually sends them here. (Not search engines: they run the site's
# JavaScript and should see the same page as everyone else.)
PREVIEW_BOTS = re.compile(
    r"facebookexternalhit|Facebot|Twitterbot|Slackbot|Discordbot|WhatsApp|TelegramBot|LinkedInBot|Pinterest"
    r"|redditbot|SkypeUriPreview|Embedly|Iframely|Mastodon|Bluesky|vkShare|Snapchat"
)


@dataclass
class Card:
    """One page, told for a link preview: the words around the link, and what the image says."""

    title: str  # the link's title
    description: str  # the line under it
    kicker: str = ""  # small line above the headline in the image
    headline: str = ""  # the big words in the image
    sub: str = ""  # the line under the headline in the image
    circuit: str | None = None  # drawn at night behind the words
    colours: list[str] = field(default_factory=list)  # team colours for the light trails, most likely first
    accent: str | None = None  # a champion's team colour: the headline glows in it


DEFAULT = Card(
    title="Gridcast: F1 race predictions",
    description="Every Formula 1 race and qualifying session, predicted by a neural network that runs each one 20,000 times.",
    kicker="Formula 1, predicted",
    headline="Every race, 20,000 times",
    sub="Race and qualifying odds from a neural network trained on every Formula 1 weekend since 2010.",
)


# ----------------------------------------------------------------- words

def in_hundred(ps: list[float]) -> list[int]:
    """Split 100 between drivers by chance, the same way the site does (lib/story.ts)."""
    total = sum(ps) or 1.0
    raw = [p / total * 100 for p in ps]
    out = [round(v) for v in raw]
    top = {i for _, i in sorted(((v, i) for i, v in enumerate(raw)), reverse=True)[:3]}
    diff = 100 - sum(out)
    while diff:
        step = 1 if diff > 0 else -1
        pick, gap = -1, -math.inf
        for i, v in enumerate(raw):
            if step < 0 and out[i] == 0:
                continue
            g = (v - out[i] if step > 0 else out[i] - v) - (10 if i in top and len(raw) > 3 else 0)
            if g > gap:
                pick, gap = i, g
        if pick < 0:
            break
        out[pick] += step
        diff -= step
    return out


def ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def tell(drivers: list[dict], key: str, completed: bool, will: str, did: str, before: str, placed: str, none: str):
    """A race or a session in two sentences, as the site's headline tells it (lib/story.ts)."""
    if not drivers:
        return "", ""
    counts = dict(zip((d["driver_id"] for d in drivers), in_hundred([d[key] for d in drivers])))
    of = lambda d: f"{counts[d['driver_id']]} in 100" if counts.get(d["driver_id"]) else "less than 1 in 100"
    by = sorted(drivers, key=lambda d: -d[key])
    fav = by[0]
    if completed:
        first = next((d for d in drivers if d.get("actual_pos") == 1), None)
        if first:
            if first["driver_id"] == fav["driver_id"]:
                return f"{first['family_name']} {did}, as the favourite", f"{before} the model gave {first['name']} {of(first)}."
            fav_did = placed.format(ordinal(fav["actual_pos"])) if fav.get("actual_pos") else none
            return f"{first['family_name']} {did}, from {of(first)}", f"{fav['name']} was the favourite at {of(fav)} and {fav_did}."
    named = by[1:3]
    others = 100 - sum(counts[d["driver_id"]] for d in [fav, *named])
    parts = [f"{d['family_name']} {counts[d['driver_id']]}" for d in named]
    if others > 0:
        parts.append(f"everyone else {others}")
    return will.format(fav["family_name"], counts[fav["driver_id"]]), (", ".join(parts) + ".") if parts else ""


def _race_card(request: Request, season: int, rnd: int) -> Card:
    from . import api

    r = api.race_prediction(season, rnd, request, explain=False)
    head, sub = tell(r["drivers"], "p_win", r["mode"] == "completed", "{} wins {} in 100", "won", "Before the race",
                     "finished {}", "didn't finish")
    name = r.get("race_name") or "The race"
    return Card(
        title=f"{name}: {head}", description=sub or DEFAULT.description,
        kicker=f"{name}, {r.get('circuit_name') or ''}".rstrip(", "), headline=head, sub=sub,
        circuit=r.get("circuit_id"), colours=[d["team"]["colour"] for d in r["drivers"][:10]],
    )


def _quali_card(request: Request, season: int, rnd: int) -> Card:
    from . import api

    q = api.quali_prediction(season, rnd, request)
    head, sub = tell(q["drivers"], "p_pole", q["mode"] == "completed", "{} takes pole {} times in 100", "took pole",
                     "Before qualifying", "qualified {}", "didn't set a time")
    name = q.get("race_name") or "Qualifying"
    return Card(
        title=f"{name} qualifying: {head}", description=sub or DEFAULT.description,
        kicker=f"{name} qualifying", headline=head, sub=sub,
        circuit=q.get("circuit_id"), colours=[d["team"]["colour"] for d in q["drivers"][:10]],
    )


def _title_card(request: Request, season: int | None) -> Card:
    from . import api

    store = request.app.state.store
    season = season or store.current_season()
    c = api.championship(season, request)
    drivers, teams = c["standings"]["drivers"], c["standings"]["constructors"]
    left = (c.get("rounds_total") or 0) - (c.get("rounds_done") or 0)
    d, k = c["clinch"].get("drivers"), c["clinch"].get("constructors")
    who = None
    if d:
        who = next((x for x in drivers if x["driver_id"] == d["winner"]), None)
        head = f"{who['family_name'] if who else d.get('winner_name')} {'has won' if left > 0 else 'won'} the {season} title"
    elif c.get("live_odds") and c["live_odds"]["drivers"]:
        lead = c["live_odds"]["drivers"][0]
        who = next((x for x in drivers if x["driver_id"] == lead["driver_id"]), None)
        n = in_hundred([x["p_title"] for x in c["live_odds"]["drivers"]])[0]
        head = f"{lead.get('family_name') or (who or {}).get('family_name', '')} wins the {season} title {n} times in 100"
    else:
        head = f"The {season} championship"
    sub = ""
    if k:
        t = next((x for x in teams if x["id"] == k["winner"]), None)
        too = " too" if who and t and who["team"]["id"] == t["id"] else ""
        sub = f"{(t or {}).get('name', k.get('winner_name'))} took the constructors' title{too}."
    elif teams:
        sub = f"{teams[0]['name']} lead the constructors' standings."
    accent = who["team"]["colour"] if who else None
    return Card(
        title=f"The {season} Formula 1 championship: {head}", description=sub or DEFAULT.description,
        kicker=f"The {season} championship, after {c.get('rounds_done')} of {c.get('rounds_total')} rounds",
        headline=head, sub=sub, accent=accent, colours=[x["team"]["colour"] for x in drivers[:10]],
    )


def _drivers_card(request: Request, season: int | None) -> Card:
    from . import api

    season = season or request.app.state.store.current_season()
    rows = api.drivers(season, request)["drivers"]
    top = ", ".join(f"{r['family_name']} {round(r['points'])}" for r in rows[:3])
    return Card(
        title=f"The {season} Formula 1 drivers, in numbers",
        description=f"Every driver's {season} season: wins, podiums, poles, retirements and the model's pecking order.",
        kicker=f"The {season} drivers", headline=f"{season}, driver by driver", sub=f"Points: {top}." if top else "",
        colours=[r["team"]["colour"] for r in rows[:10]],
    )


def _driver_card(request: Request, driver_id: str, season: int | None) -> Card:
    from . import api

    season = season or request.app.state.store.current_season()
    rows = api.drivers(season, request)["drivers"]
    r = next((x for x in rows if x["driver_id"] == driver_id), None)
    if not r:
        raise HTTPException(404, "No such driver")
    wins = f"{r['wins']} {'win' if r['wins'] == 1 else 'wins'}"
    pods = f"{r['podiums']} {'podium' if r['podiums'] == 1 else 'podiums'}"
    pts = f"{round(r['points'])} points"
    line = f"{wins}, {pods} and {pts} in {season}, with {r['team']['name']}."
    return Card(
        title=f"{r['name']}: the {season} season", description=line,
        kicker=f"{r['team']['name']}{', car ' + str(r['number']) if r.get('number') else ''}",
        headline=r["name"], sub=line, accent=r["team"]["colour"], colours=[r["team"]["colour"]],
    )


def _home_card(request: Request) -> Card:
    from . import api

    o = api.overview(request)
    nxt, last, cl = o.get("next"), o.get("last"), o.get("clinch")
    if nxt:
        card = _race_card(request, nxt["season"], nxt["round"])
        card.kicker = f"Round {nxt['round']} of {nxt['n_rounds']}: the {nxt['race_name']}"
        card.title = f"Gridcast: {card.headline}"
        return card
    if cl:
        champ = cl["champion"]
        season = o["season"]
        colours = [champ["team"]["colour"]]
        if last:
            try:
                colours = [x["team"]["colour"] for x in api.race_prediction(last["season"], last["round"], request, explain=False)["drivers"][:10]]
            except Exception:
                pass
        return Card(
            title=f"Gridcast: {champ['name']}, {season} Formula 1 world champion",
            description=f"The {season} season is done: the race-by-race odds, the title fight and the whole season replayed.",
            kicker=f"All {last['n_rounds']} rounds of {season} are done" if last else f"The {season} season is done",
            headline=champ["name"], sub=f"{season} world champion with {champ['team']['name']}",
            circuit=last.get("circuit_id") if last else None, colours=colours, accent=champ["team"]["colour"],
        )
    if last:
        return _race_card(request, last["season"], last["round"])
    return DEFAULT


def _model_card(request: Request) -> Card:
    pred = request.app.state.predictor
    hit = (pred.metrics or {}).get("tasks", {}).get("race", {}).get("overall", {}).get("winner_hit")
    sub = f"Its favourite wins {round(hit * 100)} races in 100, across every race since 2014." if hit else DEFAULT.sub
    return Card(title="How Gridcast predicts Formula 1", description=sub, kicker="How it works",
                headline="A neural network that runs every race 20,000 times", sub=sub)


STATIC = {
    "grid-lab": Card(title="Grid Lab: line the cars up your way",
                     description="Put the field in any order on any circuit and the race model replays it 20,000 times.",
                     kicker="Grid Lab", headline="Line them up your way",
                     sub="Put the field in any order on any circuit and the race model replays it 20,000 times."),
    "simulator": Card(title="Season simulator: play out the rest of any season",
                      description="Pick a season and a round: everything before it really happened, and the model plays out the rest thousands of times.",
                      kicker="Season simulator", headline="Replay any season from any round",
                      sub="Everything before it really happened. The model plays out the rest thousands of times."),
}


def _backdrop(request: Request, card: Card) -> Card:
    """A page with no circuit of its own gets the latest race's, with that race's field in light."""
    if card.circuit or card.accent:
        return card
    try:
        from . import api

        store = request.app.state.store
        o = store.next_race() or store.latest_completed()
        r = api.race_prediction(int(o["season"]), int(o["round"]), request, explain=False)
        return Card(**{**card.__dict__, "circuit": r.get("circuit_id"), "colours": [d["team"]["colour"] for d in r["drivers"][:10]]})
    except Exception:
        return card


def describe(request: Request, path: str) -> Card:
    """The card for a page of the site, by its path. Anything unknown, or anything that fails, gets the default."""
    return _backdrop(request, _describe(request, path))


def _describe(request: Request, path: str) -> Card:
    parts = [p for p in path.strip("/").split("/") if p]
    num = lambda i: int(parts[i]) if len(parts) > i and parts[i].isdigit() else None
    try:
        if not parts or parts == ["index"]:
            return _home_card(request)
        page = parts[0]
        store = request.app.state.store
        if page in ("race", "qualifying"):
            s, r = num(1), num(2)
            if not (s and r):
                o = store.next_race() or store.latest_completed()
                s, r = int(o["season"]), int(o["round"])
            return _race_card(request, s, r) if page == "race" else _quali_card(request, s, r)
        if page == "championship":
            return _title_card(request, num(1))
        if page == "drivers":
            return _drivers_card(request, num(1))
        if page == "driver" and len(parts) > 1:
            return _driver_card(request, parts[1], num(2))
        if page == "how-it-works":
            return _model_card(request)
        if page == "season":
            from .story import season_card

            return season_card(request, num(1))
        if page in STATIC:
            return STATIC[page]
    except HTTPException:
        pass
    except Exception:
        log.exception("link preview for %s", path)
    return DEFAULT


# ----------------------------------------------------------------- image

@lru_cache(maxsize=None)
def _font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(ASSETS / "fonts" / name), size)


DISPLAY = "Archivo-ExpandedExtraBoldItalic.ttf"
REGULAR = "Archivo-Regular.ttf"
BOLD = "Archivo-SemiExpandedBold.ttf"


@lru_cache(maxsize=1)
def _tracks() -> dict:
    try:
        return json.loads((ASSETS / "tracks.json").read_text())
    except OSError:
        return {}


def _rgb(hex_colour: str | None, fallback=PURPLE) -> tuple[int, int, int]:
    h = (hex_colour or "").lstrip("#")
    if len(h) != 6:
        return fallback
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, width: int) -> list[str]:
    lines: list[str] = []
    line = ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=font) <= width or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def _fit(draw, text: str, name: str, width: int, sizes: tuple[int, ...], max_lines: int):
    """The biggest size the text fits at, in at most `max_lines` lines."""
    for size in sizes:
        f = _font(name, size)
        lines = _wrap(draw, text, f, width)
        if len(lines) <= max_lines and all(draw.textlength(l, font=f) <= width for l in lines):
            return f, lines
    f = _font(name, sizes[-1])
    return f, _wrap(draw, text, f, width)[:max_lines]


def _track_points(circuit: str) -> list[tuple[float, float]] | None:
    t = _tracks().get(circuit or "")
    if not t:
        return None
    # the circuit seen the way the homepage shows it: tilted away under a night-race camera, turned a little
    cx, cy = t["width"] / 2, t["height"] / 2
    tilt, turn, dist = math.radians(50), math.radians(-7), 1500.0
    scale = 820 / t["width"]
    out = []
    for x, y in t["points"]:
        x, y = x - cx, y - cy
        x, y = x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn)
        z = y * math.sin(tilt)
        k = dist / (dist - z)  # the near side (the bottom) comes towards the camera
        out.append((W * 0.69 + x * scale * k, H * 0.53 + y * math.cos(tilt) * scale * k))
    return out


def _night_track(img: Image.Image, pts: list[tuple[float, float]], colours: list[str]) -> Image.Image:
    """The circuit on a long exposure: the track in the dark, and light trails in team colours."""
    d = ImageDraw.Draw(img)
    loop = pts + pts[:1]
    d.line(loop, fill=(34, 37, 43), width=24, joint="curve")
    d.line(loop, fill=(12, 14, 17), width=19, joint="curve")
    light = Image.new("RGB", (W, H), (0, 0, 0))
    ld = ImageDraw.Draw(light)
    n = len(pts)
    trails = [_rgb(c) for c in (colours or ["#b36bff"])][:10]
    for i, col in enumerate(trails):
        head = int(((i * 0.618034) % 1) * n)
        length = int(n * (0.11 - 0.006 * i))
        for j in range(length):  # brightest at the car, fading behind it
            a = (1 - j / length) ** 1.6
            p, q = pts[(head - j) % n], pts[(head - j - 1) % n]
            ld.line([q, p], fill=tuple(int(c * a) for c in col), width=5)
        hx, hy = pts[head % n]
        ld.ellipse([hx - 4, hy - 4, hx + 4, hy + 4], fill=(255, 255, 255))
    glow = light.filter(ImageFilter.GaussianBlur(10))
    img = ImageChops.screen(img, glow)
    img = ImageChops.screen(img, glow)
    return ImageChops.screen(img, light)


def _shade(img: Image.Image) -> Image.Image:
    """The left of the picture falls away into the night, so the words read (as the homepage does)."""
    mask = Image.new("L", (W, 1))
    for x in range(W):
        f = min(1.0, max(0.0, (x / W - 0.18) / 0.42))
        mask.putpixel((x, 0), int(255 * (1 - f) ** 1.4))
    mask = mask.resize((W, H))
    night = Image.new("RGB", (W, H), NIGHT)
    return Image.composite(night, img, mask)


def _wordmark(d: ImageDraw.ImageDraw, x: int, y: int) -> None:
    # two staggered grid-slot brackets, the second in purple, then the name (components/Wordmark.tsx)
    s = 1.55
    d.line([(x + 2.5 * s, y + 3.5 * s), (x + 10.5 * s, y + 3.5 * s)], fill=PAINT, width=4)
    d.line([(x + 2.5 * s, y + 3.5 * s), (x + 2.5 * s, y + 10.5 * s)], fill=PAINT, width=4)
    d.line([(x + 10.5 * s, y + 3.5 * s), (x + 10.5 * s, y + 10.5 * s)], fill=PAINT, width=4)
    d.line([(x + 13.5 * s, y + 12.5 * s), (x + 21.5 * s, y + 12.5 * s)], fill=PURPLE, width=4)
    d.line([(x + 13.5 * s, y + 12.5 * s), (x + 13.5 * s, y + 20.5 * s)], fill=PURPLE, width=4)
    d.line([(x + 21.5 * s, y + 12.5 * s), (x + 21.5 * s, y + 20.5 * s)], fill=PURPLE, width=4)
    d.text((x + 48, y - 2), "gridcast", font=_font(DISPLAY, 32), fill=PAINT)


def render(card: Card) -> bytes:
    """The card as a 1200 x 630 PNG: the wordmark at the top, the words at the bottom left as the
    homepage sets them, and the circuit at night on the right."""
    img = Image.new("RGB", (W, H), NIGHT)
    pts = _track_points(card.circuit) if card.circuit else None
    if pts:
        img = _night_track(img, pts, card.colours)
        img = _shade(img)
    d = ImageDraw.Draw(img)
    _wordmark(d, 64, 54)

    width = 700 if pts else 1040
    room = (H - 64) - 150  # between the wordmark and the bottom margin
    kf, kl = _fit(d, card.kicker, REGULAR, width, (30, 26), 2) if card.kicker else (None, [])
    kick_h = len(kl) * 40 + (18 if kl else 0)
    headline = card.headline or DEFAULT.headline
    # the biggest headline that leaves room for everything else
    for size in (104, 94, 84, 76, 68, 60, 54, 48):
        hf = _font(DISPLAY, size)
        hl = _wrap(d, headline, hf, width)
        if len(hl) > 3 or any(d.textlength(l, font=hf) > width for l in hl):
            continue
        step = int(size * 1.03)
        ascent, descent = hf.getmetrics()
        block = (len(hl) - 1) * step + ascent + descent  # down to the last line's descenders
        line_h = 30 if card.accent else 0
        sf, sl = _fit(d, card.sub, REGULAR, width, (32, 28, 26), 2) if card.sub else (None, [])
        sub_h = (16 + len(sl) * (sf.size + 10)) if sl else 0
        total = kick_h + block + line_h + sub_h
        if total <= room:
            break
    y = (H - 64) - total
    for line in kl:
        d.text((64, y), line, font=kf, fill=GREY)
        y += 40
    y += 18 if kl else 0
    top = y
    if card.accent:
        # the headline glows in the champion's team colour, as the name does on the site
        glow = Image.new("RGB", (W, H), (0, 0, 0))
        gd = ImageDraw.Draw(glow)
        for i, line in enumerate(hl):
            gd.text((64, top + i * step), line, font=hf, fill=_rgb(card.accent))
        img = ImageChops.screen(img, glow.filter(ImageFilter.GaussianBlur(18)))
        img = ImageChops.screen(img, glow.filter(ImageFilter.GaussianBlur(6)))
        d = ImageDraw.Draw(img)
    for i, line in enumerate(hl):
        d.text((64, top + i * step), line, font=hf, fill=PAINT)
    y = top + block
    if card.accent:
        # the comet's trail, cooled into a line under the name, with the comet at its end
        lw = min(width, int(max(d.textlength(l, font=hf) for l in hl)))
        col = _rgb(card.accent)
        d.line([(64, y + 8), (64 + lw, y + 8)], fill=col, width=4)
        d.ellipse([64 + lw - 8, y + 4, 64 + lw + 10, y + 12], fill=(255, 255, 255))
        y += 30
    if sl:
        y += 16
        for line in sl:
            d.text((64, y), line, font=sf, fill=SOFT)
            y += sf.size + 10
    out = io.BytesIO()
    img.save(out, "PNG", optimize=True)
    return out.getvalue()


# ----------------------------------------------------------------- serving

def _origin(request: Request) -> str:
    env = os.environ.get("GRIDCAST_PUBLIC_URL")
    if env:
        return env.rstrip("/")
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or "localhost"
    proto = request.headers.get("x-forwarded-proto") or ("http" if host.startswith(("localhost", "127.")) else "https")
    return f"{proto}://{host}"


def image(request: Request, page: str) -> Response:
    path = "/" + re.sub(r"\.png$", "", page.strip("/"))
    card = describe(request, "/" if path in ("/", "/index") else path)
    png = render(card)
    # social apps fetch it once and keep it; the CDN keeps it for a few hours, and the page's version
    # number in the URL changes whenever the data does
    return Response(png, media_type="image/png",
                    headers={"Cache-Control": "public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400"})


def page(request: Request, path: str) -> HTMLResponse:
    card = describe(request, path)
    origin = _origin(request)
    clean = "/" + path.strip("/") if path.strip("/") else "/"
    url = origin + clean
    version = getattr(request.app.state.store, "version", 0)
    img = f"{origin}/api/og{clean if clean != '/' else '/index'}.png?v={version}"
    e = html.escape
    body = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{e(card.title)}</title>
<meta name="description" content="{e(card.description)}">
<link rel="canonical" href="{e(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Gridcast">
<meta property="og:title" content="{e(card.title)}">
<meta property="og:description" content="{e(card.description)}">
<meta property="og:url" content="{e(url)}">
<meta property="og:image" content="{e(img)}">
<meta property="og:image:secure_url" content="{e(img)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="{W}">
<meta property="og:image:height" content="{H}">
<meta property="og:image:alt" content="{e(card.headline or card.title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{e(card.title)}">
<meta name="twitter:description" content="{e(card.description)}">
<meta name="twitter:image" content="{e(img)}">
<meta name="theme-color" content="#050608">
</head>
<body>
<h1>{e(card.title)}</h1>
<p>{e(card.description)}</p>
<p><a href="{e(url)}">Open it on Gridcast</a></p>
</body>
</html>
"""
    return HTMLResponse(body, headers={"Cache-Control": "public, max-age=600, s-maxage=3600"})
