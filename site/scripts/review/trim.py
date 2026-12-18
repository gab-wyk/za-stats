"""Trim the Planetiler basemap for the review copy: whole country to SPLIT, metros to z13, kept areas to z14.
Usage: python3 trim.py <area ids, comma-separated> <split zoom>  (paths below)"""
import json, math, sys
from pmtiles.reader import Reader, MmapSource, all_tiles
from pmtiles.writer import Writer
from pmtiles.tile import zxy_to_tileid, Compression
# detail boxes: metros + kept areas (from build's areas list)
BOXES=[(18.30,-34.40,19.00,-33.55),(27.70,-26.45,28.45,-25.55),(30.80,-30.05,31.12,-29.70),
       (25.45,-34.08,25.72,-33.85),(27.78,-33.08,27.98,-32.92),(26.12,-29.20,26.30,-29.05)]
areas=json.load(open('/home/user/za-stats/site/dist/data/areas.geojson'))
keep=set(sys.argv[1].split(','))
AREABOXES=[]
for f in areas['features']:
    if f['properties']['id'] in keep:
        g=f['geometry']; pts=[p for ring in (g['coordinates'] if g['type']=='Polygon' else [r for poly in g['coordinates'] for r in poly]) for p in ring]
        xs=[p[0] for p in pts]; ys=[p[1] for p in pts]
        AREABOXES.append((min(xs)-.03,min(ys)-.03,max(xs)+.03,max(ys)+.03))
def tb(z,x,y):
    n=2**z; lon=lambda t:t/n*360-180
    lat=lambda t:math.degrees(math.atan(math.sinh(math.pi*(1-2*t/n))))
    return (lon(x),lat(y+1),lon(x+1),lat(y))
meet=lambda a,b:a[0]<=b[2] and b[0]<=a[2] and a[1]<=b[3] and b[1]<=a[3]
SPLIT=int(sys.argv[2])
f=open('/tmp/rv/dl/basemap.pmtiles','rb'); r=Reader(MmapSource(f)); h=r.header(); meta=r.metadata()
out=open('/tmp/rv/assets/basemap.pmtiles','wb'); w=Writer(out)
tiles=[]; total=0
for (z,x,y),data in all_tiles(r.get_bytes):
    boxes=AREABOXES if z==14 else BOXES+AREABOXES
    if z<=SPLIT or any(meet(b,tb(z,x,y)) for b in boxes):
        tiles.append((zxy_to_tileid(z,x,y),data)); total+=len(data)
tiles.sort()
for t,d in tiles: w.write_tile(t,d)
hh={k:h[k] for k in ('tile_type','tile_compression','min_zoom','max_zoom','min_lon_e7','min_lat_e7','max_lon_e7','max_lat_e7','center_zoom','center_lon_e7','center_lat_e7')}
meta['za_stats_detail_from']=SPLIT+1
w.finalize(hh,meta)
print(len(tiles), round(total/1e6,1))
