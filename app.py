"""RouteShare - Carpool & Commute Ride-Share Board (Flask + SQLite)."""
import csv, io, math, os, random, re, secrets, sqlite3
from datetime import datetime, timedelta
from functools import wraps
from flask import Flask, Response, g, jsonify, request, send_from_directory
from werkzeug.security import check_password_hash, generate_password_hash

BASE = os.path.dirname(os.path.abspath(__file__))
DB = os.environ.get("DB_PATH", os.path.join(BASE, "routeshare.db"))
ISO = "%Y-%m-%dT%H:%M"
app = Flask(__name__, static_folder="static", static_url_path="/static")

PLACES = {
    "Kothrud": (18.5074, 73.8077), "Karve Nagar": (18.4896, 73.8203), "Hinjawadi": (18.5912, 73.7389),
    "Shivajinagar": (18.5308, 73.8475), "Swargate": (18.5018, 73.8636), "Pune Station": (18.5289, 73.8744),
    "Baner": (18.5590, 73.7868), "Wakad": (18.5987, 73.7609), "Viman Nagar": (18.5679, 73.9143),
    "Magarpatta": (18.5143, 73.9272), "Hadapsar": (18.5089, 73.9259), "VIT Pune (Bibwewadi)": (18.4636, 73.8682),
    "Aundh": (18.5584, 73.8076), "Pimpri": (18.6279, 73.8009), "Katraj": (18.4575, 73.8677),
    "Warje": (18.4833, 73.8004), "Kharadi": (18.5515, 73.9348), "Pune Airport": (18.5822, 73.9197),
}
ROUTES = [  # origin, destination, via, km
    ("Kothrud", "Hinjawadi", "Baner,Wakad", 19), ("Karve Nagar", "Hinjawadi", "Kothrud,Baner", 21),
    ("Kothrud", "VIT Pune (Bibwewadi)", "Karve Nagar,Swargate", 11), ("Hadapsar", "Hinjawadi", "Magarpatta,Shivajinagar,Baner", 31),
    ("Viman Nagar", "Kothrud", "Shivajinagar", 14), ("Swargate", "Pune Airport", "Pune Station,Viman Nagar", 15),
    ("Katraj", "Hinjawadi", "Swargate,Shivajinagar,Baner", 29), ("Aundh", "Magarpatta", "Shivajinagar", 19),
]
# (base fare INR, INR per km)
RATES = {"cab": {"Ola": (50, 15), "Uber": (55, 16), "Rapido": (40, 13)},
         "bike": {"Ola": (20, 7), "Uber": (25, 8), "Rapido": (15, 5.5)}}


# ---------- db helpers ----------
def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB)
        g.db.row_factory = sqlite3.Row
    return g.db

@app.teardown_appcontext
def close_db(_):
    d = g.pop("db", None)
    if d: d.close()

def q(sql, a=()):
    c = db().execute(sql, a); db().commit(); return c
def one(sql, a=()): return db().execute(sql, a).fetchone()
def many(sql, a=()): return [dict(r) for r in db().execute(sql, a).fetchall()]
def now(): return datetime.now().replace(second=0, microsecond=0)
def err(m, code=400): return jsonify(error=m), code

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, role TEXT, name TEXT, phone TEXT, email TEXT, pw TEXT,
 vehicle_name TEXT, capacity INTEGER, plate TEXT, license TEXT, pickup_note TEXT DEFAULT '', fuel_rate REAL DEFAULT 6.5,
 created TEXT, UNIQUE(role,email));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER);
CREATE TABLE IF NOT EXISTS rides(id INTEGER PRIMARY KEY, driver_id INTEGER, origin TEXT, destination TEXT, via TEXT, depart TEXT,
 vehicle_name TEXT, capacity INTEGER, plate TEXT, luggage TEXT, luggage_note TEXT, km REAL, fuel_cost REAL,
 total_seats INTEGER, available INTEGER, status TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY, ride_id INTEGER, passenger_id INTEGER, name TEXT, phone TEXT, seats INTEGER,
 amount REAL, ola REAL, uber REAL, rapido REAL, saved REAL, status TEXT, receipt TEXT, created TEXT);
"""

@app.after_request
def cors(r):
    r.headers["Access-Control-Allow-Origin"] = "*"
    r.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    r.headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,DELETE,OPTIONS"
    return r

@app.route("/api/<path:_>", methods=["OPTIONS"])
def options(_): return ("", 204)

@app.errorhandler(404)
def nf(e): return err("Not found", 404) if request.path.startswith("/api") else send_from_directory(BASE, "index.html")
@app.errorhandler(500)
def ise(e): return err("Server error", 500)


# ---------- pricing ----------
def fares(km, capacity, seats):
    kind = "bike" if capacity <= 2 else "cab"
    units = seats if kind == "bike" else math.ceil(seats / 4)
    return {k: round((b + p * km) * units) for k, (b, p) in RATES[kind].items()}, kind

def quote(r, seats):
    """Fuel is split between driver + all passengers (incl. this booking)."""
    people = (r["total_seats"] - r["available"]) + seats + 1
    per = round(r["fuel_cost"] / people, 2)
    total = round(per * seats, 2)
    f, kind = fares(r["km"], r["capacity"], seats)
    return {"seats": seats, "per_seat": per, "total": total, "people_sharing": people, "competitors": f, "vehicle_kind": kind,
            "saved_vs": {k: round(v - total) for k, v in f.items()}, "saved": max(0, round(min(f.values()) - total))}

def ride_dict(r, seats=1):
    r = dict(r)
    r["booked"] = r["total_seats"] - r["available"]
    r["shares"] = [{"passengers": k, "per_person": round(r["fuel_cost"] / (k + 1), 2), "left": r["total_seats"] - k}
                   for k in range(1, r["total_seats"] + 1)]
    seats = max(1, min(seats, max(r["available"], 1)))
    r["quote"] = quote(r, seats)
    return r

RIDE_SQL = "SELECT r.*, u.name AS driver_name, u.phone AS driver_phone, u.pickup_note FROM rides r JOIN users u ON u.id=r.driver_id "

def refresh_status(rid):
    r = one("SELECT * FROM rides WHERE id=?", (rid,))
    if r["status"] == "Cancelled": return
    q("UPDATE rides SET status=? WHERE id=?", ("Full" if r["available"] <= 0 else "Open", rid))


# ---------- auth ----------
def auth(role=None):
    def deco(f):
        @wraps(f)
        def w(*a, **k):
            t = request.headers.get("Authorization", "").replace("Bearer ", "")
            u = one("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?", (t,)) if t else None
            if not u: return err("Please log in first", 401)
            if role and u["role"] != role: return err(f"Only {role}s can do this", 403)
            g.user = dict(u); return f(*a, **k)
        return w
    return deco

def pub(u):
    u = dict(u); u.pop("pw", None); return u

def start_session(uid):
    t = secrets.token_urlsafe(24); q("INSERT INTO sessions VALUES(?,?)", (t, uid)); return t

def body(): return request.get_json(force=True, silent=True) or {}
def s(d, k): return str(d.get(k, "")).strip()

@app.post("/api/register/<role>")
def register(role):
    if role not in ("driver", "passenger"): return err("Invalid role")
    d = body()
    name, phone, email, pw = s(d, "name"), s(d, "phone"), s(d, "email").lower(), s(d, "password")
    if len(name) < 2: return err("Enter your full name")
    if not re.fullmatch(r"\d{10}", phone): return err("Phone must be 10 digits")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email): return err("Enter a valid email / Rider ID")
    if len(pw) < 6: return err("Password must be at least 6 characters")
    if one("SELECT 1 FROM users WHERE role=? AND email=?", (role, email)): return err("Account already exists, please login", 409)
    vn, cap, plate, lic = s(d, "vehicle_name"), 0, re.sub(r"[\s-]", "", s(d, "plate")).upper(), s(d, "license")
    if role == "driver":
        try: cap = int(d.get("capacity"))
        except (TypeError, ValueError): return err("Seating capacity must be a number")
        if not 2 <= cap <= 8: return err("Seating capacity must be between 2 and 8")
        if len(vn) < 2 or len(plate) < 6 or len(lic) < 5: return err("Vehicle name, number plate and licence number are required")
    c = q("INSERT INTO users(role,name,phone,email,pw,vehicle_name,capacity,plate,license,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
          (role, name, phone, email, generate_password_hash(pw), vn, cap, plate, lic, now().strftime(ISO)))
    return jsonify(token=start_session(c.lastrowid), user=pub(one("SELECT * FROM users WHERE id=?", (c.lastrowid,)))), 201

@app.post("/api/login/<role>")
def login(role):
    d = body(); u = one("SELECT * FROM users WHERE role=? AND email=?", (role, s(d, "email").lower()))
    if not u or not check_password_hash(u["pw"], s(d, "password")): return err("Invalid email or password", 401)
    return jsonify(token=start_session(u["id"]), user=pub(u))

@app.post("/api/demo/<role>")
def demo(role):
    u = one("SELECT * FROM users WHERE role=? ORDER BY id LIMIT 1", (role,))
    if not u: return err("Unknown role", 404)
    if role == "passenger": u = one("SELECT * FROM users WHERE email='passenger@demo.com'")
    return jsonify(token=start_session(u["id"]), user=pub(u))

@app.post("/api/logout")
@auth()
def logout():
    q("DELETE FROM sessions WHERE user_id=?", (g.user["id"],)); return jsonify(ok=True)

@app.get("/api/me")
@auth()
def me(): return jsonify(user=pub(g.user))

@app.put("/api/me")
@auth()
def update_me():
    """Only non-locked preferences can change; identity & vehicle fields are immutable."""
    d = body()
    locked = {"name", "phone", "email", "vehicle_name", "capacity", "plate", "license", "role"} & set(d)
    if locked: return err("Registration details are locked: " + ", ".join(sorted(locked)), 403)
    if g.user["role"] != "driver": return err("Passenger profile has no editable fields", 400)
    try: rate = float(d.get("fuel_rate", g.user["fuel_rate"]))
    except ValueError: return err("Invalid fuel rate")
    if not 0.5 <= rate <= 50: return err("Fuel rate must be between 0.5 and 50 INR/km")
    q("UPDATE users SET pickup_note=?, fuel_rate=? WHERE id=?", (s(d, "pickup_note")[:200], rate, g.user["id"]))
    return jsonify(user=pub(one("SELECT * FROM users WHERE id=?", (g.user["id"],))))


# ---------- public ----------
@app.get("/")
def home(): return send_from_directory(BASE, "index.html")

@app.get("/api/config")
def config():
    return jsonify(maps_key=os.environ.get("GOOGLE_MAPS_API_KEY", ""), places=PLACES,
                   routes=[dict(origin=o, destination=d, via=v, km=k) for o, d, v, k in ROUTES])

@app.get("/api/stats")
def stats():
    return jsonify(
        open_rides=one("SELECT COUNT(*) c FROM rides WHERE status='Open' AND depart>=?", (now().strftime(ISO),))["c"],
        drivers=one("SELECT COUNT(*) c FROM users WHERE role='driver'")["c"],
        passengers=one("SELECT COUNT(*) c FROM users WHERE role='passenger'")["c"],
        bookings=one("SELECT COUNT(*) c FROM bookings WHERE status='Confirmed'")["c"],
        saved=round(one("SELECT COALESCE(SUM(saved),0) c FROM bookings WHERE status='Confirmed'")["c"]))

@app.get("/api/estimate")
def estimate():
    try:
        km, rate = float(request.args.get("km", 0)), float(request.args.get("rate", 6.5))
        pax, cap = int(request.args.get("passengers", 1)), int(request.args.get("capacity", 5))
    except ValueError: return err("Invalid numbers")
    if km <= 0 or pax < 1: return err("km and passengers must be positive")
    r = {"fuel_cost": km * rate, "km": km, "capacity": cap, "total_seats": max(cap - 1, 1), "available": max(cap - 1, 1) - pax}
    out = quote(r, 1); out["fuel_total"] = round(km * rate); return jsonify(out)


# ---------- rides ----------
@app.get("/api/rides")
def search_rides():
    a = request.args
    try: seats = max(1, int(a.get("seats", 1)))
    except ValueError: return err("Invalid seats")
    sql, p = RIDE_SQL + "WHERE r.status='Open' AND r.available>=? AND r.depart>=?", [seats, a.get("after") or now().strftime(ISO)]
    for col, key in (("r.origin", "origin"), ("r.destination", "destination"), ("r.vehicle_name", "vehicle")):
        if a.get(key): sql += f" AND ({col} LIKE ? OR (r.via LIKE ? AND '{key}'!='vehicle'))"; p += [f"%{a[key].strip()}%"] * 2
    rows = [ride_dict(r, seats) for r in many(sql + " ORDER BY r.depart", p)]
    rows.sort(key=lambda r: (r["quote"]["per_seat"], r["depart"]))
    return jsonify(rides=rows)

@app.get("/api/rides/<int:rid>")
def get_ride(rid):
    r = one(RIDE_SQL + "WHERE r.id=?", (rid,))
    if not r: return err("Ride not found", 404)
    return jsonify(ride=ride_dict(r, int(request.args.get("seats", 1) or 1)))

@app.post("/api/rides")
@auth("driver")
def post_ride():
    d, u = body(), g.user
    o, de = s(d, "origin"), s(d, "destination")
    if not o or not de or o.lower() == de.lower(): return err("Origin and destination must be different")
    try:
        dep = datetime.strptime(s(d, "depart"), ISO); km = float(d.get("km")); fuel = float(d.get("fuel_cost"))
    except (ValueError, TypeError): return err("Check departure time, distance and fuel cost")
    if dep < now() - timedelta(minutes=5): return err("Departure must be in the future")
    if km <= 0 or fuel < 0: return err("Distance must be > 0 and fuel cost >= 0")
    lug = s(d, "luggage") if s(d, "luggage") in ("Allowed", "Not Allowed") else "Not Allowed"
    slots = u["capacity"] - 1  # driver occupies one seat
    c = q("INSERT INTO rides(driver_id,origin,destination,via,depart,vehicle_name,capacity,plate,luggage,luggage_note,km,fuel_cost,"
          "total_seats,available,status,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          (u["id"], o, de, s(d, "via"), dep.strftime(ISO), u["vehicle_name"], u["capacity"], u["plate"], lug, s(d, "luggage_note")[:150],
           km, round(fuel, 2), slots, slots, "Open", now().strftime(ISO)))
    return jsonify(ride=ride_dict(one(RIDE_SQL + "WHERE r.id=?", (c.lastrowid,)))), 201

@app.get("/api/driver/rides")
@auth("driver")
def driver_rides():
    out = []
    for r in many(RIDE_SQL + "WHERE r.driver_id=? ORDER BY r.depart DESC", (g.user["id"],)):
        r = ride_dict(r); r["bookings"] = many("SELECT * FROM bookings WHERE ride_id=? ORDER BY id", (r["id"],)); out.append(r)
    return jsonify(rides=out)

def own_ride(rid):
    r = one("SELECT * FROM rides WHERE id=? AND driver_id=?", (rid, g.user["id"])); return r

@app.post("/api/rides/<int:rid>/cancel")
@auth("driver")
def cancel_ride(rid):
    r = own_ride(rid)
    if not r: return err("Ride not found", 404)
    if r["status"] == "Cancelled": return err("Ride already cancelled")
    q("UPDATE bookings SET status='Cancelled by driver' WHERE ride_id=? AND status='Confirmed'", (rid,))
    q("UPDATE rides SET status='Cancelled', available=total_seats WHERE id=?", (rid,))
    return jsonify(ok=True)

@app.post("/api/rides/<int:rid>/status")
@auth("driver")
def set_status(rid):
    r, st = own_ride(rid), s(body(), "status")
    if not r: return err("Ride not found", 404)
    if r["status"] == "Cancelled": return err("Cancelled rides cannot be changed")
    if st == "Full": q("UPDATE rides SET status='Full' WHERE id=?", (rid,))
    elif st == "Open":
        if r["available"] <= 0: return err("No seats available to reopen")
        q("UPDATE rides SET status='Open' WHERE id=?", (rid,))
    else: return err("Status must be Open or Full")
    return jsonify(ok=True)

@app.post("/api/rides/<int:rid>/book")
@auth("passenger")
def book(rid):
    d, u = body(), g.user
    r = one("SELECT * FROM rides WHERE id=?", (rid,))
    if not r: return err("Ride not found", 404)
    try: seats = int(d.get("seats", 1))
    except (TypeError, ValueError): return err("Invalid seats")
    if r["status"] != "Open": return err(f"Ride is {r['status']}", 409)
    if seats < 1 or seats > r["available"]: return err(f"Only {r['available']} seat(s) available", 409)
    name, phone = s(d, "name") or u["name"], s(d, "phone") or u["phone"]
    if not re.fullmatch(r"\d{10}", phone) or len(name) < 2: return err("Enter valid name and 10-digit phone")
    qt = quote(dict(r), seats); c = qt["competitors"]
    code = "RS" + secrets.token_hex(3).upper()
    bid = q("INSERT INTO bookings(ride_id,passenger_id,name,phone,seats,amount,ola,uber,rapido,saved,status,receipt,created) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", (rid, u["id"], name, phone, seats, qt["total"], c["Ola"], c["Uber"], c["Rapido"],
            qt["saved"], "Confirmed", code, now().strftime(ISO))).lastrowid
    q("UPDATE rides SET available=available-? WHERE id=?", (seats, rid)); refresh_status(rid)
    b = dict(one("SELECT * FROM bookings WHERE id=?", (bid,)))
    return jsonify(booking=b, ride=ride_dict(one(RIDE_SQL + "WHERE r.id=?", (rid,))), quote=qt), 201

@app.post("/api/bookings/<int:bid>/cancel")
@auth("passenger")
def cancel_booking(bid):
    b = one("SELECT * FROM bookings WHERE id=? AND passenger_id=?", (bid, g.user["id"]))
    if not b: return err("Booking not found", 404)
    if b["status"] != "Confirmed": return err("Booking is not active")
    r = one("SELECT * FROM rides WHERE id=?", (b["ride_id"],))
    if r["depart"] < now().strftime(ISO): return err("Ride already departed")
    q("UPDATE bookings SET status='Cancelled' WHERE id=?", (bid,))
    q("UPDATE rides SET available=MIN(total_seats, available+?) WHERE id=?", (b["seats"], r["id"])); refresh_status(r["id"])
    return jsonify(ok=True)


# ---------- dashboards ----------
def driver_rows():
    since, till = (now() - timedelta(days=30)).strftime(ISO), now().strftime(ISO)
    return many("SELECT b.*, r.origin, r.destination, r.depart, r.km, r.vehicle_name FROM bookings b JOIN rides r ON r.id=b.ride_id "
                "WHERE r.driver_id=? AND r.depart>=? AND r.depart<=? AND r.status!='Cancelled' ORDER BY r.depart DESC", (g.user["id"], since, till))

@app.get("/api/driver/dashboard")
@auth("driver")
def driver_dash():
    rows, ok = driver_rows(), [b for b in driver_rows() if b["status"] == "Confirmed"]
    ride_km = {}
    for b in ok: ride_km[b["ride_id"]] = b["km"]
    daily = {}
    for b in ok: daily[b["depart"][:10]] = round(daily.get(b["depart"][:10], 0) + b["amount"], 2)
    up = one("SELECT COUNT(*) c FROM rides WHERE driver_id=? AND status IN('Open','Full') AND depart>?", (g.user["id"], now().strftime(ISO)))["c"]
    return jsonify(earnings=round(sum(b["amount"] for b in ok), 2), km=round(sum(ride_km.values()), 1), trips=len(ride_km),
                   passengers=sum(b["seats"] for b in ok), bookings=rows, daily=daily, upcoming_rides=up)

@app.get("/api/driver/report.csv")
@auth("driver")
def driver_report():
    out = io.StringIO(); w = csv.writer(out)
    w.writerow(["Departure", "Route", "Km", "Passenger", "Phone", "Seats", "Amount (INR)", "Status", "Receipt"])
    for b in driver_rows():
        w.writerow([b["depart"], f'{b["origin"]} -> {b["destination"]}', b["km"], b["name"], b["phone"], b["seats"], b["amount"], b["status"], b["receipt"]])
    return Response(out.getvalue(), mimetype="text/csv", headers={"Content-Disposition": "attachment; filename=routeshare_30day_report.csv"})

@app.get("/api/passenger/dashboard")
@auth("passenger")
def passenger_dash():
    rows = many("SELECT b.*, r.origin, r.destination, r.via, r.depart, r.vehicle_name, r.plate, r.status AS ride_status, r.luggage, "
                "u.name AS driver_name, u.phone AS driver_phone FROM bookings b JOIN rides r ON r.id=b.ride_id JOIN users u ON u.id=r.driver_id "
                "WHERE b.passenger_id=? ORDER BY r.depart DESC", (g.user["id"],))
    ok = [b for b in rows if b["status"] == "Confirmed"]
    return jsonify(spent=round(sum(b["amount"] for b in ok), 2), saved=round(sum(b["saved"] for b in ok)), trips=len(ok), bookings=rows)


# ---------- seed ----------
def seed():
    if one("SELECT 1 FROM users LIMIT 1"): return
    rnd, t0 = random.Random(7), now()
    def user(role, name, phone, email, vn=None, cap=0, plate=None, lic=None, rate=6.5):
        return q("INSERT INTO users(role,name,phone,email,pw,vehicle_name,capacity,plate,license,fuel_rate,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                 (role, name, phone, email, generate_password_hash("demo123"), vn, cap, plate, lic, rate, t0.strftime(ISO))).lastrowid
    drivers = [user("driver", "Rohan Patil", "9876500001", "driver@demo.com", "Maruti Dzire", 5, "MH12AB1234", "MH1220190012345"),
               user("driver", "Sneha Joshi", "9876500002", "sneha@demo.com", "Hyundai Creta", 5, "MH14CD5678", "MH1420180054321"),
               user("driver", "Amit Deshmukh", "9876500003", "amit@demo.com", "Honda Activa (Bike)", 2, "MH12EF9012", "MH1220200098765", 2.2),
               user("driver", "Vikram Rao", "9876500004", "vikram@demo.com", "Toyota Innova", 7, "MH12GH3456", "MH1220170011223", 8)]
    pax = [user("passenger", "Priya Sharma", "9876500101", "passenger@demo.com"), user("passenger", "Arjun Mehta", "9876500102", "arjun@demo.com"),
           user("passenger", "Neha Kulkarni", "9876500103", "neha@demo.com"), user("passenger", "Karan Shah", "9876500104", "karan@demo.com")]
    def mk(di, route, when, status="Open"):
        u, (o, de, via, km) = one("SELECT * FROM users WHERE id=?", (drivers[di],)), route
        slots = u["capacity"] - 1
        return q("INSERT INTO rides(driver_id,origin,destination,via,depart,vehicle_name,capacity,plate,luggage,luggage_note,km,fuel_cost,total_seats,available,status,created)"
                 " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (u["id"], o, de, via, when.strftime(ISO), u["vehicle_name"], u["capacity"], u["plate"],
                 "Not Allowed" if u["capacity"] == 2 else "Allowed", "One small bag per person" if u["capacity"] != 2 else "", km,
                 round(km * u["fuel_rate"], 2), slots, slots, status, t0.strftime(ISO))).lastrowid
    def bk(rid, pid, seats, status="Confirmed"):
        r, p = dict(one("SELECT * FROM rides WHERE id=?", (rid,))), one("SELECT * FROM users WHERE id=?", (pid,))
        qt = quote(r, seats); c = qt["competitors"]
        q("INSERT INTO bookings(ride_id,passenger_id,name,phone,seats,amount,ola,uber,rapido,saved,status,receipt,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
          (rid, pid, p["name"], p["phone"], seats, qt["total"], c["Ola"], c["Uber"], c["Rapido"], qt["saved"], status, "RS" + secrets.token_hex(3).upper(), t0.strftime(ISO)))
        if status == "Confirmed": q("UPDATE rides SET available=available-? WHERE id=?", (seats, rid))
        refresh_status(rid)
    for day in range(1, 29, 2):  # 30-day history for the demo driver
        rid = mk(0, ROUTES[day % len(ROUTES)], (t0 - timedelta(days=day)).replace(hour=8 + day % 3, minute=30))
        for pid in rnd.sample(pax, rnd.randint(1, 3)): bk(rid, pid, 1)
    for day in (3, 9, 15):
        rid = mk(2, ROUTES[day % len(ROUTES)], (t0 - timedelta(days=day)).replace(hour=9, minute=0)); bk(rid, pax[0], 1)
    def fut(d, h, m): return (t0 + timedelta(days=d)).replace(hour=h, minute=m)
    r1 = mk(0, ROUTES[0], fut(1, 8, 30)); bk(r1, pax[1], 1)
    r2 = mk(0, ROUTES[2], fut(2, 9, 0))
    r3 = mk(1, ROUTES[1], fut(1, 8, 45)); bk(r3, pax[1], 2); bk(r3, pax[2], 2)  # Full
    mk(1, ROUTES[4], fut(3, 18, 0))
    r5 = mk(2, ROUTES[7], fut(1, 9, 15)); bk(r5, pax[2], 1)  # bike Full
    mk(3, ROUTES[3], fut(2, 7, 45)); mk(3, ROUTES[6], fut(4, 8, 0))
    mk(1, ROUTES[5], fut(5, 5, 30), "Cancelled")
    bk(r2, pax[0], 1)  # demo passenger's upcoming trip
    bk(r1, pax[3], 1, "Cancelled")
    past = mk(1, ROUTES[2], t0 - timedelta(days=4)); bk(past, pax[0], 2)

def init():
    c = sqlite3.connect(DB); c.executescript(SCHEMA); c.commit(); c.close()
    with app.app_context(): seed()

init()
if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
