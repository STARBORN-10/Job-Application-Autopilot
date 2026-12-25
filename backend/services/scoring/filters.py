"""
Hard filters (no AI): a job that fails one is not scored or saved.

- experience: the posting requires more years than the user has; for people early in their career also a senior title,
  a job "for experienced professionals", or a short ad that does not say (setting unknown_experience)
- location: outside the preferred locations. Someone who wants India only gets places we can recognise as India (or
  remote work that people in India may take); an ad with no location at all passes
- job type: a known type that is not in the preferred types (when any are set)
- blocked company / blocked keyword (settings, case-insensitive whole-word match)
"""
import re
from dataclasses import dataclass
from typing import Optional

from services import geo
from services.sources.common import normalize_job_type


@dataclass
class FilterResult:
    name: str
    passed: bool
    detail: str

    def as_dict(self) -> dict:
        return {"name": self.name, "result": "pass" if self.passed else "fail", "detail": self.detail}


def _csv(value: Optional[str]) -> list[str]:
    return [v.strip() for v in (value or "").split(",") if v.strip()]


def _contains_word(haystack: str, needle: str) -> bool:
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(needle.lower())}(?![a-z0-9])", haystack.lower()))


EARLY_CAREER_YEARS = 2


def experience_filter(min_years: Optional[float], settings, level: str = "unknown", snippet: bool = False) -> FilterResult:
    if not settings.filter_enabled:
        return FilterResult("experience", True, "filter disabled")
    early = settings.max_years_experience <= EARLY_CAREER_YEARS
    if early and level == "senior" and not min_years:
        return FilterResult("experience", False, "a senior role by its title")
    if min_years is None:
        if early and level == "mid":
            return FilterResult("experience", False, "for people who already have experience")
        if early and snippet and getattr(settings, "unknown_experience", "hide") == "hide" and level == "unknown":
            return FilterResult("experience", False, "the short ad does not say how much experience it wants")
        return FilterResult("experience", True, "no explicit minimum")
    if min_years > settings.max_years_experience:
        return FilterResult("experience", False,
                            f"requires {min_years:g}y, more than your maximum of {settings.max_years_experience}y")
    return FilterResult("experience", True, f"requires {min_years:g}y")


def location_filter(job, settings) -> FilterResult:
    prefs = geo.split_preferences(settings.preferred_locations)
    place = job.location or "not specified"
    verdict = geo.location_match(job.location, prefs)
    ok, detail = verdict != "mismatch", f"'{place}' is {verdict} for '{settings.preferred_locations}'"
    if ok and geo.wants_only_india(prefs) and not geo.mentions_india(job.location):
        if verdict == "unknown" and geo.has_place(job.location):
            ok, detail = False, f"'{place}' is not a place we recognise in India"
        elif geo.abroad_only(job.title, job.description):
            ok, detail = False, "only for people living in another country"
    return FilterResult("location", ok, detail)


def run_hard_filters(job, settings, min_years: Optional[float], level: str = "unknown") -> list[FilterResult]:
    snippet = (getattr(job, "description_quality", None) or "full") == "snippet"
    results = [experience_filter(min_years, settings, level, snippet), location_filter(job, settings)]

    wanted_types = [normalize_job_type(t) for t in _csv(getattr(settings, "preferred_job_types", ""))]
    job_type = normalize_job_type(job.job_type)
    if wanted_types and job_type and job_type not in wanted_types:
        results.append(FilterResult("job_type", False, f"{job_type} is not in {', '.join(wanted_types)}"))
    else:
        results.append(FilterResult("job_type", True, job_type or "type not stated"))

    blocked = [c for c in _csv(getattr(settings, "blocked_companies", "")) if _contains_word(job.company or "", c)]
    results.append(FilterResult("blocked_company", not blocked,
                                f"company matches '{blocked[0]}'" if blocked else "not blocked"))

    text = f"{job.title or ''}\n{job.description or ''}"
    hits = [k for k in _csv(getattr(settings, "blocked_keywords", "")) if _contains_word(text, k)]
    results.append(FilterResult("blocked_keyword", not hits, f"mentions '{hits[0]}'" if hits else "none found"))
    return results


def first_failure(results: list[FilterResult]) -> Optional[FilterResult]:
    return next((r for r in results if not r.passed), None)
