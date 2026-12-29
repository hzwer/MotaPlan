import pathlib,json,os,hashlib,sys
D=pathlib.Path(os.environ['MOTA_OUTPUT']);R=pathlib.Path(__file__).resolve().parent
version=4 if '--local' in sys.argv else 3
raw=(D/f'CASE_MODEL-v{version}-raw.json').read_bytes();m=json.loads(raw);names=m['schema']['names'];end=m['schema']['stateSize']
for i in range(end):
 old=m['scales'][i];m['scales'][i]=1.0
 for x in m['vectors']:x[i]*=old
 n=names[i]
 if n=='hp':m['weights'][i]=3
 elif n in ['atk','def']:m['weights'][i]=12
 elif n=='money':m['weights'][i]=2
 elif n in ['yellowKeys','blueKeys','redKeys']:m['weights'][i]=6
 elif n in ['weaponCount','armorCount']:m['weights'][i]=15
 elif n=='purchases':m['weights'][i]=8
m['source']['parentModelSHA256']=hashlib.sha256(raw).hexdigest()
m['source']['metricAdjustment']='State signed-log values retain unit scale; HP/attack/defense/keys strengthen state matching. No coordinate or action-order information added.'
text=json.dumps(m);(D/f'CASE_MODEL-v{version}.json').write_text(text)
if version==3:(R/'CASE_MODEL-v3.json').write_text(text)
print({'prototypes':len(m['vectors']),'features':len(names),'stateFeatures':end,'parent':m['source']['parentModelSHA256']})
