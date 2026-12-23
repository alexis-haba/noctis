-- D79 : un transfert « rerouted » n'a pas été reçu : ni montant reçu ni écart. received_by et received_at
-- nomment le responsable qui a confié la caisse à un autre entrant (jamais l'émetteur).
ALTER TABLE club.money_transfer DROP CONSTRAINT money_transfer_check2;
ALTER TABLE club.money_transfer ADD CONSTRAINT money_transfer_received_amount_check
  CHECK (status IN ('declared', 'rerouted')
         OR (amount_received_fg IS NOT NULL AND variance_fg = amount_received_fg - amount_declared_fg));
ALTER TABLE club.money_transfer ADD CONSTRAINT money_transfer_rerouted_check
  CHECK (status <> 'rerouted' OR (amount_received_fg IS NULL AND variance_fg IS NULL));
