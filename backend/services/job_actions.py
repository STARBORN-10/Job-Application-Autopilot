"""
Job actions shared by every way a user can act on a job: the dashboard (main.py), Telegram and the assistant
(services/agent/tools.py).

- after_approval(): what follows an approval (tailored resume, apply step, optional form pre-fill)
- decide():         record approve / skip and run the follow-up steps, with a message for the user
- application_out(): one application row as a JSON-safe dict (never exposes server file paths)

These used to live in main.py; they moved here so the assistant can reuse them without importing the web app.
"""
import json
import logging
from typing import Optional

from sqlalchemy.orm import Session

import models
import schemas
from services import resume_tailor
from services.apply import service as apply_service
from services.autofill import policy as autofill_policy, runner as autofill_runner, service as autofill_service
from services.decisions import record_decision

logger = logging.getLogger("job_autopilot")


def after_approval(db: Session, job: models.Job) -> dict:
    """
    Everything that follows an approval, in order, never breaking the approval itself:
    1. tailored resume (AUTO_TAILOR_ON_APPROVE, default on; skipped when the score is already >= the threshold),
    2. apply with the safest method (e-mail, dry run by default, or assisted),
    3. for Greenhouse / Lever / Ashby pages, start pre-filling the form in the background (AUTOFILL_ON_APPROVE,
       needs Playwright; never submits unless explicitly allowed).
    """
    result = {"application": None, "tailored_resume": None, "tailor_error": None, "autofill_task": None,
              "autofill_note": None}
    if resume_tailor.auto_tailor_on_approve():
        try:
            result["tailored_resume"] = resume_tailor.to_dict(resume_tailor.tailor_for_job(db, job))
        except resume_tailor.TailorError as exc:
            result["tailor_error"] = str(exc)
        except Exception as exc:
            logger.exception(f"Tailoring the resume for job {job.id} failed")
            db.rollback()
            result["tailor_error"] = f"Tailoring failed ({type(exc).__name__}); the original resume is used."
    try:
        result["application"] = apply_service.apply_for_job(db, job)
    except Exception:
        logger.exception(f"Applying for job {job.id} failed")
        db.rollback()
    app_row = result["application"]
    if app_row is not None and app_row.method == "assisted" and autofill_service.supported_ats(job.url):
        if not autofill_policy.on_approve():
            result["autofill_note"] = "Form pre-fill on approve is off; use 'Pre-fill application form'."
        elif not autofill_runner.playwright_available():
            result["autofill_note"] = autofill_runner.INSTALL_HINT
        else:
            try:
                result["autofill_task"] = autofill_service.start_prefill(job.id)
            except autofill_service.AutofillUnavailable as exc:
                result["autofill_note"] = str(exc)
            except Exception:
                logger.exception(f"Starting the form pre-fill for job {job.id} failed")
                result["autofill_note"] = "Could not start the form pre-fill."
    return result


def _screenshot_url(app_row: models.Application, payload: dict) -> Optional[str]:
    return f"/api/applications/{app_row.id}/screenshot" if payload.get("screenshot") else None


def application_out(app_row: Optional[models.Application], job: Optional[models.Job] = None) -> Optional[dict]:
    if app_row is None:
        return None
    try:
        payload = json.loads(app_row.payload_summary) if app_row.payload_summary else {}
    except ValueError:
        payload = {}
    # Never expose server file-system paths; the screenshot is served by its own endpoint.
    public = {k: v for k, v in payload.items() if k not in ("screenshot", "screenshot_after_submit")}
    out = {
        "id": app_row.id, "job_id": app_row.job_id, "method": app_row.method, "status": app_row.status,
        "dry_run": bool(app_row.dry_run), "payload_summary": public, "error": app_row.error,
        "outcome": apply_service.describe(app_row, payload),
        "resume_kind": payload.get("resume_kind"),
        "resume_file": payload.get("resume_file") or payload.get("attachment"),
        "screenshot_url": _screenshot_url(app_row, payload),
        "created_at": app_row.created_at.isoformat() if app_row.created_at else None,
        "updated_at": app_row.updated_at.isoformat() if app_row.updated_at else None,
    }
    if job is not None:
        out.update(job_title=job.title, job_company=job.company, job_url=job.url, job_source=job.source,
                   cover_letter=job.cover_letter if app_row.method in ("assisted", "autofill", "email") else None)
    return out


def decide(db: Session, job: models.Job, decision: str, channel: str = "dashboard") -> dict:
    """Approve or skip `job` (decision: "approved" / "skipped"). Repeating the current decision changes nothing."""
    outcome = record_decision(db, job, decision, channel=channel)
    extra = after_approval(db, job) if outcome.changed and decision == "approved" else {}
    application = extra.get("application")
    db.refresh(job)
    app_out = application_out(application, job)
    if decision == "approved":
        if not outcome.changed:
            message = "This job was already approved; nothing was repeated."
        elif app_out:
            message = app_out["outcome"]
        else:
            message = "Approved, but the apply step could not run (see the server log)."
    else:
        message = ("Skipped: the job is hidden from your top matches and counted as 'not interested' for score "
                   "tuning. Nothing was sent." if outcome.changed else "This job was already skipped.")
    return {"job": schemas.JobResponse.model_validate(job).model_dump(mode="json"), "changed": outcome.changed,
            "application": app_out, "message": message,
            "tailored_resume": extra.get("tailored_resume"), "tailor_error": extra.get("tailor_error"),
            "autofill_task": extra.get("autofill_task"), "autofill_note": extra.get("autofill_note")}
