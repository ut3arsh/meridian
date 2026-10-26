# LLM Recordings

This directory stores real recordings generated from live LLM inference calls.

Real recordings are created only by running:
```bash
npm run agent:record -- --scenario <scenario-id>
# or
npm run agent:record -- --all
```

Requirements for recorded files:
- Created exclusively from live LLM responses with `LLM_API_KEY` configured.
- Must include complete provenance: `provider`, `model`, `recordedAt`, and `synthetic: false`.
- Synthetic or fabricated recordings are never committed here. Synthetic test mocks live exclusively in `tests/fixtures/llm/` with `synthetic: true`.
