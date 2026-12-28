#!/usr/bin/env python3
"""从整理后的季度考题工作簿生成完整题库，供考试页每次随机抽题。

用法：
    python tools/build_questions.py --workbook "path/to/1-3季度考题_整理汇总.xlsx"

每场考试由页面在浏览器本地随机抽取：
    20 道单选（每题 2 分，共 40 分）
  + 10 道多选（每题 3 分，共 30 分）
  + 15 道判断（每题 2 分，共 30 分）
  = 45 道题，满分 100 分，90 分合格，限时 30 分钟。
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from pathlib import Path

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parents[1]

EXAM_META = {
    "title": "零售财富运营资格考试（柜面渠道 2026.12月）",
    "candidateName": "考生",
    "durationSeconds": 30 * 60,
    "passScore": 90,
    "totalScore": 100,
    "maxDepartures": 3,
    "attempts": "不限次数",
}

SECTION_DEFS = [
    {
        "code": "single",
        "typeLabel": "单选题",
        "heading": "一、单选题",
        "count": 20,
        "scorePerQuestion": 2,
        "totalScore": 40,
        "instruction": "本类题共20小题，共40分。错选、不选均不得分",
    },
    {
        "code": "multi",
        "typeLabel": "多选题",
        "heading": "二、多选题",
        "count": 10,
        "scorePerQuestion": 3,
        "totalScore": 30,
        "instruction": "本类题共10小题，共30分。多选、少选、错选均不得分",
    },
    {
        "code": "judge",
        "typeLabel": "判断题",
        "heading": "三、判断题",
        "count": 15,
        "scorePerQuestion": 2,
        "totalScore": 30,
        "instruction": "本类题共15小题，共30分。错选、不选均不得分",
    },
]

# 以下两题不参与随机抽题（仍保留在题库中并记录原因），避免有歧义的题进入试卷：
#   单选-091：题干问“错误的是”，但除 B 外其余三项也均为错误表述，答案与设问矛盾。
#   多选-132：标注为多选题，但标准答案只有 A 一项，实际是单选题。
EXCLUDED_FROM_EXAM = {
    "单选题-091": "题干问“错误的是”，但除答案B外其余选项也均表述错误，设问与答案矛盾",
    "多选题-132": "标注为多选题，但标准答案只有A一项，实为单选题",
}

# 仅修复原表中的明显错别字、重复词和少量排版瑕疵，不改动题意、选项含义或答案。
TEXT_POLISH = {
    "单选题-123": [("首次购买理财产品钱", "首次购买理财产品前")],
    "多选题-002": [("预算单位专用存款账戾", "预算单位专用存款账户")],
    "多选题-076": [("专用存款账户账户", "专用存款账户")],
}

TYPE_TO_SECTION = {
    "单选题": ("single", "single"),
    "多选题": ("multi", "multi"),
    "判断题": ("judge", "judge"),
}


def clean(value: object) -> str:
    """清理不可见字符与排版空格，保留题目措辞和标点。"""
    if value is None:
        return ""
    text = re.sub(r"[\u200b-\u200f\u2060\ufeff\ue000-\uf8ff]", "", str(value))
    text = re.sub(r"\s+", " ", text).strip()
    # 空括号：统一为全角且不留内部空格。
    text = re.sub(r"[（(]\s*[）)]", "（）", text)
    # 中文与中文、数字与中文之间误输入的空格。
    text = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", text)
    text = re.sub(r"(?<=\d)\s+(?=[\u3400-\u9fff])", "", text)
    text = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=\d)", "", text)
    # 中文句内的半角逗号、成对半角引号及标点前误加的空格。
    text = re.sub(r'"([^"\n]+)"', r"“\1”", text)
    text = re.sub(r"(?<!\d),(?=[\u3400-\u9fff])", "，", text)
    text = re.sub(r"\s+([，。；：、！？）》】])", r"\1", text)
    text = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[《（【])", "", text)
    return text.strip()


def polish(text: str, source_id: str) -> str:
    for old, new in TEXT_POLISH.get(source_id, []):
        if old in text:
            text = text.replace(old, new)
    return text


def read_bank(path: Path) -> tuple[list[dict], dict[str, str]]:
    wb = load_workbook(path, data_only=True, read_only=True)
    bank: list[dict] = []
    source_files: dict[str, str] = {}
    seen_ids: set[str] = set()

    for sheet_name, (code, _) in TYPE_TO_SECTION.items():
        ws = wb[sheet_name]
        rows = ws.iter_rows(values_only=True)
        headers = [clean(c) for c in next(rows)]
        for row in rows:
            data = dict(zip(headers, row))
            source_id = clean(data.get("编号"))
            if not source_id:
                continue
            suffix_match = re.fullmatch(re.escape(sheet_name) + r"-(\d+)", source_id)
            if not suffix_match:
                raise ValueError(f"无法识别的题库编号：{source_id}")
            bank_id = f"{code}-{suffix_match.group(1)}"
            if bank_id in seen_ids:
                raise ValueError(f"题库中编号重复：{bank_id}")
            seen_ids.add(bank_id)
            source_files[source_id] = clean(data.get("来源文件"))

            raw_answer = clean(data.get("正确答案"))
            if code == "judge":
                if raw_answer not in ("正确", "错误"):
                    raise ValueError(f"{source_id} 判断题答案异常：{raw_answer}")
                options = [
                    {"key": "A", "text": "正确"},
                    {"key": "B", "text": "错误"},
                ]
                answer = "A" if raw_answer == "正确" else "B"
            else:
                options = []
                for letter in "ABCDEF":
                    text = polish(clean(data.get(f"选项{letter}")), source_id)
                    if text:
                        options.append({"key": letter, "text": text})
                expected = [chr(65 + i) for i in range(len(options))]
                actual = [o["key"] for o in options]
                if actual != expected:
                    raise ValueError(f"{source_id} 选项字母不连续：{actual}")
                answer = "".join(sorted(raw_answer.replace(" ", "").upper()))
                if not answer or any(letter not in expected for letter in answer):
                    raise ValueError(f"{source_id} 答案不在选项内：{answer}")
                if len(set(answer)) != len(answer):
                    raise ValueError(f"{source_id} 答案字母重复：{answer}")
                if code == "single" and len(answer) != 1:
                    raise ValueError(f"{source_id} 单选题答案不是一项：{answer}")
                if code == "multi" and len(answer) < 2 and source_id not in EXCLUDED_FROM_EXAM:
                    raise ValueError(f"{source_id} 多选题答案少于两项：{answer}")

            stem = polish(clean(data.get("题目")), source_id)
            if not stem:
                raise ValueError(f"{source_id} 题干为空")
            bank.append({
                "id": bank_id,
                "sourceId": source_id,
                "section": code,
                "stem": stem,
                "options": options,
                "answer": answer,
            })

    return bank, source_files


def validate_bank(bank: list[dict]):
    if len(bank) != 415:
        raise ValueError(f"题库总数异常：{len(bank)}")
    expected = {"single": 141, "multi": 140, "judge": 134}
    actual = {key: sum(1 for q in bank if q["section"] == key) for key in expected}
    if actual != expected:
        raise ValueError(f"分题型题量异常：{actual}")

    for section in SECTION_DEFS:
        eligible = sum(
            1 for q in bank
            if q["section"] == section["code"] and q["sourceId"] not in EXCLUDED_FROM_EXAM
        )
        if eligible < section["count"]:
            raise ValueError(f"{section['heading']} 可抽题量 {eligible} 小于组卷题量 {section['count']}")
    if sum(section["count"] for section in SECTION_DEFS) != 45:
        raise ValueError("每卷题量不等于 45")
    if sum(section["totalScore"] for section in SECTION_DEFS) != EXAM_META["totalScore"]:
        raise ValueError("全卷总分不等于 100")
    for section in SECTION_DEFS:
        if section["count"] * section["scorePerQuestion"] != section["totalScore"]:
            raise ValueError(f"{section['heading']} 分值不一致")

    stems: set[str] = set()
    for q in bank:
        key = q["sourceId"] + re.sub(r"\s+", "", q["stem"])
        if key in stems:
            raise ValueError(f"出现重复题目：{q['sourceId']}")
        stems.add(key)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", required=True, type=Path)
    args = parser.parse_args()
    if not args.workbook.exists():
        raise SystemExit(f"找不到工作簿：{args.workbook}")

    bank, source_files = read_bank(args.workbook)
    validate_bank(bank)
    for source_id in EXCLUDED_FROM_EXAM:
        if not any(q["sourceId"] == source_id for q in bank):
            raise ValueError(f"排除清单中的题目不存在：{source_id}")

    fingerprint_src = json.dumps(
        {
            "bank": bank,
            "sections": [
                {k: s[k] for k in ("code", "count", "scorePerQuestion")}
                for s in SECTION_DEFS
            ],
            "excluded": EXCLUDED_FROM_EXAM,
            "duration": EXAM_META["durationSeconds"],
        },
        ensure_ascii=False,
        sort_keys=True,
    ).encode("utf-8")
    eligible_count = sum(1 for q in bank if q["sourceId"] not in EXCLUDED_FROM_EXAM)
    meta = {
        **EXAM_META,
        "version": hashlib.sha256(fingerprint_src).hexdigest()[:12],
        "totalQuestions": sum(s["count"] for s in SECTION_DEFS),
        "bankTotalQuestions": len(bank),
        "eligibleQuestions": eligible_count,
        "excludedQuestionCount": len(EXCLUDED_FROM_EXAM),
        "excludedSourceIds": list(EXCLUDED_FROM_EXAM.keys()),
        "randomDraw": True,
        "sections": SECTION_DEFS,
    }

    js = [
        "/* 本文件由 tools/build_questions.py 自动生成，请勿手工编辑。 */",
        f"window.EXAM_META = {json.dumps(meta, ensure_ascii=False, indent=2)};",
        "",
        f"window.EXAM_BANK = {json.dumps(bank, ensure_ascii=False, indent=2)};",
        "",
    ]
    (ROOT / "questions.js").write_text("\n".join(js), encoding="utf-8")

    docs = ROOT / "docs"
    docs.mkdir(exist_ok=True)
    rows = []
    for q in bank:
        excluded = q["sourceId"] in EXCLUDED_FROM_EXAM
        correct_text = "、".join(
            next(o["text"] for o in q["options"] if o["key"] == letter) for letter in q["answer"]
        )
        rows.append({
            "题库编号": q["sourceId"],
            "页面内部编号": q["id"],
            "题型": next(s["typeLabel"] for s in SECTION_DEFS if s["code"] == q["section"]),
            "题干": q["stem"],
            "选项": " | ".join(f"{o['key']}. {o['text']}" for o in q["options"]),
            "正确答案（字母）": q["answer"],
            "正确答案（内容）": correct_text,
            "来源文件": source_files[q["sourceId"]],
            "参与随机抽题": "否" if excluded else "是",
            "排除原因": EXCLUDED_FROM_EXAM.get(q["sourceId"], ""),
        })
    with (docs / "question-bank.csv").open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    summary = {
        "examVersion": meta["version"],
        "bankTotal": len(bank),
        "eligible": eligible_count,
        "excluded": EXCLUDED_FROM_EXAM,
        "drawPerExam": {s["typeLabel"]: s["count"] for s in SECTION_DEFS},
        "scores": {s["typeLabel"]: f"{s['count']}×{s['scorePerQuestion']}={s['totalScore']}" for s in SECTION_DEFS},
        "totalQuestions": meta["totalQuestions"],
        "totalScore": meta["totalScore"],
        "passScore": meta["passScore"],
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
