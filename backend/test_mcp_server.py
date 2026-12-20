"""
Offline tests for the MCP server (mcp_server.py): which account it acts for, the tool list and schemas in
read-only and write mode, real MCP calls through an in-memory client (the same protocol Claude Desktop or VS Code
speak), the two-step confirmation for tools that change data, errors reported as isError, per-user isolation and
a clean stdout (stdout carries the protocol).
"""
import asyncio
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, use_temp_database

use_temp_database()
os.environ["AUTH_ENABLED"] = "true"               # accounts on: the server acts for one account
os.environ["AUTO_TAILOR_ON_APPROVE"] = "false"   # no LLM call during approve
os.environ.pop("AUTOPILOT_MCP_USER", None)
os.environ.pop("OWNER_EMAIL", None)

from mcp.shared.memory import create_connected_server_and_client_session
from sqlalchemy.orm import sessionmaker

import auth, crud, models, schemas, tenancy
import db_migrations
from database import engine

import mcp_server

db_migrations.upgrade_database(engine)
Session = sessionmaker(bind=engine)

READ_TOOLS = ["search_jobs", "get_job_details", "explain_score", "get_pipeline_stats", "list_applications"]
WRITE_TOOLS = ["tailor_resume", "approve_job", "skip_job", "find_new_jobs"]


def add_job(user_id, title, company, score, description="Python and FastAPI"):
    db = tenancy.set_tenant(Session(), user_id)
    try:
        job = crud.create_job(db, schemas.JobCreate(title=title, company=company, location="Pune", score=score,
                                                    url=f"https://jobs.example.in/{title.replace(' ', '-')}-{company}",
                                                    description=description))
        return job.id
    finally:
        db.close()


def decision_of(user_id, job_id):
    db = tenancy.set_tenant(Session(), user_id)
    try:
        return db.get(models.Job, job_id).approval_status
    finally:
        db.close()


async def session_calls(server, calls):
    """Run MCP calls through a real client session connected in memory; returns the results in order."""
    results = []
    async with create_connected_server_and_client_session(server) as client:
        for name, args in calls:
            if name == "__list__":
                results.append((await client.list_tools()).tools)
            else:
                results.append(await client.call_tool(name, args))
    return results


def run():
    check = Checker("RUNNING OFFLINE MCP SERVER TESTS")

    check.section("1. Which account the server acts for")
    db = Session()
    try:
        raised = None
        try:
            mcp_server.resolve_user(db)
        except mcp_server.SetupError as exc:
            raised = str(exc)
        check(raised and "No account exists yet" in raised, "No account yet -> clear setup error")
        alice = auth.create_user(tenancy.system_session(db), "alice@example.com", "a-long-password-1").id
        bob = auth.create_user(tenancy.system_session(db), "bob@example.com", "a-long-password-2").id
        check(mcp_server.resolve_user(db) == alice, "Default: the owner account (first account)")
        check(mcp_server.resolve_user(db, "BOB@example.com ") == bob, "AUTOPILOT_MCP_USER email (case and spaces ignored)")
        try:
            mcp_server.resolve_user(db, "nobody@example.com")
            raised = None
        except mcp_server.SetupError as exc:
            raised = str(exc)
        check(raised and "nobody@example.com" in raised, "Unknown email -> setup error naming it")
        os.environ["AUTH_ENABLED"] = "false"
        check(mcp_server.resolve_user(db) is None, "Single-user mode (AUTH_ENABLED=false) -> no user id")
        os.environ["AUTH_ENABLED"] = "true"
    finally:
        db.close()

    check.section("2. Tool list and schemas")
    ro = {t.name: t for t in mcp_server.mcp_tools(allow_writes=False)}
    rw = {t.name: t for t in mcp_server.mcp_tools(allow_writes=True)}
    check(list(ro) == READ_TOOLS, "Read-only mode (default) lists only the 5 read tools")
    check(list(rw) == READ_TOOLS + WRITE_TOOLS, "Write mode lists all 9 tools")
    check(all(t.annotations.readOnlyHint for t in ro.values()), "Read tools are marked readOnlyHint")
    check(not any(rw[n].annotations.readOnlyHint for n in WRITE_TOOLS), "Write tools are not read-only")
    check(rw["approve_job"].annotations.destructiveHint and not rw["skip_job"].annotations.destructiveHint,
          "Only approve_job is marked destructive")
    check(rw["find_new_jobs"].annotations.openWorldHint, "find_new_jobs is marked as reaching outside (job sites)")
    check(all("confirm" in rw[n].inputSchema["properties"] for n in WRITE_TOOLS), "Write tools take a confirm flag")
    check("confirm" not in rw["search_jobs"].inputSchema["properties"], "Read tools have no confirm flag")
    check(all(t.inputSchema["type"] == "object" and "title" not in t.inputSchema for t in rw.values()),
          "Schemas are clean JSON objects")
    check(ro["search_jobs"].inputSchema["properties"]["limit"]["maximum"] == 20, "Argument limits are in the schema")

    check.section("3. Real MCP calls (in-memory client)")
    j1 = add_job(alice, "Python Backend Engineer", "Acme", 8.4)
    j2 = add_job(alice, "Data Analyst", "Gamma", 6.1, "SQL and Excel")
    secret = add_job(bob, "Secret Python Role", "Other Co", 9.9)
    server = mcp_server.build_server(alice, allow_writes=False)
    listed, found, details, missing, too_big, hidden = asyncio.run(session_calls(server, [
        ("__list__", None),
        ("search_jobs", {"query": "python"}),
        ("get_job_details", {"job_id": j1}),
        ("get_job_details", {"job_id": 99999}),
        ("search_jobs", {"limit": 100}),
        ("skip_job", {"job_id": j1, "confirm": True}),
    ]))
    check([t.name for t in listed] == READ_TOOLS, "Client sees the read-only tool list")
    check(not found.isError and [j["id"] for j in found.structuredContent["jobs"]] == [j1],
          "search_jobs returns structured results")
    check('"Python Backend Engineer"' in found.content[0].text, "...and the same data as JSON text for any client")
    check(details.structuredContent["title"] == "Python Backend Engineer", "get_job_details works")
    check(missing.isError and "no job with id 99999" in missing.content[0].text, "Tool errors come back as isError")
    check(too_big.isError and "validation" in too_big.content[0].text.lower(), "Out-of-range arguments rejected")
    check(hidden.isError and decision_of(alice, j1) == "pending", "Write tool refused in read-only mode; nothing changed")

    check.section("4. Two-step confirmation for changes")
    server = mcp_server.build_server(alice, allow_writes=True)
    preview, = asyncio.run(session_calls(server, [("skip_job", {"job_id": j2})]))
    data = preview.structuredContent
    check(not preview.isError and data["status"] == "needs_confirmation", "First call only returns a preview")
    check(data["action"]["title"] == f"Skip job #{j2}" and data["action"]["steps"], "Preview has the approval card")
    check("confirm=true" in data["next_step"], "Preview tells the client how to confirm")
    check(decision_of(alice, j2) == "pending", "Preview changed nothing")
    done, again = asyncio.run(session_calls(server, [("skip_job", {"job_id": j2, "confirm": True}),
                                                     ("skip_job", {"job_id": j2, "confirm": True})]))
    check(not done.isError and done.structuredContent["changed"] and decision_of(alice, j2) == "skipped",
          "confirm=true runs the action")
    check(again.structuredContent["changed"] is False, "Repeating it changes nothing")
    bad_preview, = asyncio.run(session_calls(server, [("approve_job", {"job_id": 99999})]))
    check(bad_preview.isError and "no job" in bad_preview.content[0].text, "Preview of a missing job is an error")

    check.section("5. Per-user isolation")
    mine, theirs, change = asyncio.run(session_calls(server, [
        ("search_jobs", {"query": "secret"}),
        ("get_job_details", {"job_id": secret}),
        ("skip_job", {"job_id": secret, "confirm": True}),
    ]))
    check(mine.structuredContent["total_matches"] == 0, "Another user's job never appears in search")
    check(theirs.isError and change.isError and decision_of(bob, secret) == "pending",
          "Another user's job can't be read or changed")
    bobs, = asyncio.run(session_calls(mcp_server.build_server(bob), [("search_jobs", {})]))
    check([j["id"] for j in bobs.structuredContent["jobs"]] == [secret], "A server for Bob sees only Bob's jobs")

    check.section("6. Clean stdout (it carries the protocol)")
    proc = subprocess.run([sys.executable, "-W", "ignore", "mcp_server.py", "--check"], cwd=Path(__file__).parent,
                          capture_output=True, text=True, env={**os.environ, "AUTOPILOT_MCP_ALLOW_WRITES": "true"})
    check(proc.returncode == 0 and proc.stdout == "", "--check writes nothing to stdout")
    check("Acting for account" in proc.stderr and "approve_job" in proc.stderr, "--check reports on stderr")
    proc = subprocess.run([sys.executable, "-W", "ignore", "mcp_server.py", "--check"], cwd=Path(__file__).parent,
                          capture_output=True, text=True, env={**os.environ, "AUTOPILOT_MCP_USER": "ghost@example.com"})
    check(proc.returncode == 1 and "ghost@example.com" in proc.stderr and proc.stdout == "",
          "Setup error -> exit code 1 with the reason on stderr")

    check.done("MCP SERVER")


if __name__ == "__main__":
    run()
