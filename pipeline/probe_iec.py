"""Temporary probe of the IEC downloads page (WebForms). Removed before merge."""
import re

import requests

URL = "https://results.elections.org.za/home/Downloads/NPE-Results"
B = "https://results.elections.org.za"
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


html = s.get(URL, timeout=300).text
for m in re.finditer(r"<(input|select|a|button)\b[^>]*>", html):
    t = m.group(0)
    if "MainContent" in t:
        print("FORM", re.sub(r"\s+", " ", t)[:300])
data = fields(html)
data.update({"__EVENTTARGET": "ctl00$MainContent$ddlElections", "__EVENTARGUMENT": "",
             "ctl00$MainContent$rdElectionType": "1", "ctl00$MainContent$ddlElections": "1334"})
r = s.post(URL, data=data, timeout=600)
h2 = r.text
print("POST", r.status_code, len(h2))
for m in re.finditer(r"<(input|select|option|a|button)\b[^>]*>([^<]{0,100})", h2):
    t = m.group(0)
    if "MainContent" in t or re.search(r"\.(csv|zip|xlsx)|Report|Download|href=\"/home", t, re.I):
        print("  ", re.sub(r"\s+", " ", t)[:300])
print("LABELS", re.findall(r'<label for="MainContent_radReports_(\d)">([^<]+)', h2))
base = fields(h2)
for i, val in re.findall(r'id="MainContent_radReports_(\d)" type="radio" name="ctl00\$MainContent\$radReports" value="(\d+)"', h2):
    d = dict(base)
    d.update({"__EVENTTARGET": f"ctl00$MainContent$radReports${i}", "__EVENTARGUMENT": "",
              "ctl00$MainContent$rdElectionType": "1", "ctl00$MainContent$ddlElections": "1334",
              "ctl00$MainContent$radReports": val})
    h3 = s.post(URL, data=d, timeout=600).text
    print("== REPORT", i, val, len(h3))
    seen = set()
    for m in re.finditer(r"<(a|input|select|option|label)\b[^>]*>([^<]{0,100})", h3):
        t = re.sub(r"\s+", " ", m.group(0))[:300]
        if t in seen or "rdElectionType" in t or "ddlElections" in t or "radReports" in t:
            continue
        if re.search(r"MainContent|\.(csv|zip|xlsx)|Downloadable|PublicReports", t, re.I):
            seen.add(t)
            print("   ", t)
