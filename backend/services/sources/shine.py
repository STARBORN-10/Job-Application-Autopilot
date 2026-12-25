"""
Shine.com: Indian job board, public listing pages only (allowed by its robots.txt; no login, no query strings).

Every card shows the experience range ("0 to 4 Yrs"), so a fresher search returns jobs a fresher can really apply to.
At most three pages per run, one request a second, cached for a few hours. We say who we are (no browser disguise);
if the site ever refuses, the source simply reports it.
"""
import datetime
import html
import os
import re
import time
from typing import Optional

from schemas import JobCreate
from services import matching
from services.sources.base import FetchContext, JobSource, SourceError, SourceQuery, http_get
from services.sources.common import in_india

BASE = "https://www.shine.com"
ROLE_SLUGS = {
    "ai/ml engineer": ["machine-learning", "artificial-intelligence"],
    "data analyst": ["data-analyst"],
    "backend developer": ["backend-developer"],
    "python developer": ["python-developer"],
    "automation engineer": ["automation-engineer"],
}
_CARD = re.compile(r'<article class="result-card_card.*?</article>', re.S)
_cache: dict[str, tuple[float, str]] = {}


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def listing_urls(query: SourceQuery) -> list[str]:
    slugs = ROLE_SLUGS.get(query.role.strip().lower(), [_slug(query.role)])
    level = "-fresher" if query.early_career else ""
    urls = [f"{BASE}/job-search/{s}{level}-jobs" for s in slugs]
    return urls + [f"{BASE}/job-search/{slugs[0]}{level}-jobs-in-{_slug(c)}" for c in query.cities[:1]]


def _text(fragment: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def _all(css: str, card: str) -> list[str]:
    return [_text(m) for m in re.findall(rf'class="result-card_{css}__[\w-]+">(.*?)</span>\s*(?:</span>|<)', card, re.S)]


def _posted(label: str, now: datetime.datetime) -> Optional[datetime.datetime]:
    m = re.search(r"(\d+|a|an)\s*(hour|day|week|month)", label.lower())
    if not m:
        return now if re.search(r"today|just|hour|minute", label.lower()) else None
    n = 1 if m[1] in ("a", "an") else int(m[1])
    return now - datetime.timedelta(days={"hour": 0, "day": 1, "week": 7, "month": 30}[m[2]] * n)


def parse_listing(page: str, now: Optional[datetime.datetime] = None) -> list[dict]:
    now = now or datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    out = []
    for card in _CARD.findall(page):
        card = re.sub(r"<svg.*?</svg>", "", card, flags=re.S)
        url = re.search(r'itemProp="url" content="([^"?]+)"', card)
        title = re.search(r"<h2[^>]*>(.*?)</h2>", card, re.S)
        if not url or not title:
            continue
        meta = _all("meta-text", card)
        years = next((m for m in meta if re.search(r"\byrs?\b|\byears?\b", m, re.I)), None)
        pay = next((m for m in meta if re.search(r"lakh|₹|/yr", m, re.I)), "")
        out.append({
            "url": url[1], "title": _text(title[1]), "company": next(iter(_all("company", card)), ""),
            "posted": _posted(next(iter(_all("posted", card)), ""), now), "experience": years, "pay": pay,
            "location": meta[-1] if meta and meta[-1] not in (years, pay, "Not Disclosed") else "",
            "skills": [_text(re.sub(r"·", " ", s)) for s in re.findall(r'class="result-card_skills-item__[\w-]+">(.*?)</span>(?=<span class="result-card_skills-item|</span>)', card, re.S)],
        })
    return out


class ShineSource(JobSource):
    name = "shine"
    label = "Shine.com"
    description = "Indian job board. Every job states the experience it wants. No key needed. Short descriptions."
    description_quality = "snippet"
    max_requests_per_run = 3

    def fetch(self, query: SourceQuery, ctx: FetchContext):
        if (query.country_code or "in").lower() != "in":
            return []
        jobs: dict[str, JobCreate] = {}
        for i, url in enumerate(listing_urls(query)[: self.max_requests_per_run]):
            for card in parse_listing(self._get(url, ctx, wait=i > 0)):
                if matching.is_relevant(card["title"], query.role, " ".join(card["skills"])):
                    jobs.setdefault(card["url"], self._to_job(card))
        return list(jobs.values())

    @staticmethod
    def _get(url: str, ctx: FetchContext, wait: bool) -> str:
        if "?" in url or "/api/" in url:
            raise SourceError("Refusing a URL that Shine's robots.txt disallows")
        ttl = float(os.getenv("SHINE_CACHE_HOURS", "6") or 6) * 3600
        cached = _cache.get(url)
        if cached and time.time() - cached[0] < ttl:
            return cached[1]
        if wait:
            time.sleep(1.0)
        page = http_get(ctx, url, "Shine").text
        _cache[url] = (time.time(), page)
        return page

    def _to_job(self, card: dict) -> JobCreate:
        lines = [f"{card['title']} at {card['company']}."]
        if card["experience"]:
            lines.append(f"Experience: {card['experience']}")
        if card["pay"]:
            lines.append(f"Pay: {card['pay']}")
        if card["skills"]:
            lines.append(f"Skills: {', '.join(card['skills'])}")
        remote = "work from home" in card["location"].lower() or "remote" in card["location"].lower()
        return JobCreate(
            title=card["title"], company=card["company"], url=card["url"],
            location="Remote, India" if remote else in_india(re.sub(r"\s*\+\s*\d+\s*(?:more)?$", "", card["location"])),
            description="\n".join(lines), job_type="Full-time", experience=card["experience"],
            source=self.name, source_names=[self.name], external_id=card["url"].rsplit("/", 1)[-1],
            posted_date=card["posted"], description_quality="snippet",
        )
