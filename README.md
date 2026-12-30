# FINANCE OS

A personal finance command center in Ethiopian Birr (ETB): accounts as debit
cards, a Money-flow dashboard, income/expenses, debts, money owed to you,
savings goals, wishlist, monthly budget, telecom packages, forecast, a
rules-based advisor with a health score, SMS import, Ethiopian calendar by
default, and full JSON backup export/import.

> **Honest note:** this is a standalone recreation of the FINANCE OS app built
> inside Muse, rebuilt from its specification and behaviour so the code can
> live in this repository. It starts empty — six accounts at ETB 0.00, no
> demo data — and a JSON backup exported from either version can be restored
> into the other.

## Run it

Zero dependencies — Python 3.9+ standard library only.

```bash
python3 server.py            # http://127.0.0.1:8765
python3 server.py --port 9000
```

Open the URL, set opening balances under **Accounts → Edit**, and start
recording. Data persists in `finance_os.db` (SQLite) next to `server.py`.
That file holds personal finances: it is git-ignored and must never be
committed or shared.

## Architecture

| File | What it is |
|---|---|
| `server.py` | Stdlib HTTP server + SQLite storage + JSON API + SMS parser + Ethiopian calendar conversion + backup/restore/reset |
| `static/index.html` | Page shell (permanent sidebar, ET/GC toggle, dark mode) |
| `static/style.css` | Semantic colour system, Money-flow streamlines/light pulses, debit cards, responsive + reduced-motion rules |
| `static/app.js` | Vanilla-JS SPA: all 16 sections, forms, charts-by-hand, Ethiopian date fields |
| `tests/test_smoke.py` | End-to-end smoke tests against a throwaway database |

Balances are always **calculated** (opening balance + income − expenses/fees
± transfers), never stored. Each record is one row: `id` + a JSON document,
which keeps the schema flexible while SQLite handles persistence.

## Rules the app enforces

- **Fees** (charge, service fee, VAT, EDRRF, interest) are components of the
  parent transaction and combined into its total; the original amount stays
  recorded and displayed. Debt principal stays exact.
- **Parents' Bills** move the real balance but are excluded from income,
  expenses, budget, health score and forecast; Reports shows them separately
  (received / paid out / still held).
- **Transfers** between your accounts are never double-counted as
  income + expense. **Money owed to you** is not available cash.
- **Lending money to others** automatically creates a Money Owed to Me record.
- **Wishlist**: Virtual Allocation earmarks only (never double-counted);
  Actual Transfer really moves money into the item's pot.
- **Unknown interest** on a debt is shown as unknown, never 0%.
- **SMS import** (paste-in): Telebirr `127`, Awash Bank, Dashen Bank formats;
  duplicates blocked by reference/text hash; credit reminders and due notices
  skipped; money-in asks *regular income / loan I'm taking / money owed
  repaid*; Telebirr expenses under ETB 100 suggest "Was it transport?" and
  are only filed that way on your Yes.
- **Ethiopian calendar** is the default for picking and display (13 months,
  Pagume included); the ET/GC switch at the top flips to Gregorian.
  Example: 30 Dec 2026 = 21 Tahsas 2019.
- **Forecasts are labelled estimates**, based on your recorded averages.
  The advisor separates facts, estimates and recommendations and invents
  no numbers.

## Backup format

Settings → Data & Backup downloads one self-contained JSON file:

```json
{
  "app": "FINANCE OS",
  "version": 1,
  "exported_at": "2026-12-30T18:00:00+00:00",
  "data": { "accounts": [], "transactions": [], "debts": [], "...": [] },
  "settings": { "theme": "light", "calendar": "ethiopian", "pulse_speed": 1 }
}
```

Restore previews the file's contents, warns that it replaces current data,
offers a download of current data first, and requires typing `RESTORE`.
Older bare-state exports (no wrapper) are also accepted. Reset (type
`RESET`) clears everything but keeps the accounts at ETB 0.

## Tests

```bash
python3 tests/test_smoke.py
```

Covers Ethiopian date conversion, balance math with fees, Parents' Bills
exclusion, debt repayment principal, SMS parsing/dedupe/classification, and
a backup export → wipe → restore round-trip, all on a temporary database.

## Privacy

This repository contains code only — no financial data, no SMS text, no
credentials. Keep the repo private anyway, and treat `finance_os.db` and
backup JSON files like bank statements.
