"""Synchronous, folder-scoped marking worker. Reads one JSON request from stdin."""
import ipaddress
import json
import re
import socket
import sys
from pathlib import Path
from urllib.parse import urlsplit

import paper_model

MIMO_HOSTS = frozenset({"api.xiaomimimo.com", "token-plan-cn.xiaomimimo.com",
                        "token-plan-sgp.xiaomimimo.com"})

MODEL_NETLOC_RE = re.compile(r"^([A-Za-z0-9.\-]+)(:\d{2,5})?$")


def model_endpoint(base):
    """把基址补成 chat/completions 的完整地址，并挡掉内网目标，避免被当成探测工具。"""
    base = str(base or "").strip().rstrip("/")
    if not base:
        return None, None, "请填接口地址"
    if not base.lower().startswith("https://"):
        return None, None, "接口地址必须以 https:// 开头"
    if len(base) > 300:
        return None, None, "接口地址过长"
    parts = urlsplit(base)
    if not parts.hostname or not MODEL_NETLOC_RE.match(parts.netloc):
        return None, None, "接口地址只能包含主机、端口和路径"
    if parts.query or parts.fragment:
        return None, None, "接口地址不要带查询参数"
    caller = parts.path or ""
    if not re.fullmatch(r"(/[A-Za-z0-9._\-]*)*", caller):
        return None, None, "接口路径只能包含字母、数字与 - _ . /"
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or 443, proto=socket.IPPROTO_TCP)
    except (OSError, UnicodeError):
        return None, None, "域名解析失败，检查接口地址是否写错"
    if not infos:
        return None, None, "域名解析失败，检查接口地址是否写错"
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return None, None, "接口地址指向内网或保留地址，已拒绝"
    url = base if base.endswith("/chat/completions") else base + "/chat/completions"
    return url, parts, None

def endpoint(base):
    """Apply the shared MiMo allowlist and the existing public-address rules."""
    try:
        if not isinstance(base, str) or len(base) > 300:
            raise ValueError()
        parts = urlsplit(base.strip().rstrip("/"))
        if (parts.scheme != "https" or parts.hostname not in MIMO_HOSTS
                or parts.username is not None or parts.password is not None
                or parts.port not in (None, 443) or parts.query or parts.fragment
                or not re.fullmatch(r"(/[A-Za-z0-9._\-]*)*", parts.path)):
            raise ValueError()
        url, parts, error = model_endpoint(base)
        if error:
            raise ValueError()
        return url, parts, None
    except (ValueError, OSError, UnicodeError):
        return None, None, "模型地址不可用"


def execute(request):
    if not isinstance(request, dict) or not isinstance(request.get("folder"), str) or not request["folder"].strip():
        raise paper_model.ModelError("请求格式不正确。", 400)
    config = request.get("config")
    if (not isinstance(config, dict) or not isinstance(config.get("apiKey"), str)
            or not config["apiKey"].strip() or not isinstance(config.get("model"), str)
            or not config["model"].strip() or config["apiKey"] in config["model"]
            or not isinstance(config.get("baseUrl"), str)
            or ("timeout" in config and (not paper_model.finite(config["timeout"]) or config["timeout"] <= 0))):
        raise paper_model.ModelError("模型配置不正确。", 400)
    expected = request.get("fingerprint")
    if expected is not None and (not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected)):
        raise paper_model.ModelError("fingerprint 格式不正确。", 400)
    folder = Path(request["folder"])
    if not folder.is_absolute() or not folder.is_dir():
        raise paper_model.ModelError("任务目录必须是已存在的绝对路径。", 400)
    return paper_model.run_sync(folder, config, endpoint, expected)


def main():
    result = {"status": "failed", "fingerprint": None, "message": "请求处理失败。", "code": 500}
    try:
        request = json.load(sys.stdin)
        result = execute(request)
    except paper_model.ModelError as error:
        result = {"status": "failed", "fingerprint": None, "message": str(error), "code": error.status}
    except (ValueError, UnicodeError, RecursionError):
        result = {"status": "failed", "fingerprint": None, "message": "请求 JSON 无效。", "code": 400}
    except Exception:
        pass
    # Never send credentials back, including if an upstream response echoes one.
    key = request.get("config", {}).get("apiKey") if isinstance(locals().get("request"), dict) and isinstance(request.get("config"), dict) else None
    def redact(value):
        if isinstance(value, str) and isinstance(key, str) and key:
            return value.replace(key, "[redacted]")
        if isinstance(value, list):
            return [redact(item) for item in value]
        if isinstance(value, dict):
            return {name: redact(item) for name, item in value.items()}
        return value
    sys.stdout.write(json.dumps(redact(result), ensure_ascii=True, allow_nan=False) + "\n")
    return 0 if result.get("status") == "done" else 1


if __name__ == "__main__":
    sys.exit(main())
