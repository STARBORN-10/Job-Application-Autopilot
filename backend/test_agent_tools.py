"""
Offline tests for the assistant's tool layer (services/agent/tools.py): the registry and its JSON schemas,
search / details / score explanation / stats / applications, the approval guard on tools that change something,
the Approve / Cancel card text, per-user isolation, bad arguments and unexpected failures (never raised).
"""
import os
import sys
import threading
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, use_temp_database

use_temp_database()
os.environ["AUTO_TAILOR_ON_APPROVE"] = "false"   # no LLM call during approve

from sqlalchemy.orm import sessionmaker

import crud, models, schemas, tenancy
import db_migrations
from database import engine
from services.agent import tools
from services.agent.tools import ToolContext, run_tool, describe_action

db_migrations.upgrade_database(engine)
Session = sessionmaker(bind=engine)

BREAKDOWN = {
    "version": 2, "total": 7.6,
    "parts": {
        "skills": {"value": 0.8, "weight": 40, "points": 3.2, "raw": 0.8, "confidence": "high"},
        "role": {"value": 0.9, "weight": 25, "points": 2.25, "matched_role": "Backend Developer"},
        "experience": {"value": 1.0, "weight": 15, "points": 1.5, "detail": "fresher friendly"},
        "preferences": {"value": 0.5, "weight": 10, "points": 0.5, "detail": "location partly fits"},
        "freshness": {"value": 1.0, "weight": 10, "points": 1.0, "detail": "posted 2 days ago"},
    },
    "matched_skills": ["python", "fastapi"], "missing_skills": ["kubernetes"],
    "nice_to_have_matched": [], "nice_to_have_missing": ["go"], "confidence": "high",
    "description_quality": "full", "cap": None,
}


def add_job(db, title, company, location, score, description="", breakdown=None, decision=None):
    job = crud.create_job(db, schemas.JobCreate(title=title, company=company, location=location, score=score,
                                                url=f"https://jobs.example.in/{title.replace(' ', '-')}-{company}",
                                                description=description, cover_letter="Dear team, ..."))
    if breakdown is not None:
        import json
        job.score_breakdown = json.dumps(breakdown)
    if decision:
        job.approval_status = decision
    db.commit()
    return job


def run():
    check = Checker("RUNNING OFFLINE ASSISTANT TOOL TESTS")
    db = Session()
    ctx = ToolContext(db=db, user_id=None)

    check.section("1. Registry and JSON schemas")
    names = [t.name for t in tools.list_tools()]
    check(len(names) == 9 and len(set(names)) == 9, "9 tools with unique names")
    write = {t.name for t in tools.list_tools() if t.needs_approval}
    check(write == {"tailor_resume", "approve_job", "skip_job", "find_new_jobs"}, "Exactly the 4 changing tools need approval")
    check([t.name for t in tools.list_tools(read_only=True)] ==
          ["search_jobs", "get_job_details", "explain_score", "get_pipeline_stats", "list_applications"],
          "read_only=True lists only the 5 read-only tools")
    schema = tools.TOOLS["search_jobs"].args_model.model_json_schema()
    check({"query", "location", "min_score", "decision", "sort", "limit"} <= set(schema["properties"]),
          "search_jobs schema has every argument")
    check("70% means 7" in schema["properties"]["min_score"]["description"], "Score scale explained to the LLM")
    check(all(t.description and t.args_model.model_json_schema() for t in tools.list_tools()), "Every tool has a description and schema")
    check(all(t.describe is not None for t in tools.list_tools() if t.needs_approval), "Every changing tool has an approval card")

    check.section("2. search_jobs")
    j1 = add_job(db, "Python Backend Engineer", "Acme", "Pune, India", 8.4, "Python, FastAPI and PostgreSQL", BREAKDOWN)
    j2 = add_job(db, "Backend Developer", "Beta", "Bengaluru", 6.2, "Java and Spring Boot")
    j3 = add_job(db, "Data Analyst", "Gamma", "Pune", 7.1, "SQL and Excel; some python")
    j4 = add_job(db, "Python Developer", "Delta", "Remote", 9.0, "Django", decision="skipped")
    res = run_tool("search_jobs", {}, ctx)
    check(res["total_matches"] == 3 and [j["id"] for j in res["jobs"]] == [j1.id, j3.id, j2.id],
          "Default: best score first, skipped jobs left out")
    res = run_tool("search_jobs", {"query": "python"}, ctx)
    check({j["id"] for j in res["jobs"]} == {j1.id, j3.id}, "Query matches title or description (case-insensitive)")
    res = run_tool("search_jobs", {"query": "python backend"}, ctx)
    check([j["id"] for j in res["jobs"]] == [j1.id], "Every query word must match")
    res = run_tool("search_jobs", {"location": "pune", "min_score": 7.5}, ctx)
    check([j["id"] for j in res["jobs"]] == [j1.id], "Location and minimum score filters")
    res = run_tool("search_jobs", {"decision": "skipped"}, ctx)
    check([j["id"] for j in res["jobs"]] == [j4.id], "decision='skipped' shows skipped jobs")
    res = run_tool("search_jobs", {"sort": "newest", "limit": 2}, ctx)
    check(res["showing"] == 2 and res["total_matches"] == 3 and res["jobs"][0]["id"] == j3.id, "Newest first and limit")
    res = run_tool("search_jobs", {"query": "100%_off"}, ctx)
    check(res["total_matches"] == 0, "Wildcard characters in the query are matched literally")
    check(set(res) >= {"total_matches", "showing", "score_scale", "jobs"}, "Result shape")

    check.section("3. get_job_details and explain_score")
    long_job = add_job(db, "ML Engineer", "Epsilon", "Mumbai", 5.0, "word " * 1000)
    d = run_tool("get_job_details", {"job_id": long_job.id}, ctx)
    check(len(d["description"]) <= tools.DESCRIPTION_CHARS and d["description"].endswith("…"), "Long description shortened")
    d = run_tool("get_job_details", {"job_id": j1.id}, ctx)
    check(d["matched_skills"] == ["python", "fastapi"] and d["missing_skills"] == ["kubernetes"] and d["has_cover_letter"],
          "Skills from the score breakdown")
    check(run_tool("get_job_details", {"job_id": 99999}, ctx) == {"error": "There is no job with id 99999 in your list."},
          "Unknown job id -> clear error, not an exception")
    e = run_tool("explain_score", {"job_id": j1.id}, ctx)
    parts = {p["part"]: p for p in e["parts"]}
    check(e["score"] == 7.6 and set(parts) == {"skills", "role", "experience", "preferences", "freshness"}, "All five parts")
    check(parts["skills"]["max_points"] == 4.0 and parts["skills"]["points"] == 3.2, "max_points = weight / 10")
    check(parts["preferences"]["details"]["detail"] == "location partly fits", "Part details kept")
    check(e["missing_skills"] == ["kubernetes"] and e["nice_to_have_missing"] == ["go"], "Missing skills listed")
    e = run_tool("explain_score", {"job_id": j2.id}, ctx)
    check(e["parts"] is None and "no score breakdown" in e["explanation"], "Old job without breakdown handled")
    check("do not invent" in e["note"], "...with a note telling the LLM not to invent a breakdown")

    check.section("4. get_pipeline_stats and list_applications")
    s = run_tool("get_pipeline_stats", {}, ctx)
    check(s["total_jobs"] == 5 and s["decisions"] == {"pending": 4, "skipped": 1}, "Totals and decisions")
    check(s["search_running"] is False and "jobs_found_last_30_days" in s, "Search status and recent count")
    check(run_tool("list_applications", {}, ctx) == {"count": 0, "applications": []}, "No applications yet")

    check.section("5. Approval guard")
    res = run_tool("skip_job", {"job_id": j2.id}, ctx)
    db.refresh(j2)
    check(res.get("needs_approval") is True and j2.approval_status == "pending",
          "Changing tool refused without approval; nothing changed")
    card = describe_action("skip_job", {"job_id": j2.id}, ctx)
    check(card["tool"] == "skip_job" and card["title"] == f"Skip job #{j2.id}" and "Backend Developer at Beta" in card["summary"]
          and any("Nothing is sent" in s for s in card["steps"]), "Skip card explains what will happen")
    res = run_tool("skip_job", {"job_id": j2.id}, ctx, approved=True)
    db.refresh(j2)
    decision = db.query(models.JobDecision).filter(models.JobDecision.job_id == j2.id).one()
    check(res["changed"] and j2.approval_status == "skipped" and decision.channel == "assistant",
          "Approved skip runs and is recorded with channel 'assistant'")
    res = run_tool("skip_job", {"job_id": j2.id}, ctx, approved=True)
    check(res["changed"] is False and "already skipped" in res["message"], "Repeating a decision changes nothing")

    card = describe_action("approve_job", {"job_id": j1.id}, ctx)
    check(card["title"] == f"Approve job #{j1.id}" and any("NOT sent" in s or "Assisted apply" in s for s in card["steps"]),
          "Approve card uses the same preview as the dashboard (dry run explained)")
    res = run_tool("approve_job", {"job_id": j1.id}, ctx, approved=True)
    db.refresh(j1)
    check(res["changed"] and j1.approval_status == "approved" and res["application"] is not None
          and res["application"]["dry_run"] is True, "Approve runs the safe (dry-run) apply step")
    apps = run_tool("list_applications", {}, ctx)
    check(apps["count"] == 1 and apps["applications"][0]["job_id"] == j1.id
          and apps["applications"][0]["job_title"] == "Python Backend Engineer", "Application listed with its job")
    check(run_tool("list_applications", {"status": "no_such_status"}, ctx)["count"] == 0, "Status filter")

    res = run_tool("tailor_resume", {"job_id": j3.id}, ctx, approved=True)
    check("error" in res and "resume" in res["error"].lower(), "Tailoring without a resume -> friendly error")
    card = describe_action("approve_job", {"job_id": 99999}, ctx)
    check("no job with id 99999" in card.get("error", ""), "Approval card for an unknown job reports the problem")

    check.section("6. find_new_jobs")
    ran = threading.Event()
    with patch("services.agent.tools.pipeline_service.run_automation_pipeline", side_effect=lambda **kw: ran.set()):
        res = run_tool("find_new_jobs", {}, ctx, approved=True)
        check(res["status"] == "started" and ran.wait(5), "Search started in the background")
        res = run_tool("find_new_jobs", {}, ctx, approved=True)
        check("error" in res and "wait" in res["error"], "Second start within the cooldown is refused")
    from services.progress import progress
    check(not progress.is_active(), "Progress panel never left spinning after the run")

    check.section("7. Bad input and failures never raise")
    res = run_tool("search_jobs", {"min_score": 15}, ctx)
    check(res["error"].startswith("Invalid arguments for search_jobs") and "min_score" in res["error"], "Out-of-range argument")
    res = run_tool("get_job_details", {}, ctx)
    check("job_id" in res["error"], "Missing required argument")
    check("Unknown tool" in run_tool("delete_everything", {}, ctx)["error"], "Unknown tool name")
    with patch("services.agent.tools.crud.get_job", side_effect=RuntimeError("db down")):
        res = run_tool("get_job_details", {"job_id": j1.id}, ctx)
    check(res == {"error": "The get_job_details tool failed unexpectedly. Please try again later."},
          "Unexpected exception -> generic error (details only in the server log)")

    check.section("8. Per-user isolation")
    other = tenancy.set_tenant(Session(), 2)
    theirs = add_job(other, "Secret Python Role", "Other Co", "Pune", 9.9).id
    other.close()
    check(run_tool("get_job_details", {"job_id": theirs}, ctx).get("error", "").startswith("There is no job"),
          "Another user's job is invisible")
    check(all(j["id"] != theirs for j in run_tool("search_jobs", {"query": "python", "limit": 20}, ctx)["jobs"]),
          "Another user's job never appears in search")
    check(run_tool("skip_job", {"job_id": theirs}, ctx, approved=True).get("error", "").startswith("There is no job"),
          "Another user's job cannot be changed")
    with tools.tool_context(2) as ctx2:
        res = run_tool("search_jobs", {"query": "python"}, ctx2)
        check([j["id"] for j in res["jobs"]] == [theirs], "tool_context(2) sees only user 2's jobs")

    db.close()
    check.done("ASSISTANT TOOL")


if __name__ == "__main__":
    run()
