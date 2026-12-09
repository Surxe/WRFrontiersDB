#!/usr/bin/env python3
"""Generate docs/open-questions.md from the gaps listed in the ADRs.

Every ADR lists what it leaves open under headings of the form

    ### G-NNNN-N. Short title

    - **Kind:** decision | verification | design | action
    - **Needed by:** ...

This script collects them into one file, and checks that every gap id mentioned
anywhere under docs/ refers to a gap that exists. Standard library only.

Usually run through tools/docs/build_docs.py, which runs every generator.

Usage:
    python3 tools/docs/gen_open_questions.py           # rewrite docs/open-questions.md
    python3 tools/docs/gen_open_questions.py --check   # exit 1 if it is stale or a reference is broken
"""

from __future__ import annotations

import sys

from adr_lib import DOCS, GAP_REF, KINDS, REPO, Gap, cell, read_gaps

OUT = DOCS / "open-questions.md"


def broken_references(known: set[str]) -> list[str]:
    problems: list[str] = []
    for path in sorted(DOCS.rglob("*.md")):
        if path == OUT or path.name == "template.md":
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for ref in GAP_REF.findall(line):
                if ref not in known:
                    problems.append(f"{path.relative_to(REPO)}:{number}: {ref} is not defined in any ADR")
    return problems


def render(gaps: list[Gap]) -> str:
    open_gaps = [g for g in gaps if g.status == "open"]
    defaulted = [g for g in gaps if g.status == "defaulted"]
    done = [g for g in gaps if g.status == "resolved"]
    lines = [
        "# Open questions",
        "",
        "Every gap named in the ADRs, in one place. **This file is generated** by",
        "`tools/docs/build_docs.py` from the \"Gaps and open questions\" section of",
        "each ADR. Do not edit it; edit the ADR and regenerate.",
        "",
        "A gap is one of four kinds:",
        "",
        "- **decision**: the maintainer has to choose;",
        "- **verification**: a fact has to be checked or measured;",
        "- **design**: something has to be worked out and written down;",
        "- **action**: something has to be done.",
        "",
        "A gap is in one of three states:",
        "",
        "- **open**: still to be closed;",
        "- **defaulted**: a minor decision or design gap that an agent closed by adopting",
        "  its recommendation, without maintainer review. It stands unless the maintainer",
        "  reopens it (by deleting the `Defaulted` note) or confirms it (with a `Resolved`",
        "  note);",
        "- **resolved**: settled by the maintainer.",
        "",
        f"Open: {len(open_gaps)}. Defaulted: {len(defaulted)}. Resolved: {len(done)}.",
        "",
        "## Counts",
        "",
        "| Kind | Open | Defaulted |",
        "|---|---|---|",
    ]
    for kind in KINDS:
        n_open = sum(1 for g in open_gaps if g.kind == kind)
        n_def = sum(1 for g in defaulted if g.kind == kind)
        lines.append(f"| {kind} | {n_open} | {n_def} |")
    lines += ["", "## By ADR", ""]
    for index, gap in enumerate(open_gaps):
        if index == 0 or open_gaps[index - 1].adr != gap.adr:
            lines += [
                f"### ADR-{gap.adr}: {gap.adr_title}",
                "",
                "| Gap | Kind | Needed by | Question |",
                "|---|---|---|---|",
            ]
        link = f"[{gap.gap_id}](adr/{gap.adr_file})"
        lines.append(f"| {link} | {gap.kind} | {cell(gap.needed_by)} | {cell(gap.title)} |")
        if index + 1 == len(open_gaps) or open_gaps[index + 1].adr != gap.adr:
            lines.append("")
    if defaulted:
        lines += [
            "## Defaulted",
            "",
            "Closed on an agent's recommendation and not reviewed by the maintainer. The",
            "note under each gap says what was adopted.",
            "",
            "| Gap | Kind | Defaulted | Question |",
            "|---|---|---|---|",
        ]
        for gap in defaulted:
            link = f"[{gap.gap_id}](adr/{gap.adr_file})"
            lines.append(f"| {link} | {gap.kind} | {gap.defaulted} | {cell(gap.title)} |")
        lines.append("")
    if done:
        lines += ["## Resolved", "", "| Gap | Resolved | Question |", "|---|---|---|"]
        for gap in done:
            lines.append(f"| [{gap.gap_id}](adr/{gap.adr_file}) | {gap.resolved} | {cell(gap.title)} |")
        lines.append("")
    return "\n".join(lines).rstrip("\n") + "\n"


def main(argv: list[str]) -> int:
    check = "--check" in argv
    gaps, problems = read_gaps()
    problems += broken_references({g.gap_id for g in gaps})
    for problem in problems:
        print(problem, file=sys.stderr)
    text = render(gaps)
    if check:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            print(f"{OUT.relative_to(REPO)} is stale; run tools/docs/build_docs.py", file=sys.stderr)
            return 1
        return 1 if problems else 0
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT.relative_to(REPO)}: {len(gaps)} gaps")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
