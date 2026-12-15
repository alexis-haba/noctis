# Simulation de soirée : scénarios de référence

*Mis en place le 14/12/2026, à la demande du fondateur (validation du point C).*

## Pourquoi le nombre d'opérations a changé entre le point B et le point C

Le volume dépend surtout d'un paramètre, le **nombre de commandes par serveur** (`SIM_ORDERS`). Les deux rapports ne citaient pas le même passage :

| Rapport | Passage cité | Commandes par serveur | Opérations |
|---|---|---|---|
| Point B | « soirée de capacité », poussée à 30 commandes pour dépasser 10 000 opérations | 30 | 10 264 |
| Point C | soirée de capacité avec le réglage par défaut | 20 | 7 112 |

Au point B, le même réglage par défaut (20 commandes) donnait **7 038 opérations**, soit quasiment le même volume qu'au point C. Le moteur n'a donc rien perdu. Le petit écart restant (quelques dizaines d'opérations) vient de l'ordre des envois concurrents : selon qui passe en premier, un comptoir peut se vider un peu plus tôt, d'où quelques refus « stock insuffisant » en plus ou en moins. L'aléa lui-même est reproductible (graines fixes).

## Scénarios figés

Pour comparer les versions entre elles, deux scénarios ont des paramètres **figés**. Ils ne seront jamais modifiés : un changement donnera un nouveau scénario (`reference-v2`…), inscrit ici.

| Commande | Scénario | Paramètres |
|---|---|---|
| `pnpm sim:ref` | `reference-v1` : capacité | 20 commandes par serveur, sans pause (soirée compressée), 3 établissements D31 |
| `pnpm sim:peak` | `peak-v1` : pointe réaliste ×10 | 6 commandes par serveur, une toutes les ~10 s |

Chaque passage ajoute une ligne à `.local/sim/history.jsonl` (version du code, opérations, débit, latences, anomalies) et affiche l'historique du scénario. Le petit format (3 commandes par serveur) reste exécuté à chaque `pnpm verify` comme **test de non-régression** (`packages/db/test/simulation.test.ts`).

## Historique

| Scénario | Version | Opérations | Débit | Médiane | p95 | Anomalies |
|---|---|---|---|---|---|---|
| reference-v1 | point B | 7 038 | 160 op/s | 326 ms | 894 ms | 0 |
| reference-v1 | point C | 7 112 | 208 op/s | 242 ms | 691 ms | 0 |
| reference-v1 | point D (début) | 7 124 | 170 op/s | 291 ms | 784 ms | 0 |
| peak-v1 | point B | 2 304 | 18 op/s | 17,6 ms | 598 ms | 0 |
| peak-v1 | point C | 2 335 | 18 op/s | 26,7 ms | 761 ms | 0 |
| peak-v1 | point D (début) | 2 327 | 22 op/s | 20,1 ms | 411 ms | 0 |

**Lecture.** Sur ce portable, le débit en capacité varie d'environ ±15 % d'un passage à l'autre (température, autres programmes). On compare donc des tendances sur plusieurs passages, pas un passage isolé. La pointe réaliste est l'indicateur qui compte pour l'expérience des serveurs : sa médiane reste autour de 20 ms par opération.
