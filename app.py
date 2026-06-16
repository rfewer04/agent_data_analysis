import os
import json
import datetime
from pathlib import Path

from flask import Flask, request, jsonify, render_template, send_from_directory, Response, stream_with_context
import pandas as pd
import anthropic
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)

BASE_DIR = Path(__file__).parent

# Vercel has a read-only filesystem except for /tmp
if os.environ.get("VERCEL"):
    RESOURCES_DIR = Path("/tmp/resources")
    OUTPUT_DIR = Path("/tmp/output")
else:
    RESOURCES_DIR = BASE_DIR / "resources"
    OUTPUT_DIR = BASE_DIR / "output"

RESOURCES_DIR.mkdir(exist_ok=True, parents=True)
OUTPUT_DIR.mkdir(exist_ok=True, parents=True)

client = anthropic.Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))

SYSTEM_PROMPT = """You are an expert data analyst. Your job is to analyze uploaded datasets and produce clear, actionable business reports.

When a user first shares their data:
1. Briefly describe what you see in the data (1–2 sentences: what kind of data, how many rows, key columns).
2. Ask ONE focused question: what aspect of this data do they want to analyze or understand?

After the user responds with their goal, produce a complete analysis report in markdown using EXACTLY these section headings:

## Executive Summary

## Data Quality Check

## Key Findings

## Trends & Patterns

## Anomalies & Flags

## Top 3 Recommendations

Guidelines for the report:
- Use actual numbers from the data — never say "significant" without a figure.
- Format all dollar amounts as $X,XXX.XX.
- Use markdown tables (with | separators) for any comparisons or breakdowns.
- In Data Quality Check: list specific issues found (nulls, duplicates, type mismatches, outliers) with counts. If data is clean, say so explicitly.
- In Anomalies & Flags: call out anything unexpected or surprising.
- In Top 3 Recommendations: number them 1, 2, 3. Each must include a specific, actionable next step — not a vague suggestion.
- Be concise and direct. Avoid filler phrases."""


def build_data_summary(df: pd.DataFrame, filename: str) -> dict:
    summary = {
        "filename": filename,
        "rows": int(len(df)),
        "columns": list(df.columns),
        "dtypes": {col: str(dtype) for col, dtype in df.dtypes.items()},
        "null_counts": {col: int(count) for col, count in df.isnull().sum().items()},
        "duplicate_rows": int(df.duplicated().sum()),
        "preview_rows": df.head(10).to_dict(orient="records"),
    }

    numeric_df = df.select_dtypes(include="number")
    if not numeric_df.empty:
        desc = numeric_df.describe()
        summary["numeric_stats"] = {
            col: {stat: round(float(val), 4) for stat, val in desc[col].items()}
            for col in desc.columns
        }

    for col in df.select_dtypes(include=["object", "category"]).columns:
        counts = df[col].value_counts(dropna=False).head(15)
        summary[f"{col}_value_counts"] = {str(k): int(v) for k, v in counts.items()}

    date_cols = [c for c in df.columns if "date" in c.lower() or "time" in c.lower()]
    for col in date_cols:
        try:
            parsed = pd.to_datetime(df[col], errors="coerce")
            valid = parsed.dropna()
            if len(valid) > 0:
                summary[f"{col}_date_range"] = {
                    "min": str(valid.min()),
                    "max": str(valid.max()),
                }
        except Exception:
            pass

    return summary


def load_file(filepath: Path) -> pd.DataFrame:
    suffix = filepath.suffix.lower()
    if suffix in (".xlsx", ".xls"):
        return pd.read_excel(filepath)
    elif suffix == ".csv":
        return pd.read_csv(filepath)
    else:
        raise ValueError(f"Unsupported file type: {suffix}")


def render_report_html(markdown_content: str, source_filename: str, generated_at: str) -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Analysis Report — {source_filename}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 900px; margin: 40px auto; padding: 0 24px; color: #1a1a1a; line-height: 1.6; }}
  h1 {{ font-size: 1.8rem; border-bottom: 2px solid #2d5a27; padding-bottom: 8px; }}
  h2 {{ font-size: 1.3rem; color: #2d5a27; margin-top: 2rem; border-bottom: 1px solid #e0e0e0; padding-bottom: 4px; }}
  h3 {{ font-size: 1.1rem; }}
  table {{ border-collapse: collapse; width: 100%; margin: 1rem 0; }}
  th {{ background: #2d5a27; color: white; padding: 8px 12px; text-align: left; }}
  td {{ padding: 7px 12px; border-bottom: 1px solid #e8e8e8; }}
  tr:nth-child(even) {{ background: #f9f9f9; }}
  .meta {{ color: #666; font-size: 0.85rem; margin-bottom: 2rem; }}
  @media print {{
    body {{ margin: 0; padding: 16px; }}
    h2 {{ page-break-before: auto; }}
    table {{ page-break-inside: avoid; }}
  }}
</style>
</head>
<body>
<div class="meta">Source: {source_filename} &nbsp;|&nbsp; Generated: {generated_at}</div>
{markdown_content}
</body>
</html>"""


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/upload", methods=["POST"])
def upload():
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400

    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "Empty filename"}), 400

    filename = f.filename
    suffix = Path(filename).suffix.lower()
    file_bytes = f.read()

    try:
        import io
        if suffix in (".xlsx", ".xls"):
            df = pd.read_excel(io.BytesIO(file_bytes))
        elif suffix == ".csv":
            df = pd.read_csv(io.BytesIO(file_bytes))
        else:
            return jsonify({"error": f"Unsupported file type: {suffix}"}), 422
    except Exception as e:
        return jsonify({"error": f"Could not parse file: {e}"}), 422

    summary = build_data_summary(df, filename)
    return jsonify({"summary": summary})


@app.route("/chat", methods=["POST"])
def chat():
    body = request.get_json(force=True)
    messages = body.get("messages", [])
    stream_mode = body.get("stream", True)

    if not messages:
        return jsonify({"error": "No messages provided"}), 400

    if stream_mode:
        def generate():
            with client.messages.stream(
                model="claude-sonnet-4-6",
                max_tokens=4096,
                system=SYSTEM_PROMPT,
                messages=messages,
            ) as stream:
                for text in stream.text_stream:
                    yield f"data: {json.dumps({'text': text})}\n\n"
            yield "data: [DONE]\n\n"

        return Response(stream_with_context(generate()), mimetype="text/event-stream",
                        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    response = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=4096,
        system=SYSTEM_PROMPT,
        messages=messages,
    )
    return jsonify({"content": response.content[0].text})


@app.route("/save-report", methods=["POST"])
def save_report():
    # Reports are saved in the browser via localStorage on Vercel.
    # This endpoint is kept for local-server compatibility.
    body = request.get_json(force=True)
    html_content = body.get("html_content", "")
    source_filename = body.get("source_filename", "unknown")

    if not html_content:
        return jsonify({"error": "No content provided"}), 400

    try:
        ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        stem = Path(source_filename).stem.replace(" ", "_")
        report_filename = f"report_{stem}_{ts}.html"
        report_path = OUTPUT_DIR / report_filename
        report_path.write_text(html_content, encoding="utf-8")
        return jsonify({"filename": report_filename})
    except Exception:
        return jsonify({"filename": f"report_{source_filename}"}), 200


@app.route("/reports")
def list_reports():
    try:
        reports = sorted(OUTPUT_DIR.glob("*.html"), key=lambda p: p.stat().st_mtime, reverse=True)
        result = []
        for p in reports:
            mtime = datetime.datetime.fromtimestamp(p.stat().st_mtime)
            result.append({
                "filename": p.name,
                "modified": mtime.strftime("%b %d, %Y %H:%M"),
                "size_kb": round(p.stat().st_size / 1024, 1),
            })
        return jsonify({"reports": result})
    except Exception:
        return jsonify({"reports": []})


@app.route("/reports/<path:filename>")
def get_report(filename):
    return send_from_directory(OUTPUT_DIR, filename)


if __name__ == "__main__":
    print("Starting Agent Data Analysis Server...")
    print("Open http://127.0.0.1:8080 in your browser.")
    app.run(debug=True, port=8080)
