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
for path in ["/home/NPEPublicReports/1334/Downloadable%20Party%20Results/GP.csv",
             "/home/NPEPublicReports/1334/Downloadable%20Party%20Results/Gauteng.csv",
             "/home/NPEPublicReports/1334/Downloadable%20Party%20Results/National/GP.csv",
             "/home/NPEPublicReports/1334/Downloadable%20Party%20Results/National.csv"]:
    try:
        rr = s.get(B + path, timeout=300, stream=True)
        print("TRY", rr.status_code, rr.headers.get("content-length"), path)
        if rr.status_code == 200:
            print(next(rr.iter_content(600)).decode("utf-8", "replace"))
        rr.close()
    except Exception as e:
        print("TRY ERR", path, e)
