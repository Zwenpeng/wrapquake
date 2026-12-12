# Changelog

## 1.1.0

- Measure clipping at the padding edge, honor CSS overflow clip margins and check both axes independently in nested containers.
- Detect text changes before replay. Keep ignore rules, warn on v1.0.0 cases and provide an opt-in `--strict` CI gate.
- Search and filter reports, copy a focused agent brief and save a subset of replay cases. Jump to the last fit or first break in the playground.
- Read UTF-8 JSON with a byte order mark and protect the input file when replay paths refer to the same file through a directory alias.

## 1.0.0

- Probe one text node at a time with longer words, unbroken suffixes, CJK characters, larger type or custom strings.
- Record the first measured failure for each synthetic sequence with viewport, selector, changed text or size, and layout evidence.
- Save a portable HTML report, a Markdown agent brief and JSON cases for replay and CI.
- Use the shared browser probe from a Node API, a coding-agent skill and a bilingual playground.
