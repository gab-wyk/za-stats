"""Sea outside the basemap extract for the review copy: Natural Earth 10 m ocean, minus the
extract box, simplified. Usage: python3 ocean.py <ne_10m_ocean.geojson> <basemap.pmtiles> <out ocean.json>
ne_10m_ocean.geojson: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_ocean.geojson"""
import json, sys
from shapely.geometry import shape, box, mapping
from shapely.ops import unary_union
from pmtiles.reader import Reader, MmapSource
h=Reader(MmapSource(open(sys.argv[2],'rb'))).header()
ext=box(h['min_lon_e7']/1e7+0.02,h['min_lat_e7']/1e7+0.02,h['max_lon_e7']/1e7-0.02,h['max_lat_e7']/1e7-0.02)
area=box(-15,-75,75,15)
g=unary_union([shape(f['geometry']) for f in json.load(open(sys.argv[1]))['features']]).intersection(area).difference(ext).simplify(0.01)
def rnd(c):
    return [rnd(x) for x in c] if isinstance(c[0],(list,tuple)) else [round(c[0],3),round(c[1],3)]
m=mapping(g); m={'type':m['type'],'coordinates':rnd(json.loads(json.dumps(m['coordinates'])))}
json.dump({'type':'FeatureCollection','features':[{'type':'Feature','properties':{},'geometry':m}]},open(sys.argv[3],'w'),separators=(',',':'))
