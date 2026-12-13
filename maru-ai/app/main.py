from fastapi import FastAPI

from app.graph.workflow import graph
from app.schemas.contracts import RunRequest, RunResponse

app = FastAPI()


@app.post("/internal/ai/run", response_model=RunResponse)
def run(req: RunRequest):
    state = graph.invoke(req.model_dump())
    return RunResponse(**state)