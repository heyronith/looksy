# Decoder v1 vs v2 evaluation (Task 05.2)

Lexicon: `lexicon_en_v2.tsv` (87774 words).
Dev n=1000, test n=2000, pool=top 20000.

## Tuned params

- v1 @30 Hz: `{'lambda_lm': 0.1, 'w_location': 1.0, 'w_shape': 2.8, 'prune_first_last_deg': 10.0}`
- v1 @15 Hz: `{'lambda_lm': 0.1, 'w_location': 1.0, 'w_shape': 1.5, 'prune_first_last_deg': 10.0}`
- v2 @30 Hz: `{'a_align': 0.45, 'b_v1': 1.2, 'lambda_lm': 0.08, 'dispersion_deg': 6.0, 'min_duration_ms': 100.0, 'smooth_samples': 5, 'sigma_deg': 1.5, 'skip_key_penalty': 3.5, 'extra_fix_penalty': 3.0, 'v1_pool': 300}`
- v2 @15 Hz: `{'a_align': 0.45, 'b_v1': 1.2, 'lambda_lm': 0.08, 'dispersion_deg': 6.0, 'min_duration_ms': 100.0, 'smooth_samples': 5, 'sigma_deg': 1.5, 'skip_key_penalty': 3.5, 'extra_fix_penalty': 3.0, 'v1_pool': 300}`

## Test accuracy (side by side)

| noise | Hz | v1 top-1 | v1 top-3 | v2 top-1 | v2 top-3 | v1 med/p95 ms | v2 med/p95 ms |
|------:|---:|---------:|---------:|---------:|---------:|---------------:|---------------:|
| 1.0x | 15 | 73.1% | 88.1% | 75.9% | 91.0% | 11.08/22.68 | 28.30/64.08 |
| 1.0x | 30 | 87.4% | 95.9% | 91.3% | 98.6% | 6.96/13.02 | 28.02/54.98 |
| 1.5x | 15 | 58.1% | 75.4% | 62.7% | 80.7% | 6.63/11.46 | 25.67/52.61 |
| 1.5x | 30 | 73.2% | 87.8% | 83.1% | 94.5% | 6.60/10.16 | 30.60/59.75 |
| 2.0x | 15 | 43.2% | 59.9% | 47.2% | 66.0% | 7.04/10.99 | 25.11/45.97 |
| 2.0x | 30 | 59.9% | 76.8% | 72.0% | 87.5% | 6.84/10.59 | 29.10/53.56 |

## By word length (1× noise)

### 30 Hz

| bucket | n | v1 top-1 | v1 top-3 | v2 top-1 | v2 top-3 |
|--------|--:|---------:|---------:|---------:|---------:|
| 1-3 | 140 | 54.3% | 76.4% | 74.3% | 94.3% |
| 4-6 | 815 | 84.5% | 95.3% | 89.3% | 97.9% |
| 7+ | 1045 | 94.1% | 98.9% | 95.1% | 99.7% |

### 15 Hz

| bucket | n | v1 top-1 | v1 top-3 | v2 top-1 | v2 top-3 |
|--------|--:|---------:|---------:|---------:|---------:|
| 1-3 | 140 | 59.3% | 84.3% | 66.4% | 90.7% |
| 4-6 | 815 | 72.5% | 88.6% | 74.5% | 92.0% |
| 7+ | 1045 | 75.4% | 88.3% | 78.4% | 90.2% |

## Fixation-count error @ 1× (first 500 test words)

- 30 Hz: `{'n': 500, 'mean': -0.108, 'median': 0.0, 'p10': -1.0, 'p90': 1.0, 'exact': 0.606, 'abs_le_1': 0.938}`
- 15 Hz: `{'n': 500, 'mean': -1.35, 'median': -1.0, 'p10': -3.0, 'p90': 0.0, 'exact': 0.212, 'abs_le_1': 0.616}`

## Most frequent wrong top-1 pairs (v2, 1× / 30 Hz)

| truth | predicted | count |
|-------|-----------|------:|
| rating | resting | 1 |
| way | away | 1 |
| mr | me | 1 |
| wire | write | 1 |
| fall | hall | 1 |
| due | for | 1 |
| less | lead | 1 |
| miller | miles | 1 |
| three | the | 1 |
| met | meet | 1 |
| antagonists | antagonist | 1 |
| eds | es | 1 |
| associates | associated | 1 |
| do | so | 1 |
| examines | examined | 1 |
| dh | can | 1 |
| warmer | warner | 1 |
| past | part | 1 |
| recent | descent | 1 |
| styled | styles | 1 |
| her | here | 1 |
| god | food | 1 |
| character | characters | 1 |
| mate | matter | 1 |
| generates | generated | 1 |

## Gates (revised)

- PRIMARY (1× / 30 Hz): top-1 ≥ 85% and top-3 ≥ 95% → v2 91.3% / 98.6% **PASS**
- SECONDARY (1× / 15 Hz): top-3 ≥ 90% → v2 91.0% **PASS**
