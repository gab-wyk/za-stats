"""Temporary probe of the IEC downloads page (WebForms). Removed before merge."""
import re
import sys

import requests

URL = "https://results.elections.org.za/home/Downloads/NPE-Results"
s = requests.Session()
s.headers["User-Agent"] = "za-stats-probe"


def fields(html):
    out = {}
    for m in re.finditer(r"<input[^>]+>", html):
        t = m.group(0)
        n = re.search(r'name="([^"]+)"', t)
        v = re.search(r'value="([^"]*)"', t)
        typ = re.search(r'type="([^"]+)"', t)
        if n and (not typ or typ.group(1) in ("hidden", "text")):
            out[n.group(1)] = v.group(1) if v else ""
    return out


def show(html, tag):
    print(f"===== {tag} ({len(html)} bytes)")
    for m in re.finditer(r"<(input|select|option|a)\b[^>]*>([^<]{0,80})", html):
        t = m.group(0)
        if "MainContent" in t or "<option" in t or re.search(r"\.(csv|zip|xlsx)|Report|Download", t, re.I):
            print(" ", re.sub(r"\s+", " ", t)[:260])


r = s.get(URL, timeout=300)
html = r.text
show(html, "initial")
f = fields(html)
radios = sorted(set(re.findall(r"ctl00\$MainContent\$rdElectionType\$\d", html)))
for rd in radios:
    data = dict(f)
    data["__EVENTTARGET"] = rd
    data["__EVENTARGUMENT"] = ""
    m = re.search(r'name="ctl00\$MainContent\$rdElectionType"[^>]*value="([^"]+)"[^>]*id="[^"]*_' + rd[-1] + '"', html)
    vals = re.findall(r'id="MainContent_rdElectionType_' + rd[-1] + r'"[^>]*value="([^"]+)"', html) + re.findall(
        r'value="([^"]+)"[^>]*id="MainContent_rdElectionType_' + rd[-1] + '"', html
    )
    if vals:
        data["ctl00$MainContent$rdElectionType"] = vals[0]
    r2 = s.post(URL, data=data, timeout=300)
    show(r2.text, f"postback {rd} {vals}")
    sys.stdout.flush()
