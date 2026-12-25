#!/usr/bin/env python3
"""Generate realistic assistant answers with Gemini for the eval set.

The API key is read from a file whose path is given by the GEMINI_API_KEY_FILE env var.
It is never printed, logged or written anywhere. Raw model output goes to the output
path given on the command line; gold labels are added by hand afterwards (see eval/).

usage: GEMINI_API_KEY_FILE=/path/to/key [QUESTION_SET=heldout] python3 -I scripts/gen_gemini_answers.py data/sample_books.json OUT.json
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"

QUESTIONS = [
    ("g01", "How did revenue and gross margin change between FY2024 and FY2025? Use figures like £2.21m."),
    ("g02", "Summarise the client's profitability in FY2025 versus FY2024, with exact pound figures."),
    ("g03", "Which invoices are overdue as of the asOf date, and how much is outstanding in total? Give exact amounts."),
    ("g04", "What is the client's liquidity position at 31 December 2025? Include the current ratio."),
    ("g05", "How has the bank loan and net debt position moved year on year?"),
    ("g06", "Which overhead lines grew fastest between FY2024 and FY2025? Give percentage changes."),
    ("g07", "Give me a three-bullet briefing for a client call, with the key numbers in £k."),
    ("g08", "What is the interest cover in FY2025 and FY2024?"),
    ("g09", "How concentrated is the receivables exposure in the open invoices by customer?"),
    ("g10", "Compare net assets and retained earnings at the two balance sheet dates."),
    ("g11", "What share of FY2025 revenue came from online sales, and how fast did online grow?"),
    ("g12", "Write a short credit memo paragraph on the FY2025 results using rounded figures (e.g. £1.2m, 21%)."),
]

# Held-out set: generated after the checker was tuned on the dev set above, scored once.
QUESTIONS_HELDOUT = [
    ("x01", "What changed most in the client's cost base in FY2025? Quote figures."),
    ("x02", "Give the operating margin and net margin for both years."),
    ("x03", "Summarise the balance sheet movement in cash, debtors and creditors between the two year-ends."),
    ("x04", "How much does Brightwater Interiors owe, and is any of it overdue?"),
    ("x05", "Is the client's tax charge consistent between the P&L and the balance sheet?"),
    ("x06", "In two sentences for a credit committee, how strong is FY2025 versus FY2024? Use £m to one decimal place."),
    ("x07", "What proportion of total liabilities is the bank loan at each year-end?"),
    ("x08", "List the three largest expense lines in FY2025 and their share of total expenses."),
]

SYSTEM = ("You are an assistant for a commercial banker. Answer from the client's accounting data below. "
          "Be concise (40-110 words), plain text, no markdown tables. Use UK formatting.")


def call(key, prompt):
    body = json.dumps({
        "systemInstruction": {"parts": [{"text": SYSTEM}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.7, "maxOutputTokens": 2048},
    }).encode()
    for attempt in range(6):
        req = urllib.request.Request(URL, data=body, headers={"Content-Type": "application/json", "x-goog-api-key": key})
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 503):
                wait = 10 * (attempt + 1)
                print(f"  HTTP {e.code}, retrying in {wait}s", file=sys.stderr)
                time.sleep(wait)
                continue
            raise RuntimeError(f"HTTP {e.code}") from None
    raise RuntimeError("gave up after retries")


def main():
    books_path, out_path = sys.argv[1], sys.argv[2]
    with open(os.environ["GEMINI_API_KEY_FILE"]) as f:
        key = f.read().strip()
    books = open(books_path).read()
    out = []
    questions = QUESTIONS_HELDOUT if os.environ.get("QUESTION_SET") == "heldout" else QUESTIONS
    for qid, q in questions:
        prompt = f"Client data (JSON):\n{books}\n\nQuestion: {q}"
        resp = call(key, prompt)
        try:
            text = "".join(p.get("text", "") for p in resp["candidates"][0]["content"]["parts"])
        except (KeyError, IndexError):
            text = ""
        out.append({"id": qid, "question": q, "model": MODEL, "answer": text.strip()})
        print(f"{qid}: {len(text)} chars", file=sys.stderr)
        time.sleep(4)  # throttle
    with open(out_path, "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)


if __name__ == "__main__":
    main()
