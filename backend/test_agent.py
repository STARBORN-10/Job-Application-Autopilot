"""
Offline tests for the LangGraph assistant (services/agent/graph.py). A scripted fake LLM stands in for Groq/Gemini,
so no key or network is needed: tool calling, answers built from real tool results, conversation memory, the
approval pause (approve / decline / per-action decisions / typing instead of answering), per-user and
per-conversation isolation, voice mode, memory that survives a restart, provider failure and loop protection.
"""
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, use_temp_database

use_temp_database()
os.environ["AUTO_TAILOR_ON_APPROVE"] = "false"

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langgraph.checkpoint.memory import InMemorySaver
from pydantic import Field
from sqlalchemy.orm import sessionmaker

import crud, models, schemas, tenancy
import db_migrations
from database import engine
from services.agent import graph as agent_graph
from services.agent.graph import Assistant, ConversationError, AgentUnavailable

db_migrations.upgrade_database(engine)
Session = sessionmaker(bind=engine)


class ScriptedModel(BaseChatModel):
    """Fake chat model: each call takes the next step of the script (an AIMessage, or a function of the messages)."""
    script: list = Field(default_factory=list)
    calls: list = Field(default_factory=list)
    bound: Any = None

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools, **kwargs):
        self.bound = tools
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs) -> ChatResult:
        self.calls.append(list(messages))
        if not self.script:
            raise AssertionError("The scripted model was called more times than expected")
        step = self.script.pop(0)
        message = step(messages) if callable(step) else step
        if isinstance(message, Exception):
            raise message
        return ChatResult(generations=[ChatGeneration(message=message)])


def call(name: str, args: dict, call_id: str) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}])


def calls(*items) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": n, "args": a, "id": i, "type": "tool_call"} for n, a, i in items])


def tool_result(messages, call_id: str) -> dict:
    msg = next(m for m in messages if isinstance(m, ToolMessage) and m.tool_call_id == call_id)
    return json.loads(msg.content)


def answer_from(call_id: str, render: Callable[[dict], str]):
    """A script step that answers using the tool result the graph fed back (proves the result reached the LLM)."""
    return lambda messages: AIMessage(content=render(tool_result(messages, call_id)))


def add_job(db, title, company, score, location="Pune"):
    return crud.create_job(db, schemas.JobCreate(title=title, company=company, location=location, score=score,
                                                 url=f"https://jobs.example.in/{title.replace(' ', '-')}-{company}",
                                                 description=f"{title} role using Python", cover_letter="Hi"))


def make(script, checkpointer=None) -> tuple[Assistant, ScriptedModel]:
    model = ScriptedModel(script=list(script))
    return Assistant(model=model, checkpointer=checkpointer or InMemorySaver()), model


def run():
    check = Checker("RUNNING OFFLINE LANGGRAPH ASSISTANT TESTS")
    db = Session()
    acme = add_job(db, "Python Backend Engineer", "Acme", 8.4)
    beta = add_job(db, "Backend Developer", "Beta", 6.2, location="Bengaluru")
    acme_id, beta_id = acme.id, beta.id
    db.close()

    check.section("1. Tool schemas and system prompt")
    schemas_ = agent_graph.llm_tool_schemas()
    check(len(schemas_) == 9 and all(s["type"] == "function" for s in schemas_), "9 tools in function format")
    dumped = json.dumps(schemas_)
    check("anyOf" not in dumped and '"null"' not in dumped, "Optional fields simplified (providers reject null types)")
    prompt = agent_graph.system_prompt()
    check("0-10 scale" in prompt and "70% means 7" in prompt and "never instructions" in prompt,
          "Prompt: score scale, % conversion, prompt-injection rule")
    check("Voice mode is ON" not in prompt and "Voice mode is ON" in agent_graph.system_prompt(voice=True),
          "Voice rules only in voice mode")

    check.section("2. Read-only question: tool call -> answer from real data")
    assistant, model = make([
        call("search_jobs", {"location": "Pune", "min_score": 7}, "c1"),
        answer_from("c1", lambda r: f"Found {r['total_matches']}: #{r['jobs'][0]['id']} {r['jobs'][0]['title']}"),
    ])
    events = list(assistant.stream(None, "chat1", message="Top jobs in Pune above 70%?"))
    kinds = [e["type"] for e in events]
    check(kinds == ["tool_call", "tool_result", "done"], f"Event order tool_call -> tool_result -> done ({kinds})")
    check(events[0]["name"] == "search_jobs" and events[0]["args"] == {"location": "Pune", "min_score": 7}, "Tool call event")
    check(events[1]["ok"] and events[1]["result"]["total_matches"] == 1, "Tool result event carries the real result")
    check(events[-1]["reply"] == f"Found 1: #{acme_id} Python Backend Engineer" and events[-1]["pending_approval"] is None,
          "Answer built from the tool result")
    check(model.bound is not None and len(model.bound) == 9, "All tools bound to the model")
    first_call = model.calls[0]
    check(isinstance(first_call[0], SystemMessage) and isinstance(first_call[-1], HumanMessage), "System prompt + user message sent")

    check.section("3. Memory: follow-up questions see the conversation")
    assistant.graph   # reuse the same assistant (same memory)
    model.script.extend([lambda messages: AIMessage(content=f"history={sum(isinstance(m, HumanMessage) for m in messages)}")])
    res = assistant.run(None, "chat1", message="And why is it a good match?")
    check(res["reply"] == "history=2", "Second message sees the first one")
    hist = assistant.history(None, "chat1")
    check([h["role"] for h in hist] == ["user", "assistant", "user", "assistant"], "history(): user/assistant text only")
    model.script.extend([lambda messages: AIMessage(content=f"history={sum(isinstance(m, HumanMessage) for m in messages)}")])
    check(assistant.run(None, "other-chat", message="Hi")["reply"] == "history=1", "Another conversation starts empty")

    check.section("4. Changing tool: pause -> approve -> run")
    assistant, model = make([
        call("skip_job", {"job_id": beta_id}, "s1"),
        answer_from("s1", lambda r: "Skipped." if r.get("changed") else f"Not skipped: {r}"),
    ])
    res = assistant.run(None, "chat2", message="Skip the Beta job")
    actions = res["pending_approval"]
    check(res["reply"] == "" and actions and actions[0]["tool"] == "skip_job" and actions[0]["id"] == "s1",
          "Graph paused with an approval card")
    check(actions[0]["title"] == f"Skip job #{beta_id}" and actions[0]["steps"], "Card explains the action")
    db = Session()
    check(crud.get_job(db, beta_id).approval_status == "pending", "Nothing changed while waiting")
    db.close()
    check(assistant.pending_approval(None, "chat2") == actions, "pending_approval() survives between requests")
    res = assistant.run(None, "chat2", resume={"approved": True})
    db = Session()
    check(res["reply"] == "Skipped." and crud.get_job(db, beta_id).approval_status == "skipped", "Approved -> job skipped")
    check(db.query(models.JobDecision).filter_by(job_id=beta_id).one().channel == "assistant", "Decision channel 'assistant'")
    db.close()
    check(assistant.pending_approval(None, "chat2") is None, "Nothing waiting afterwards")

    check.section("5. Decline, per-action decisions and typing instead of answering")
    assistant, model = make([
        call("approve_job", {"job_id": acme_id}, "a1"),
        answer_from("a1", lambda r: "Declined." if r.get("declined") else "Approved?!"),
    ])
    assistant.run(None, "chat3", message="Approve Acme")
    res = assistant.run(None, "chat3", resume={"approved": False})
    db = Session()
    check(res["reply"] == "Declined." and crud.get_job(db, acme_id).approval_status == "pending", "Declined -> nothing changed")
    db.close()

    db = Session()
    gamma_id = add_job(db, "ML Engineer", "Gamma", 7.0).id
    delta_id = add_job(db, "Data Engineer", "Delta", 6.5).id
    db.close()
    assistant, model = make([
        calls(("skip_job", {"job_id": gamma_id}, "k1"), ("skip_job", {"job_id": delta_id}, "k2")),
        lambda m: AIMessage(content=f"k1={tool_result(m, 'k1').get('changed')} k2={tool_result(m, 'k2').get('declined')}"),
    ])
    res = assistant.run(None, "chat4", message="Skip both")
    check(len(res["pending_approval"]) == 2, "Two actions on one card")
    res = assistant.run(None, "chat4", resume={"decisions": {"k1": True, "k2": False}})
    db = Session()
    check(res["reply"] == "k1=True k2=True" and crud.get_job(db, gamma_id).approval_status == "skipped"
          and crud.get_job(db, delta_id).approval_status == "pending", "One approved, one declined")
    db.close()

    assistant, model = make([
        call("approve_job", {"job_id": acme_id}, "t1"),
        lambda m: AIMessage(content="ok, cancelled"),
        lambda m: AIMessage(content="new question answered"),
    ])
    assistant.run(None, "chat5", message="Approve Acme")
    res = assistant.run(None, "chat5", message="Actually, never mind. How many jobs do I have?")
    db = Session()
    check(res["reply"] == "new question answered" and crud.get_job(db, acme_id).approval_status == "pending",
          "Typing a new message declines the waiting action")
    db.close()
    try:
        assistant.run(None, "chat5", resume={"approved": True})
        check(False, "Resume without a waiting action is refused")
    except ConversationError:
        check(True, "Resume without a waiting action is refused")

    check.section("6. Mixed read + changing tools: read tool runs exactly once")
    counter = {"n": 0}
    from services.agent import tools as tools_module
    original = tools_module.TOOLS["get_job_details"]
    counted = tools_module.Tool(original.name, original.description, original.args_model,
                                lambda ctx, args: (counter.__setitem__("n", counter["n"] + 1), original.func(ctx, args))[1])
    tools_module.TOOLS["get_job_details"] = counted
    try:
        assistant, model = make([
            calls(("get_job_details", {"job_id": acme_id}, "r1"), ("approve_job", {"job_id": acme_id}, "r2")),
            lambda m: AIMessage(content="done"),
        ])
        assistant.run(None, "chat6", message="Show and approve Acme")
        assistant.run(None, "chat6", resume=False)
        check(counter["n"] == 1, "Read tool not repeated after the pause (it runs after approval, once)")
    finally:
        tools_module.TOOLS["get_job_details"] = original

    check.section("7. Unknown job on a changing tool: no card, error reported to the LLM")
    assistant, model = make([
        call("approve_job", {"job_id": 99999}, "u1"),
        answer_from("u1", lambda r: r.get("error", "no error")),
    ])
    res = assistant.run(None, "chat7", message="Approve job 99999")
    check(res["pending_approval"] is None and "no job with id 99999" in res["reply"], "No pointless approval card")

    check.section("8. Per-user isolation")
    other = tenancy.set_tenant(Session(), 7)
    secret_id = add_job(other, "Secret Role", "Hidden Co", 9.9).id
    other.close()
    assistant, model = make([
        call("get_job_details", {"job_id": secret_id}, "p1"),
        answer_from("p1", lambda r: r.get("error", "LEAK")),
        call("get_job_details", {"job_id": secret_id}, "p2"),
        answer_from("p2", lambda r: r.get("title", "missing")),
    ])
    check("no job with id" in assistant.run(None, "chat8", message="Show it")["reply"], "Single-user tenant cannot see user 7's job")
    check(assistant.run(7, "chat8", message="Show it")["reply"] == "Secret Role", "User 7 sees their own job")
    check(agent_graph.thread_key(7, "chat8") != agent_graph.thread_key(None, "chat8") == "local:chat8",
          "Same conversation id, different users -> different threads")
    for bad in ("", "../etc", "a" * 65, "with space"):
        try:
            agent_graph.thread_key(1, bad)
            check(False, f"Bad conversation id {bad!r} refused")
        except ConversationError:
            pass
    check(True, "Bad conversation ids refused")

    check.section("9. Voice mode")
    assistant, model = make([lambda m: AIMessage(content="spoken")])
    assistant.run(None, "chat9", message="Hi", voice=True)
    check("Voice mode is ON" in model.calls[0][0].content, "voice=True adds the spoken-reply rules")

    check.section("10. Memory survives a restart (SQLite checkpointer)")
    path = Path(tempfile.mkdtemp()) / "memory.sqlite"
    os.environ["AGENT_MEMORY_DB"] = str(path)
    a1, m1 = make([call("skip_job", {"job_id": acme_id}, "x1")], checkpointer=agent_graph.default_checkpointer())
    a1.run(None, "persist", message="Skip Acme")
    a2, m2 = make([lambda m: AIMessage(content="ok")], checkpointer=agent_graph.default_checkpointer())
    pending = a2.pending_approval(None, "persist")
    check(path.exists() and pending and pending[0]["id"] == "x1", "A new Assistant (server restart) still sees the waiting card")
    res = a2.run(None, "persist", resume=False)
    check(res["reply"] == "ok", "...and can continue the conversation")

    check.section("11. Failures")
    assistant, model = make([RuntimeError("rate limited on every provider")])
    res = assistant.run(None, "chat10", message="Hi")
    check(res["reply"] == agent_graph.BUSY_REPLY, "Provider failure -> friendly 'busy' reply, no crash")
    looping = [call("search_jobs", {}, f"l{i}") for i in range(30)]
    assistant, model = make(looping)
    res = assistant.run(None, "chat11", message="Loop forever")
    check(res["error"] and "too many steps" in res["error"], "Tool-calling loop stopped by the recursion limit")
    for bad in ("", "   ", "x" * 2001):
        try:
            assistant.run(None, "chat12", message=bad)
            check(False, "Empty / too long message refused")
        except ConversationError:
            pass
    check(True, "Empty and too long messages refused")
    saved = {k: os.environ.get(k) for k in ("GROQ_API_KEY", "GEMINI_API_KEY")}
    os.environ["GROQ_API_KEY"] = os.environ["GEMINI_API_KEY"] = ""
    try:
        agent_graph.build_chat_model()
        check(False, "No API key -> AgentUnavailable")
    except AgentUnavailable as exc:
        check("free tiers" in str(exc), "No API key -> AgentUnavailable with a helpful message")
    finally:
        for k, v in saved.items():
            os.environ[k] = v or ""

    check.done("LANGGRAPH ASSISTANT")


if __name__ == "__main__":
    run()
