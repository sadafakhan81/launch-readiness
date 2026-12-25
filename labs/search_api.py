"""Lab: the search by meaning as a Python web service, built with FastAPI.

pip install fastapi uvicorn onnxruntime tokenizers numpy
python labs/search_api.py              then open http://localhost:8000/docs

The model is loaded once, when the service starts. Launch plans are not stored or logged.
"""
import json
import sys
from datetime import date
from pathlib import Path
from typing import Annotated

import numpy as np
import uvicorn
from fastapi import FastAPI
from pydantic import BaseModel, Field, StringConstraints

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
from embed import embed  # noqa: E402  (loads the model)

CHECK_VERSION = 2  # the same rule as src/files.ts: a person or the current AI check passed the record
RECORDS = [json.loads(f.read_text("utf-8")) for f in sorted((ROOT / "data" / "incidents").glob("*.json"))]
RECORDS = [r for r in RECORDS if r["reviewed"] or r.get("aiChecked") == CHECK_VERSION]
VECTORS = np.array([embed(f"{r['trigger']}\n{r['rootCause']}\n{r['missingSafeguard']}") for r in RECORDS])

app = FastAPI(title="Launch readiness search", description="Finds past outages that resemble a launch plan.")


class Plan(BaseModel):
    """What a caller must send. FastAPI refuses anything else, and explains why."""
    plan: Annotated[str, StringConstraints(strip_whitespace=True, min_length=20, max_length=3000)]
    before: date | None = Field(None, description="Only outages from before this date")
    limit: int = Field(5, ge=1, le=20)


class Outage(BaseModel):
    id: str
    company: str
    date: date | None
    root_cause: str
    similarity: float
    url: str


@app.get("/health")
def health() -> dict[str, int | bool]:
    return {"ok": len(RECORDS) >= 30, "incidents": len(RECORDS)}


@app.post("/search")
def search(request: Plan) -> list[Outage]:
    """The closest outages first. Similar does not mean relevant: a person or a model still has to judge."""
    scores = VECTORS @ np.array(embed(request.plan))
    before = request.before.isoformat() if request.before else "9999"
    allowed = [n for n in np.argsort(-scores, kind="stable") if (RECORDS[n]["date"] or "9999") < before or not request.before]
    return [
        Outage(id=r["id"], company=r["company"], date=r["date"], root_cause=r["rootCause"], similarity=round(float(scores[n]), 3), url=r["url"])
        for n in allowed[: request.limit] for r in [RECORDS[n]]
    ]


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
