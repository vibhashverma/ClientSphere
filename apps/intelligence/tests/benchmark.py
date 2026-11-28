import json, pathlib, random, sys, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from app.main import app
random.seed(1)
S=[{"id":f"s{i}","name":f"S{i}","position":i,"probability":p,"is_won":i==5,"is_lost":i==6} for i,p in enumerate([10,25,50,75,100,0],1)]
N=20000
O=[]
for i in range(N):
    pos=random.randint(1,4); st=random.random()
    status="open" if st<0.6 else "won" if st<0.8 else "lost"
    sid={"open":f"s{pos}","won":"s5","lost":"s6"}[status]
    O.append({"id":str(i),"stage_id":sid,"amount":f"{random.randint(100,90000)}.{random.randint(0,99):02d}","status":status,"max_position":5 if status=="won" else pos,"created_at":"2026-01-01T00:00:00","closed_at":"2026-02-10T00:00:00","expected_close_date":"2026-12-01"})
c=TestClient(app); H={"x-service-token":"dev-only-service-token"}; out={"opportunities":N}
for ep in ("conversion","velocity","forecast"):
    t=time.perf_counter(); r=c.post(f"/v1/analytics/{ep}",json={"stages":S,"opportunities":O},headers=H); out[ep+"_s"]=round(time.perf_counter()-t,3); assert r.status_code==200
# exactness check against independent Decimal sum
from decimal import Decimal
won=sum((Decimal(o["amount"]) for o in O if o["status"]=="won"),Decimal(0))
f=c.post("/v1/analytics/forecast",json={"stages":S,"opportunities":O},headers=H).json()
assert Decimal(f["categories"]["closed_won"])==won.quantize(Decimal("0.01")); out["closed_won_matches_independent_sum"]=True
print(json.dumps(out,indent=1))
