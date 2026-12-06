# Decoder v1 evaluation (Task 05.1)

Tuned params (dev @ 1× / 15 Hz): `{'lambda_lm': 0.1, 'w_location': 1.0, 'w_shape': 1.5, 'prune_first_last_deg': 10.0}`

Dev n=1000, test n=2000, candidate pool=top 20000 lexicon words.

## Test accuracy

| noise | Hz | top-1 | top-3 | med ms | p95 ms |
|------:|---:|------:|------:|-------:|-------:|
| 1.0x | 15 | 72.2% | 88.2% | 7.20 | 11.47 |
| 1.0x | 30 | 83.5% | 94.8% | 6.82 | 10.81 |
| 1.5x | 15 | 51.9% | 71.0% | 6.97 | 10.29 |
| 1.5x | 30 | 67.5% | 85.0% | 6.75 | 10.03 |
| 2.0x | 15 | 38.7% | 55.9% | 6.92 | 10.21 |
| 2.0x | 30 | 54.6% | 72.0% | 7.63 | 13.21 |

## By word length (test, 1× / 15 Hz)

| bucket | n | top-1 | top-3 |
|--------|--:|------:|------:|
| 1-3 | 154 | 55.8% | 80.5% |
| 4-6 | 1055 | 70.8% | 87.9% |
| 7+ | 791 | 77.1% | 90.1% |

## Gate G3 (provisional)

- Criterion: top-1 ≥ 85% **and** top-3 ≥ 95% at 1× noise, 15 Hz
- Observed: top-1=72.2%, top-3=88.2%
- Result: **FAIL**
