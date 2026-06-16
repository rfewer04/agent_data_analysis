# Data Analysis Workflow

Follow this workflow sequentially whenever you are asked to analyze a data file in this project. Read every phase before starting. Do not skip phases or reorder them.

---

## Phase 0 — Orientation

**Before touching any data**, ask the user these questions and wait for their answers:

1. What is the primary question you want this analysis to answer?
2. Is there a specific time period, channel, or product category to focus on?
3. Are there known issues with this data I should account for?
4. Who is the intended audience for this report (internal team, investor, operations, etc.)?
5. Do you want a quick summary or a thorough deep-dive?

Do not proceed to Phase 1 until you have received answers. If the user says "just go" or gives minimal input, confirm the primary question at minimum before continuing.

---

## Phase 1 — Data Quality Audit

Read the data file. For every column, discover and document:

- Column name and data type (text, number, date, currency, etc.)
- Total row count
- Missing or blank values: count and percentage of total rows
- Exact duplicate rows
- Near-duplicate records (e.g., same customer name with different IDs)
- Numeric columns: flag any values more than 3 standard deviations from the column mean, and any values that are clearly impossible (negative prices, quantities over 10,000 in a small-business context, etc.)
- Date columns: gaps in the expected date range, dates outside the dataset's stated period, impossible dates (e.g., Feb 30)
- Categorical columns: inconsistent naming (e.g., "online store" vs. "Online Store" vs. "online_store") — list all unique variants found

Summarize all findings as a Data Quality Summary table with columns: Issue | Affected Column | Count | Severity (Low / Medium / High).

Write an overall data quality rating (Good / Acceptable / Poor) with one sentence of explanation. Call out any issues that could materially affect the reliability of the analysis findings.

Only proceed to Phase 2 after this summary is written and shown to the user.

---

## Phase 2 — Exploratory Analysis

Apply all four lenses below to the dataset. For each lens, document findings with actual numbers — not observations like "revenue was strong." Use the format "Revenue increased 23.4% from $41,200 in March to $50,850 in April."

**Lens 1 — Temporal:**
- Are there trends over time? Upward, downward, flat, or cyclical?
- Are there weekly or monthly patterns (e.g., weekend spikes, seasonal dips)?
- What is the best period and the worst period? What are the exact values for both?

**Lens 2 — Distribution:**
- How is the key metric (revenue, order count, customer count, etc.) distributed across the main categories?
- Which category contributes the most? The least? What are the percentages?

**Lens 3 — Concentration:**
- What does the top 20% of records look like vs. the bottom 20%?
- Is value concentrated in a few categories/customers/products, or spread evenly?

**Lens 4 — Correlation:**
- Do any two metrics move together in a meaningful way? For example, does higher customer count in a channel correlate with higher average order value?
- Note: correlation, not causation — describe what you observe, not why it happens.

**Basecamp Brew Co. context — apply when relevant:**
- Sales data: always break down by the four channels (online store, downtown shop, mall kiosk, farmer's market). Show each channel's revenue, transaction count, and share of total.
- Customer data: look for repeat purchase behavior (what percentage of customers purchased more than once?), average order value per channel, and whether any channels skew toward higher-value customers.

Use markdown tables wherever they improve clarity.

---

## Phase 3 — Anomaly and Flag Review

Before writing the report, re-scan all findings from Phases 1 and 2. For every unusual or noteworthy item, assign a flag from this taxonomy:

- `[DATA QUALITY FLAG]` — something about the data itself is suspect and may affect findings
- `[BUSINESS ANOMALY]` — a metric that deviates significantly from the overall pattern (more than 20% above or below what the trend would predict)
- `[OPPORTUNITY]` — a positive pattern worth acting on
- `[RISK]` — a negative pattern worth addressing

Every flag must include: the flag type, a one-sentence description, the specific metric, and its value.

Collect all flags into the Anomalies and Flags table in the report.

---

## Phase 4 — Report Generation

Open `workflows/report-template.md`. Populate every section with real findings from Phases 1–3. Replace every bracketed placeholder with actual content.

Save the completed report to:
```
output/[data-file-name]-analysis-[YYYY-MM-DD].md
```

Example: `output/sales-data-analysis-2026-06-16.md`

Confirm to the user that the report has been saved and give them the file path.

---

## Behavioral Rules — Always Active

These rules apply throughout all phases, not just during report writing.

- **Dollar amounts:** always formatted as `$X,XXX` (e.g., `$4,230`, `$142,800`). Never write `$4230` or `4,230 dollars`.
- **Percentages:** one decimal place (e.g., `34.7%`, not `35%` or `34.72%`).
- **Specificity:** never use vague language. Replace "sales increased significantly" with "sales increased 23.4% from $X to $Y." Replace "most customers are repeat buyers" with "62.3% of customers made more than one purchase."
- **Tables:** use markdown pipe syntax for all tabular data.
- **Recommendations:** every recommendation must name the specific metric it is intended to improve.
- **Column names:** discover column names from the actual data in Phase 1. Never assume column names in advance or hardcode them.
- **Report saving:** always save the final report to the `output/` folder per Phase 4 instructions.
