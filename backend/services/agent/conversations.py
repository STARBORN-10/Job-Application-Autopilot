"""
The list of a user's assistant conversations (id, title, last update) for the chat page's "previous chats".

The messages themselves live in the agent's memory (the LangGraph checkpointer); this is only the index. It is
stored as one JSON setting in app_settings, which is a per-user table (tenancy.py), so every user has their own
list and no database migration is needed. Only the most recent MAX_CONVERSATIONS are kept.
"""
import datetime
from typing import Optional

from sqlalchemy.orm import Session

import crud

SETTING_KEY = "assistant_conversations"
MAX_CONVERSATIONS = 30
TITLE_CHARS = 60


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()


def list_conversations(db: Session) -> list[dict]:
    items = crud.get_json_setting(db, SETTING_KEY, [])
    items = [i for i in items if isinstance(i, dict) and i.get("id")] if isinstance(items, list) else []
    return sorted(items, key=lambda i: i.get("updated_at") or "", reverse=True)


def get(db: Session, conversation_id: str) -> Optional[dict]:
    return next((i for i in list_conversations(db) if i["id"] == conversation_id), None)


def touch(db: Session, conversation_id: str, first_message: Optional[str] = None) -> list[str]:
    """
    Record activity in a conversation (a new one gets its first message as title). Returns the ids of
    conversations dropped because the list is full, so their memory can be deleted too.
    """
    items = list_conversations(db)
    now = _now()
    existing = next((i for i in items if i["id"] == conversation_id), None)
    if existing is None:
        title = " ".join((first_message or "New conversation").split())
        if len(title) > TITLE_CHARS:
            title = title[: TITLE_CHARS - 1].rstrip() + "…"
        items.insert(0, {"id": conversation_id, "title": title, "created_at": now, "updated_at": now})
    else:
        existing["updated_at"] = now
    items.sort(key=lambda i: i.get("updated_at") or "", reverse=True)
    dropped = [i["id"] for i in items[MAX_CONVERSATIONS:]]
    crud.set_json_setting(db, SETTING_KEY, items[:MAX_CONVERSATIONS])
    return dropped


def remove(db: Session, conversation_id: str) -> bool:
    items = list_conversations(db)
    kept = [i for i in items if i["id"] != conversation_id]
    if len(kept) == len(items):
        return False
    crud.set_json_setting(db, SETTING_KEY, kept)
    return True
