"""
Tools the assistant can use: small, safe functions over the user's job pipeline.

The same tools are shared by the chat agent (LangGraph) and the MCP server, so the logic lives only here.

Every tool
- has a name, a description the LLM reads to decide when to use it, and a Pydantic model for its arguments
  (LangGraph and MCP both turn that model into a JSON schema; bad arguments are rejected before the tool runs);
- runs as ONE user: it gets a database session that is already scoped to that user (see tenancy.py), so a tool
  can never see or change another user's jobs;
- returns a small JSON-safe dict. Results are short on purpose: every word is sent to the LLM.

Read-only tools run straight away. Tools that change something (approve, skip, tailor a resume, start a job search)
have needs_approval=True: run_tool() refuses them unless the caller says the user approved, and describe_action()
gives the text for the Approve / Cancel card, so the user always sees what will happen before it happens.
"""
import contextlib
import json
import logging
import threading
from collections import Counter
from dataclasses import dataclass
from typing import Any, Callable, Iterator, Literal, Optional

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

import crud
import models
import tenancy
from security import trigger_cooldown
from services import analytics as analytics_service, fit, job_actions, resume_tailor
from services import pipeline as pipeline_service
from services.apply import service as apply_service
from services.progress import progress as pipeline_progress

logger = logging.getLogger("agent.tools")

DESCRIPTION_CHARS = 1500     # job description sent to the LLM (enough to answer questions, not the whole page)


class ToolError(Exception):
    """An expected problem (job not found, no resume...). The message is given to the LLM to explain to the user."""


@dataclass
class ToolContext:
    """Who is asking: a database session scoped to that user, and the user's id (None in single-user mode)."""
    db: Session
    user_id: Optional[int] = None


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    args_model: type[BaseModel]
    func: Callable[[ToolContext, Any], dict]
    needs_approval: bool = False
    describe: Optional[Callable[[ToolContext, Any], dict]] = None   # approval card: {"title", "summary", "steps"}


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def _iso(value) -> Optional[str]:
    return value.isoformat() if value else None


def _short(text: Optional[str], limit: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _loads(raw, default):
    if isinstance(raw, (dict, list)):
        return raw
    try:
        return json.loads(raw) if raw else default
    except (TypeError, ValueError):
        return default


def _job_brief(job: models.Job) -> dict:
    return {
        "id": job.id, "title": job.title, "company": job.company, "location": job.location,
        "experience": job.experience, "score": job.score, "decision": job.approval_status or "pending", "status": job.status or "To Apply",
        "source": job.source, "posted": job.posted_date.date().isoformat() if job.posted_date else None,
        "url": job.url,
    }


def _get_job(ctx: ToolContext, job_id: int) -> models.Job:
    job = crud.get_job(ctx.db, job_id)
    if job is None:   # also what another user's job looks like: the scoped session cannot see it
        raise ToolError(f"There is no job with id {job_id} in your list.")
    return job


def _like(word: str) -> str:
    escaped = word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _json_safe(value: Any) -> Any:
    return json.loads(json.dumps(value, default=str))


# ---------------------------------------------------------------------------
# Argument models (the JSON schema the LLM fills in)
# ---------------------------------------------------------------------------
class NoArgs(BaseModel):
    pass


class JobIdArgs(BaseModel):
    job_id: int = Field(..., ge=1, description="The job's id number, as returned by search_jobs.")


class SearchJobsArgs(BaseModel):
    query: Optional[str] = Field(None, max_length=100, description=(
        "Words to look for in the job title, company or description, e.g. 'python backend'. Every word must match."))
    location: Optional[str] = Field(None, max_length=60, description="Text to match in the location, e.g. 'Pune' or 'Remote'.")
    min_score: Optional[float] = Field(None, ge=0, le=10, description=(
        "Lowest fit score on the 0-10 scale. Convert percentages: 70% means 7."))
    decision: Optional[Literal["pending", "approved", "skipped"]] = Field(None, description=(
        "Only jobs with this approve/skip decision. When not given, skipped jobs are left out."))
    sort: Literal["score", "newest"] = Field("score", description="'score' = best fit first, 'newest' = most recently found first.")
    limit: int = Field(5, ge=1, le=20, description="How many jobs to return (1-20).")


class StatsArgs(BaseModel):
    days: int = Field(30, ge=7, le=365, description="Period in days for 'jobs found recently'.")


class ListApplicationsArgs(BaseModel):
    limit: int = Field(10, ge=1, le=50, description="How many applications to return, newest first.")
    status: Optional[str] = Field(None, max_length=40, description=(
        "Only this status, e.g. 'dry_run', 'sent', 'assisted', 'ready_to_submit', 'submitted' or 'failed'."))


class TailorArgs(JobIdArgs):
    regenerate: bool = Field(False, description="Make a new version even if a tailored resume already exists.")


# ---------------------------------------------------------------------------
# Read-only tools
# ---------------------------------------------------------------------------
def search_jobs(ctx: ToolContext, args: SearchJobsArgs) -> dict:
    q = ctx.db.query(models.Job)
    decision = func.coalesce(models.Job.approval_status, "pending")
    q = q.filter(decision == args.decision) if args.decision else q.filter(decision != "skipped")
    for word in (args.query or "").split()[:8]:
        like = _like(word)
        q = q.filter(or_(models.Job.title.ilike(like, escape="\\"), models.Job.company.ilike(like, escape="\\"),
                         models.Job.description.ilike(like, escape="\\")))
    if args.location and args.location.strip():
        q = q.filter(models.Job.location.ilike(_like(args.location.strip()), escape="\\"))
    if args.min_score is not None:
        q = q.filter(models.Job.score >= args.min_score)
    if args.sort == "score":
        q = q.order_by(func.coalesce(models.Job.score, -1).desc(), models.Job.id.desc())
    else:
        q = q.order_by(models.Job.id.desc())
    found = fit.annotate(q.limit(2000).all(), crud.get_general_settings(ctx.db))
    fitting = [j for j in found if j.fits]          # not the ones that ask for more experience or are abroad
    total, jobs = len(fitting), fitting[:args.limit]
    return {"total_matches": total, "left_out_not_fitting": len(found) - total, "showing": len(jobs), "score_scale": "0-10",
            "jobs": [{**_job_brief(j), "why": _short(j.match_reason, 160)} for j in jobs]}


def get_job_details(ctx: ToolContext, args: JobIdArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    breakdown = _loads(job.score_breakdown, {}) or {}
    return {
        **_job_brief(job),
        "job_type": job.job_type, "experience": job.experience, "found": _iso(job.date_found),
        "seen_on": _loads(job.source_names, []),
        "description": _short(job.description, DESCRIPTION_CHARS),
        "description_quality": job.description_quality or "full",
        "matched_skills": breakdown.get("matched_skills", []),
        "missing_skills": breakdown.get("missing_skills", []),
        "match_reason": job.match_reason,
        "has_cover_letter": bool((job.cover_letter or "").strip()),
    }


def explain_score(ctx: ToolContext, args: JobIdArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    breakdown = _loads(job.score_breakdown, None)
    if not isinstance(breakdown, dict) or not isinstance(breakdown.get("parts"), dict):
        return {"job": _job_brief(job), "score": job.score, "score_scale": "0-10", "parts": None,
                "explanation": job.match_reason or "This job has no score breakdown (it was scored by an older version).",
                # Without this the LLM tends to invent a plausible points-per-part breakdown.
                "note": "No per-part breakdown is saved for this job. Give only the explanation above; do not invent "
                        "points, parts or skills. Re-running the job search re-scores it with a full breakdown."}
    parts = []
    for name, part in breakdown["parts"].items():
        weight = part.get("weight") or 0
        parts.append({
            "part": name,
            "points": part.get("points"),
            "max_points": round(weight / 10.0, 2),   # points = weight x value / 10, so a full part gives weight / 10
            "value": part.get("value"),
            "details": {k: v for k, v in part.items() if k not in ("value", "weight", "points")},
        })
    return {
        "job": _job_brief(job),
        "score": breakdown.get("total", job.score),
        "score_scale": "0-10",
        "explanation": job.match_reason,
        "parts": parts,
        "matched_skills": breakdown.get("matched_skills", []),
        "missing_skills": breakdown.get("missing_skills", []),
        "nice_to_have_missing": breakdown.get("nice_to_have_missing", []),
        "cap": breakdown.get("cap"),
        "description_quality": breakdown.get("description_quality"),
    }


def get_pipeline_stats(ctx: ToolContext, args: StatsArgs) -> dict:
    jobs = crud.get_jobs(ctx.db, skip=0, limit=100000)
    data = analytics_service.build_analytics(jobs, days=args.days)
    status = pipeline_service.get_pipeline_status()
    last = status.get("last_run") if isinstance(status.get("last_run"), dict) else {}
    return {
        "total_jobs": data["total_jobs"],
        "average_score": data["average_score"],
        "score_scale": "0-10",
        "decisions": dict(Counter((j.approval_status or "pending") for j in jobs)),
        "status_counts": {f["status"]: f["count"] for f in data["funnel"] if f["count"]},
        "applied_count": data["applied_count"],
        "application_rate_percent": data["application_rate"],
        "interview_rate_percent": data["interview_rate"],
        f"jobs_found_last_{args.days}_days": sum(d["count"] for d in data["jobs_over_time"]),
        "top_companies": data["top_companies"],
        "sources": data["sources"],
        "search_running": status["running"],
        "last_search_finished_at": status.get("finished_at"),
        # Only the plain values of the last run's summary (counts, status, message), not its long detail lists.
        "last_search": {k: v for k, v in last.items() if isinstance(v, (str, int, float, bool)) or v is None},
    }


def list_applications(ctx: ToolContext, args: ListApplicationsArgs) -> dict:
    q = ctx.db.query(models.Application)
    if args.status:
        q = q.filter(models.Application.status == args.status.strip())
    rows = q.order_by(models.Application.id.desc()).limit(args.limit).all()
    jobs = ({j.id: j for j in ctx.db.query(models.Job).filter(models.Job.id.in_({r.job_id for r in rows})).all()}
            if rows else {})
    out = []
    for row in rows:
        full = job_actions.application_out(row, jobs.get(row.job_id))
        out.append({k: full.get(k) for k in ("id", "job_id", "job_title", "job_company", "method", "status",
                                              "dry_run", "outcome", "error", "created_at")})
    return {"count": len(out), "applications": out}


# ---------------------------------------------------------------------------
# Tools that change something (need the user's approval)
# ---------------------------------------------------------------------------
def _describe_tailor(ctx: ToolContext, args: TailorArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    limit = resume_tailor.threshold()
    steps = ["A tailored copy of your active resume is made for this job: only facts from your resume, "
             "re-ordered and re-worded. You see the score before and after.",
             "Your original resume is not changed. Nothing is sent to the company."]
    if job.score is not None and job.score >= limit and not args.regenerate:
        steps.insert(0, f"The score {job.score:.1f} is already at or above {limit:g}, so your original resume may be kept.")
    return {"title": f"Tailor your resume for job #{job.id}", "summary": f"{job.title} at {job.company}", "steps": steps}


def tailor_resume(ctx: ToolContext, args: TailorArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    try:
        row = resume_tailor.tailor_for_job(ctx.db, job, regenerate=args.regenerate)
    except resume_tailor.TailorError as exc:
        raise ToolError(str(exc))
    data = resume_tailor.to_dict(row, job)
    return {
        "job": _job_brief(job), "status": data["status"], "message": data["message"], "error": data["error"],
        "score_before": data["score_before"], "score_after": data["score_after"],
        "keyword_coverage_before": data["keyword_coverage_before"],
        "keyword_coverage_after": data["keyword_coverage_after"],
        "gaps": (data["gaps"] or [])[:8],
        "removed_unverified_count": len(data["removed_unverified"] or []),
        "download_pdf": f"/api/jobs/{job.id}/tailored-resume.pdf" if data["has_pdf"] else None,
    }


def _decision_result(job: models.Job, result: dict) -> dict:
    app = result.get("application") or {}
    tailored = result.get("tailored_resume") or {}
    return {
        "job": _job_brief(job), "changed": result["changed"], "message": result["message"],
        "application": {k: app.get(k) for k in ("id", "method", "status", "dry_run", "outcome")} if app else None,
        "tailored_resume": ({k: tailored.get(k) for k in ("status", "score_before", "score_after")} if tailored else None),
        "tailor_error": result.get("tailor_error"),
        "autofill_note": result.get("autofill_note"),
        "form_prefill_started": bool(result.get("autofill_task")),
    }


def _describe_approve(ctx: ToolContext, args: JobIdArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    if (job.approval_status or "pending") == "approved":
        steps = ["This job is already approved, so nothing will be repeated."]
    else:
        steps = apply_service.preview(ctx.db, job)["steps"]   # exactly what the dashboard's Approve would do
    return {"title": f"Approve job #{job.id}", "summary": f"{job.title} at {job.company}", "steps": steps}


def approve_job(ctx: ToolContext, args: JobIdArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    return _decision_result(job, job_actions.decide(ctx.db, job, "approved", channel="assistant"))


def _describe_skip(ctx: ToolContext, args: JobIdArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    return {"title": f"Skip job #{job.id}", "summary": f"{job.title} at {job.company}",
            "steps": ["The job is hidden from your top matches.",
                      "It counts as 'not interested' when your score weights are tuned.",
                      "Nothing is sent to the company."]}


def skip_job(ctx: ToolContext, args: JobIdArgs) -> dict:
    job = _get_job(ctx, args.job_id)
    return _decision_result(job, job_actions.decide(ctx.db, job, "skipped", channel="assistant"))


def _describe_search(ctx: ToolContext, args: NoArgs) -> dict:
    minutes = max(1, round(trigger_cooldown.seconds() / 60))
    return {"title": "Search for new jobs", "summary": "Run the job search now",
            "steps": ["Every enabled job source is searched for new postings (this uses API quota; one manual "
                      f"start is allowed every {minutes} minute(s)).",
                      "New jobs are de-duplicated and scored against your active resume. It takes about 2 minutes."]}


def _run_search(user_id: Optional[int]) -> None:
    with tenancy.tenant_scope(user_id):      # the run, its progress and its lock belong to this user only
        try:
            pipeline_service.run_automation_pipeline(progress_begun=True)
        except Exception:
            logger.exception("Job search started by the assistant failed")
        finally:
            pipeline_service.finish_if_abandoned()


def find_new_jobs(ctx: ToolContext, args: NoArgs) -> dict:
    if pipeline_service.get_pipeline_status()["running"]:
        return {"status": "already_running", "message": "A job search is already running. Ask again in a minute or two."}
    wait = trigger_cooldown.try_acquire()
    if wait > 0:
        raise ToolError(f"A search was started recently. Please wait {int(wait) + 1} more second(s).")
    run_id = pipeline_progress.begin()
    threading.Thread(target=_run_search, args=(ctx.user_id,), daemon=True, name="assistant-job-search").start()
    return {"status": "started", "run_id": run_id,
            "message": "The job search has started and takes about 2 minutes. Ask for your top jobs afterwards."}


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------
_ALL_TOOLS = [
    Tool("search_jobs", "Find jobs in the user's list by words, location, minimum fit score or decision. "
         "Returns job ids, titles, companies, scores (0-10) and a short reason. Use it first to get job ids.",
         SearchJobsArgs, search_jobs),
    Tool("get_job_details", "Full details of one job: description, experience, job type, matched and missing skills.",
         JobIdArgs, get_job_details),
    Tool("explain_score", "Explain why a job got its fit score: points per part (skills, role, experience, "
         "preferences, freshness), matched and missing skills and any cap.", JobIdArgs, explain_score),
    Tool("get_pipeline_stats", "Overview of the user's job search: totals, average score, decisions, applications, "
         "top companies, sources and whether a search is running.", StatsArgs, get_pipeline_stats),
    Tool("list_applications", "The user's recent applications (newest first) with method, status and outcome.",
         ListApplicationsArgs, list_applications),
    Tool("tailor_resume", "Make a version of the user's resume tailored to one job (needs the user's approval).",
         TailorArgs, tailor_resume, needs_approval=True, describe=_describe_tailor),
    Tool("approve_job", "Approve a job: tailors the resume if needed and runs the safe apply step (dry run by "
         "default). Needs the user's approval.", JobIdArgs, approve_job, needs_approval=True, describe=_describe_approve),
    Tool("skip_job", "Skip a job the user is not interested in (needs the user's approval).",
         JobIdArgs, skip_job, needs_approval=True, describe=_describe_skip),
    Tool("find_new_jobs", "Start a new job search across all enabled sources (takes about 2 minutes; needs the "
         "user's approval).", NoArgs, find_new_jobs, needs_approval=True, describe=_describe_search),
]
TOOLS: dict[str, Tool] = {t.name: t for t in _ALL_TOOLS}


def list_tools(read_only: bool = False) -> list[Tool]:
    return [t for t in _ALL_TOOLS if not (read_only and t.needs_approval)]


def _parse_args(tool: Tool, arguments: Optional[dict]) -> BaseModel:
    try:
        return tool.args_model.model_validate(arguments or {})
    except ValidationError as exc:
        problems = "; ".join(f"{'.'.join(str(p) for p in e['loc']) or 'arguments'}: {e['msg']}" for e in exc.errors())
        raise ToolError(f"Invalid arguments for {tool.name}: {problems}")


def run_tool(name: str, arguments: Optional[dict], ctx: ToolContext, approved: bool = False) -> dict:
    """
    Run one tool and always return a dict (never raise): {"error": "..."} when something is wrong, so the LLM
    can explain it or try again. Tools that change something only run with approved=True.
    """
    tool = TOOLS.get(name)
    if tool is None:
        return {"error": f"Unknown tool '{name}'. Available: {', '.join(TOOLS)}."}
    if tool.needs_approval and not approved:
        return {"error": f"{name} changes something, so it needs the user's approval first.", "needs_approval": True}
    with tenancy.tenant_scope(ctx.user_id):   # per-user cooldowns, progress and locks, even on another thread
        try:
            return _json_safe(tool.func(ctx, _parse_args(tool, arguments)))
        except ToolError as exc:
            return {"error": str(exc)}
        except Exception:
            logger.exception(f"Tool {name} failed")
            ctx.db.rollback()
            return {"error": f"The {name} tool failed unexpectedly. Please try again later."}


def describe_action(name: str, arguments: Optional[dict], ctx: ToolContext) -> dict:
    """Text for the Approve / Cancel card of a tool that needs approval: {"tool", "title", "summary", "steps"}."""
    tool = TOOLS.get(name)
    if tool is None or not tool.needs_approval or tool.describe is None:
        return {"tool": name, "title": name, "summary": "", "steps": []}
    with tenancy.tenant_scope(ctx.user_id):
        try:
            return {"tool": name, **_json_safe(tool.describe(ctx, _parse_args(tool, arguments)))}
        except ToolError as exc:
            return {"tool": name, "title": name, "summary": "", "steps": [], "error": str(exc)}
        except Exception:
            logger.exception(f"Describing {name} failed")
            ctx.db.rollback()
            return {"tool": name, "title": name, "summary": "", "steps": [], "error": "Could not prepare this action."}


@contextlib.contextmanager
def tool_context(user_id: Optional[int]) -> Iterator[ToolContext]:
    """A ToolContext with its own database session scoped to `user_id` (closed afterwards)."""
    from database import SessionLocal
    db = tenancy.set_tenant(SessionLocal(), user_id)
    try:
        yield ToolContext(db=db, user_id=user_id)
    finally:
        db.close()
