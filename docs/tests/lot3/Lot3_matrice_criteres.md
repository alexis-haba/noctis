# Lot 3 · Matrice des critères (tenue au fil des étapes)

Légende : ✅ automatisé et vérifié · 📸 démontré dans l'application (scénario `pnpm demo:lot3`, captures de ce dossier).

| Étape | Critère (source)                                                                         | Preuve                                                                   |
| ----- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 3.1   | C1 à C4, FIN-01 à FIN-03 : attendus calculés dans le domaine, recoupés avec le registre  | ✅ `packages/domain/src/closing.test.ts`, `packages/db/test/lot3-formulas.test.ts` |
| 3.2   | S30 : livrées 100, dont 4 abîmées et 6 à retourner, 120 attendues → 90 vendables         | ✅ `lot3-reception.test.ts` · 📸 S30-01                                   |
| 3.2   | Registre des dommages : retour fournisseur ou perte définitive, nommés et motivés (D17)  | ✅ `lot3-reception.test.ts` · 📸 S30-02, S30-03                           |
| 3.3   | S33 : 35 laissées, 33 trouvées → −2 sur la soirée précédente ; +24 apportées → 57        | ✅ `lot3-stock-control.test.ts` · 📸 D99-01, D99-02                       |
| 3.3   | S43 : 25 attendues, 23 trouvées → l'écart reste rattaché à l'ancienne soirée             | ✅ `lot3-stock-control.test.ts`                                           |
| 3.3   | Contrôle des restes unique, refusé après un mouvement de l'emplacement                   | ✅ `lot3-stock-control.test.ts` · (écran remplacé par D99)                             |
| 3.3   | S10 : transfert de 24, total inchangé, aucune vente                                      | ✅ `lot3-stock-control.test.ts`                                           |
| 3.3   | S28 : +24 / −24 rapprochés, motif, accord nominatif du patron (gérant principal « sur accord ») | ✅ `lot3-stock-control.test.ts` · 📸 S28-01 à S28-04                |
| 3.3   | S28 : écarts inégaux, même emplacement, déjà examinés, accès croisé → refus              | ✅ `lot3-stock-control.test.ts`                                           |
| 3.3   | Mode strict (défaut) / flexible, réglé par le patron ; contrôle tardif motivé, mouvements reconstitués, écart « période indéterminée » | ✅ `lot3-stock-control.test.ts` · (écran remplacé par D99) |
| 3.3   | Attribution non arbitraire : dernière soirée qui a mouvementé l'emplacement, sinon indéterminée | ✅ `lot3-stock-control.test.ts` · 📸 D99-02 |
| 3.3   | Recomptage : comptage initial intact, différence seule au registre, accord d'une autre personne, écarts compensés soldés | ✅ `lot3-stock-control.test.ts` · 📸 S33-05, S33-06 |
| 3.3   | Démonstrations isolées : `pnpm demo:reset` (fictif uniquement), anomalies réalistes conservées (4 écarts) | 📸 S28-04 |
| D99   | Recette Guinness 32 → reprise → +48 = 80 → −55 = 25 → compté 24 → −1 à examiner ; la reprise n'est jamais une entrée | ✅ `lot3-takeover.test.ts` |
| D99   | Modes A/B/C, changement de responsable → comptage complet à l'aveugle, contrôle demandé par le patron, hors ligne « À vérifier » | ✅ `lot3-takeover.test.ts`, `apps/api/test/lot3-takeover.test.ts` · 📸 D99-01, D99-02 |
| D100  | Règles hiérarchisées (établissement → espace → comptoir → emplacement), versionnées, journalisées, réinitialisables | ✅ `lot3-takeover.test.ts` · 📸 D100-01 |
| 3.15  | D101 : répertoire, doublons, livraison 12 étapes, conditionnements (12×10, 24×5, 24×3), 8 quantités, factures et règlements partiels, isolation, Standard/Pro | ✅ `lot3-suppliers.test.ts`, `packages/domain/src/supply.test.ts` · 📸 S30-01 |
| 3.4   | S21 : dose définie par produit (volume figé), vendue en ml, disponibilité = bouteilles entamées + pleines ; mesure 650 → 620 = −30 ml, aucune bouteille entière déduite | ✅ `lot3-bottles.test.ts`, `apps/api/test/lot3-takeover.test.ts` · 📸 S21-01 |
