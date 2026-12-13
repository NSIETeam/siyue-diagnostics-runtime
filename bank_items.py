"""Translate authoritative source metadata into diagnostic questions or references."""
import hashlib
import re
from urllib.parse import urlencode, urlsplit


def clean(value):
    return value.strip() if isinstance(value, str) else ""


def names(values):
    return [clean(x) for x in values if clean(x)] if isinstance(values, list) else []


def stage_for(grade):
    if isinstance(grade, int):
        return "小学" if grade <= 6 else "初中" if grade <= 9 else "高中"
    grade = clean(grade)
    for stage, prefix in (("高中", "高"), ("初中", "初")):
        if grade.startswith(prefix):
            return stage
    for stage, numbers in (("小学", "一二三四五六"), ("初中", "七八九")):
        if any(grade.startswith(n + "年级") for n in numbers):
            return stage
    return ""


def source_link(row, materials):
    if materials:
        route = clean(row.get("openRoute"))
        if route.startswith(("#material-edition?", "#material-library?", "#handout?")):
            return "/miniapp/workbench/" + route
        query = urlencode({"source": clean(row.get("sourceId")), "q": clean(row.get("label"))})
        return "/miniapp/workbench/#question-bank?" + query
    url = clean(row.get("sourceUrl"))
    try:
        if urlsplit(url).scheme in ("https", "http") and urlsplit(url).hostname:
            return url
    except ValueError:
        pass
    return "/miniapp/workbench-next/library.html?" + urlencode({"question": clean(row.get("id"))})


def split_choices(stem, row):
    options = row.get("options")
    if isinstance(options, list) and 2 <= len(options) <= 8 and all(clean(x) for x in options):
        return stem, [clean(x) for x in options]
    # The shared bank embeds A. ... B. ... in the stem of many reviewed questions.
    markers = list(re.finditer(r"(?:^|[\s　])([A-H])[．.、:：]\s*", stem))
    if not 2 <= len(markers) <= 8 or [m[1] for m in markers] != list("ABCDEFGH"[:len(markers)]):
        return stem, []
    prompt = stem[:markers[0].start()].strip()
    texts = [stem[m.end():n].strip() for m, n in zip(markers, [x.start() for x in markers[1:]] + [len(stem)])]
    return (prompt, texts) if prompt and all(texts) else (stem, [])


def adapt(row, source, topics, subject_key):
    if not isinstance(row, dict):
        return None
    raw_id = clean(row.get("id"))
    material = source == "materials"
    stem = clean(row.get("text" if material else "stem"))
    if not raw_id or not stem:
        return None
    label = "已校对讲义 / 教材" if material else "教研室公共题库"
    grade = row.get("grade")
    stage = clean(row.get("stage")) or stage_for(grade)
    tags = set(names(row.get("tags")) + names(row.get("knowledgeIds")))
    point_id = clean(row.get("pointId"))
    points = [t for t in topics.values() if t["subject"] == subject_key
              and (not stage or stage_for(t["grade"]) == stage)
              and (t["id"] == point_id if point_id in topics else t["id"] in tags or t["name"] in tags)]
    point = points[0] if len(points) == 1 else {}
    context = clean(row.get("materialText"))
    answer = clean(row.get("answer"))
    kind = "reference"
    options = []
    requires_original = bool(material or row.get("imageKey") or row.get("images") or row.get("diagram") or re.search(r"如图|如下图|[见右左]图|图中|附图", stem)
                             or (row.get("materialId") and not context))
    if not material and row.get("type") in ("选择题", "单选题", "choice"):
        prompt, options = split_choices(stem, row)
        if options:
            stem = prompt
            if re.fullmatch("[A-H]", answer.upper()) and ord(answer.upper()) - 65 < len(options):
                answer, kind = answer.upper(), "choice"
    elif not material and row.get("type") in ("填空题", "numeric", "fill") and re.fullmatch(r"-?\d+(?:\.\d+)?", answer):
        kind = "fill"
    parts = ([row.get("sourceTitle"), row.get("lecture"), row.get("label")] if material else
             [row.get("source"), row.get("attribution"), row.get("license")])
    reference = " · ".join(dict.fromkeys(clean(x) for x in [*parts, raw_id] if clean(x)))
    return dict(id=source + ":" + raw_id, quizId=source + "_" + hashlib.sha256(raw_id.encode()).hexdigest()[:32],
                sourceKey=source, sourceLabel=label, sourceRef=reference,
                subject=clean(row.get("subject")), grade=grade, stage=stage,
                stem=(context + "\n\n" if context else "") + stem,
                kind=kind, options=options, answer=answer, analysis=clean(row.get("analysis")),
                pointId=point.get("id"), pointName=point.get("name"), sourceUrl=source_link(row, material),
                requiresOriginal=requires_original, autoGrade=bool(kind != "reference" and point and not requires_original
                and row.get("reviewed") is True))
