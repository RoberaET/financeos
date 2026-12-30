#!/usr/bin/env python3
"""FINANCE OS — standalone recreation.

Zero-dependency: Python 3 standard library only (http.server + sqlite3).
Run:  python3 server.py [--port 8765]   then open http://127.0.0.1:8765

Data lives in finance_os.db (SQLite) next to this file. The database file
is git-ignored and must never be committed: it holds personal finances.
"""
import argparse, hashlib, json, os, re, sqlite3, sys
from datetime import date, datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("FINANCE_OS_DB", os.path.join(ROOT, "finance_os.db"))
STATIC = os.path.join(ROOT, "static")

COLLECTIONS = [
    "accounts", "transactions", "transfers", "debts", "debt_payments",
    "receivables", "receivable_payments", "savings_goals", "savings_tx",
    "wishlist_items", "wishlist_tx", "budget_lines", "budget_months",
    "telecom_packages",
]
SEED_ACCOUNTS = [
    {"name": "Cash", "type": "cash", "color1": "#16a34a", "color2": "#065f46"},
    {"name": "Telebirr", "type": "mobile", "color1": "#168bcb", "color2": "#f58220"},
    {"name": "Awash Bank", "type": "bank", "color1": "#000066", "color2": "#f7923a"},
    {"name": "Dashen Bank", "type": "bank", "color1": "#212d6a", "color2": "#3b4a9e"},
    {"name": "Commercial Bank of Ethiopia", "type": "bank", "color1": "#1f1143", "color2": "#95298e"},
    {"name": "Zemen Bank", "type": "bank", "color1": "#b91c1c", "color2": "#111827"},
]
DEFAULT_SETTINGS = {
    "theme": "light", "calendar": "ethiopian", "pulse_speed": 1,
    "currency": "ETB", "owner_name": "", "last_reset_at": None,
}
PARENTS = "Parents' Bills"
# Income categories that are NOT earned income (excluded from income totals).
NON_EARNED = {"Loan received", "Money owed repaid", PARENTS}


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = db()
    for name in COLLECTIONS:
        conn.execute(
            f"CREATE TABLE IF NOT EXISTS {name} "
            "(id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL)")
    conn.execute("CREATE TABLE IF NOT EXISTS settings "
                 "(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    if conn.execute("SELECT COUNT(*) c FROM accounts").fetchone()["c"] == 0:
        for a in SEED_ACCOUNTS:
            row = dict(a, opening_balance=0, network="", last4="", expiry="")
            conn.execute("INSERT INTO accounts(data) VALUES(?)", (json.dumps(row),))
    for k, v in DEFAULT_SETTINGS.items():
        conn.execute("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)",
                     (k, json.dumps(v)))
    conn.commit(); conn.close()


def rows(conn, name):
    out = []
    for r in conn.execute(f"SELECT id,data FROM {name} ORDER BY id"):
        d = json.loads(r["data"]); d["id"] = r["id"]; out.append(d)
    return out


def insert(conn, name, data):
    data = {k: v for k, v in data.items() if k != "id"}
    cur = conn.execute(f"INSERT INTO {name}(data) VALUES(?)", (json.dumps(data),))
    return cur.lastrowid


def update(conn, name, rid, data):
    data = {k: v for k, v in data.items() if k != "id"}
    conn.execute(f"UPDATE {name} SET data=? WHERE id=?", (json.dumps(data), rid))


def get_settings(conn):
    s = dict(DEFAULT_SETTINGS)
    for r in conn.execute("SELECT key,value FROM settings"):
        s[r["key"]] = json.loads(r["value"])
    return s


def money(v):
    try:
        return round(float(v or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def tx_total(tx):
    """Direction-aware total: expenses include fees, income is the amount."""
    if tx.get("total") is not None:
        return money(tx["total"])
    fees = sum(money(c.get("amount")) for c in tx.get("components", []))
    return money(tx.get("amount")) + (fees if tx.get("type") == "expense" else 0)


def compute(state):
    """Derived balances/totals. Balances are calculated, never stored."""
    bal = {a["id"]: money(a.get("opening_balance")) for a in state["accounts"]}
    for tx in state["transactions"]:
        aid = tx.get("account_id")
        if aid in bal:
            bal[aid] += tx_total(tx) if tx.get("type") == "income" else -tx_total(tx)
    for t in state["transfers"]:
        if t.get("from_account_id") in bal:
            bal[t["from_account_id"]] -= money(t.get("amount")) + money(t.get("fee"))
        if t.get("to_account_id") in bal:
            bal[t["to_account_id"]] += money(t.get("amount"))
    # Actual wishlist transfers leave the account into the item's own pot.
    wishlist_saved, wishlist_actual = {}, 0.0
    for w in state["wishlist_tx"]:
        amt = money(w.get("amount"))
        wishlist_saved[w.get("item_id")] = wishlist_saved.get(w.get("item_id"), 0) + amt
        if w.get("kind") == "transfer":
            wishlist_actual += amt
            if w.get("account_id") in bal:
                bal[w["account_id"]] -= amt
    for a in state["accounts"]:
        a["balance"] = round(bal.get(a["id"], 0), 2)
    debt_paid = {}
    for p in state["debt_payments"]:
        debt_paid[p.get("debt_id")] = debt_paid.get(p.get("debt_id"), 0) + money(p.get("amount"))
    for d in state["debts"]:
        d["paid"] = round(debt_paid.get(d["id"], 0), 2)
        d["remaining"] = round(max(money(d.get("amount")) - d["paid"], 0), 2)
        d["status"] = "paid" if d["remaining"] <= 0 else "active"
    recv_paid = {}
    for p in state["receivable_payments"]:
        recv_paid[p.get("receivable_id")] = recv_paid.get(p.get("receivable_id"), 0) + money(p.get("amount"))
    for r in state["receivables"]:
        r["repaid"] = round(recv_paid.get(r["id"], 0), 2)
        r["remaining"] = round(max(money(r.get("amount")) - r["repaid"], 0), 2)
        r["status"] = ("paid" if r["remaining"] <= 0
                       else "partial" if r["repaid"] > 0 else "active")
    goal_saved = {}
    for s in state["savings_tx"]:
        goal_saved[s.get("goal_id")] = goal_saved.get(s.get("goal_id"), 0) + money(s.get("amount"))
    for g in state["savings_goals"]:
        g["saved"] = round(goal_saved.get(g["id"], 0), 2)
    for w in state["wishlist_items"]:
        w["saved"] = round(wishlist_saved.get(w["id"], 0), 2)
    available = round(sum(bal.values()), 2)
    liabilities = round(sum(d["remaining"] for d in state["debts"]), 2)
    owed = round(sum(r["remaining"] for r in state["receivables"]), 2)
    # Virtual wishlist allocations are earmarks only (never double-counted);
    # actual transfers sit in item pots and remain assets.
    assets = round(available + wishlist_actual, 2)
    state["totals"] = {
        "available": available, "assets": assets, "liabilities": liabilities,
        "net_worth": round(assets - liabilities, 2), "money_owed": owed,
        "wishlist_actual": round(wishlist_actual, 2),
    }
    return state


def full_state(conn):
    state = {name: rows(conn, name) for name in COLLECTIONS}
    state["settings"] = get_settings(conn)
    return compute(state)


# ---------------------------------------------------------------- Ethiopian
ETH_MONTHS = ["Meskerem", "Tikimt", "Hidar", "Tahsas", "Tir", "Yekatit",
              "Megabit", "Miyazya", "Ginbot", "Sene", "Hamle", "Nehase", "Pagume"]


def gregorian_to_ethiopian(d):
    """Convert a datetime.date to (year, month, day) Ethiopian."""
    # Julian day number, then Ethiopian epoch (JDN 1723856 = 1 Meskerem 1 EE).
    a = (14 - d.month) // 12
    y = d.year + 4800 - a
    m = d.month + 12 * a - 3
    jdn = (d.day + (153 * m + 2) // 5 + 365 * y + y // 4 - y // 100
           + y // 400 - 32045)
    r = (jdn - 1723856) % 1461
    n = r % 365 + 365 * (r // 1460)
    year = 4 * ((jdn - 1723856) // 1461) + r // 365 - r // 1460
    month = n // 30 + 1
    day = n % 30 + 1
    return year, month, day


def ethiopian_label(iso):
    d = date.fromisoformat(str(iso)[:10])
    y, m, dd = gregorian_to_ethiopian(d)
    return f"{dd} {ETH_MONTHS[m - 1]} {y}"


# ---------------------------------------------------------------- SMS parse
SENDER_ACCOUNTS = {"127": "Telebirr", "29 274 2265": "Awash Bank",
                   "3274362265": "Dashen Bank", "Awash Bank": "Awash Bank",
                   "DashenBank": "Dashen Bank"}
FEE_LABELS = [("service fee", "Service fee"), ("charge", "Charge"),
              ("vat", "VAT"), ("edrrf", "EDRRF"), ("interest", "Interest"),
              ("fee", "Fee")]


def _amount_after(text, keywords):
    for kw in keywords:
        m = re.search(kw + r"[^0-9]{0,20}?(?:ETB|Br\.?)?\s*([\d,]+\.\d{2}|[\d,]+)",
                      text, re.I)
        if m:
            return money(m.group(1).replace(",", ""))
    return None


def parse_sms(text, sender=""):
    """Parse a Telebirr/Awash/Dashen SMS into a transaction preview.

    Fees are returned as components of the parent transaction; the caller
    combines them into the expense total. Credit reminders / due notices
    with no actual movement are flagged, not imported.
    """
    t = " ".join(str(text).split())
    low = t.lower()
    account_name = SENDER_ACCOUNTS.get(str(sender).strip())
    if not account_name:
        for key, name in SENDER_ACCOUNTS.items():
            if key.lower() in low:
                account_name = name; break
    account_name = account_name or "Telebirr"
    ref_m = re.search(r"(?:transaction (?:number|id|ref)|ref(?:erence)?)[:\s]*([A-Z0-9]{8,})", t, re.I) \
        or re.search(r"\b([A-Z]{3}[A-Z0-9]{7})\b", t)
    reference = ref_m.group(1).upper() if ref_m else ""
    components, seen = [], set()
    for kw, label in FEE_LABELS:
        if label in seen:
            continue
        val = _amount_after(t, [kw])
        if val:
            components.append({"label": label, "amount": val}); seen.add(label)
    amount = _amount_after(t, [r"amount of", r"transferred", r"paid", r"sent",
                               r"received", r"credited", r"debited", r"deposited",
                               r"purchased", r"withdrawn"])
    if amount is None:
        m = re.search(r"(?:ETB|Br\.?)\s*([\d,]+\.\d{2})", t, re.I)
        amount = money(m.group(1).replace(",", "")) if m else 0
    income_words = ("received", "credited", "deposited", "you have received")
    expense_words = ("paid", "sent", "debited", "transferred to", "purchased",
                     "withdrawn", "payment of")
    direction = "income" if any(w in low for w in income_words) else "expense"
    if any(w in low for w in expense_words) and "received" not in low:
        direction = "expense"
    notice = bool(re.search(r"(due date|reminder|credit limit|will be deducted|"
                            r"outstanding balance is)", low)) and not reference
    party = ""
    m = re.search(r"(?:from|to)\s+([A-Za-z][A-Za-z .'-]{2,40}?)(?:\s+on\b|\s+via\b|[.,]|$)", t)
    if m:
        party = m.group(1).strip()
    package = None
    if re.search(r"(package|internet|data|voice|sms bundle|airtime)", low) and direction == "expense":
        cat = ("Voice" if "voice" in low else "SMS" if "sms" in low
               else "Airtime" if "airtime" in low else "Data")
        dm = re.search(r"([\d.]+)\s*(GB|MB)", t, re.I)
        data_mb = None
        if dm:
            data_mb = round(float(dm.group(1)) * (1024 if dm.group(2).upper() == "GB" else 1))
        vm = re.search(r"(\d+)\s*(?:min|minutes)", t, re.I)
        package = {"package_name": (re.search(r"([A-Za-z ]*package)", t, re.I).group(1).strip()
                                    if re.search(r"package", low) else cat + " package"),
                   "category": cat, "data_mb": data_mb,
                   "voice_min": int(vm.group(1)) if vm else None,
                   "sms_units": None}
    fees = sum(c["amount"] for c in components)
    return {
        "account_name": account_name, "type": direction, "amount": amount,
        "components": components,
        "total": round(amount + (fees if direction == "expense" else 0), 2),
        "reference": reference, "party": party, "is_notice": notice,
        "package": package, "raw": text,
        "hash": hashlib.sha256(t.encode()).hexdigest()[:16],
        "needs_classification": direction == "income",
        "transport_suggestion": (direction == "expense" and account_name == "Telebirr"
                                 and amount + fees < 100),
    }


# ---------------------------------------------------------------- backup
def make_backup(conn):
    data = {name: rows(conn, name) for name in COLLECTIONS}
    for a in data["accounts"]:
        a.pop("balance", None)
    return {"app": "FINANCE OS", "version": 1,
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "data": data, "settings": get_settings(conn)}


def validate_backup(payload):
    if not isinstance(payload, dict):
        raise ValueError("Backup file is not a JSON object.")
    data = payload.get("data", payload)  # accept older bare-state exports
    if not isinstance(data, dict) or "accounts" not in data:
        raise ValueError("This does not look like a FINANCE OS backup.")
    if payload.get("version", 1) > 1:
        raise ValueError("Backup was made by a newer version of FINANCE OS.")
    counts = {name: len(data.get(name, []) or []) for name in COLLECTIONS}
    return data, counts


def restore_backup(conn, payload):
    data, counts = validate_backup(payload)
    for name in COLLECTIONS:
        conn.execute(f"DELETE FROM {name}")
        for row in data.get(name, []) or []:
            row = {k: v for k, v in row.items()
                   if k not in ("balance", "paid", "remaining", "status",
                                "repaid", "saved")}
            rid = row.pop("id", None)
            if rid is not None:
                conn.execute(f"INSERT INTO {name}(id,data) VALUES(?,?)",
                             (rid, json.dumps(row)))
            else:
                insert(conn, name, row)
    for k, v in (payload.get("settings") or {}).items():
        conn.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                     (k, json.dumps(v)))
    conn.commit()
    return counts


# ---------------------------------------------------------------- API
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send_json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def body_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b"{}"
        return json.loads(raw or b"{}")

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/state":
            conn = db(); self.send_json(full_state(conn)); conn.close(); return
        if path == "/api/backup":
            conn = db(); self.send_json(make_backup(conn)); conn.close(); return
        if path in ("/", "/index.html"):
            return self.serve_file(os.path.join(STATIC, "index.html"), "text/html")
        if path.startswith("/static/"):
            name = os.path.basename(path)
            ctype = ("text/css" if name.endswith(".css") else
                     "application/javascript" if name.endswith(".js") else "text/plain")
            return self.serve_file(os.path.join(STATIC, name), ctype)
        self.send_json({"error": "not found"}, 404)

    def serve_file(self, path, ctype):
        if not os.path.isfile(path):
            return self.send_json({"error": "not found"}, 404)
        with open(path, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            payload = self.body_json()
        except json.JSONDecodeError:
            return self.send_json({"error": "invalid JSON"}, 400)
        conn = db()
        try:
            result = self.handle_post(conn, path, payload)
            conn.commit()
            self.send_json(result)
        except ValueError as e:
            conn.rollback(); self.send_json({"error": str(e)}, 400)
        finally:
            conn.close()

    def handle_post(self, conn, path, p):
        parts = [x for x in path.split("/") if x]
        if parts[:1] != ["api"]:
            raise ValueError("not found")
        route = parts[1] if len(parts) > 1 else ""
        today = date.today().isoformat()

        if route in COLLECTIONS and len(parts) == 2:  # create
            return {"id": insert(conn, route, self.prepare(conn, route, p))}
        if route in COLLECTIONS and len(parts) == 3 and parts[2].isdigit():
            rid = int(parts[2])
            if p.get("_delete"):
                conn.execute(f"DELETE FROM {route} WHERE id=?", (rid,))
                return {"deleted": rid}
            update(conn, route, rid, self.prepare(conn, route, p, rid))
            return {"id": rid}
        if route == "settings":
            for k, v in p.items():
                conn.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                             (k, json.dumps(v)))
            return {"settings": get_settings(conn)}
        if route == "transfer":
            tid = insert(conn, "transfers", {
                "from_account_id": p["from_account_id"],
                "to_account_id": p["to_account_id"],
                "amount": money(p["amount"]), "fee": money(p.get("fee")),
                "date": p.get("date", today), "notes": p.get("notes", "")})
            return {"id": tid}
        if route == "debt-repayment":
            state = full_state(conn)
            debt = next((d for d in state["debts"] if d["id"] == p["debt_id"]), None)
            if not debt:
                raise ValueError("Debt not found.")
            amount = money(p["amount"])
            if amount <= 0 or amount > debt["remaining"]:
                raise ValueError(
                    f"Repayment must be between ETB 0.01 and the remaining "
                    f"ETB {debt['remaining']:,.2f}.")
            fee = money(p.get("fee"))
            tx_id = insert(conn, "transactions", {
                "type": "expense", "amount": amount, "total": amount + fee,
                "components": ([{"label": "Fee", "amount": fee}] if fee else []),
                "account_id": p.get("account_id"), "category": "Debt Repayment",
                "description": f"Repayment to {debt.get('creditor', '')}",
                "date": p.get("date", today), "reference": p.get("reference", ""),
                "source": "debt"})
            pid = insert(conn, "debt_payments", {
                "debt_id": p["debt_id"], "amount": amount, "fee": fee,
                "account_id": p.get("account_id"), "date": p.get("date", today),
                "transaction_id": tx_id, "notes": p.get("notes", "")})
            return {"id": pid, "transaction_id": tx_id}
        if route == "receivable-repayment":
            state = full_state(conn)
            rec = next((r for r in state["receivables"]
                        if r["id"] == p["receivable_id"]), None)
            if not rec:
                raise ValueError("Record not found.")
            amount = money(p["amount"])
            if amount <= 0 or amount > rec["remaining"]:
                raise ValueError("Repayment exceeds the amount still owed to you.")
            tx_id = None
            if p.get("account_id"):
                tx_id = insert(conn, "transactions", {
                    "type": "income", "amount": amount, "total": amount,
                    "components": [], "account_id": p["account_id"],
                    "category": "Money owed repaid",
                    "description": f"Repaid by {rec.get('person', '')}",
                    "date": p.get("date", today), "source": "receivable"})
            pid = insert(conn, "receivable_payments", {
                "receivable_id": p["receivable_id"], "amount": amount,
                "account_id": p.get("account_id"), "date": p.get("date", today),
                "transaction_id": tx_id})
            return {"id": pid, "transaction_id": tx_id}
        if route == "sms-preview":
            previews = [parse_sms(t, p.get("sender", ""))
                        for t in p.get("texts", []) if str(t).strip()]
            existing = rows(conn, "transactions")
            refs = {t.get("reference") for t in existing if t.get("reference")}
            hashes = {t.get("sms_hash") for t in existing if t.get("sms_hash")}
            for pv in previews:
                pv["duplicate"] = bool(
                    (pv["reference"] and pv["reference"] in refs)
                    or pv["hash"] in hashes)
            return {"previews": previews}
        if route == "sms-import":
            return {"imported": self.import_sms(conn, p)}
        if route == "backup-preview":
            _, counts = validate_backup(p.get("backup"))
            return {"counts": counts}
        if route == "backup-restore":
            if p.get("confirm") != "RESTORE":
                raise ValueError("Type RESTORE to confirm replacing current data.")
            return {"restored": restore_backup(conn, p.get("backup"))}
        if route == "reset":
            if p.get("confirm") != "RESET":
                raise ValueError("Type RESET to confirm.")
            for name in COLLECTIONS:
                if name == "accounts":
                    for a in rows(conn, "accounts"):
                        a["opening_balance"] = 0
                        update(conn, "accounts", a["id"], a)
                else:
                    conn.execute(f"DELETE FROM {name}")
            conn.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                         ("last_reset_at", json.dumps(
                             datetime.now(timezone.utc).isoformat())))
            return {"reset": True}
        raise ValueError("not found")

    def prepare(self, conn, route, p, rid=None):
        """Side effects on create/update (lending -> Money Owed, totals)."""
        p = dict(p)
        if route == "transactions":
            p["amount"] = money(p.get("amount"))
            p["components"] = [{"label": c.get("label", "Fee"),
                                "amount": money(c.get("amount"))}
                               for c in p.get("components", [])]
            fees = sum(c["amount"] for c in p["components"])
            p["total"] = round(p["amount"] + (fees if p.get("type") == "expense" else 0), 2)
            if (rid is None and p.get("type") == "expense"
                    and p.get("category") == "Lending money to others"
                    and p.get("borrower")):
                insert(conn, "receivables", {
                    "person": p["borrower"], "amount": p["amount"],
                    "date_borrowed": p.get("date", date.today().isoformat()),
                    "expected_date": p.get("expected_date", ""),
                    "notes": "Lent via expense"})
        return p

    def import_sms(self, conn, p):
        accounts = {a["name"]: a["id"] for a in rows(conn, "accounts")}
        imported = []
        for item in p.get("items", []):
            pv = parse_sms(item["text"], item.get("sender", ""))
            if pv["is_notice"] or pv["amount"] <= 0:
                continue
            existing = rows(conn, "transactions")
            if ((pv["reference"] and any(t.get("reference") == pv["reference"]
                                         for t in existing))
                    or any(t.get("sms_hash") == pv["hash"] for t in existing)):
                continue  # duplicate: never import twice
            classification = item.get("classification", "regular")
            category = item.get("category") or "Uncategorised"
            if pv["type"] == "income" and classification == "loan":
                category = "Loan received"
            elif pv["type"] == "income" and classification == "owed":
                category = "Money owed repaid"
            tx = {
                "type": pv["type"], "amount": pv["amount"], "total": pv["total"],
                "components": pv["components"],
                "account_id": accounts.get(pv["account_name"]),
                "category": category,
                "description": item.get("description") or pv["party"] or "SMS import",
                "party": pv["party"], "date": item.get("date", date.today().isoformat()),
                "reference": pv["reference"], "sms_hash": pv["hash"],
                "raw_sms": item["text"], "source": "sms",
                "needs_reason": category == "Uncategorised",
            }
            tx_id = insert(conn, "transactions", tx)
            if pv["type"] == "income" and classification == "loan":
                insert(conn, "debts", {
                    "creditor": pv["party"] or "Unknown", "amount": pv["amount"],
                    "interest_rate": None, "borrowed_date": tx["date"],
                    "due_date": item.get("due_date", ""), "notes": "Loan received via SMS"})
            if pv["type"] == "income" and classification == "owed":
                rid = item.get("receivable_id")
                if rid:
                    insert(conn, "receivable_payments", {
                        "receivable_id": rid, "amount": pv["amount"],
                        "account_id": tx["account_id"], "date": tx["date"],
                        "transaction_id": tx_id})
                else:
                    rid = insert(conn, "receivables", {
                        "person": pv["party"] or "Unknown", "amount": pv["amount"],
                        "date_borrowed": tx["date"], "expected_date": "",
                        "notes": "Repaid via SMS"})
                    insert(conn, "receivable_payments", {
                        "receivable_id": rid, "amount": pv["amount"],
                        "account_id": tx["account_id"], "date": tx["date"],
                        "transaction_id": tx_id})
            if pv["package"]:
                insert(conn, "telecom_packages", dict(
                    pv["package"], amount=pv["total"], date=tx["date"],
                    phone=item.get("phone", ""), reference=pv["reference"],
                    account_id=tx["account_id"]))
            imported.append(tx_id)
        return imported


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    init_db()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"FINANCE OS running at http://{args.host}:{args.port}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
