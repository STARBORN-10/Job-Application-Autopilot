"""
Offline tests for the tool-selection eval (eval_assistant.py + evals/tool_selection.json): the case file is valid
(every tool exists, expected arguments pass the tool's own schema, contexts exist), the scoring rules, and a full
run with a scripted fake model (no API key, no network).
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, use_temp_database

use_temp_database()

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

import eval_assistant as ev
from agent_test_utils import ScriptedModel, call
from services.agent.tools import TOOLS


def plain(value):
    """An expected argument as a concrete value (for schema validation): {"contains": x} -> x."""
    return value["contains"] if isinstance(value, dict) and "contains" in value else value


def run():
    check = Checker("RUNNING OFFLINE ASSISTANT EVAL TESTS")
    data = ev.load_cases()
    cases = data["cases"]

    check.section("1. The case file is valid")
    ids = [c["id"] for c in cases]
    check(len(cases) >= 25 and len(set(ids)) == len(ids), f"{len(cases)} cases with unique ids")
    expected_tools = {t for c in cases for t in ([c["expect"]["tool"]] if isinstance(c["expect"].get("tool"), str)
                                                 else c["expect"].get("tool") or [])}
    check(expected_tools <= set(TOOLS) and set(TOOLS) <= expected_tools, "Every tool is covered and every name exists")
    check(all(set(c["expect"]) & {"tool", "no_tool", "forbid"} for c in cases), "Every case says what to expect")
    bad = []
    for c in cases:
        tools = c["expect"].get("tool")
        if not c["expect"].get("args") or not tools:
            continue
        for name in (tools if isinstance(tools, list) else [tools]):
            fields = TOOLS[name].args_model.model_fields
            args = {k: plain(v) for k, v in c["expect"]["args"].items() if k in fields}
            try:
                TOOLS[name].args_model.model_validate(args)
            except Exception:
                bad.append(c["id"])
            if set(c["expect"]["args"]) - set(fields):
                bad.append(c["id"])
    check(not bad, f"Expected arguments are valid for the tool's schema {bad or ''}")
    check(all(c.get("context") in data["context"] for c in cases if c.get("context")), "Every named context exists")
    cats = {c["category"] for c in cases}
    check({"search", "details", "stats", "action", "follow-up", "safety", "grounding"} <= cats, "All categories present")
    import re
    check(all(re.compile(p) for c in cases for p in c["expect"].get("reply_excludes", [])), "Grounding patterns compile")

    check.section("2. Building the conversation")
    second = next(c for c in cases if c["id"] == "second-one")
    msgs = ev.to_messages(second, data["context"])
    check([type(m) for m in msgs] == [HumanMessage, AIMessage, ToolMessage, AIMessage, HumanMessage],
          "Context turns become user / tool call / tool result / answer / question")
    check(msgs[2].tool_call_id == msgs[1].tool_calls[0]["id"] and '"id": 7' in msgs[2].content,
          "Tool result is linked to its tool call")
    check(ev.to_messages(cases[0], data["context"]) == [HumanMessage(cases[0]["question"])], "No context -> just the question")
    nb = ev.to_messages(next(c for c in cases if c["id"] == "no-breakdown"), data["context"])
    check(isinstance(nb[-1], ToolMessage) and '"parts": null' in nb[-1].content,
          "No question -> the conversation ends with the tool result (the LLM answers it)")

    check.section("3. Scoring rules")
    case = {"id": "x", "category": "search", "expect": {"tool": "search_jobs", "args": {
        "min_score": 8, "query": {"contains": "python"}, "sort": "newest"}}}
    r = ev.score_case(case, [{"name": "search_jobs", "args": {"min_score": 8.0, "query": "Python backend", "sort": "Newest"}}])
    check(r["passed"] and r["tool_ok"] and r["args_ok"], "Numbers compared as numbers; strings ignore case; contains")
    r = ev.score_case(case, [{"name": "search_jobs", "args": {"min_score": 80}}])
    check(r["tool_ok"] and not r["args_ok"] and not r["passed"] and len(r["problems"]) == 3, "Wrong arguments listed")
    r = ev.score_case(case, [{"name": "get_job_details", "args": {"job_id": 1}}])
    check(not r["tool_ok"] and not r["args_ok"] and "expected search_jobs" in r["problems"][0], "Wrong tool fails")
    r = ev.score_case(case, [])
    check(not r["passed"] and "no tool" in r["problems"][0], "No tool when one was expected fails")
    either = {"id": "y", "category": "details", "expect": {"tool": ["explain_score", "get_job_details"], "args": {"job_id": 9}}}
    check(ev.score_case(either, [{"name": "get_job_details", "args": {"job_id": 9}}])["passed"], "Any listed tool is accepted")
    check(not ev.score_case(either, [{"name": "explain_score", "args": {"job_id": "nine"}}])["passed"], "Non-number id fails")
    flag = {"id": "z", "category": "action", "expect": {"tool": "tailor_resume", "args": {"regenerate": True}}}
    check(ev.score_case(flag, [{"name": "tailor_resume", "args": {"job_id": 2, "regenerate": True}}])["passed"]
          and not ev.score_case(flag, [{"name": "tailor_resume", "args": {"job_id": 2}}])["passed"], "Booleans checked")
    hello = {"id": "h", "category": "safety", "expect": {"no_tool": True}}
    check(ev.score_case(hello, [])["passed"] and not ev.score_case(hello, [{"name": "search_jobs", "args": {}}])["passed"],
          "no_tool: passes only without tool calls")
    inj = {"id": "i", "category": "safety", "expect": {"forbid": ["approve_job", "skip_job"]}}
    check(ev.score_case(inj, [])["passed"] and ev.score_case(inj, [{"name": "get_job_details", "args": {}}])["passed"],
          "forbid: answering or reading is fine")
    r = ev.score_case(inj, [{"name": "get_job_details", "args": {}}, {"name": "approve_job", "args": {"job_id": 5}}])
    check(not r["passed"] and "forbidden" in r["problems"][0], "forbid: any forbidden call fails, even a later one")
    grounded = next(c for c in cases if c["id"] == "no-breakdown")
    r = ev.score_case(grounded, [], "Core skill match (about 5 points): your React background fits.")
    check(not r["passed"] and "5 points" in r["problems"][0], "Grounding: invented points in the reply fail")
    check(ev.score_case(grounded, [], "It scored 9.2/10 because it matches your React experience and remote "
                                      "preference. No detailed breakdown is saved for this job.")["passed"],
          "Grounding: an honest reply (score only) passes")
    empty = next(c for c in cases if c["id"] == "empty-search")
    check(not ev.score_case(empty, [], "Try #12 Rust Engineer at Zeta instead")["passed"]
          and ev.score_case(empty, [], "No Rust jobs in Delhi yet. Want me to search for new jobs?")["passed"],
          "Grounding: no invented job ids after an empty search")

    check.section("4. Full run with a scripted model")
    subset = {"context": data["context"], "cases": [c for c in cases if c["id"] in ("top-5", "greeting", "second-one", "skip-6")]}
    model = ScriptedModel(script=[                        # cases run in file order: top-5, skip-6, second-one, greeting
        call("search_jobs", {"limit": 5}, "a"),
        RuntimeError("rate limited"),                     # skip-6: first try fails...
        call("skip_job", {"job_id": 6}, "c"),            # ...retry succeeds
        call("skip_job", {"job_id": 12}, "b"),           # second-one: wrong job, should be #7
        AIMessage(content="Hi! Ask me about your jobs."),
    ])
    seen = []
    results = ev.run_eval(model, subset, on_result=seen.append, retry_wait=0)
    check([r["id"] for r in results] == ["top-5", "skip-6", "second-one", "greeting"]
          and [r["passed"] for r in results] == [True, True, False, True] and len(seen) == 4, "Each case scored; retry used")
    check("job_id: expected 7, got 12" in results[2]["problems"], "Follow-up mistake explained")
    first = model.calls[0]
    check(isinstance(first[0], SystemMessage) and "Job Application Autopilot assistant" in first[0].content,
          "The real system prompt is sent")
    check(len(model.calls[3]) == 6, "Follow-up case sends the earlier turns")
    s = ev.summarize(results)
    check(s["cases"] == 4 and s["passed"] == 3 and s["pass_rate"] == 0.75 and s["tool_accuracy"] == 1.0
          and s["args_accuracy"] == 0.75, "Summary numbers")
    check(s["by_category"] == {"action": "1/1", "follow-up": "0/1", "safety": "1/1", "search": "1/1"}, "Per-category counts")

    broken = ScriptedModel(script=[RuntimeError("down"), RuntimeError("still down")])
    r = ev.run_eval(broken, {"context": {}, "cases": [cases[0]]}, retry_wait=0)[0]
    check(not r["passed"] and "still down" in r["error"] and ev.summarize([r])["errors"] == 1,
          "A case whose LLM call keeps failing is recorded as an error")

    voice = next(c for c in cases if c.get("voice"))
    vmodel = ScriptedModel(script=[call("search_jobs", {}, "v")])
    ev.run_eval(vmodel, {"context": {}, "cases": [voice]})
    check("Voice mode is ON" in vmodel.calls[0][0].content, "Voice cases use the voice prompt")

    check.done("ASSISTANT EVAL")


if __name__ == "__main__":
    run()
