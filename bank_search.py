"""Search the teaching catalog and permission-filtered teaching materials."""
import json
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

import bank_bridge as bridge
from bank_items import adapt, stage_for


STAGES = ("小学", "初中", "高中")
WORKERS = ThreadPoolExecutor(max_workers=6, thread_name_prefix="bank-read")


@lru_cache(maxsize=1)
def catalog(path):
    with path.open(encoding="utf-8") as f:
        return {r["id"]: dict(id=r["id"], name=r["name"], subject=r.get("subject") or "math",
                grade=int(r["grade"]) if str(r["grade"]).isdigit() else r["grade"])
                for r in json.load(f) if not r.get("external")}


@lru_cache(maxsize=1)
def illustrated_questions(path):
    with path.open(encoding="utf-8") as f:
        return {row["id"] for row in json.load(f) if row.get("figure")}


def search(token, query, path, subjects):
    def field(key, default=""):
        return query.get(key, [default])[0].strip()

    subject = field("subject", "数学")
    key = next((k for k, name in subjects.items() if subject in (k, name)), None)
    term, point_id, stage = field("q"), field("point"), field("stage")
    page = int(field("page", "1"))
    excluded = query.get("exclude", [])
    if (not key or len(term) > 120 or stage not in ("", *STAGES) or not 1 <= page <= 1000
            or len(excluded) > 100 or any(len(x) > 160 for x in excluded)):
        raise ValueError("筛选条件无效")
    topics = catalog(path)
    if point_id:
        point = topics.get(point_id)
        if not point or point["subject"] != key:
            raise ValueError("知识点与学科不匹配")
        term, stage = point["name"], stage_for(point["grade"])
    if not term:
        raise ValueError("请输入题干或知识点")
    upstream_subject = subjects[key]
    stages = [stage] if stage else STAGES
    pending = []
    states = {}
    if page == 1 or excluded:
        for s in stages:
            pending.append(("platform", s, WORKERS.submit(bridge.shared, token, upstream_subject, s, term, excluded, point_id)))
    else:
        states["platform"] = {"status": "ok", "hasMore": False}
    pending.append(("materials", stage, WORKERS.submit(bridge.materials, token, upstream_subject, term, page)))
    items = {}
    shared_status = []
    shared_more = False
    for source, expected_stage, task in pending:
        try:
            result = task.result()
            rows = result if source == "platform" else result["items"]
            if source == "platform":
                more = len(rows) == 5 and len(excluded) + len(rows) < 100
                shared_status.append("ok")
                shared_more = shared_more or more
            else:
                states[source] = {"status": "ok", "total": result["total"],
                                  "hasMore": page * int(result.get("pageSize", 24)) < result["total"]}
            for row in rows:
                if not isinstance(row, dict) or row.get("subject") != upstream_subject:
                    continue
                if (source == "platform" and row.get("sourceKey") == "cnm-diag"
                        and row.get("id") in illustrated_questions(path.with_name("questions.json"))):
                    row = dict(row, diagram=True)
                item = adapt(row, source, topics, key)
                if not item or (expected_stage and expected_stage != item["stage"]):
                    continue
                if point_id and (item["pointId"] != point_id or not item["autoGrade"]):
                    continue
                items[item["id"]] = item
        except bridge.BankForbidden:
            if source == "platform":
                shared_status.append("forbidden")
            else:
                states[source] = {"status": "forbidden"}
        except (bridge.BankUnavailable, ValueError, KeyError, TypeError):
            if source == "platform":
                shared_status.append("unavailable")
            else:
                states[source] = {"status": "unavailable"}
    if shared_status:
        if len(set(shared_status)) == 1:
            status = shared_status[0]
        else:
            status = "partial" if "ok" in shared_status else "unavailable"
        states["platform"] = {"status": status, "hasMore": shared_more}
    return {"items": list(items.values()), "sources": states}
