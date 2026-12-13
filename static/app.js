/* RouteShare front-end (vanilla JS SPA) */
const S = { token: localStorage.getItem('rs_token'), user: null, cfg: null, role: 'driver', mode: 'login', tab: null, gfail: false };
const $ = id => document.getElementById(id);
const inr = n => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const inr2 = n => '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fdt = s => new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const badge = st => `<span class="badge ${st.toLowerCase().split(' ')[0]}">${st}</span>`;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function api(path, o = {}) {
  const r = await fetch('/api' + path, { method: o.method || 'GET', body: o.body ? JSON.stringify(o.body) : undefined,
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) } });
  if (o.raw) return r;
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}
function toast(m, bad) { const t = document.createElement('div'); t.className = 'toast' + (bad ? ' err' : ''); t.textContent = m; $('toasts').append(t); setTimeout(() => t.remove(), 3600); }
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
function openModal(html, wide) { $('mbox').className = 'box' + (wide ? ' wide' : ''); $('mbox').innerHTML = html; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); }
function show(v) { ['landing', 'auth', 'app'].forEach(x => $(x).classList.toggle('hidden', x !== v)); window.scrollTo(0, 0); }
function go(v) { if (v === 'landing') { show('landing'); setTimeout(preview, 50); } else if (S.user) renderApp(); }

/* ---------- MAPS: Google (if key) -> Leaflet -> SVG fallback ---------- */
const maps = {};
function known(n) { const k = Object.keys(S.cfg.places).find(p => p.toLowerCase() === String(n).trim().toLowerCase()); return k ? { n: k, c: S.cfg.places[k] } : null; }
function drawMap(id, o, d, via) {
  const el = $(id); if (!el) return;
  const names = [o, ...String(via || '').split(',').map(x => x.trim()).filter(Boolean), d];
  const gOK = S.cfg.maps_key && window.google && google.maps && !S.gfail;
  if (gOK) return gmap(el, names);
  const P = names.map(known).filter(Boolean);
  if (!known(o) || !known(d) || P.length < 2) { el.innerHTML = '<div class="mapmsg">Choose known Pune places to see the route</div>'; return; }
  if (window.L) return lmap(id, el, P);
  svgmap(el, P);
}
function lmap(id, el, P) {
  if (maps[id]) { maps[id].remove(); delete maps[id]; }
  el.innerHTML = ''; const m = L.map(el, { scrollWheelZoom: false }); maps[id] = m;
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 18 }).addTo(m);
  const pts = P.map(p => p.c); L.polyline(pts, { color: '#4f46e5', weight: 5, opacity: .85 }).addTo(m);
  P.forEach((p, i) => L.circleMarker(p.c, { radius: i === 0 || i === P.length - 1 ? 9 : 5, color: i === 0 ? '#10b981' : i === P.length - 1 ? '#ef4444' : '#4f46e5', fillOpacity: 1 }).addTo(m).bindTooltip(p.n, { permanent: i === 0 || i === P.length - 1 }));
  m.fitBounds(L.latLngBounds(pts).pad(.25)); setTimeout(() => m.invalidateSize(), 100);
}
function svgmap(el, P) {  // offline fallback: no external library needed
  const la = P.map(p => p.c[0]), lo = P.map(p => p.c[1]), a0 = Math.min(...la), a1 = Math.max(...la), o0 = Math.min(...lo), o1 = Math.max(...lo);
  const X = c => 30 + (c[1] - o0) / ((o1 - o0) || 1) * 540, Y = c => 270 - (c[0] - a0) / ((a1 - a0) || 1) * 240;
  el.innerHTML = `<svg viewBox="0 0 600 300" width="100%" height="100%"><polyline fill="none" stroke="#4f46e5" stroke-width="5" points="${P.map(p => X(p.c) + ',' + Y(p.c)).join(' ')}"/>` +
    P.map((p, i) => `<circle cx="${X(p.c)}" cy="${Y(p.c)}" r="${i % (P.length - 1) === 0 ? 9 : 5}" fill="${i === 0 ? '#10b981' : i === P.length - 1 ? '#ef4444' : '#4f46e5'}"/><text x="${X(p.c) + 10}" y="${Y(p.c) - 8}" font-size="12">${p.n}</text>`).join('') + '</svg>';
}
function gmap(el, names) {
  const map = new google.maps.Map(el, { zoom: 11, center: { lat: 18.52, lng: 73.85 } });
  const loc = n => (known(n) ? n : n) + ', Pune, India';
  const ds = new google.maps.DirectionsService(), dr = new google.maps.DirectionsRenderer({ map });
  ds.route({ origin: loc(names[0]), destination: loc(names[names.length - 1]), travelMode: 'DRIVING',
    waypoints: names.slice(1, -1).map(n => ({ location: loc(n), stopover: false })) },
    (res, st) => { if (st === 'OK') dr.setDirections(res); else { S.gfail = true; toast('Google Directions unavailable — using built-in map'); } });
}
function attachPlaces() {  // Google Places autocomplete (only when a key is configured)
  if (!(S.cfg.maps_key && window.google && google.maps && google.maps.places) || S.gfail) return;
  document.querySelectorAll('input[data-place]').forEach(i => { const a = new google.maps.places.Autocomplete(i, { componentRestrictions: { country: 'in' } }); a.addListener('place_changed', () => { const p = a.getPlace(); if (p && p.name) i.value = p.name; i.dispatchEvent(new Event('change')); }); });
}

/* ---------- LANDING ---------- */
const cmpHTML = (q, label = 'Fuel share') => `<div class="cmp">${Object.entries(q.competitors).map(([k, v]) => `<div>${k}${q.vehicle_kind === 'bike' ? ' Bike' : ''}<b>${inr(v)}</b><em>Save ${inr(q.saved_vs[k])}</em></div>`).join('')}</div>`;
async function preview() {
  const r = S.cfg.routes[+$('pvRoute').value || 0];
  drawMap('pvMap', r.origin, r.destination, r.via);
  const q = await api(`/estimate?km=${r.km}&rate=6.5&passengers=2`);
  $('pvFare').innerHTML = `<p class="muted">${r.km} km · fuel total ${inr(q.fuel_total)} shared by driver + 2 riders</p><div class="price">${inr(q.per_seat)} <span class="muted">per rider</span></div>${cmpHTML(q)}`;
}
const calc = guard(async () => {
  const q = await api(`/estimate?km=${$('cKm').value || 1}&rate=${$('cRate').value || 6.5}&passengers=${$('cPax').value}`);
  $('cOut').innerHTML = `<p>Fuel total <b>${inr(q.fuel_total)}</b> shared by ${q.people_sharing} people → <span class="price">${inr(q.per_seat)}</span> each</p>${cmpHTML(q)}`;
});
async function initLanding() {
  $('pvRoute').innerHTML = S.cfg.routes.map((r, i) => `<option value="${i}">${r.origin} → ${r.destination} (${r.km} km)</option>`).join('');
  const st = await api('/stats');
  $('hl').innerHTML = [[st.open_rides, 'Open rides'], [st.drivers, 'Drivers'], [st.passengers, 'Passengers'], [st.bookings, 'Bookings'], [inr(st.saved), 'Saved vs apps']].map(([a, b]) => `<div class="stat"><b>${a}</b><small>${b}</small></div>`).join('');
  preview(); calc();
}

/* ---------- AUTH ---------- */
function navRender() {
  $('navr').innerHTML = S.user ? `<span class="muted">${esc(S.user.name)} · ${S.user.role}</span><button class="btn ghost sm" onclick="go('app')">Dashboard</button><button class="btn red sm" onclick="logout()">Logout</button>`
    : `<button class="btn ghost sm" onclick="openAuth('driver')">Driver</button><button class="btn sm" onclick="openAuth('passenger')">Passenger</button>`;
}
function openAuth(role, mode) { S.role = role; S.mode = mode || 'login'; renderAuth(); show('auth'); }
function renderAuth() {
  const d = S.role === 'driver', reg = S.mode === 'register';
  $('auth').innerHTML = `<div class="card" style="max-width:620px;margin:20px auto">
   <div class="tabs"><div class="tab ${d ? 'on' : ''}" onclick="openAuth('driver','${S.mode}')">🧑‍✈️ Driver</div><div class="tab ${!d ? 'on' : ''}" onclick="openAuth('passenger','${S.mode}')">🙋 Passenger</div>
   <div style="flex:1"></div><div class="tab ${!reg ? 'on' : ''}" onclick="openAuth('${S.role}','login')">Login</div><div class="tab ${reg ? 'on' : ''}" onclick="openAuth('${S.role}','register')">Register</div></div>
   <h3>${d ? 'Driver' : 'Passenger'} ${reg ? 'registration' : 'login'}</h3>
   <button class="btn alt" style="width:100%;margin-bottom:14px" onclick="demoLogin()">⚡ 1-click demo ${S.role} login</button>
   <form onsubmit="event.preventDefault();submitAuth()">
   ${reg ? `<div class="muted" style="margin-bottom:8px">🔒 Fields marked * are <b>locked after registration</b> and cannot be changed.</div><div class="row"><label>Full name *<input id="f_name" required></label><label>Phone (10 digits) *<input id="f_phone" required maxlength="10" pattern="\\d{10}"></label></div>` : ''}
   <div class="row"><label>${d || !reg ? 'Email' : 'Rider ID / Email *'}${reg && d ? ' *' : ''}<input id="f_email" type="email" required value=""></label><label>Password<input id="f_pw" type="password" required minlength="6"></label></div>
   ${reg && d ? `<div class="row"><label>Vehicle name / model *<input id="f_vn" placeholder="Maruti Dzire" required></label><label>Seating capacity *<select id="f_cap"><option value="2">2 (Bike)</option><option value="4">4-seater</option><option value="5" selected>5-seater</option><option value="7">7-seater</option></select></label></div>
   <div class="row"><label>Vehicle number plate *<input id="f_plate" placeholder="MH12AB1234" required></label><label>Licence / ID number *<input id="f_lic" required></label></div>` : ''}
   <button class="btn" style="width:100%">${reg ? 'Create account' : 'Login'}</button></form></div>`;
}
const submitAuth = guard(async () => {
  const v = id => ($(id) || {}).value, reg = S.mode === 'register';
  const body = { email: v('f_email'), password: v('f_pw') };
  if (reg) Object.assign(body, { name: v('f_name'), phone: v('f_phone'), vehicle_name: v('f_vn'), capacity: v('f_cap'), plate: v('f_plate'), license: v('f_lic') });
  setSession(await api(`/${reg ? 'register' : 'login'}/${S.role}`, { method: 'POST', body }));
});
const demoLogin = guard(async () => setSession(await api(`/demo/${S.role}`, { method: 'POST' })));
function setSession(d) { S.token = d.token; S.user = d.user; localStorage.setItem('rs_token', d.token); toast('Welcome, ' + d.user.name); S.tab = null; renderApp(); }
const logout = guard(async () => { try { await api('/logout', { method: 'POST' }); } catch (e) { } S.token = null; S.user = null; localStorage.removeItem('rs_token'); navRender(); show('landing'); preview(); });

/* ---------- APP SHELL ---------- */
function renderApp() {
  navRender(); show('app'); const d = S.user.role === 'driver';
  const tabs = d ? [['post', '➕ Post a ride'], ['rides', '🚘 My rides'], ['dash', '📊 30-day dashboard'], ['profile', '👤 Profile']] : [['find', '🔎 Find a ride'], ['trips', '💳 Spend & savings'], ['profile', '👤 Profile']];
  S.tab = S.tab || tabs[0][0];
  $('app').innerHTML = `<div class="tabs">${tabs.map(([k, l]) => `<div class="tab ${S.tab === k ? 'on' : ''}" onclick="S.tab='${k}';renderApp()">${l}</div>`).join('')}</div><div id="pane"></div>`;
  ({ post: vPost, rides: vRides, dash: vDash, profile: vProfile, find: vFind, trips: vTrips })[S.tab]();
}
const lockRow = (l, v) => `<div class="lock"><span><span class="muted">${l}</span><br><b>${esc(v)}</b></span><span class="badge lock">🔒 Verified · Locked at Registration</span></div>`;
function vProfile() {
  const u = S.user, d = u.role === 'driver';
  $('pane').innerHTML = `<div class="card" style="max-width:640px"><h3>My profile</h3>${lockRow('Full name', u.name)}${lockRow('Phone', u.phone)}${lockRow(d ? 'Email' : 'Rider ID / Email', u.email)}
  ${d ? lockRow('Vehicle', u.vehicle_name) + lockRow('Seating capacity', u.capacity + ' (' + (u.capacity - 1) + ' passenger slots)') + lockRow('Number plate', u.plate) + lockRow('Licence / ID', u.license) +
    `<h4>Editable preferences</h4><div class="row"><label>Default fuel rate (₹/km)<input id="p_rate" type="number" step=".1" value="${u.fuel_rate}"></label><label>Preferred pickup note<input id="p_note" value="${esc(u.pickup_note)}" maxlength="200"></label></div><button class="btn" onclick="saveProfile()">Save preferences</button>` : '<p class="muted">Passenger details are locked after registration.</p>'}</div>`;
}
const saveProfile = guard(async () => { const r = await api('/me', { method: 'PUT', body: { fuel_rate: $('p_rate').value, pickup_note: $('p_note').value } }); S.user = r.user; toast('Preferences saved'); });

/* ---------- DRIVER ---------- */
const shareTable = (fuel, slots) => `<div class="share"><b>Fuel split (driver + passengers)</b>${Array.from({ length: slots }, (_, i) => i + 1).map(k => `<div><span>${k} passenger${k > 1 ? 's' : ''} (${slots - k} slot${slots - k === 1 ? '' : 's'} left)</span><b>${inr2(fuel / (k + 1))} / person</b></div>`).join('')}</div>`;
function vPost() {
  const u = S.user, slots = u.capacity - 1, dt = new Date(Date.now() + 864e5 - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  $('pane').innerHTML = `<div class="grid2"><div class="card"><h3>Post a ride</h3>
  <div class="row"><label>Driver<input readonly value="${esc(u.name)}"></label><label>Phone<input readonly value="${u.phone}"></label></div>
  <div class="row"><label>Vehicle<input readonly value="${esc(u.vehicle_name)}"></label><label>Number<input readonly value="${u.plate}"></label><label>Capacity<input readonly value="${u.capacity} → ${slots} passenger slot(s)"></label></div>
  <datalist id="pl">${Object.keys(S.cfg.places).map(p => `<option>${p}`).join('')}</datalist>
  <div class="row"><label>Origin<input id="r_o" list="pl" data-place value="Kothrud" onchange="rCalc(1)"></label><label>Destination<input id="r_d" list="pl" data-place value="Hinjawadi" onchange="rCalc(1)"></label></div>
  <div class="row"><label>Route / via (comma separated)<input id="r_v" value="Baner, Wakad" onchange="rCalc()"></label><label>Departure<input id="r_t" type="datetime-local" value="${dt}"></label></div>
  <div class="row"><label>Distance (km)<input id="r_km" type="number" min="1" step=".1" value="19" oninput="rCalc()"></label><label>Total fuel cost (₹)<input id="r_f" type="number" min="0" step=".5" value="${(19 * u.fuel_rate).toFixed(1)}" oninput="rCalc(0,1)"></label></div>
  <div class="row"><label>Luggage<select id="r_l"><option>Allowed</option><option>Not Allowed</option></select></label><label>Luggage note<input id="r_ln" placeholder="e.g. 1 cabin bag per person"></label></div>
  <div id="r_share"></div><button class="btn" onclick="submitRide()">Publish ride</button></div>
  <div class="card"><h3>Route preview</h3><div id="rMap" class="map" style="height:380px"></div><div class="muted">Slots shown = capacity − 1 (driver occupies a seat).</div></div></div>`;
  rCalc(1); attachPlaces();
}
function rCalc(autoKm, fuelEdit) {
  const u = S.user, o = $('r_o').value, d = $('r_d').value, a = known(o), b = known(d);
  if (autoKm && a && b) { const R = 6371, rad = x => x * Math.PI / 180, [p, q] = [a.c, b.c];
    const h = Math.sin(rad(q[0] - p[0]) / 2) ** 2 + Math.cos(rad(p[0])) * Math.cos(rad(q[0])) * Math.sin(rad(q[1] - p[1]) / 2) ** 2;
    $('r_km').value = Math.max(1, 2 * R * Math.asin(Math.sqrt(h)) * 1.3).toFixed(1); }
  if (!fuelEdit) $('r_f').value = ($('r_km').value * u.fuel_rate).toFixed(1);
  $('r_share').innerHTML = shareTable(+$('r_f').value || 0, u.capacity - 1);
  drawMap('rMap', o, d, $('r_v').value);
}
const submitRide = guard(async () => {
  await api('/rides', { method: 'POST', body: { origin: $('r_o').value, destination: $('r_d').value, via: $('r_v').value, depart: $('r_t').value, km: $('r_km').value, fuel_cost: $('r_f').value, luggage: $('r_l').value, luggage_note: $('r_ln').value } });
  toast('Ride published'); S.tab = 'rides'; renderApp();
});
const seatsBar = r => Array.from({ length: r.total_seats }, (_, i) => `<div class="seat ${i < r.booked ? 'x' : ''}">${i < r.booked ? '🧑' : '💺'}</div>`).join('');
const vRides = guard(async () => {
  const rs = (await api('/driver/rides')).rides;
  $('pane').innerHTML = `<div class="card"><h3>My rides</h3><div id="dm" class="map hidden"></div>${rs.map(r => `<div class="ride"><div class="top"><div><h4>${esc(r.origin)} → ${esc(r.destination)} ${badge(r.status)}</h4><div class="muted">${fdt(r.depart)} · ${r.km} km · via ${esc(r.via || '—')} · Luggage: ${r.luggage}</div></div>
   <div style="text-align:right"><b>${r.available}/${r.total_seats}</b> slots open<div class="muted">Fuel ${inr(r.fuel_cost)}</div></div></div>
   <div class="seats">${seatsBar(r)}</div>${r.status !== 'Cancelled' && r.available > 0 ? `<div class="muted">Next passenger pays ${inr2(r.quote.per_seat)} (split across ${r.quote.people_sharing})</div>` : ''}
   ${r.bookings.length ? `<table><tr><th>Passenger</th><th>Phone</th><th>Seats</th><th>Amount</th><th>Status</th></tr>${r.bookings.map(b => `<tr><td>${esc(b.name)}</td><td>${b.phone}</td><td>${b.seats}</td><td>${inr2(b.amount)}</td><td>${badge(b.status)}</td></tr>`).join('')}</table>` : '<div class="muted">No bookings yet</div>'}
   <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn ghost sm" onclick="mapRide('${esc(r.origin)}','${esc(r.destination)}','${esc(r.via)}')">🗺️ Map</button>
   ${r.status === 'Open' ? `<button class="btn ghost sm" onclick="setSt(${r.id},'Full')">Mark Full</button>` : ''}${r.status === 'Full' && r.available > 0 ? `<button class="btn ghost sm" onclick="setSt(${r.id},'Open')">Reopen</button>` : ''}
   ${r.status !== 'Cancelled' ? `<button class="btn red sm" onclick="cancelRide(${r.id})">Cancel ride</button>` : ''}</div></div>`).join('') || '<p class="muted">No rides yet.</p>'}</div>`;
});
function mapRide(o, d, v) { $('dm') && $('dm').classList.remove('hidden'); drawMap($('dm') ? 'dm' : 'fMap', o, d, v); ($('dm') || $('fMap')).scrollIntoView({ behavior: 'smooth', block: 'center' }); }
const setSt = guard(async (id, st) => { await api(`/rides/${id}/status`, { method: 'POST', body: { status: st } }); toast('Status updated'); vRides(); });
const cancelRide = guard(async id => { if (!confirm('Cancel this ride? All bookings will be cancelled.')) return; await api(`/rides/${id}/cancel`, { method: 'POST' }); toast('Ride cancelled, bookings updated'); vRides(); });
const vDash = guard(async () => {
  const d = await api('/driver/dashboard'), days = [...Array(30)].map((_, i) => { const x = new Date(Date.now() - (29 - i) * 864e5); return x.toLocaleDateString('en-CA'); }), mx = Math.max(1, ...days.map(x => d.daily[x] || 0));
  S.rep = d;
  $('pane').innerHTML = `<div class="kpis"><div class="kpi g"><small>Earnings · last 30 days</small><b>${inr(d.earnings)}</b></div><div class="kpi"><small>Total km running</small><b>${d.km} km</b></div><div class="kpi o"><small>Passengers carried</small><b>${d.passengers}</b></div><div class="kpi"><small>Trips shared · upcoming</small><b>${d.trips} · ${d.upcoming_rides}</b></div></div>
  <div class="card"><h3>Daily earnings</h3><div class="bars">${days.map(x => `<i title="${x}: ${inr(d.daily[x] || 0)}" style="height:${(d.daily[x] || 0) / mx * 100}%"></i>`).join('')}</div></div>
  <div class="card"><div class="top" style="display:flex;justify-content:space-between;align-items:center"><h3>Who booked (30-day report)</h3><span><button class="btn sm" onclick="dlCsv()">⬇ Download CSV</button> <button class="btn ghost sm" onclick="printRep()">🖨 View / Print report</button></span></div>
  <div class="scroll"><table><tr><th>Date</th><th>Route</th><th>Passenger</th><th>Contact</th><th>Seats</th><th>Amount</th><th>Status</th></tr>${d.bookings.map(b => `<tr><td>${fdt(b.depart)}</td><td>${esc(b.origin)} → ${esc(b.destination)}</td><td>${esc(b.name)}</td><td>${b.phone}</td><td>${b.seats}</td><td>${inr2(b.amount)}</td><td>${badge(b.status)}</td></tr>`).join('')}</table></div></div>`;
});
const dlCsv = guard(async () => { const r = await api('/driver/report.csv', { raw: true }); const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'routeshare_30day_report.csv'; a.click(); toast('Report downloaded'); });
function printRep() {
  const d = S.rep;
  openModal(`<h3>RouteShare — 30-day driver report</h3><p>${esc(S.user.name)} · ${esc(S.user.vehicle_name)} (${S.user.plate})</p><p><b>Earnings ${inr(d.earnings)}</b> · <b>${d.km} km</b> · ${d.trips} trips · ${d.passengers} passengers</p>
  <div class="scroll"><table><tr><th>Date</th><th>Route</th><th>Passenger</th><th>Seats</th><th>₹</th><th>Status</th></tr>${d.bookings.map(b => `<tr><td>${fdt(b.depart)}</td><td>${esc(b.origin)}→${esc(b.destination)}</td><td>${esc(b.name)} (${b.phone})</td><td>${b.seats}</td><td>${inr2(b.amount)}</td><td>${b.status}</td></tr>`).join('')}</table></div>
  <p><button class="btn" onclick="window.print()">Print / Save as PDF</button> <button class="btn ghost" onclick="closeModal()">Close</button></p>`, true);
}

/* ---------- PASSENGER ---------- */
function vFind() {
  $('pane').innerHTML = `<div class="card"><h3>Find a ride</h3><datalist id="pl">${Object.keys(S.cfg.places).map(p => `<option>${p}`).join('')}</datalist>
  <div class="row"><label>Pickup (origin)<input id="s_o" list="pl" data-place value="Kothrud"></label><label>Destination<input id="s_d" list="pl" data-place value="Hinjawadi"></label><label>Seats required<select id="s_s">${[1, 2, 3, 4, 5, 6].map(n => `<option>${n}</option>`).join('')}</select></label></div>
  <div class="row"><label>Leaving after (optional)<input id="s_t" type="datetime-local"></label><label>Vehicle filter (optional)<input id="s_v" placeholder="e.g. Creta"></label><label>&nbsp;<button class="btn" onclick="doSearch()">Search rides</button></label></div></div>
  <div class="card"><div id="fMap" class="map"><div class="mapmsg">Select “Map” on a ride to preview its route</div></div></div><div id="results"></div>`;
  attachPlaces(); doSearch();
}
const doSearch = guard(async () => {
  const seats = $('s_s').value, p = new URLSearchParams({ origin: $('s_o').value, destination: $('s_d').value, seats, vehicle: $('s_v').value });
  if ($('s_t').value) p.set('after', $('s_t').value);
  const rs = (await api('/rides?' + p)).rides; S.rides = rs;
  $('results').innerHTML = `<h3>${rs.length} matching ride${rs.length === 1 ? '' : 's'}</h3>` + (rs.map((r, i) => {
    const q = r.quote; return `<div class="ride ${i === 0 ? 'best' : ''}"><div class="top"><div><h4>${esc(r.origin)} → ${esc(r.destination)} ${i === 0 ? '<span class="badge best">★ Best match</span>' : ''} ${badge(r.status)}</h4>
    <div class="muted">${fdt(r.depart)} · ${r.km} km · via ${esc(r.via || '—')}<br>${esc(r.driver_name)} · ${esc(r.vehicle_name)} · Luggage: ${r.luggage}${r.luggage_note ? ' (' + esc(r.luggage_note) + ')' : ''}</div></div>
    <div style="text-align:right"><div class="price">${inr(q.total)}</div><div class="muted">${q.seats} seat(s) · fuel share (${q.people_sharing} sharing)</div><b>${r.available} of ${r.total_seats} slots left</b></div></div>
    <div class="seats">${seatsBar(r)}</div>${cmpHTML(q)}
    <button class="btn ghost sm" onclick="mapRide('${esc(r.origin)}','${esc(r.destination)}','${esc(r.via)}')">🗺️ Map</button> <button class="btn sm" onclick="openBook(${r.id})">Select &amp; book</button></div>`;
  }).join('') || '<div class="card muted">No open rides match. Try fewer seats or a different pickup (try Kothrud → Hinjawadi).</div>');
});
const openBook = guard(async (id, seats = 1) => {
  const r = (await api(`/rides/${id}?seats=${seats}`)).ride, q = r.quote, u = S.user;
  openModal(`<h3>Book: ${esc(r.origin)} → ${esc(r.destination)}</h3><div class="muted">${fdt(r.depart)} · ${esc(r.driver_name)} · ${esc(r.vehicle_name)} ${r.plate}</div>
  <div class="row" style="margin-top:10px"><label>Name<input id="b_n" value="${esc(u.name)}" readonly></label><label>Phone<input id="b_p" value="${u.phone}" readonly></label>
  <label>Seats needed<select id="b_s" onchange="openBook(${id},this.value)">${Array.from({ length: r.available }, (_, i) => `<option ${i + 1 == q.seats ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label></div>
  <div class="share"><div><span>Fuel cost total (${inr(r.fuel_cost)}) ÷ ${q.people_sharing} people</span><b>${inr2(q.per_seat)} / seat</b></div><div><span><b>You pay</b></span><b class="price" style="font-size:20px">${inr2(q.total)}</b></div></div>
  ${cmpHTML(q)}<p><b style="color:var(--g)">You save ${inr(q.saved)}</b> vs the cheapest app.</p><button class="btn" style="width:100%" onclick="confirmBook(${id},${q.seats})">Confirm booking</button>`);
});
const confirmBook = guard(async (id, seats) => {
  const r = await api(`/rides/${id}/book`, { method: 'POST', body: { seats, name: $('b_n').value, phone: $('b_p').value } }), b = r.booking, ride = r.ride;
  openModal(`<h3>✅ Booking confirmed</h3><div class="receipt"><b>Receipt ${b.receipt}</b><br>${esc(b.name)} · ${b.phone}<br>${esc(ride.origin)} → ${esc(ride.destination)} · ${fdt(ride.depart)}<br>Driver: ${esc(ride.driver_name)} (${ride.driver_phone}) · ${esc(ride.vehicle_name)} ${ride.plate}<br>Seats: ${b.seats} · Paid: <b>${inr2(b.amount)}</b> · Saved: <b>${inr(b.saved)}</b><br>Ola ${inr(b.ola)} · Uber ${inr(b.uber)} · Rapido ${inr(b.rapido)}</div>
  <button class="btn" onclick="window.print()">Print receipt</button> <button class="btn ghost" onclick="closeModal();doSearch()">Done</button>`);
  toast('Booked! Ride is now ' + ride.status);
});
const vTrips = guard(async () => {
  const d = await api('/passenger/dashboard');
  $('pane').innerHTML = `<div class="kpis"><div class="kpi"><small>Total spent</small><b>${inr(d.spent)}</b></div><div class="kpi g"><small>Total saved vs Ola/Uber/Rapido</small><b>${inr(d.saved)}</b></div><div class="kpi o"><small>Active bookings</small><b>${d.trips}</b></div></div>
  <div class="card"><h3>My bookings &amp; driver details</h3><div class="scroll"><table><tr><th>Departure</th><th>Route</th><th>Driver</th><th>Vehicle</th><th>Seats</th><th>Paid</th><th>Saved</th><th>Status</th><th></th></tr>
  ${d.bookings.map(b => `<tr><td>${fdt(b.depart)}</td><td>${esc(b.origin)} → ${esc(b.destination)}</td><td>${esc(b.driver_name)}<br><span class="muted">${b.driver_phone}</span></td><td>${esc(b.vehicle_name)}<br><span class="muted">${b.plate}</span></td><td>${b.seats}</td><td>${inr2(b.amount)}</td><td>${inr(b.saved)}</td><td>${badge(b.status)} ${b.ride_status === 'Cancelled' ? '' : ''}</td>
  <td>${b.status === 'Confirmed' && new Date(b.depart) > new Date() ? `<button class="btn red sm" onclick="cancelBooking(${b.id})">Cancel</button>` : ''}</td></tr>`).join('')}</table></div></div>`;
});
const cancelBooking = guard(async id => { if (!confirm('Cancel this booking?')) return; await api(`/bookings/${id}/cancel`, { method: 'POST' }); toast('Booking cancelled, seat released'); vTrips(); });

/* ---------- BOOT ---------- */
(async function () {
  try {
    S.cfg = await api('/config'); window.gm_authFailure = () => { S.gfail = true; };
    if (S.cfg.maps_key) { const s = document.createElement('script'); s.src = `https://maps.googleapis.com/maps/api/js?key=${S.cfg.maps_key}&libraries=places`; s.async = true; document.head.append(s); }
    await initLanding();
    if (S.token) { try { S.user = (await api('/me')).user; renderApp(); } catch (e) { S.token = null; localStorage.removeItem('rs_token'); } }
    navRender();
  } catch (e) { toast('Cannot reach server: ' + e.message, true); }
})();
