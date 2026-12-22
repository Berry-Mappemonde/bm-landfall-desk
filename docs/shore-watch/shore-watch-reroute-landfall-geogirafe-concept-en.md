# Shore Watch concept · public extract

Source: `shore-watch-complete-pack-22dec2026.zip`, 21–22 December 2026, concept §§2, 4–6. This extract follows the [master dossier](00-MASTER-shore-watch-geogirafe-complete-dossier-en.md).

## How to read the exercise

The [fixture](../../src/data/shore-watch.ts) supplies a fictional leg, an illustrative advisory change and two precomputed inputs. Only the level names are quoted from the [MEAE vigilance legend, 2026 report, p. 65](https://www.diplomatie.gouv.fr/files/files/fae_rapport_gouvernement_2026.pdf#page=65). The ministry did not issue this exercise alert. All locations, dates, validity periods, port records, distances and arrival windows belong to the exercise.

1. Match a qualified change of level or material text to a known zone along the planned leg and an overlapping arrival window. The exercise uses zone identifiers supplied with the plan. It performs no spatial lookup.
2. Replay a second delivery. The source, event kind, zone and leg identify one open incident in memory. A newer update keeps the original plan snapshot and invalidates older simulations. Conflicting reports with the same timestamp require human review.
3. Compare the recorded alternatives. Red advice or unverified entry blocks a candidate. Missing or expired inputs prevent readiness. A validity deadline must cover the candidate’s latest arrival. Even a positive assessment still needs human review.
4. Leave the choice pending with the lookout and captain. The prototype has no decision, transmission or outcome write path.

[Run the branch checks](../../README.md#shore-watch--read-only-branch-prototype).
