"""A tiny local stand-in for the Supabase REST and Storage calls the engine makes."""

from __future__ import annotations

import json
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Iterator
from urllib.parse import parse_qsl, urlsplit


class FakeSupabase:
    def __init__(self, *, resume_migration: bool = True) -> None:
        self.tables: dict[str, dict[str, dict[str, Any]]] = {"solver_jobs": {}}
        if resume_migration:
            self.tables["solver_job_inputs"] = {}
        self.files: dict[str, bytes] = {}
        self.offline = False
        self.lock = threading.Lock()
        self.url = ""

    @property
    def jobs(self) -> dict[str, dict[str, Any]]:
        return self.tables["solver_jobs"]

    @property
    def inputs(self) -> dict[str, dict[str, Any]]:
        return self.tables["solver_job_inputs"]


def _matches(row: dict[str, Any], filters: list[tuple[str, str]]) -> bool:
    for column, test in filters:
        op, _, wanted = test.partition(".")
        value = row.get(column)
        if op == "eq" and str(value) != wanted:
            return False
        if op == "in" and str(value) not in wanted.strip("()").split(","):
            return False
        if op == "lt" and not str(value) < wanted:
            return False
    return True


def _handler(db: FakeSupabase) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_: Any) -> None:
            pass

        def _reply(self, status: int, body: bytes = b"[]") -> None:
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _serve(self) -> None:
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if db.offline:
                return self._reply(503)
            path, query = urlsplit(self.path).path, dict(parse_qsl(urlsplit(self.path).query))
            if path.startswith("/storage/v1/object/"):
                name = path.rsplit("/", 1)[-1]
                if self.command == "POST":
                    db.files[name] = body
                return self._reply(200, db.files.get(name, b""))
            table = db.tables.get(path.rsplit("/", 1)[-1])
            if table is None:
                return self._reply(404, b'{"code":"PGRST205"}')
            filters = [(k, v) for k, v in query.items() if k not in ("select", "limit", "order", "on_conflict")]
            now = datetime.now(timezone.utc).isoformat()
            with db.lock:
                if self.command == "POST":
                    record = json.loads(body)
                    row = table.setdefault(record["job_id"], {"created_at": now})
                    row.update({"updated_at": now, **record})
                    found = [row]
                else:
                    found = [r for r in table.values() if _matches(r, filters)]
                    if self.command == "PATCH":
                        for row in found:
                            row.update({"updated_at": now, **json.loads(body)})
                    if self.command == "DELETE":
                        for row in found:
                            del table[row["job_id"]]
                self._reply(200, json.dumps(found).encode())

        do_GET = do_POST = do_PATCH = do_DELETE = _serve

    return Handler


@contextmanager
def running(**kwargs: Any) -> Iterator[FakeSupabase]:
    db = FakeSupabase(**kwargs)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _handler(db))
    server.daemon_threads = True
    db.url = f"http://127.0.0.1:{server.server_port}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield db
    finally:
        server.shutdown()
        server.server_close()
