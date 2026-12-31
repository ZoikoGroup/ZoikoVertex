# Bilingual review sheets

For **qualified reviewers** (native speakers of the target language with professional translation or localization experience).

**Status: not yet reviewed.** No human review results exist yet. Results are recorded only from completed sheets returned by named, qualified reviewers.

## The sheets

| Sheet | What it contains | Rows |
|---|---|---|
| `catalog__<locale>.csv` (16 machine-drafted languages) | The complete interface text of that language against US English, one row per message key | 7,101 each |
| `catalog__ko-KR.csv`, `catalog__vi-VN.csv` | Korean and Vietnamese: the machine drafts were rejected, so every row is `TRANSLATE_FROM_SCRATCH` | 7,101 each |
| `catalog__en-GB.csv` | British English: every row is the US English text, marked `INHERITED_FROM_en-US`. Confirm it or write the British version. | 7,101 |
| `glossary__<locale>.csv` | The terminology glossary for that language: product terms, module names, financial and legal terms, and do-not-translate names | 98–115 each (45 terms plus the do-not-translate names that occur in that language's catalogue) |
| `mt__…csv` | FLORES-200 benchmark sentences for the Arabic and Hindi model pairs | 50 each |

**Columns of the `catalog__` sheets that help you prioritise:**

| Column | Meaning |
|---|---|
| `priority` | `P1` = always on screen (sidebar, header, breadcrumbs, shared controls). Review these first. `P2` = page content. Rows are sorted P1 first. |
| `catalog_status` | `MACHINE_DRAFT_UNREVIEWED`, or `WITHHELD: <reason>` when the machine draft failed a check and the page shows English instead |
| `auto_qe_backtranslation_chrf` | An automatic score (0–100) from translating the draft back into English. **A low score is a hint, not a verdict, and a high score does not mean the draft is right.** |
| `rejected_machine_output_do_not_use_as_is` | For withheld rows: the draft that was rejected, so you can see what went wrong. Do not copy it. |

* **The `catalog__` sheets** are the product's own interface text: short labels, buttons and messages.
  * Text in `{braces}` is a placeholder and must stay exactly as it is.
  * In `{count, plural, one {…} other {…}}`, translate only the text inside the inner braces, and keep `#`, which is where the number goes.
  * You may add the plural forms your language needs (for example Arabic `zero`, `two`, `few`, `many`), but `other` must stay.
* **Rows whose `catalog_status` starts with `WITHHELD:`** have no machine translation in use. Please write the translation in `corrected_translation`.
* **The `glossary__` sheets** list each term's current machine rendering, its variants, and how consistently longer messages use it (`consistency_pct`, a heuristic).
  * Fill `reviewer_approved_rendering` with the term your product should use.
  * For do-not-translate rows (product, plan, platform names and acronyms), confirm they should stay in English.
  * Rows with a `product_decision` note need a Product decision, not only a translation.
* **MT sheets for other pairs** are not committed, because FLORES-200 is CC-BY-SA-4.0. Generate them with `scripts/review_sheets.py make-mt --pair en-fr --model opus-mt-tc-big-en-fr …`, running one model per service instance.

The files are UTF-8. Open them in a spreadsheet tool that keeps right-to-left text and Devanagari intact. Return them in the same format.

## How to review each row

| Column | Fill with |
|---|---|
| `adequacy` | 1–5: how much of the meaning is kept (5 = all of it) |
| `fluency` | 1–5: how natural and correct the target language is (5 = reads as if a native speaker wrote it) |
| `error_category` | The main error: `none`, `accuracy`, `omission`, `addition`, `terminology`, `grammar`, `spelling`, `locale`, `style` or `protected_value` (a number, amount, date, name, link or placeholder changed) |
| `severity` | `none`, `minor`, `major` or `critical`. **Critical** means the meaning changes in a way that could cause harm or liability: wrong amounts, dates or names; a wrong legal, health or financial meaning; or offensive output. |
| `acceptable` | `yes` if usable as is or after a minor edit; otherwise `no`. A row with a major or critical error is never acceptable. |
| `corrected_translation` | Your correction, whenever the row is not perfect |
| `comments` | Anything else |
| `reviewer_id`, `reviewer_qualification`, `review_date` | Who reviewed the row, their qualification (for example "native Arabic (Saudi), professional translator") and the date (YYYY-MM-DD) |

**Release target for each pair:** at least 95% of rows acceptable, and zero critical errors. Every row must be reviewed.

## Scoring (engineering)

```
python3 translation-service/scripts/review_sheets.py score docs/i18n-fx/review-sheets/*.csv
```

The scorer works as follows:
* It counts only rows a reviewer filled in.
* It reports inconsistent rows, such as a row marked acceptable that has a critical error, or a row with no reviewer.
* It never reports a pair as meeting the target unless every row was reviewed.
* It exits with code 2 if no row has been reviewed.

To regenerate a sheet, run the `make-mt` or `make-catalog` subcommands (see `--help`).

## Licence

The FLORES-200 sentences and references (`mt__` sheets) are © Meta Platforms and the FLORES contributors, licensed CC-BY-SA-4.0. Sheets built from them carry the same licence. They are kept out of version control (`.gitignore`), so regenerate them as needed.
