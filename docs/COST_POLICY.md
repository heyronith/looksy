# Cost Policy

## Absolute ceiling

Looksy’s total project spending ceiling is **USD $100**.

This covers all paid cloud usage (compute, storage, API fees) across the life of the project unless the research lead explicitly revises this document.

## Rules

1. **No training or paid cloud calls without explicit authorization.**
2. **GPU training is not part of Task 01** and must not be triggered by CI or the desktop app.
3. Prefer **free Google Colab** and carefully scoped **Modal** jobs for authorized experiments.
4. Production inference must remain **local** so end users incur no cloud inference cost.
5. Never commit secrets (Modal tokens, API keys). Use `.env.example` as a template only.
6. CI must stay lightweight (Linux validation, no GPU runners, no large model downloads).

## Authorization checklist (before any paid run)

- [ ] Written approval from the research lead
- [ ] Estimated cost documented
- [ ] Remaining budget confirmed against the $100 ceiling
- [ ] Job is training/experiment only (not production inference)
- [ ] Results and spend logged in experiment metadata

## This repository

Task 01 introduces no paid integrations. Environment variables related to Modal are placeholders for future authorized use only.
