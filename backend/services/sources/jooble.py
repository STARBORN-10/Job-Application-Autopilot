"""Jooble India source (official API, key in the URL path). Snippets only."""
import os

from schemas import JobCreate
from services.sources.base import FetchContext, JobSource, SourceError, SourceQuery, http_post, run_searches
from services.sources.common import clean_company, experience_from_text, in_india, normalize_job_type, parse_datetime, strip_html

API_URL = "https://in.jooble.org/api/{key}"


class JoobleSource(JobSource):
    name = "jooble"
    label = "Jooble India"
    description = "Official Jooble API (aggregates Indian job boards). Descriptions are short snippets."
    required_env = ("JOOBLE_API_KEY",)
    description_quality = "snippet"
    max_requests_per_run = 3

    def fetch(self, query: SourceQuery, ctx: FetchContext):
        searches = [(query.search_terms, query.city or "")]
        if query.early_career:
            searches = [(f"{v} fresher", "") for v in query.variants[:2]] + searches
        elif len(query.cities) > 1:
            searches.append((query.search_terms, query.cities[1]))
        return run_searches(ctx, searches[: self.max_requests_per_run], lambda words, city: self._search(words, city, ctx))

    def _search(self, words: str, city: str, ctx: FetchContext) -> list[JobCreate]:
        body = {"keywords": words, "location": city, "page": "1"}
        url = API_URL.format(key=os.getenv("JOOBLE_API_KEY", "").strip())
        response = http_post(ctx, url, "Jooble", json=body)
        try:
            data = response.json()
        except ValueError:
            raise SourceError("Jooble returned a non-JSON response")
        return [job for job in (self._normalize(item) for item in data.get("jobs") or []) if job]

    def _normalize(self, item: dict):
        if not isinstance(item, dict):
            return None
        title = strip_html(item.get("title"))
        if not title:
            return None
        snippet = strip_html(item.get("snippet")).strip(" .…")
        return JobCreate(
            title=title,
            company=clean_company(item.get("company")),
            url=item.get("link"),
            location=in_india(item.get("location")),
            description=snippet,
            job_type=normalize_job_type(item.get("type")),
            experience=experience_from_text(title, snippet),
            source=self.name,
            source_names=[self.name],
            external_id=str(item.get("id")) if item.get("id") is not None else None,
            posted_date=parse_datetime(item.get("updated")),
            description_quality="snippet",
        )
