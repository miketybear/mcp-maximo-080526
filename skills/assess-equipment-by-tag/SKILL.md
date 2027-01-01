---
name: assess-equipment-by-tag
description: >-
  Assess the maintenance condition of ONE equipment tag from Maximo: failure and repair history, PM coverage and
  overdue work, spare parts, then a one-page conclusion with risks and next actions. Use when the user asks to
  "đánh giá thiết bị", "đánh giá tình trạng" or "báo cáo thiết bị" for a tag, or for an equipment health review.
  Do not use for a single fact (last PM, one WO, the spare parts list only) or for a whole system or platform.
---

# Assess equipment by tag

Combine the Maximo tools of this server into a one-page assessment of one equipment tag. Everything is read-only.
Answer in the user's language. The default period for recent activity is the last 24 months; use the user's period if given.

## Steps

### 1. Confirm the tag

Call `search_locations` with the tag.

- Continue only with an exact tag. If several main items fit (pumps A, B, C), ask which one.
- Keep the description, status and `critical` label (🔴 SCE / 🟡 PCE).
- Note direct sub-tags that are real equipment, such as the motor (`HT-PM-4415C`) of a pump (`HT-P-4415C`).

### 2. Collect the data

These calls are independent, so make them together:

| Call | Used for |
|---|---|
| `summarize_work_orders_by_tag` with `tag` only (no dates) | Counts by type and year, last completed PM, open WOs |
| `get_pm_coverage` with `location` = the tag, `depth` 1, `reportedAfter` = 12 months ago | PM plans, next dates, late WOs, also for the direct sub-tags |
| `search_work_orders` with `worktype` CM, `limit` 50 | Corrective work |
| `search_work_orders` with `worktype` General, `limit` 50 | Defects reported as General |
| `analyze_work_orders_history_by_tag` with `limit` 20 | Materials issued on recent WOs |
| `get_spare_parts_by_tag` with this ONE tag | Registered spare parts |

If `get_pm_coverage` refuses the sub-tree as too large, retry with `onlyCritical` true and say so.
If another call fails, continue and name the missing part in the report.

### 3. Look closer only where needed

Open at most 5 WOs with `get_work_order`: functional failures first, then repeated or recent defects.
Read their text for cause and repair, and summarise it.

## Reading the data correctly

- **CM alone misses failures.** Real defects are often raised as General. Judge by the description and `funcfailure`, not by
  the work type. Leave routine inspections out of the defect count.
- **`funcfailure`**: Y = functional failure, N = assessed as not one, missing = not assessed. Never report missing as "no".
- **`search_work_orders` matches part of the tag.** Drop rows whose `location` is a different tag, unless `matchedBy` shows
  a Multi Assets match. Several WOs with the same text can be one defect reported twice.
- **Open is not overdue.** PM WOs are generated ahead. Call work overdue only when `get_pm_coverage` returns `late` or
  `planStatus: overdue`, or an open WO's `schedfinish` has passed. An open WO without `schedfinish` has no planned date.
- **`noPlan` on a grouping tag** (valve list, control and monitoring) is normal. Report it only for real equipment.
- **Materials**: state a quantity or cost only if the result has it. Otherwise say how many WOs used the item.
  Separate real parts from consumables such as gloves, rags and cleaners.
- **Spare parts** are a registered list, not stock. Empty means "not registered in Maximo", not "no spare parts".
  Lists can exceed 1,000 items: take the count from `sparePartCount`, not from the length of the returned list, and name only
  the items relevant to the failures found. If the tool has a `search` input, use it to look those items up, and do not
  call a part "not registered" from one page of a longer list.
  Parts of a driver (motor, diesel engine) can be registered on its own tag; query that tag only if the findings need it.
- **Truncation**: if a WO result has `totalPages` above 1, say the finding covers the most recent records only.

## Report

Keep it to one page, in this order:

1. **Header**: tag in bold, `critical` label, description, status, period covered.
2. **Conclusion**: one rating and the reason in 1–2 sentences.
   - 🟢 **Good**: no overdue PM, and no functional failure or repeated defect in the period.
   - 🟠 **Watch**: an overdue PM on a non-critical tag, a repeated defect, or one functional failure in the period.
   - 🔴 **Action needed**: overdue PM on an SCE / PCE tag, an open corrective WO past its date, or two or more functional failures in the period.
   - **Not enough data**: a main source failed or the tag has almost no WO history.
3. **Maintenance**: a short table with PM plan, frequency, last done and next due. Then late WOs, with days late.
4. **Failures and repairs**: defects grouped by theme with date, WO number and functional failure flag. Mention important
   older events separately from the period.
5. **Materials and spare parts**: parts used, registered count, and any part that was used but is not registered.
6. **Recommended actions**: at most 5, each tied to a WO number or a finding above.

End with one line: the rating is based on Maximo records only, and does not replace a site inspection or condition monitoring.

Keep facts from Maximo separate from your own inference, and mark inference as such. Do not estimate remaining life or
failure probability.
