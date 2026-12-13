"""Activate a prepared campus release on the printing host, roll back on failed checks."""
import fcntl
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

root=Path("/opt/siyue-diagnostics")
release=Path(sys.argv[1]).resolve()
if release.parent != (root/"releases").resolve() or not (release/"web/assets/platform.js").is_file():
    raise SystemExit("Unexpected release")
site=Path("/etc/nginx/sites-available/siyue-crm.conf")
unit=Path("/etc/systemd/system/siyue-diagnostics.service")
current=root/"current"
include=" include /opt/siyue-diagnostics/current/nginx.conf;"
anchor=" include /etc/nginx/snippets/siyue-miniapp.conf;"
def run(*args):
    subprocess.run(args,check=True)
def install_bytes(p, content, mode):
    temp=p.with_name(p.name+".diagnostics-new")
    temp.write_bytes(content)
    temp.chmod(mode)
    os.replace(temp,p)
def point(target):
    tmp=root/"current.pending"
    tmp.unlink(missing_ok=True)
    tmp.symlink_to(target)
    os.replace(tmp,current)
def status(url):
    try:
        with urllib.request.urlopen(url,timeout=4) as r: return r.status
    except urllib.error.HTTPError as e: return e.code
    except OSError: return 0
with (root/"activate.lock").open("a") as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    old_link=os.readlink(current) if current.is_symlink() else None
    old_unit=unit.read_bytes() if unit.exists() else None
    old_cfg=site.read_bytes()
    originally_running=subprocess.run(["systemctl","is-active","--quiet","siyue-diagnostics.service"]).returncode==0
    config=old_cfg.decode()
    isolated=" include /opt/siyue-diagnostics/diagnostics-only.conf;"
    if include not in config and isolated not in config and config.count(anchor)!=1: raise SystemExit("Nginx anchor changed")
    conf=(release/"nginx.conf").read_text()
    locations=[line.strip() for line in conf.splitlines() if line.strip().startswith("location ")]
    if len(locations)!=2 or any("/diagnostics" not in line for line in locations) or "/miniapp/" in conf or "sub_filter" in conf:
        raise SystemExit("Release must only own /diagnostics/")

    if not old_link and status("http://127.0.0.1:5097/diagnostics/api/session")!=0:
        raise SystemExit("Loopback port is occupied")
    rollback=root/"backups"/(str(time.time_ns())+"-"+release.name)
    rollback.mkdir(parents=True,mode=0o700)
    shutil.copy2(site,rollback/site.name)
    if old_unit is not None: shutil.copy2(unit,rollback/unit.name)
    (rollback/"previous-release").write_text(old_link or "")
    try:
        point(release)
        install_bytes(unit,(release/unit.name).read_bytes(),0o644)
        run("systemctl","daemon-reload")
        run("systemctl","restart",unit.name)
        for _ in range(24):
            if status("http://127.0.0.1:5097/diagnostics/api/session")==401: break
            time.sleep(.5)
        else: raise RuntimeError("Gateway did not pass anonymous session check")
        if include not in config:
            updated=config.replace(isolated,include) if isolated in config else config.replace(anchor,include+"\n"+anchor)
            install_bytes(site,updated.encode(),site.stat().st_mode & 0o777)
        run("nginx","-t")
        run("systemctl","reload","nginx")
        def live(path):
            return subprocess.check_output(["curl","--silent","--show-error","--max-time","15","--resolve","www.siyuejn.com:443:127.0.0.1",
                                            "https://www.siyuejn.com"+path])
        for _ in range(12):
            if live('/miniapp/workbench/') == Path('/opt/siyue-workbench/current/index.html').read_bytes(): break
            time.sleep(.5)
        else: raise RuntimeError("Original printing workbench integrity check failed")
        if live('/diagnostics/login.js') != (release/"web/login.js").read_bytes():
            raise RuntimeError("Published diagnosis entry is stale")
        run("systemctl","enable",unit.name)
        print("Activated",release.name,"rollback metadata",rollback)
    except BaseException:
        install_bytes(site,old_cfg,site.stat().st_mode & 0o777)
        if old_link: point(old_link)
        if old_unit is not None: install_bytes(unit,old_unit,0o644)
        else: unit.unlink(missing_ok=True)
        run("systemctl","daemon-reload")
        if originally_running: run("systemctl","restart",unit.name)
        else: subprocess.run(["systemctl","stop",unit.name])
        if not old_link: current.unlink(missing_ok=True)
        run("nginx","-t")
        run("systemctl","reload","nginx")
        raise
