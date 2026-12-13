# RouteShare — Technology, Run & Integration Guide

## 1. What the app is
RouteShare is a carpool / commute board with two sides: **Driver** (post rides, manage seats, 30-day earnings & report) and **Passenger** (search, compare vs Ola/Uber/Rapido, book, track ₹ spent/saved). Fuel cost is split between the driver and every passenger.

## 2. Tech stack & where to find each technology
| Technology | Role | Where to look |
|---|---|---|
| **Python 3.10+** | Backend language | `app.py`, `tests/smoke_test.py` |
| **Flask 3** (not Django) | REST API + serves the page. Chosen over Django: one file, no migrations, runs in seconds | `app.py` (`@app.get/post/put` routes) |
| **SQLite 3** (`sqlite3` module) | Database; file `routeshare.db` is auto-created and seeded | `SCHEMA` and `seed()` in `app.py` |
| **Werkzeug security** | Password hashing (`generate_password_hash`) | `register()`, `login()` in `app.py` |
| **Token sessions** | Random token stored in `sessions` table, sent as `Authorization: Bearer` | `auth()` decorator in `app.py`; `api()` in `static/app.js` |
| **HTML5** | Single page shell (landing + containers) | `index.html` |
| **CSS3** (Grid/Flexbox, responsive) | Styling, status badges, toasts | `static/styles.css` |
| **Vanilla JavaScript (ES2020)** | SPA: views, forms, fetch calls, rendering | `static/app.js` |
| **Leaflet 1.9 + OpenStreetMap** | Default interactive map (CDN) | `lmap()` in `static/app.js` |
| **Inline SVG** | Offline route visualizer if Leaflet/internet is unavailable | `svgmap()` |
| **Google Maps JS API (Maps, Directions, Places)** | Used automatically when `GOOGLE_MAPS_API_KEY` is set | `gmap()`, `attachPlaces()`; key delivered by `/api/config` |
| **Docker** | Container packaging | `Dockerfile` |
| **REST / JSON, CORS** | API style; CORS headers added in `cors()` | `app.py` |
| **CSV** | 30-day driver report download | `/api/driver/report.csv` |

## 3. Folder layout
```
routeshare/
├── app.py              # Flask API, business rules, DB, seed data
├── index.html          # landing page + app shell
├── static/styles.css   # UI styling
├── static/app.js       # front-end logic + maps
├── tests/smoke_test.py # end-to-end API test
├── requirements.txt  Dockerfile  .env.example  README.md
└── docs/TECH_GUIDE.md  # this document
```

## 4. Running the application
**Local (Windows / macOS / Linux)**
```bash
cd routeshare
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
python app.py                   # open http://localhost:5000
```
**With Google Maps (optional):** `export GOOGLE_MAPS_API_KEY=your_key` (Windows PowerShell: `$env:GOOGLE_MAPS_API_KEY="your_key"`) before `python app.py`. Enable *Maps JavaScript API, Directions API, Places API* on the key. Without a key the Leaflet / SVG map is used.

**Docker**
```bash
docker build -t routeshare .
docker run -p 5000:5000 -v routeshare-data:/data -e GOOGLE_MAPS_API_KEY= routeshare
```
**Test:** `python tests/smoke_test.py` → prints `ALL SMOKE TESTS PASSED`.
**Reset demo data:** stop the app, delete `routeshare.db`, start again.

## 5. Demo accounts (password `demo123`)
Click **⚡ 1-click demo login** on the login screen, or use: Driver `driver@demo.com` (Rohan Patil, Maruti Dzire 5-seater), other drivers `sneha@`, `amit@` (bike), `vikram@` (7-seater) `demo.com`; Passenger `passenger@demo.com` (Priya Sharma).

## 6. Business rules implemented
- **Seats:** `available = capacity − 1` (driver takes one). 5-seater → 4 slots; bike (2) → 1 slot.
- **Fuel split:** per person = `fuel_cost ÷ (passengers_already_booked + seats_requested + 1)`. 1 passenger → ÷2, 2 → ÷3, 3 → ÷4. The ride form and "My rides" show the full table live.
- **Status:** `Open` → `Full` automatically at 0 seats; cancelling a booking reopens it; driver may mark Full/Reopen manually or **Cancel** the ride (all bookings become *Cancelled by driver*, seats restored).
- **Savings:** Ola/Uber/Rapido are *estimates* from base fare + ₹/km (cab vs bike rates in `RATES`). Saved = cheapest app − your fuel share.
- **Locked profile:** name, phone, email/rider ID, vehicle, capacity, plate, licence cannot be edited (`PUT /api/me` returns 403). Only fuel rate and pickup note are editable.
- **30-day dashboard:** confirmed bookings on non-cancelled rides that already departed within 30 days.

## 7. REST API
| Method & path | Auth | Purpose |
|---|---|---|
| POST `/api/register/<driver\|passenger>` · `/api/login/<role>` · `/api/demo/<role>` · `/api/logout` | – | Auth |
| GET/PUT `/api/me` | any | Profile (PUT only unlocked fields) |
| GET `/api/config` `/api/stats` `/api/estimate?km=&rate=&passengers=` | – | Map key/places, landing stats, fare calculator |
| GET `/api/rides?origin=&destination=&seats=&vehicle=&after=` | – | Search (sorted: cheapest, earliest) |
| GET `/api/rides/<id>?seats=n` | – | Ride + live quote |
| POST `/api/rides` | driver | Post ride |
| GET `/api/driver/rides` · `/api/driver/dashboard` · `/api/driver/report.csv` | driver | My rides, 30-day stats, CSV |
| POST `/api/rides/<id>/cancel` · `/api/rides/<id>/status` | driver | Cancel / Open / Full |
| POST `/api/rides/<id>/book` · `/api/bookings/<id>/cancel` | passenger | Book & cancel |
| GET `/api/passenger/dashboard` | passenger | Spent, saved, driver details |

## 8. How the technologies integrate
1. **Browser** loads `index.html` (served by Flask `/`), which pulls `styles.css`, `app.js` and Leaflet (CDN).
2. `app.js` calls `/api/config` → learns whether a Google key exists and receives the place → coordinate table.
3. Every action is a `fetch()` JSON call carrying the session token; Flask validates it (`auth()`), applies rules, reads/writes SQLite, returns JSON.
4. **Map flow:** `drawMap()` picks Google Directions (if key + load OK) → else Leaflet polyline through origin/via/destination coordinates → else SVG. Place inputs use a `<datalist>` or Google Places Autocomplete.
5. **Booking flow:** passenger selects ride → `GET /rides/<id>?seats=n` (server quote) → `POST /book` → server decrements seats, sets Full, stores receipt + Ola/Uber/Rapido snapshot → dashboards read the stored values.
6. **Report flow:** `/driver/report.csv` → browser Blob download; "View/Print" renders the same data in a modal and uses `window.print()` (Save as PDF).

## 9. Suggested live-demo script (5 min)
Landing page & calculator → Driver demo login → Post ride (see 4 slots + split table) → Dashboard (₹, km, CSV) → Logout → Passenger demo login → Search Kothrud→Hinjawadi (2 seats) → Book (receipt, savings) → Spend & Savings → cancel booking → back as driver to see seats restored.

## 10. Notes & limits
Competitor prices are estimates, not live app prices. Demo-grade auth (no OTP/email verification). For production add HTTPS, rate limiting, a production server (gunicorn) and a hosted DB.
