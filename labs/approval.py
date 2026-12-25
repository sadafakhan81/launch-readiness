"""Lab: LangGraph runs the launch review and stops until a person decides.

pip install langgraph langgraph-checkpoint-sqlite
bun run serve                                                   in one window, then in another:
python labs/approval.py start plan-01                           write the brief, then stop
python labs/approval.py show plan-01                            what is it waiting for?
python labs/approval.py decide plan-01 go "Limit is in place"   or no-go
python labs/approval.py decide plan-01 revise "The new plan"    write a new brief, then stop again (needs a model key)

Unlike the app, this keeps the plan, the brief and the decision, in data/approvals.db on this computer.
"""
import json
import os
import sqlite3
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, TypedDict

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

APP = os.environ.get("APP_URL", "http://localhost:3000")
FILE = Path(os.environ.get("APPROVALS_DB", Path(__file__).parent.parent / "data" / "approvals.db"))
CHOICES = ("go", "no-go", "revise")


class Review(TypedDict, total=False):
    """What is passed from step to step, and saved after each one."""
    request: dict  # {"example": "plan-01"} or {"plan": "..."}
    risks: list[dict]
    decision: str
    reason: str
    decided_at: str


def write_brief(state: Review) -> Review:
    """Step 1: ask the app for the brief."""
    print("  [step] writing the brief")
    body = json.dumps(state["request"]).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{APP}/api/brief", body), timeout=240) as res:
            return {"risks": json.load(res)["risks"]}
    except urllib.error.HTTPError as e:
        raise SystemExit(f"The app said no: {json.load(e)['error']}")
    except urllib.error.URLError:
        raise SystemExit(f'The app is not running at {APP}. Start it with "bun run serve".')


def ask_person(state: Review) -> Command[Literal["write_brief", "record"]]:
    """Step 2: stop here. Nothing below runs until a person answers."""
    answer = interrupt([{"risk": r["risk"], "ask": r["question"], "source": r["url"]} for r in state["risks"]])
    if answer["choice"] == "revise":
        return Command(goto="write_brief", update={"request": {"plan": answer["reason"]}})
    return Command(goto="record", update={"decision": answer["choice"], "reason": answer["reason"]})


def record(state: Review) -> Review:
    """Step 3: write down when it was decided."""
    print("  [step] recording the decision")
    return {"decided_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


graph = StateGraph(Review)
graph.add_node(write_brief)
graph.add_node(ask_person)
graph.add_node(record)
graph.add_edge(START, "write_brief")
graph.add_edge("write_brief", "ask_person")
graph.add_edge("record", END)


def show(flow, config) -> None:
    now = flow.get_state(config)
    if now.interrupts:
        risks = now.interrupts[0].value
        print(f"WAITING FOR A PERSON. {len(risks)} risk{'' if len(risks) == 1 else 's'} to answer:")
        for n, r in enumerate(risks, 1):
            print(f"  {n}. {r['risk']}\n     Ask: {r['ask']}\n     Source: {r['source']}")
        if not risks:
            print("  No relevant precedent found. That does not prove the launch is safe.")
    elif now.values.get("decided_at"):
        v = now.values
        print(f"DECIDED: {v['decision'].upper()} at {v['decided_at']}. Reason: {v['reason']}")
    else:
        print(f"STOPPED before: {', '.join(now.next)}. Run start again to continue.")


def main(args: list[str]) -> None:
    if len(args) < 2 or args[0] not in ("start", "show", "decide"):
        raise SystemExit(__doc__)
    action, name = args[:2]
    config = {"configurable": {"thread_id": name}}  # one saved conversation per launch
    with sqlite3.connect(FILE, check_same_thread=False) as db:
        flow = graph.compile(checkpointer=SqliteSaver(db))
        now = flow.get_state(config)
        if action == "start":
            if now.interrupts or now.values.get("decided_at"):
                print("This review already exists.")
            else:  # None means "carry on from where it stopped"
                flow.invoke(None if now.values else {"request": {"example": name}}, config)
        elif not now.values:
            raise SystemExit(f"There is no review called {name}. Start it first.")
        elif action == "decide":
            choice, reason = (args[2:] + ["", ""])[:2]
            if choice not in CHOICES or not reason.strip():
                raise SystemExit(f"Give a decision ({', '.join(CHOICES)}) and a reason.")
            if not now.interrupts:
                raise SystemExit("This review is not waiting for a decision.")
            flow.invoke(Command(resume={"choice": choice, "reason": reason.strip()}), config)
        show(flow, config)


if __name__ == "__main__":
    main(sys.argv[1:])
