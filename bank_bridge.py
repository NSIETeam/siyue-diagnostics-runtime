"""Call the same authenticated reads as the printing and shared-bank clients."""
import json
import os
from http.client import HTTPConnection, HTTPException
from urllib.parse import urlencode


class BankUnavailable(Exception):
    pass


class BankForbidden(Exception):
    pass


def request(port, token, route, *, params=None, payload=None):
    # Fixed loopback services own authorization. Each read carries only this staff session.
    path = route + ("?" + urlencode(params) if params else "")
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode()
    conn = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("GET" if body is None else "POST", path, body=body, headers=headers)
        res = conn.getresponse()
        if res.status in (401, 403):
            raise BankForbidden()
        if res.status != 200:
            raise BankUnavailable()
        raw = res.read(3 * 1024 * 1024 + 1)
        if len(raw) > 3 * 1024 * 1024:
            raise BankUnavailable()
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise BankUnavailable()
        return data
    except (OSError, ValueError, HTTPException) as exc:
        raise BankUnavailable() from exc
    finally:
        conn.close()


def shared(token, subject, stage, term, exclude, point_id=""):
    payload = dict(subject=subject, stage=stage, topic=term, type="", limit=5, excludeIds=exclude, pointId=point_id or None)
    data = request(int(os.environ.get("DIAG_AUTH_PORT", "5082")), token,
                   "/api/teaching-bank/recommendations", payload=payload)
    if data.get("status") == "unavailable" or not isinstance(data.get("matches"), list):
        raise BankUnavailable()
    return [m["question"] for m in data["matches"] if isinstance(m, dict) and isinstance(m.get("question"), dict)]


def materials(token, subject, term, page):
    data = request(int(os.environ.get("DIAG_AUTH_PORT", "5082")), token,
                   "/api/teaching-bank/materials", params=dict(subject=subject, q=term, page=page))
    if not isinstance(data.get("items"), list) or type(data.get("total")) is not int:
        raise BankUnavailable()
    return data
