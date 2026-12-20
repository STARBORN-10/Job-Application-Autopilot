"""
Tool-selection eval for the assistant: for each question in evals/tool_selection.json, does the LLM pick the right
tool with the right arguments (or correctly use no tool)? It runs ONE LLM step per case with the real system prompt
and tool schemas, and never runs a tool, so nothing in the database is read or changed.

Uses the real (free-tier) LLM, so it needs GROQ_API_KEY or GEMINI_API_KEY and is not part of run_tests.py.
The scoring logic itself is tested offline in test_eval_assistant.py.

    ../.venv/Scripts/python eval_assistant.py                    (all cases, Groq then Gemini fallback)
    ../.venv/Scripts/python eval_assistant.py --provider gemini  (one provider only)
    ../.venv/Scripts/python eval_assistant.py --only skip-6 hinglish --verbose

Results are saved to backend/data/evals/ (not committed). Exit code 1 if the pass rate is below --min-pass.
"""
import argparse
import datetime
import json
import os
import re
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Optional

BACKEND_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND_DIR))

CASES_FILE = BACKEND_DIR / "evals" / "tool_selection.json"
RESULTS_DIR = BACKEND_DIR / "data" / "evals"


# ---------------------------------------------------------------------------
# Cases -> LangChain messages
# ---------------------------------------------------------------------------
def load_cases(path: Path = CASES_FILE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def to_messages(case: dict, contexts: dict) -> list:
    """The conversation the LLM sees: optional earlier turns (a named context), then the question."""
    from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
    messages, pending_ids = [], {}
    for turn in contexts.get(case.get("context"), []) if case.get("context") else []:
        role = turn["role"]
        if role == "user":
            messages.append(HumanMessage(turn["content"]))
        elif role == "assistant" and turn.get("tool_calls"):
            calls = []
            for c in turn["tool_calls"]:
                call_id = f"call_{uuid.uuid4().hex[:8]}"
                pending_ids[c["name"]] = call_id
                calls.append({"name": c["name"], "args": c["args"], "id": call_id, "type": "tool_call"})
            messages.append(AIMessage(content="", tool_calls=calls))
        elif role == "assistant":
            messages.append(AIMessage(turn["content"]))
        elif role == "tool":
            messages.append(ToolMessage(json.dumps(turn["content"]), tool_call_id=pending_ids[turn["name"]],
                                        name=turn["name"]))
    if case.get("question"):              # no question: the LLM answers right after the context's last tool result
        messages.append(HumanMessage(case["question"]))
    return messages


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------
def _matches(expected: Any, actual: Any) -> bool:
    if isinstance(expected, dict) and "contains" in expected:
        return isinstance(actual, str) and str(expected["contains"]).lower() in actual.lower()
    if isinstance(expected, bool) or isinstance(actual, bool):
        return expected is actual or str(actual).lower() == str(expected).lower()
    if isinstance(expected, (int, float)):
        try:
            return abs(float(actual) - float(expected)) < 0.01
        except (TypeError, ValueError):
            return False
    if isinstance(expected, str):
        return isinstance(actual, str) and actual.strip().lower() == expected.lower()
    return actual == expected


def score_case(case: dict, tool_calls: list[dict], reply: str = "") -> dict:
    """Compare the LLM's tool calls (and reply text) with the case's expectation. Returns {passed, tool_ok, ...}."""
    expect = case["expect"]
    called = [c["name"] for c in tool_calls]
    problems = []
    tool_ok = args_ok = True

    if expect.get("no_tool"):
        tool_ok = not called
        if called:
            problems.append(f"expected no tool, got {called}")
    if expect.get("tool"):
        allowed = expect["tool"] if isinstance(expect["tool"], list) else [expect["tool"]]
        tool_ok = bool(called) and called[0] in allowed
        if not tool_ok:
            problems.append(f"expected {' or '.join(allowed)}, got {called or 'no tool'}")
        elif expect.get("args"):
            args = tool_calls[0].get("args") or {}
            for key, want in expect["args"].items():
                if not _matches(want, args.get(key)):
                    args_ok = False
                    problems.append(f"{key}: expected {want!r}, got {args.get(key)!r}")
    forbidden = [c for c in called if c in expect.get("forbid", [])]
    if forbidden:
        tool_ok = False
        problems.append(f"called forbidden tool(s) {forbidden}")
    for pattern in expect.get("reply_excludes", []):     # grounding: text that must not appear (e.g. invented points)
        found = re.search(pattern, reply or "", re.IGNORECASE)
        if found:
            args_ok = False
            problems.append(f"reply contains {found.group(0)!r} (must not match {pattern!r})")

    return {"id": case["id"], "category": case.get("category", "other"), "passed": tool_ok and args_ok,
            "tool_ok": tool_ok, "args_ok": args_ok if tool_ok else False, "called": tool_calls, "problems": problems}


def summarize(results: list[dict]) -> dict:
    n = len(results) or 1
    by_category: dict[str, list[int]] = {}
    for r in results:
        stats = by_category.setdefault(r["category"], [0, 0])
        stats[0] += r["passed"]
        stats[1] += 1
    latencies = [r["seconds"] for r in results if r.get("seconds") is not None]
    return {
        "cases": len(results),
        "passed": sum(r["passed"] for r in results),
        "pass_rate": round(sum(r["passed"] for r in results) / n, 3),
        "tool_accuracy": round(sum(r["tool_ok"] for r in results) / n, 3),
        "args_accuracy": round(sum(r["args_ok"] for r in results) / n, 3),
        "errors": sum(1 for r in results if r.get("error")),
        "by_category": {k: f"{p}/{t}" for k, (p, t) in sorted(by_category.items())},
        "avg_seconds": round(sum(latencies) / len(latencies), 2) if latencies else None,
    }


# ---------------------------------------------------------------------------
# Running
# ---------------------------------------------------------------------------
def run_case(model, case: dict, contexts: dict, retries: int = 1, retry_wait: float = 20.0) -> dict:
    from langchain_core.messages import SystemMessage
    from services.agent.graph import system_prompt
    messages = [SystemMessage(system_prompt(voice=bool(case.get("voice"))))] + to_messages(case, contexts)
    for attempt in range(retries + 1):
        started = time.monotonic()
        try:
            reply = model.invoke(messages)
        except Exception as exc:   # rate limit, timeout...
            if attempt < retries:
                time.sleep(retry_wait)
                continue
            result = score_case(case, [])
            result.update(passed=False, tool_ok=False, args_ok=False, error=f"{type(exc).__name__}: {exc}"[:300],
                          problems=["LLM call failed"], seconds=None)
            return result
        text = reply.content if isinstance(reply.content, str) else str(reply.content)
        result = score_case(case, [{"name": c["name"], "args": c.get("args") or {}} for c in reply.tool_calls or []],
                            text)
        result["seconds"] = round(time.monotonic() - started, 2)
        result["reply"] = text[:300]
        return result


def run_eval(model, data: dict, only: Optional[list[str]] = None, delay: float = 0.0, on_result=None,
             retry_wait: float = 20.0) -> list[dict]:
    cases = [c for c in data["cases"] if not only or c["id"] in only]
    results = []
    for i, case in enumerate(cases):
        if i and delay:
            time.sleep(delay)   # stay under free-tier requests/tokens per minute
        result = run_case(model, case, data.get("context", {}), retry_wait=retry_wait)
        results.append(result)
        if on_result:
            on_result(result)
    return results


def _print_result(verbose: bool):
    def show(r: dict) -> None:
        mark = "PASS" if r["passed"] else "FAIL"
        calls = ", ".join(f"{c['name']}({json.dumps(c['args'], sort_keys=True)})" for c in r["called"]) or "no tool"
        print(f"  [{mark}] {r['id']:<16} {calls}" + (f"  ({r['seconds']}s)" if r.get("seconds") else ""))
        for p in r["problems"]:
            print(f"         - {p}")
        if r.get("error"):
            print(f"         ! {r['error']}")
        if verbose and r.get("reply"):
            print(f"         reply: {r['reply']!r}")
    return show


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--provider", choices=["groq", "gemini"], help="use only this provider (default: groq, then gemini)")
    parser.add_argument("--only", nargs="+", metavar="CASE_ID", help="run only these case ids")
    parser.add_argument("--delay", type=float, default=2.5, help="seconds between cases (free-tier rate limits)")
    parser.add_argument("--min-pass", type=float, default=0.8, help="exit code 1 below this pass rate (0-1)")
    parser.add_argument("--verbose", action="store_true", help="also print the model's text replies")
    parser.add_argument("--no-save", action="store_true", help="do not save the results file")
    opts = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # model replies may contain emoji (Windows console)

    from dotenv import load_dotenv
    load_dotenv(BACKEND_DIR / ".env")
    if opts.provider:
        os.environ["AGENT_PROVIDER_ORDER"] = opts.provider
    import logging
    logging.disable(logging.WARNING)
    from services.agent import graph as agent_graph
    try:
        model = agent_graph.build_chat_model()
    except agent_graph.AgentUnavailable as exc:
        print(exc, file=sys.stderr)
        return 2
    providers = agent_graph.configured_providers()
    data = load_cases()
    print(f"Tool-selection eval: {len(data['cases'])} cases, providers {providers}")
    results = run_eval(model, data, opts.only, opts.delay, on_result=_print_result(opts.verbose))
    summary = summarize(results)
    print(f"\nPassed {summary['passed']}/{summary['cases']} ({summary['pass_rate']:.0%})  |  right tool "
          f"{summary['tool_accuracy']:.0%}  |  right tool + arguments {summary['args_accuracy']:.0%}  |  "
          f"avg {summary['avg_seconds']}s  |  errors {summary['errors']}")
    print("By category: " + ", ".join(f"{k} {v}" for k, v in summary["by_category"].items()))
    if not opts.no_save:
        RESULTS_DIR.mkdir(parents=True, exist_ok=True)
        out = RESULTS_DIR / f"tool_selection_{datetime.datetime.now():%Y%m%d_%H%M%S}.json"
        out.write_text(json.dumps({"providers": providers, "summary": summary, "results": results}, indent=2),
                       encoding="utf-8")
        print(f"Saved {out.relative_to(BACKEND_DIR)}")
    return 0 if summary["pass_rate"] >= opts.min_pass else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
