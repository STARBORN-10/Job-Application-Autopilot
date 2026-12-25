"""
Himalayas (himalayas.app): remote jobs, filtered to the ones people in India may take. Free public API, no key.
Its terms ask apps to link back to the posting on Himalayas, which is the URL we keep.
"""
from typing import Optional

from schemas import JobCreate
from services import matching
from services.sources.base import FetchContext, JobSource, SourceError, SourceQuery, http_get
from services.sources.common import experience_from_text, normalize_job_type, parse_datetime, strip_html

API_URL = "https://himalayas.app/jobs/api/search"


class HimalayasSource(JobSource):
    name = "himalayas"
    label = "Himalayas (remote jobs open to India)"
    description = "Remote jobs that accept people in India. No key needed. Full descriptions."
    max_requests_per_run = 2

    def fetch(self, query: SourceQuery, ctx: FetchContext):
        if (query.country_code or "in").lower() != "in":
            return []
        params = {"q": query.search_terms, "country": "IN"}
        if query.early_career:
            params["seniority"] = "Entry-level"
        jobs = []
        for page in (1, 2):
            try:
                items = http_get(ctx, API_URL, "Himalayas", params={**params, "page": page}).json().get("jobs") or []
            except (ValueError, AttributeError):
                raise SourceError("Himalayas returned an unexpected response")
            jobs += [j for j in map(self._normalize, items) if j]
            if len(items) < 20:
                break
        return [j for j in jobs if matching.is_relevant(j.title, query.role)]

    def _normalize(self, item: dict) -> Optional[JobCreate]:
        title = strip_html(item.get("title")) if isinstance(item, dict) else ""
        places = item.get("locationRestrictions") or [] if title else []
        if not title or (places and "India" not in places):
            return None
        text = strip_html(item.get("description"))
        entry = item.get("seniority") == ["Entry-level"]
        return JobCreate(
            title=title, company=strip_html(item.get("companyName")), url=item.get("applicationLink") or item.get("guid"),
            location="India (Remote)" if places else "Remote, worldwide", description=text,
            job_type=normalize_job_type(item.get("employmentType")),
            experience=experience_from_text(title, text) or ("Fresher" if entry else None),
            source=self.name, source_names=[self.name], external_id=(item.get("guid") or "")[-190:] or None,
            posted_date=parse_datetime(item.get("pubDate")), description_quality="full",
        )
