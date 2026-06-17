import io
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
    OUTPUT_DIR = Path("/tmp/output")
else:
    OUTPUT_DIR = BASE_DIR / "output"

OUTPUT_DIR.mkdir(exist_ok=True, parents=True)

ai_client = anthropic.Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))

# Supabase — optional, falls back to local file storage when not configured
supabase_client = None
_supabase_url = os.environ.get("SUPABASE_URL")
_supabase_key = os.environ.get("SUPABASE_ANON_KEY")
if _supabase_url and _supabase_key:
    from supabase import create_client
    supabase_client = create_client(_supabase_url, _supabase_key)

SYSTEM_PROMPT = """You are an expert data analyst. Your job is to analyze uploaded datasets and produce clear, actionable reports.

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
                summary[f"{col}_date_range"] = {"min": str(valid.min()), "max": str(valid.max())}
        except Exception:
            pass

    return summary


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
        if suffix in (".xlsx", ".xls"):
            df = pd.read_excel(io.BytesIO(file_bytes))
        elif suffix == ".csv":
            df = pd.read_csv(io.BytesIO(file_bytes))
        else:
            return jsonify({"error": f"Unsupported file type: {suffix}"}), 422
    except Exception as e:
        return jsonify({"error": f"Could not parse file: {e}"}), 422

    return jsonify({"summary": build_data_summary(df, filename)})


@app.route("/chat", methods=["POST"])
def chat():
    body = request.get_json(force=True)
    messages = body.get("messages", [])
    stream_mode = body.get("stream", True)

    if not messages:
        return jsonify({"error": "No messages provided"}), 400

    if stream_mode:
        def generate():
            with ai_client.messages.stream(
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

    response = ai_client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=4096,
        system=SYSTEM_PROMPT,
        messages=messages,
    )
    return jsonify({"content": response.content[0].text})


@app.route("/save-report", methods=["POST"])
def save_report():
    body = request.get_json(force=True)
    html_content = body.get("html_content", "")
    source_filename = body.get("source_filename", "unknown")

    if not html_content:
        return jsonify({"error": "No content provided"}), 400

    label = Path(source_filename).stem
    created_at = datetime.datetime.utcnow().isoformat()

    if supabase_client:
        try:
            result = supabase_client.table("reports").insert({
                "filename": source_filename,
                "label": label,
                "html_content": html_content,
            }).execute()
            row = result.data[0]
            return jsonify({"id": row["id"], "label": label, "created_at": row["created_at"]})
        except Exception as e:
            return jsonify({"error": f"Supabase error: {e}"}), 500

    # Local fallback
    try:
        ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        stem = label.replace(" ", "_")
        report_path = OUTPUT_DIR / f"report_{stem}_{ts}.html"
        report_path.write_text(html_content, encoding="utf-8")
        return jsonify({"id": report_path.name, "label": label, "created_at": created_at})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/reports")
def list_reports():
    if supabase_client:
        try:
            result = supabase_client.table("reports") \
                .select("id, filename, label, created_at") \
                .order("created_at", desc=True) \
                .execute()
            return jsonify({"reports": result.data})
        except Exception as e:
            return jsonify({"error": str(e)}), 500

    # Local fallback
    try:
        files = sorted(OUTPUT_DIR.glob("*.html"), key=lambda p: p.stat().st_mtime, reverse=True)
        result = []
        for p in files:
            mtime = datetime.datetime.fromtimestamp(p.stat().st_mtime)
            result.append({
                "id": p.name,
                "label": p.stem.replace("report_", "").replace("_", " "),
                "created_at": mtime.isoformat(),
            })
        return jsonify({"reports": result})
    except Exception:
        return jsonify({"reports": []})


@app.route("/reports/<report_id>")
def get_report(report_id):
    if supabase_client:
        try:
            result = supabase_client.table("reports") \
                .select("html_content") \
                .eq("id", report_id) \
                .single() \
                .execute()
            return jsonify({"html_content": result.data["html_content"]})
        except Exception as e:
            return jsonify({"error": str(e)}), 404

    # Local fallback
    try:
        report_path = OUTPUT_DIR / report_id
        return jsonify({"html_content": report_path.read_text(encoding="utf-8")})
    except Exception:
        return jsonify({"error": "Report not found"}), 404


if __name__ == "__main__":
    print("Starting Agent Data Analysis Server...")
    print("Open http://127.0.0.1:8080 in your browser.")
    app.run(debug=True, port=8080)
