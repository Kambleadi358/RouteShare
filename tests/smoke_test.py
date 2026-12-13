"""Run: python tests/smoke_test.py  (uses a temporary database)"""
import os, sys, tempfile
os.environ["DB_PATH"] = os.path.join(tempfile.mkdtemp(), "t.db")
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as A
from datetime import timedelta
c = A.app.test_client()
H = lambda t: {"Authorization": "Bearer " + t}
d = c.post("/api/demo/driver").get_json(); p = c.post("/api/demo/passenger").get_json()
dep = (A.now() + timedelta(days=2)).strftime(A.ISO)
r = c.post("/api/rides", json=dict(origin="Kothrud", destination="Baner", depart=dep, km=10, fuel_cost=65, luggage="Allowed"), headers=H(d["token"])).get_json()["ride"]
assert r["total_seats"] == 4 and r["available"] == 4, "5-seater must expose 4 slots"
assert c.put("/api/me", json={"name": "X"}, headers=H(d["token"])).status_code == 403, "locked fields"
for n in (1, 3):
    b = c.post(f"/api/rides/{r['id']}/book", json={"seats": n}, headers=H(p["token"])).get_json()
print("status after full booking:", b["ride"]["status"]); assert b["ride"]["status"] == "Full"
assert c.post(f"/api/rides/{r['id']}/book", json={"seats": 1}, headers=H(p["token"])).status_code == 409
assert c.post(f"/api/bookings/{b['booking']['id']}/cancel", headers=H(p["token"])).status_code == 200
assert c.get(f"/api/rides/{r['id']}").get_json()["ride"]["status"] == "Open"
assert c.post(f"/api/rides/{r['id']}/cancel", headers=H(d["token"])).status_code == 200
dash = c.get("/api/driver/dashboard", headers=H(d["token"])).get_json(); print("30d earnings", dash["earnings"], "km", dash["km"])
assert dash["earnings"] > 0 and c.get("/api/driver/report.csv", headers=H(d["token"])).status_code == 200
assert c.get("/api/passenger/dashboard", headers=H(p["token"])).get_json()["trips"] > 0
assert len(c.get("/api/rides?origin=Kothrud&seats=1").get_json()["rides"]) > 0
print("ALL SMOKE TESTS PASSED")
