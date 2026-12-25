"""
SmartRecruiters Posting API (public, documented, no key): companies that hire in India.

The list call filters by country and words; descriptions need one more call per job, so only the best-fitting titles
are opened. Each posting carries an experience level, which keeps manager roles away from freshers.
"""
import time
from typing import Optional

from schemas import JobCreate
from services import matching
from services.sources.base import FetchContext, JobSource, SourceError, SourceQuery, SourceTransientError, http_get
from services.sources.common import experience_from_text, normalize_job_type, parse_datetime, strip_html

API = "https://api.smartrecruiters.com/v1/companies/{company}/postings"
# Checked in December 2026: every one of these lists openings in India.
COMPANIES = [("Swiggy", "Swiggy"), ("BoschGroup", "Bosch"), ("Nagarro1", "Nagarro"), ("Freshworks", "Freshworks"),
             ("NielsenIQ", "NielsenIQ"), ("Experian", "Experian"), ("Sutherland", "Sutherland"), ("Continental", "Continental"),
             ("WNSGlobalServices144", "WNS"), ("WesternDigital", "Western Digital"), ("Eurofins", "Eurofins")]
ENTRY = {"entry_level", "internship"}
TOO_SENIOR = {"mid_senior_level", "director", "executive"}
MAX_DETAILS = 14


class SmartRecruitersSource(JobSource):
    name = "smartrecruiters"
    label = "Company careers (SmartRecruiters)"
    description = "Openings in India at Swiggy, Bosch, Nagarro, Freshworks, Experian and others. No key needed. Full descriptions."
    live_listings = True
    max_requests_per_run = len(COMPANIES) + MAX_DETAILS

    def fetch(self, query: SourceQuery, ctx: FetchContext):
        if (query.country_code or "in").lower() != "in":
            return []
        found, failures = [], []
        for company, name in COMPANIES:
            try:
                data = http_get(ctx, API.format(company=company), f"SmartRecruiters {name}", params={"country": "in", "limit": 100}).json()
                found += [(item, company, name) for item in data.get("content") or [] if self._wanted(item, query)]
            except (SourceError, ValueError, AttributeError) as exc:
                failures.append(f"{name} ({exc})")
        if failures and len(failures) == len(COMPANIES):
            raise SourceTransientError("SmartRecruiters did not answer: " + "; ".join(failures[:3]))
        found.sort(key=lambda f: (self._level(f[0]) not in ENTRY, -matching.role_similarity(f[0].get("name"), query.role)))
        jobs = []
        for item, company, name in found[:MAX_DETAILS]:
            time.sleep(0.15)
            try:
                detail = http_get(ctx, f"{API.format(company=company)}/{item['id']}", f"SmartRecruiters {name}").json()
            except (SourceError, ValueError) as exc:
                failures.append(f"{name} ({exc})")
                continue
            jobs.append(self._normalize(detail, name))
        ctx.warnings.extend(failures)
        return [j for j in jobs if j]

    @staticmethod
    def _level(item: dict) -> str:
        return ((item.get("experienceLevel") or {}).get("id") or "").lower()

    def _wanted(self, item: dict, query: SourceQuery) -> bool:
        if query.early_career and self._level(item) in TOO_SENIOR:
            return False
        return matching.is_relevant(item.get("name"), query.role)

    def _normalize(self, item: dict, company: str) -> Optional[JobCreate]:
        title = strip_html(item.get("name"))
        if not title:
            return None
        sections = ((item.get("jobAd") or {}).get("sections") or {})
        text = "\n\n".join(strip_html((sections.get(k) or {}).get("text")) for k in ("jobDescription", "qualifications", "additionalInformation")
                           if (sections.get(k) or {}).get("text"))
        place = item.get("location") or {}
        location = place.get("fullLocation") or ", ".join(p for p in (place.get("city"), "India") if p)
        if "india" not in location.lower():
            location = f"{location}, India".strip(", ")
        if place.get("remote"):
            location += " (Remote)"
        elif place.get("hybrid"):
            location += " (Hybrid)"
        level = self._level(item)
        return JobCreate(
            title=title, company=company, url=item.get("postingUrl") or item.get("applyUrl"), location=location, description=text,
            job_type="Internship" if level == "internship" else normalize_job_type((item.get("typeOfEmployment") or {}).get("label")),
            experience=experience_from_text(title, text) or ("Fresher" if level in ENTRY else "Experienced professionals" if level in TOO_SENIOR else None),
            source=self.name, source_names=[self.name], external_id=str(item.get("id") or "") or None,
            posted_date=parse_datetime(item.get("releasedDate")), description_quality="full",
        )
