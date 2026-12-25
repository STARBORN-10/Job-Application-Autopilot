"""
Does a saved job still suit the user? The same hard filters as a new search, applied when jobs are listed.

Jobs saved earlier (or before the user changed their experience or location) would otherwise stay in the list for
ever. Nothing is deleted: a job that no longer fits is only marked, and the pages leave it out unless asked.
"""
import json
from typing import Optional

from services import experience
from services.scoring.facts import level_from_title
from services.scoring.filters import first_failure, run_hard_filters

_WORDS = {"job_type": "a job type you did not choose", "blocked_company": "a company you blocked",
          "blocked_keyword": "contains a word you blocked"}


TAGGED_SOURCES = {"internshala", "shine", "smartrecruiters", "himalayas"}   # the site itself says who may apply


def _requirement(job) -> tuple[Optional[float], str]:
    """(minimum years, level) of a saved job. No AI and no skill scan: this runs for every job in the list."""
    from services.pipeline import extract_minimum_experience_years    # imported here: pipeline imports most of the app
    stated = experience.read(job.title, job.description)
    saved = extract_minimum_experience_years(job.experience)
    known = [stated.min_years] if stated.min_years is not None else [saved]
    if (job.source or "").lower() in TAGGED_SOURCES:
        known.append(saved)
    if not stated.fresher:
        known.append(_ai_years(job))
    known = [y for y in known if y is not None]
    level = level_from_title(job.title)
    if level == "unknown" and not known and experience.is_experienced_only(job.experience):
        level = "mid"
    return (max(known) if known else None), level


def _ai_years(job) -> Optional[float]:
    """Years the AI read from the full posting when the job was scored."""
    raw = job.score_breakdown
    try:
        data = raw if isinstance(raw, dict) else json.loads(raw or "{}")
        years = (data.get("job_facts") or {}).get("min_years") if data.get("facts_source") == "llm" else None
        return float(years) if years is not None else None
    except (TypeError, ValueError, AttributeError):
        return None


def misfit(job, settings) -> Optional[str]:
    """None when the job fits, else the reason in plain words ("asks for 5+ years")."""
    years, level = _requirement(job)
    failure = first_failure(run_hard_filters(job, settings, years, level))
    if failure is None:
        return None
    if failure.name == "experience":
        return f"asks for {years:g}+ years of experience" if years else failure.detail
    if failure.name == "location":
        return "not in a place you want to work" if "only for people" not in failure.detail else failure.detail
    return _WORDS.get(failure.name, failure.detail)


def annotate(jobs, settings) -> list:
    """Set .fits and .fit_reason on each job. Jobs the user already approved or applied to always stay."""
    for job in jobs:
        decided = (job.approval_status or "pending") != "pending" or (job.status or "To Apply") != "To Apply"
        reason = None if decided else misfit(job, settings)
        job.fits, job.fit_reason = reason is None, reason
    return jobs
