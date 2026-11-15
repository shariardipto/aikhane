"""
AiKhane's last-backup search server, for a free Hugging Face Space (Gradio SDK).

It answers the way SearXNG does (GET /search?q=...&format=json gives {"results": [{title, url, content}]}),
so AiKhane uses it like its other search servers. Results come from ddgs, a free library that asks several
search engines (DuckDuckGo, Bing, Brave, Google, Mojeek, Yahoo, Wikipedia and others). No API keys.

Only AiKhane gets in: every request must carry the Space secret SEARCH_KEY in the X-AiKhane-Key header.
Anything else gets a plain 404. Searches aren't logged.
"""

try:
    import spaces  # first, as Hugging Face asks (it only matters on ZeroGPU hardware)
except ImportError:  # running outside Hugging Face
    spaces = None

import hmac
import logging
import os
import threading
import time
from collections import OrderedDict

import gradio as gr
from ddgs import DDGS
from ddgs.exceptions import DDGSException
from fastapi import Request
from fastapi.responses import JSONResponse, PlainTextResponse

SEARCH_KEY = os.environ.get("SEARCH_KEY", "").strip()
if len(SEARCH_KEY) < 16:
    raise SystemExit(
        "SEARCH_KEY is missing or shorter than 16 characters. "
        "Add it in the Space: Settings, Variables and secrets, New secret."
    )

MAX_RESULTS = 8
ENGINE_TIMEOUT = 5  # seconds per round of search engines
# Asked two at a time until there are enough results; an engine that refuses (a captcha, "unusual
# traffic") just gives nothing and the next one is asked. Left out: Grokipedia (AI-written pages).
# "us-en" works for Bangla questions too; ddgs's "no region" setting breaks its Wikipedia engine.
ENGINES = "wikipedia, yahoo, duckduckgo, brave, mojeek, startpage"
REGION = "us-en"
CACHE_SECONDS = 10 * 60  # the same question within 10 minutes is answered from memory
CACHE_SIZE = 300

log = logging.getLogger("search")
app = gr.Server()

_cache: "OrderedDict[str, tuple[float, list[dict]]]" = OrderedDict()
_cache_lock = threading.Lock()


def allowed(request: Request) -> bool:
    given = request.headers.get("x-aikhane-key", "")
    return hmac.compare_digest(given.encode(), SEARCH_KEY.encode())


def not_found() -> PlainTextResponse:
    return PlainTextResponse("Not found", status_code=404)


def cache_get(key: str):
    with _cache_lock:
        hit = _cache.get(key)
        if not hit:
            return None
        if time.monotonic() - hit[0] > CACHE_SECONDS:
            del _cache[key]
            return None
        _cache.move_to_end(key)
        return hit[1]


def cache_put(key: str, results: list) -> None:
    with _cache_lock:
        _cache[key] = (time.monotonic(), results)
        _cache.move_to_end(key)
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)


def answer(query: str, results: list, failed: str | None = None) -> JSONResponse:
    # Same shape as SearXNG. "unresponsive_engines" tells AiKhane the engines failed (an outage),
    # as opposed to a question with no results.
    return JSONResponse({"query": query, "results": results, "unresponsive_engines": [["ddgs", failed]] if failed else []})


@app.get("/")
def home():
    return PlainTextResponse("Nothing to see here.")


@app.get("/healthz")
def healthz(request: Request):
    if not allowed(request):
        return not_found()
    return PlainTextResponse("OK")


@app.get("/search")
def search(request: Request, q: str = ""):
    if not allowed(request):
        return not_found()
    query = " ".join(q.split())[:400]
    if not query:
        return answer("", [])
    key = query.lower()
    hit = cache_get(key)
    if hit is not None:
        return answer(query, hit)
    try:
        found = DDGS(timeout=ENGINE_TIMEOUT).text(query, region=REGION, safesearch="on", max_results=MAX_RESULTS, backend=ENGINES)
    except DDGSException as err:
        message = str(err)
        if message.startswith("No results found"):
            return answer(query, [])
        log.warning("search engines failed: %s", type(err).__name__)
        return answer(query, [], failed=type(err).__name__)
    results = [
        {"title": (r.get("title") or "").strip(), "url": r.get("href") or "", "content": (r.get("body") or "").strip(), "engine": "ddgs"}
        for r in found
        if str(r.get("href") or "").startswith(("http://", "https://"))
    ]
    if results:
        cache_put(key, results)
    return answer(query, results)


if spaces is not None:

    @spaces.GPU
    def _zerogpu_startup_check() -> None:
        """Never called. On ZeroGPU hardware a Space won't start without one @spaces.GPU function;
        search needs no GPU. On CPU hardware this does nothing."""


if __name__ == "__main__":
    app.launch(server_name="0.0.0.0", ssr_mode=False)
