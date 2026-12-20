"""
Offline tests for the assistant chat API (routes_chat.py): the SSE event stream, new and continued conversations,
the conversation list, Approve / Cancel over HTTP (with the admin key rule), validation, "assistant unavailable",
the per-user rate limit, one turn at a time per conversation, deleting conversations and their memory, and
errors while streaming. The LLM is the scripted fake model, so no key or network is needed.
"""
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, use_temp_database

use_temp_database()
os.environ["AUTO_TAILOR_ON_APPROVE"] = "false"

from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy.orm import sessionmaker

import crud, schemas
import db_migrations
import routes_chat
from database import engine
from main import app
from services.agent import conversations as conv_store
from services.agent import graph as agent_graph
from services.agent.graph import Assistant
from agent_test_utils import ScriptedModel, answer_from, call

db_migrations.upgrade_database(engine)
Session = sessionmaker(bind=engine)
client = TestClient(app)


def sse_events(response) -> list[dict]:
    """Parse an SSE body into its event dicts (checking that the event name matches the data's type)."""
    events = []
    for block in response.text.strip().split("\n\n"):
        lines = block.split("\n")
        name, data = lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: "))
        assert name == data["type"], f"event name {name} != data type {data['type']}"
        events.append(data)
    return events


def use_model(*script) -> ScriptedModel:
    model = ScriptedModel(script=list(script))
    agent_graph._assistant = Assistant(model=model, checkpointer=InMemorySaver())
    routes_chat.rate_limiter._hits.clear()
    return model


def send(message, conversation_id=None, **extra):
    body = {"message": message, **extra}
    if conversation_id:
        body["conversation_id"] = conversation_id
    return client.post("/api/chat/messages", json=body)


def run():
    check = Checker("RUNNING OFFLINE CHAT API TESTS")
    db = Session()
    job_id = crud.create_job(db, schemas.JobCreate(title="Python Backend Engineer", company="Acme", location="Pune",
                                                   score=8.4, url="https://jobs.example.in/acme",
                                                   description="Python", cover_letter="Hi")).id
    db.close()

    check.section("1. Status")
    status = client.get("/api/chat/status").json()
    check(status["available"] is False and "free tiers" in status["message"], "No keys in tests -> not available, with a hint")
    check(len(status["tools"]) == 9 and sum(t["needs_approval"] for t in status["tools"]) == 4, "Tool list with approval flags")

    check.section("2. New conversation: streamed events")
    model = use_model(call("search_jobs", {"query": "python"}, "c1"),
                      answer_from("c1", lambda r: f"You have {r['total_matches']} Python job."))
    res = send("Any python jobs?")
    check(res.status_code == 200 and res.headers["content-type"].startswith("text/event-stream"), "200 text/event-stream")
    check(res.headers.get("cache-control") == "no-cache" and res.headers.get("x-accel-buffering") == "no",
          "No caching / proxy buffering headers")
    events = sse_events(res)
    check([e["type"] for e in events] == ["conversation", "tool_call", "tool_result", "done"], "Event order")
    cid = events[0]["conversation_id"]
    check(events[0]["new"] is True and len(cid) == 32, "conversation event carries the new id")
    check(events[-1]["reply"] == "You have 1 Python job." and events[-1]["pending_approval"] is None, "Final reply")

    check.section("3. Conversation list and history")
    listed = client.get("/api/chat/conversations").json()
    check(len(listed) == 1 and listed[0]["id"] == cid and listed[0]["title"] == "Any python jobs?", "Listed with its title")
    model.script.append(lambda m: AIMessage(content=f"users={sum(isinstance(x, HumanMessage) for x in m)}"))
    events = sse_events(send("And remote ones?", cid))
    check(events[0]["new"] is False and events[-1]["reply"] == "users=2", "Continuing a conversation keeps memory")
    detail = client.get(f"/api/chat/conversations/{cid}").json()
    check([m["role"] for m in detail["messages"]] == ["user", "assistant", "user", "assistant"]
          and detail["pending_approval"] is None and detail["title"] == "Any python jobs?", "GET conversation")
    check(client.get("/api/chat/conversations/unknown123").status_code == 404, "Unknown conversation -> 404")

    check.section("4. Approve / Cancel over HTTP")
    model.script.extend([call("skip_job", {"job_id": job_id}, "s1"),
                         answer_from("s1", lambda r: "Skipped it." if r.get("changed") else "Not skipped")])
    events = sse_events(send("Skip the Acme job", cid))
    done = events[-1]
    check([e["type"] for e in events][-2:] == ["approval_required", "done"] and done["reply"] == ""
          and done["pending_approval"][0]["tool"] == "skip_job", "Stream ends waiting for approval")
    check(client.get(f"/api/chat/conversations/{cid}").json()["pending_approval"][0]["id"] == "s1",
          "Waiting card visible after a page reload")
    os.environ["ADMIN_API_KEY"] = "admin-secret"
    try:
        res = client.post(f"/api/chat/conversations/{cid}/approval", json={"approved": True})
        check(res.status_code == 401, "Approval without X-Admin-Key refused when ADMIN_API_KEY is set")
        res = client.post(f"/api/chat/conversations/{cid}/approval", json={"approved": True},
                          headers={"X-Admin-Key": "admin-secret"})
        events = sse_events(res)
        check(res.status_code == 200 and events[-1]["reply"] == "Skipped it.", "Approved with the admin key -> action runs")
    finally:
        os.environ["ADMIN_API_KEY"] = ""
    db = Session()
    check(crud.get_job(db, job_id).approval_status == "skipped", "Job really skipped")
    db.close()
    res = client.post(f"/api/chat/conversations/{cid}/approval", json={"approved": True})
    check(res.status_code == 409 and "no action waiting" in res.json()["detail"], "Nothing waiting -> 409")
    res = client.post(f"/api/chat/conversations/{cid}/approval", json={})
    check(res.status_code == 422, "Empty approval body -> 422")

    check.section("5. Validation")
    check(send("").status_code == 422, "Empty message -> 422")
    check(send("x" * 2001).status_code == 422, "Too long message -> 422")
    check(send("hi", "bad id!").status_code == 422, "Bad conversation id -> 422")
    check(client.post("/api/chat/conversations/bad id!/approval", json={"approved": True}).status_code == 422,
          "Bad conversation id on approval -> 422")
    model.script.append(lambda m: AIMessage(content="ok"))
    check(sse_events(send("   hi   "))[-1]["reply"] == "ok", "Message is trimmed")

    check.section("6. Assistant unavailable (no free-tier key)")
    agent_graph._assistant = Assistant(checkpointer=InMemorySaver())
    res = send("hello")
    check(res.status_code == 503 and "free tiers" in res.json()["detail"], "503 with a helpful message")

    check.section("7. Rate limit and one turn at a time")
    os.environ["ASSISTANT_MAX_TURNS_PER_MINUTE"] = "2"
    try:
        model = use_model(lambda m: AIMessage(content="1"), lambda m: AIMessage(content="2"))
        send("one"), send("two")
        res = send("three")
        check(res.status_code == 429 and int(res.headers["Retry-After"]) > 0, "Third message in a minute -> 429 Retry-After")
    finally:
        os.environ.pop("ASSISTANT_MAX_TURNS_PER_MINUTE")
    model = use_model(lambda m: AIMessage(content="later"))
    agent_graph._assistant._busy[agent_graph.thread_key(None, "busy1")] = time.monotonic()
    res = send("hello", "busy1")
    check(res.status_code == 409 and "still answering" in res.json()["detail"], "Same conversation busy -> 409")
    agent_graph._assistant._busy[agent_graph.thread_key(None, "busy1")] = time.monotonic() - 1000
    check(sse_events(send("hello", "busy1"))[-1]["reply"] == "later", "A stale claim does not block forever")
    check(not agent_graph._assistant._busy, "Claim released after the turn")

    check.section("8. Errors while streaming")
    model = use_model()
    def broken(*args, **kwargs):
        yield {"type": "token", "text": "Hel"}
        raise RuntimeError("boom")
    agent_graph._assistant._events = broken
    events = sse_events(send("hi"))
    check([e["type"] for e in events] == ["conversation", "token", "error"]
          and "went wrong" in events[-1]["message"] and "boom" not in events[-1]["message"],
          "Unexpected failure -> error event (no internal details)")

    check.section("9. Deleting conversations and their memory")
    model = use_model(lambda m: AIMessage(content="a"), lambda m: AIMessage(content="b"))
    cid = sse_events(send("to delete"))[0]["conversation_id"]
    assistant = agent_graph._assistant
    check(len(assistant.history(None, cid)) == 2, "Memory exists")
    check(client.delete(f"/api/chat/conversations/{cid}").json() == {"deleted": cid}, "DELETE conversation")
    check(assistant.history(None, cid) == [] and client.get(f"/api/chat/conversations/{cid}").status_code == 404,
          "Memory and list entry gone")
    check(client.delete(f"/api/chat/conversations/{cid}").status_code == 404, "Deleting again -> 404")

    saved = conv_store.MAX_CONVERSATIONS
    conv_store.MAX_CONVERSATIONS = 2
    try:
        db = Session()
        for item in conv_store.list_conversations(db):
            conv_store.remove(db, item["id"])
        db.close()
        model = use_model(*[lambda m: AIMessage(content="x")] * 3)
        ids = []
        for n in range(3):
            ids.append(sse_events(send(f"chat {n}"))[0]["conversation_id"])
            time.sleep(1.1)   # updated_at has 1-second resolution
        listed = [c["id"] for c in client.get("/api/chat/conversations").json()]
        check(listed == [ids[2], ids[1]], "Only the most recent conversations are kept (newest first)")
        check(agent_graph._assistant.history(None, ids[0]) == [], "Dropped conversation's memory deleted too")
        db = Session()
        routes_chat.forget_all_conversations(db, None)
        db.close()
        check(all(agent_graph._assistant.history(None, i) == [] for i in ids), "forget_all_conversations (account deletion)")
    finally:
        conv_store.MAX_CONVERSATIONS = saved

    check.done("CHAT API")


if __name__ == "__main__":
    run()
