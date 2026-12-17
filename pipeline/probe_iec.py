"""Temporary probe of the IEC 2024 national zip. Removed before merge."""
import io
import zipfile

import requests

u = "https://results.elections.org.za/home/NPEPublicReports/1334/National%20Ballot/Downloadable%20Results/National.zip"
r = requests.get(u, timeout=1200, headers={"User-Agent": "za-stats-probe"})
print("STATUS", r.status_code, len(r.content))
z = zipfile.ZipFile(io.BytesIO(r.content))
for i in z.infolist():
    print("FILE", i.filename, i.file_size)
for i in z.infolist()[:2]:
    with z.open(i) as f:
        head = f.read(3000).decode("utf-8-sig", "replace")
    print("HEAD", i.filename)
    for line in head.splitlines()[:12]:
        print("   ", line[:400])
