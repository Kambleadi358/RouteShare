# RouteShare — Carpool & Commute Ride-Share Board
Flask + SQLite + vanilla JS. Full guide: `docs/TECH_GUIDE.md`.

```bash
pip install -r requirements.txt
python app.py          # http://localhost:5000
```
Use the **⚡ 1-click demo login** (Driver / Passenger). Optional: set `GOOGLE_MAPS_API_KEY` for Google Maps; otherwise the built-in Leaflet/SVG map is used.
Docker: `docker build -t routeshare . && docker run -p 5000:5000 routeshare`. Test: `python tests/smoke_test.py`.
