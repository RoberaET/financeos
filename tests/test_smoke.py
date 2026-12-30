#!/usr/bin/env python3
"""Smoke tests: run the real server on a throwaway DB and exercise flows."""
import json, os, subprocess, sys, tempfile, time, urllib.request
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402

failures = []


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  {detail}" if detail else ""))
    if not cond:
        failures.append(name)


# Ethiopian calendar known dates
check("2026-12-30 = 21 Tahsas 2019",
      server.ethiopian_label("2026-12-30") == "21 Tahsas 2019",
      server.ethiopian_label("2026-12-30"))
check("2026-09-11 = 1 Meskerem 2019",
      server.ethiopian_label("2026-09-11") == "1 Meskerem 2019")
check("2027-09-11 = 6 Pagume 2019 (leap)",
      server.ethiopian_label("2027-09-11") == "6 Pagume 2019",
      server.ethiopian_label("2027-09-11"))

tmp = tempfile.mkdtemp()
env = dict(os.environ, FINANCE_OS_DB=os.path.join(tmp, "test.db"))
proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "server.py"),
                         "--port", "18765"], env=env,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
BASE = "http://127.0.0.1:18765"


def call(path, body=None):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


try:
    for _ in range(50):
        try:
            state = call("/api/state"); break
        except Exception:
            time.sleep(0.2)
    check("six seeded accounts at ETB 0",
          len(state["accounts"]) == 6
          and all(a["balance"] == 0 for a in state["accounts"])
          and state["transactions"] == [])
    telebirr = next(a for a in state["accounts"] if a["name"] == "Telebirr")

    # Income + expense with fees: balance = 1000 - (100 + 4) = 896
    call("/api/transactions", {"type": "income", "amount": 1000, "category": "Salary",
                               "account_id": telebirr["id"], "date": "2026-12-30",
                               "description": "test salary"})
    call("/api/transactions", {"type": "expense", "amount": 100,
                               "components": [{"label": "Charge", "amount": 3.48},
                                              {"label": "VAT", "amount": 0.52}],
                               "category": "Transport", "account_id": telebirr["id"],
                               "date": "2026-12-30", "description": "test ride"})
    state = call("/api/state")
    bal = next(a["balance"] for a in state["accounts"] if a["id"] == telebirr["id"])
    check("fee combined into expense total (balance 896)", bal == 896.0, str(bal))

    # Parents' Bills move balance; lending creates receivable
    call("/api/transactions", {"type": "income", "amount": 500,
                               "category": "Parents' Bills",
                               "account_id": telebirr["id"], "date": "2026-12-30",
                               "description": "for bills"})
    call("/api/transactions", {"type": "expense", "amount": 200,
                               "category": "Lending money to others",
                               "borrower": "Test Person",
                               "account_id": telebirr["id"], "date": "2026-12-30",
                               "description": "lent"})
    state = call("/api/state")
    check("lending auto-created Money Owed record",
          any(r["person"] == "Test Person" and r["remaining"] == 200
              for r in state["receivables"]))
    check("money owed is not available cash",
          state["totals"]["available"] == 1196.0
          and state["totals"]["money_owed"] == 200.0,
          json.dumps(state["totals"]))

    # Debt repayment: principal exact, fee in outflow, overpay blocked
    debt = call("/api/debts", {"creditor": "Test Creditor", "amount": 300,
                               "interest_rate": None})
    call("/api/debt-repayment", {"debt_id": debt["id"], "amount": 300, "fee": 4,
                                 "account_id": telebirr["id"], "date": "2026-12-30"})
    state = call("/api/state")
    d = next(x for x in state["debts"] if x["id"] == debt["id"])
    check("debt paid, principal exact", d["remaining"] == 0 and d["paid"] == 300)
    try:
        call("/api/debt-repayment", {"debt_id": debt["id"], "amount": 1,
                                     "account_id": telebirr["id"]})
        check("overpayment blocked", False)
    except urllib.error.HTTPError:
        check("overpayment blocked", True)

    # SMS parse + import + dedupe + classification
    sms = ("You have received ETB 1,000.00 from Test Sender on 30/12/2026. "
           "Transaction number DLABC123456. Your balance is ETB 1,892.00.")
    pv = call("/api/sms-preview", {"texts": [sms], "sender": "127"})["previews"][0]
    check("SMS income parsed", pv["type"] == "income" and pv["amount"] == 1000
          and pv["reference"] == "DLABC123456" and pv["needs_classification"])
    r1 = call("/api/sms-import", {"items": [{"text": sms, "sender": "127",
                                             "classification": "loan",
                                             "date": "2026-12-30"}]})
    r2 = call("/api/sms-import", {"items": [{"text": sms, "sender": "127",
                                             "classification": "loan",
                                             "date": "2026-12-30"}]})
    state = call("/api/state")
    check("SMS imported once, duplicate blocked",
          len(r1["imported"]) == 1 and r2["imported"] == [])
    check("loan classification created debt",
          any(x["creditor"] == "Test Sender" and x["remaining"] == 1000
              for x in state["debts"]))
    fee_sms = ("You have paid ETB 100.00 to Test Shop. Charge ETB 3.48, "
               "VAT ETB 0.52. Transaction number DLXYZ987654.")
    pv2 = call("/api/sms-preview", {"texts": [fee_sms], "sender": "127"})["previews"][0]
    check("SMS fees combined (total 104)", pv2["total"] == 104.0, str(pv2["total"]))

    # Backup round-trip: export, reset, restore, compare
    backup = call("/api/backup")
    before = call("/api/state")
    call("/api/reset", {"confirm": "RESET"})
    wiped = call("/api/state")
    check("reset keeps accounts at 0, clears data",
          wiped["transactions"] == [] and len(wiped["accounts"]) == 6
          and wiped["totals"]["available"] == 0)
    call("/api/backup-restore", {"backup": backup, "confirm": "RESTORE"})
    after = call("/api/state")
    check("backup restore round-trip",
          len(after["transactions"]) == len(before["transactions"])
          and after["totals"] == before["totals"],
          f'{len(after["transactions"])} tx, totals {after["totals"]}')
    try:
        call("/api/backup-restore", {"backup": {"nope": 1}, "confirm": "RESTORE"})
        check("invalid backup rejected", False)
    except urllib.error.HTTPError:
        check("invalid backup rejected", True)
finally:
    proc.terminate()

print("\n" + ("ALL TESTS PASSED" if not failures else f"FAILURES: {failures}"))
sys.exit(1 if failures else 0)
