"""
Shared helpers for the assistant tests: a scripted fake chat model that stands in for Groq / Gemini, so tests need
no API key or network and always behave the same way.
"""
import json
from typing import Any, Callable

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import Field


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
    """An AI message that asks for one tool."""
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}])


def calls(*items) -> AIMessage:
    """An AI message that asks for several tools: calls(("name", {args}, "id"), ...)."""
    return AIMessage(content="", tool_calls=[{"name": n, "args": a, "id": i, "type": "tool_call"} for n, a, i in items])


def tool_result(messages, call_id: str) -> dict:
    msg = next(m for m in messages if isinstance(m, ToolMessage) and m.tool_call_id == call_id)
    return json.loads(msg.content)


def answer_from(call_id: str, render: Callable[[dict], str]):
    """A script step that answers using the tool result the graph fed back (proves the result reached the LLM)."""
    return lambda messages: AIMessage(content=render(tool_result(messages, call_id)))
