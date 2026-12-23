/**
 * Protocole des opérations (D12, ADR 0006) : chaque écriture est une opération identifiée par un UUIDv7
 * généré à la saisie, sur l'appareil. Même identifiant + même contenu → même résultat ;
 * même identifiant + contenu différent → refus. Schémas partagés client / serveur.
 */
import { z } from 'zod';
import { isUuidV7 } from './ids.ts';
import { HHMM } from './time.ts';

const id = z.string().refine(isUuidV7, 'UUIDv7 attendu');
const anyId = z.uuid();
const fgAmount = z.number().int();
const positiveFg = fgAmount.positive();
const qty = z.number().int().positive().max(10_000);
const reason = z.string().trim().min(3).max(500);
const hhmm = z.string().regex(HHMM, 'Heure HH:MM attendue');

/**
 * D34 : forme de l'accord nominatif.
 * - own : la personne nommée est l'auteur de l'opération (accord sous sa propre responsabilité) ;
 * - confirmation : elle a confirmé depuis son propre appareil (opération approval.grant liée à celle-ci) ;
 * - code : code temporaire à usage unique, calculé sur son appareil pour cette opération.
 */
export const authorizationSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('own'), by: anyId }),
  z.object({ mode: z.literal('confirmation'), by: anyId }),
  z.object({ mode: z.literal('code'), by: anyId, code: z.string().regex(/^[0-9]{6}$/) }),
]);
export type Authorization = z.infer<typeof authorizationSchema>;

const missionKind = z.enum([
  'opening',
  'provisional_till',
  'replacement',
  'ticket_sale',
  'ticket_control',
  'storeroom',
  'payment_validator',
  'head_manager_replacement',
]);
const roleName = z.enum(['owner', 'partner', 'head_manager', 'manager', 'waiter']);
const instant = z.iso.datetime({ offset: true });

const supplierSource = z.object({
  /** Caisse d'un comptoir : intégrée avec les dépenses de caisse (étape 3.6), pour garder l'attendu C2 exact. */
  kind: z.enum(['safe', 'mobile', 'bank', 'owner_funds']),
  moneyAccountId: anyId.optional(),
  amountFg: positiveFg,
});
const supplierPaymentInput = z.object({
  paymentId: id,
  sources: z.array(supplierSource).min(1).max(4),
  paidOn: z.iso.date().optional(),
  note: z.string().trim().min(1).max(300).optional(),
  authorization: authorizationSchema.optional(),
});

const lineInput = z.object({
  lineId: id,
  saleFormatId: anyId,
  qty,
  unitDiscountFg: fgAmount.nonnegative().optional(),
});

/** D58 : devenir du produit annulé après remise (retour en stock, ouvert perdu, entamée exploitable, casse, consommé, offert, non récupéré). */
export const CANCEL_OUTCOMES = [
  'returned',
  'opened',
  'opened_kept',
  'broken',
  'consumed',
  'offered',
  'not_recovered',
] as const;
export type CancelOutcome = (typeof CANCEL_OUTCOMES)[number];

/** D66 : photo de produit compressée sur l'appareil (WebP), 60 Ko au plus. */
export const MAX_PHOTO_BYTES = 61_440;

/** D68 : code-barres EAN/UPC. */
const barcode = z.string().regex(/^[0-9]{8,14}$/, 'Code-barres de 8 à 14 chiffres');
const photoData = z
  .string()
  .regex(/^[A-Za-z0-9+/]+={0,2}$/)
  .max(Math.ceil(MAX_PHOTO_BYTES / 3) * 4);

export const PAYLOADS = {
  'night.open': z.object({
    nightId: id,
    label: z.string().trim().min(1).max(80),
    openingMode: z.enum(['manager', 'designated_waiter', 'exceptional']),
    exceptionalReason: reason.optional(),
    /** D54 : heure de fin prévue de CETTE soirée (« HH:MM ») ; à défaut, celle de l'établissement. */
    plannedEnd: hhmm.optional(),
  }),
  /** D54 : changer la fin prévue de la soirée en cours (n'ouvre ni ne ferme rien). */
  'night.planned_end': z.object({ nightId: id, plannedEnd: hhmm }),
  /** D54 : heure de fin prévue par défaut de l'établissement (réglage versionné). */
  'club.planned_end': z.object({ settingId: id, plannedEnd: hhmm }),
  /** D74 : approvisionnement simple (le gérant prélève et réceptionne) ou à double contrôle (deux personnes). */
  'club.storeroom_mode': z.object({ settingId: id, mode: z.enum(['simple', 'dual']) }),
  /** D100 : règle de gestion (établissement, espace, comptoir ou emplacement) ; null = retour à l'héritage. */
  'rule.set': z.object({
    ruleVersionId: id,
    key: z.string().min(3).max(80),
    scope: z.enum(['club', 'area', 'counter', 'location']),
    scopeId: anyId.optional(),
    value: z.union([z.string().max(40), z.number().int(), z.boolean()]).nullable(),
    reason: z.string().trim().max(300).optional(),
  }),
  /** 3.3, remplacé par D99/D100 : écrit la règle « contrôle tardif exceptionnel » (compatibilité). */
  'club.remainder_mode': z.object({ settingId: id, mode: z.enum(['strict', 'flexible']) }),
  /** D74 : examen d'un écart : contestation, recomptage journalisé (caisse reçue) ou arbitrage nommé. */
  'variance.review': z.object({
    reviewId: id,
    kind: z.enum(['cash', 'stock']),
    varianceId: anyId,
    action: z.enum(['contest', 'recount', 'arbitrate']),
    note: reason,
    recountFg: fgAmount.nonnegative().optional(),
    decision: z.enum(['counting_error', 'accepted_loss', 'staff_follow_up']).optional(),
  }),
  /**
   * Traitement nommé d'une saisie hors ligne mise en quarantaine. L'opération reste au journal. Refus motivé ;
   * rejeu quand sa cause est levée (accord arrivé après elle, D85) ; régularisation après la définitive (D76).
   */
  'quarantine.resolve': z.object({
    operationId: id,
    /** D76 : refus motivé, ou régularisation nommée d'une saisie légitime reçue après la clôture définitive. */
    resolution: z.enum(['rejected_with_reason', 'applied', 'applied_as_exception']),
    note: reason,
    /** Doublon possible détecté : la régularisation exige que la personne confirme qu'il n'en est pas un. */
    notDuplicate: z.boolean().optional(),
    /** D76 : transfert déclaré reçu après la clôture : montant compté par la personne qui régularise la réception. */
    amountReceivedFg: fgAmount.nonnegative().optional(),
  }),
  /** D83 : reste dû d'une facture servie qualifié en impayé à suivre (motif, nommé) ; la créance reste au registre. */
  'tab.unpaid': z.object({
    caseId: id,
    tabId: id,
    reason,
    /** Responsable du recouvrement (par défaut, qui qualifie) ; jamais une dette personnelle. */
    recoveryMemberId: anyId.optional(),
  }),
  /** D75 : responsable du traitement d'un écart non arbitré (dossier de suivi). */
  'variance.assign': z.object({
    assignmentId: id,
    kind: z.enum(['cash', 'stock']),
    varianceId: anyId,
    memberId: anyId,
    note: reason.optional(),
  }),
  // D32 : exceptionalReason = clôture exceptionnelle par le patron, faute de responsable habilité.
  'night.end_service': z.object({ nightId: id, exceptionalReason: reason.optional() }),
  'night.close_provisional': z.object({ nightId: id, exceptionalReason: reason.optional() }),
  'night.close_final': z.object({ nightId: id, exceptionalReason: reason.optional() }),
  'shift.open': z.object({
    shiftId: id,
    nightId: id,
    counterId: anyId,
    holderMemberId: anyId,
    kind: z.enum(['regular', 'provisional', 'entry']).default('regular'),
    missionId: anyId.optional(),
    previousShiftId: id.optional(),
  }),
  'shift.close': z.object({ shiftId: id, cashCountId: id, countedCashFg: fgAmount.nonnegative() }),
  /**
   * S12 (planche 09) : relève au comptoir. Comptage du sortant, clôture de son poste, ouverture du poste de
   * l'entrant et remise de la caisse en transit ; l'entrant confirme avec son propre comptage
   * (money.transfer.confirm). Relève forcée (sans le titulaire) : motif obligatoire.
   */
  'shift.handover': z.object({
    handoverId: id,
    fromShiftId: id,
    toShiftId: id,
    incomingMemberId: anyId,
    cashCountId: id,
    countedCashFg: fgAmount.nonnegative(),
    transferId: id,
    kind: z.enum(['normal', 'provisional', 'forced']),
    reason: reason.optional(),
  }),
  /** D79 : entrant absent d'une relève à l'aveugle : un responsable confie la caisse à un autre gérant. */
  'shift.handover_reroute': z.object({
    rerouteId: id,
    handoverId: id,
    incomingMemberId: anyId,
    newShiftId: id,
    cashCountId: id,
    transferId: id,
    reason,
  }),
  /**
   * S30 : réception. `qty` = acceptées (vendables). Abîmées et à retourner vont au registre des dommages, jamais
   * au vendable ; `expectedQty` (bon fournisseur) fait apparaître les manquantes. Coût figé à l'entrée (D17).
   */
  'stock.receive': z.object({
    receiptId: id,
    locationId: anyId,
    /** D101 : fournisseur du répertoire, ou nom d'un fournisseur occasionnel (supplierName seul). */
    supplierId: anyId.optional(),
    supplierName: z.string().trim().min(1).max(120).optional(),
    documentKind: z.enum(['invoice', 'delivery_note', 'receipt', 'handwritten', 'none']).optional(),
    reference: z.string().trim().min(1).max(80).optional(),
    note: z.string().trim().min(1).max(300).optional(),
    /** D101 (double contrôle) : seconde personne qui confirme les quantités reçues. */
    check: authorizationSchema.optional(),
    lines: z
      .array(
        z.object({
          productId: anyId,
          /** Unités acceptées (vendables). */
          qty: z.number().int().nonnegative(),
          /** Coût unitaire ; facultatif si la règle « prix à compléter » l'autorise (D101). */
          unitCostFg: fgAmount.nonnegative().optional(),
          damagedQty: z.number().int().nonnegative().optional(),
          toReturnQty: z.number().int().nonnegative().optional(),
          /** D101 : en quarantaine (décision à prendre) ; refusées à la porte (jamais en stock). */
          quarantineQty: z.number().int().nonnegative().optional(),
          refusedQty: z.number().int().nonnegative().optional(),
          /** Quantité facturée ou attendue (unités) : fait apparaître manquantes et à régulariser. */
          expectedQty: z.number().int().nonnegative().optional(),
          /** D101 : composition de la livraison (conditionnements complets + unités isolées) et prix. */
          packagingId: anyId.optional(),
          packQty: z.number().int().nonnegative().max(10_000).optional(),
          looseQty: z.number().int().nonnegative().max(100_000).optional(),
          packPriceFg: fgAmount.nonnegative().optional(),
        }),
      )
      .min(1)
      .max(200),
    /** D101 : situation du paiement saisie avec la livraison (facture, paiement immédiat). */
    invoice: z
      .object({
        invoiceId: id,
        docKind: z.enum(['invoice', 'delivery_note', 'receipt', 'handwritten']),
        reference: z.string().trim().min(1).max(80).optional(),
        issuedOn: z.iso.date().optional(),
        amountFg: positiveFg,
        authorization: authorizationSchema.optional(),
      })
      .optional(),
    payment: z.lazy(() => supplierPaymentInput).optional(),
  }),
  /**
   * S28 : rapprochement validé d'un excédent et d'un manquant opposés (même produit, deux emplacements) : transfert
   * oublié. Motif obligatoire ; gérant principal sur accord du patron (S28), jamais de compensation automatique.
   */
  'stock.variance_match': z.object({
    matchId: id,
    plusVarianceId: anyId,
    minusVarianceId: anyId,
    reason: z.string().trim().min(3).max(300),
    authorization: authorizationSchema.optional(),
  }),
  /** S30 : décision nommée sur un dommage : retour au fournisseur (avoir attendu) ou perte définitive. */
  'damage.decide': z.object({
    decisionId: id,
    damageId: anyId,
    /** D101 : « released » remet en vente une marchandise saine sortie de quarantaine. */
    decision: z.enum(['returned', 'written_off', 'released']),
    qty,
    reason: z.string().trim().min(3).max(300),
    reference: z.string().trim().min(1).max(80).optional(),
  }),
  'stock.transfer.send': z.object({
    transferId: id,
    productId: anyId,
    fromLocationId: anyId,
    toLocationId: anyId,
    qty,
  }),
  'stock.transfer.receive': z.object({
    transferId: id,
    qtyReceived: z.number().int().nonnegative(),
  }),
  /**
   * 3.3 : recomptage d'un comptage (erreur de saisie). Le comptage initial reste intact ; seule la différence
   * entre la quantité corrigée et la dernière saisie est passée au registre. Accord d'une autre personne (S44).
   */
  'stock.recount': z.object({
    recountId: id,
    countId: anyId,
    lines: z
      .array(z.object({ productId: anyId, countedQty: z.number().int().nonnegative() }))
      .min(1)
      .max(200),
    reason: z.string().trim().min(3).max(300),
    authorization: authorizationSchema.optional(),
  }),
  /**
   * D99 : prise en charge du stock d'un emplacement. Sans lignes : reprise confirmée (aucune écriture de stock) ;
   * avec lignes : comptage à l'aveugle (exigé ou volontaire). anomaly : différence ou anomalie signalée.
   */
  'stock.takeover': z.object({
    takeoverId: id,
    locationId: anyId,
    countId: id.optional(),
    lines: z
      .array(
        z.object({
          productId: anyId,
          countedQty: z.number().int().nonnegative(),
          /** D74 : unités endommagées comprises dans le compté ; elles quittent le disponible. */
          damagedQty: z.number().int().nonnegative().optional(),
          /** D74 : justification d'un écart positif ou négatif. */
          note: z.string().trim().max(200).optional(),
        }),
      )
      .max(500)
      .optional(),
    bottles: z
      .array(
        z.object({ measureId: id, bottleId: anyId, measuredMl: z.number().int().nonnegative() }),
      )
      .max(200)
      .optional(),
    anomaly: z.string().trim().min(3).max(300).optional(),
  }),
  /** D101 : fiche fournisseur (seul le nom est obligatoire). */
  'supplier.save': z.object({
    supplierId: anyId,
    name: z.string().trim().min(1).max(120),
    contactName: z.string().trim().min(1).max(120).optional(),
    phone: z
      .string()
      .regex(/^\+[1-9][0-9]{6,14}$/, 'Numéro international attendu')
      .optional(),
    address: z.string().trim().min(1).max(300).optional(),
    email: z.email().max(160).optional(),
    paymentMethods: z
      .array(z.enum(['cash', 'mobile_money', 'bank', 'credit']))
      .max(4)
      .optional(),
    paymentTerms: z.string().trim().min(1).max(200).optional(),
    notes: z.string().trim().min(1).max(500).optional(),
    occasional: z.boolean().optional(),
    active: z.boolean(),
  }),
  /** D101 : conditionnement d'un produit (casier de 12…). */
  'packaging.save': z.object({
    packagingId: anyId,
    productId: anyId,
    kind: z.enum(['bottle', 'can', 'crate', 'carton', 'pack', 'lot', 'other']),
    label: z.string().trim().min(1).max(60),
    units: z.number().int().min(1).max(1000),
    active: z.boolean(),
  }),
  /** D101 : facture fournisseur (crée la dette) ; rattachée à une réception sans seconde entrée en stock. */
  'supplier.invoice': z.object({
    invoiceId: id,
    supplierId: anyId,
    receiptId: anyId.optional(),
    docKind: z.enum(['invoice', 'delivery_note', 'receipt', 'handwritten']),
    reference: z.string().trim().min(1).max(80).optional(),
    issuedOn: z.iso.date().optional(),
    amountFg: positiveFg,
    authorization: authorizationSchema.optional(),
  }),
  /** D101 : litige, levée, régularisation signée (avoir, correction) ou annulation, toujours motivés. */
  'supplier.invoice_event': z.object({
    eventId: id,
    invoiceId: anyId,
    kind: z.enum(['dispute', 'resolve', 'adjust', 'cancel']),
    amountFg: fgAmount.optional(),
    reason: z.string().trim().min(3).max(300),
    authorization: authorizationSchema.optional(),
  }),
  /** D101 : paiement d'un fournisseur (facture ou acompte), en soirée ou hors soirée, provenances multiples. */
  'supplier.pay': supplierPaymentInput.extend({
    supplierId: anyId,
    invoiceId: anyId.optional(),
  }),
  /** D101 : justificatif (le contenu suit par un envoi séparé, vérifié par son empreinte). */
  'attachment.add': z.object({
    attachmentId: id,
    entityKind: z.enum(['stock_receipt', 'supplier_invoice', 'supplier_payment']),
    entityId: anyId,
    docKind: z.enum(['invoice', 'delivery_note', 'receipt', 'handwritten', 'proof', 'other']),
    mime: z.enum(['image/jpeg', 'image/webp', 'image/png', 'application/pdf']),
    sizeBytes: z.number().int().min(1).max(3_145_728),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  /** D99 : incident sur un emplacement pendant la fermeture (frigo resté ouvert…). */
  'stock.incident': z.object({
    incidentId: id,
    locationId: anyId,
    kind: z.enum(['left_open', 'other']),
    note: z.string().trim().min(3).max(300),
  }),
  /** D99 : contrôle demandé par le patron, éventuellement surprise. */
  'stock.check_request': z.object({
    requestId: id,
    locationIds: z.array(anyId).min(1).max(100),
    surprise: z.boolean(),
    note: z.string().trim().max(300).optional(),
  }),
  /** D99 (mode strict) : procédure exceptionnelle avant la prise en charge, autorisée et journalisée. */
  'stock.takeover_bypass': z.object({
    bypassId: id,
    locationId: anyId,
    reason: z.string().trim().min(3).max(300),
    authorization: authorizationSchema.optional(),
  }),
  'stock.count': z.object({
    countId: id,
    locationId: anyId,
    kind: z.enum(['opening', 'closing', 'spot']),
    /** D74 : comptage du stock transmis à la relève (rattaché à la relève). */
    handoverId: id.optional(),
    /** 3.3 (mode flexible) : contrôle des restes tardif, après un mouvement ; motif obligatoire. */
    lateReason: z.string().trim().min(3).max(300).optional(),
    lines: z
      .array(
        z.object({
          productId: anyId,
          countedQty: z.number().int().nonnegative(),
          /** D74 : unités endommagées comprises dans le compté ; elles quittent le disponible. */
          damagedQty: z.number().int().nonnegative().optional(),
          /** D74 : justification d'un écart positif ou négatif. */
          note: z.string().trim().max(200).optional(),
        }),
      )
      .min(1)
      .max(500),
  }),
  'order.create': z.object({
    orderId: id,
    nightId: id,
    counterId: anyId,
    tab: z.union([
      z.object({
        tabId: id,
        isNew: z.literal(true),
        tableId: anyId.optional(),
        customerLabel: z.string().max(80).optional(),
      }),
      z.object({ tabId: id, isNew: z.literal(false) }),
    ]),
    lines: z.array(lineInput).min(1).max(50),
    /** S35 : une remise exige l'accord nominatif d'un responsable (D34). */
    discountAuthorization: authorizationSchema.optional(),
  }),
  'line.decide': z.object({
    decisions: z
      .array(z.object({ lineId: id, accept: z.boolean(), reason: reason.optional() }))
      .min(1)
      .max(50),
  }),
  'line.deliver': z.object({
    deliveries: z
      .array(z.object({ deliveryId: id, lineId: id, qty }))
      .min(1)
      .max(50),
  }),
  /**
   * D56 : « Accepter et remettre » en une seule opération atomique. acceptQty ≤ reste ouvert de la ligne ;
   * le reste non accepté est refusé explicitement (restReason obligatoire), jamais réservé fictivement.
   * acceptQty = 0 : la ligne est refusée en entier dans la même opération que les autres.
   * deliverQty ≤ acceptQty : 0 = accepter et réserver seulement. Toute remise porte son deliveryId.
   */
  'line.serve': z.object({
    items: z
      .array(
        z
          .object({
            lineId: id,
            acceptQty: z.number().int().min(0).max(10_000),
            deliverQty: z.number().int().min(0).max(10_000),
            deliveryId: id.optional(),
            restReason: reason.optional(),
            /** D80 : remise réellement faite d'une ligne arrivée après la fermeture de sa caisse (constat motivé). */
            observedReason: reason.optional(),
          })
          .refine((i) => i.deliverQty <= i.acceptQty, 'Remise supérieure à l’acceptation')
          .refine(
            (i) => i.deliverQty === 0 || i.deliveryId !== undefined,
            'Remise sans identifiant',
          ),
      )
      .min(1)
      .max(50),
  }),
  /** S19 : requestId rattache l'annulation à la demande du serveur qu'elle valide (gérant d'origine). */
  'line.cancel': z.object({
    cancellationId: id,
    lineId: id,
    qty,
    reason,
    requestId: id.optional(),
    /** D58 : devenir physique, obligatoire dès qu'une unité annulée a déjà été remise. */
    outcome: z.enum(CANCEL_OUTCOMES).optional(),
    /** D58 : bouteille entamée encore exploitable : volume restant mesuré (ml entiers). */
    remainingMl: z.number().int().positive().max(100000).optional(),
    /** D58 : remboursement explicite, par paiement d'origine (même moyen), jamais au-delà de l'encaissé. */
    refunds: z
      .array(
        z.object({
          paymentId: id,
          amountFg: positiveFg,
          /** Espèces encaissées à la caisse d'un autre comptoir (Pro) : somme due, versée par cette caisse. */
          refundDueId: id.optional(),
        }),
      )
      .max(20)
      .optional(),
    /** D58 : annulation autorisée de la part à crédit (S25), écriture inverse sans paiement fictif. */
    creditAuthorization: authorizationSchema.optional(),
    /** D58 : consommation offerte, autorisation nominative (S22). */
    offerAuthorization: authorizationSchema.optional(),
  }),
  /** S19 : le serveur demande l'annulation d'une ligne déjà acceptée ; rien ne bouge avant la validation. */
  'line.cancel_request': z.object({ requestId: id, lineId: id, qty, reason }),
  /** S19 : le gérant d'origine refuse la demande, avec un motif renvoyé au serveur. */
  'line.cancel_decline': z.object({ requestId: id, reason }),
  /** D50 (S66) : un serveur demande au titulaire d'ajouter des consommations sur sa facture. */
  'tab.share_request': z.object({
    shareId: id,
    tabId: id,
    note: z.string().trim().max(200).optional(),
  }),
  /** D50 (S66) : le titulaire répond explicitement ; un refus porte un motif (le demandeur ouvre sa facture). */
  'tab.share_decide': z.object({ shareId: id, accept: z.boolean(), reason: reason.optional() }),
  /** D85 (S66) : hors ligne, un gérant consigne l'accord donné devant lui par le titulaire et le demandeur. */
  'tab.share_record': z.object({ shareId: id, tabId: id, requestedBy: id, note: reason }),
  /** D85 (S66) : retrait d'un accord ; les saisies capturées avant le retrait restent valables. */
  'tab.share_withdraw': z.object({ shareId: id, reason }),
  /**
   * D45/D51 : déclaration par code de secours, hors ligne, quand ni la caméra ni le réseau ne sont là.
   * Aucun effet financier ni de stock : elle est seulement rapprochée de la saisie signée d'origine.
   */
  'rescue.declare': z.object({
    declarationId: id,
    nightId: id,
    code: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/),
    kind: z.enum(['order', 'payment', 'cash_handover', 'other']),
    amountFg: positiveFg.optional(),
    note: z.string().trim().max(200).optional(),
  }),
  /** D46 : espace de la salle (créé ou modifié ; désactivé, jamais supprimé). */
  'area.save': z.object({
    areaId: anyId,
    name: z.string().trim().min(1).max(60),
    sort: z.number().int().min(0).max(999),
    active: z.boolean(),
    /** D59 : comptoir proposé par défaut aux serveurs (null : aucun ; absent : inchangé). */
    defaultCounterId: anyId.nullable().optional(),
  }),
  /**
   * D60 : liste de favoris (nouvelle version complète, dans l'ordre d'affichage). Portée « counter » : favoris
   * du comptoir, définis par qui configure la salle et les comptoirs (D46) ; portée « member » : favoris personnels de l'auteur.
   */
  'favorite.set': z
    .object({
      listId: id,
      scope: z.enum(['counter', 'member']),
      counterId: anyId.optional(),
      formatIds: z.array(anyId).max(24),
    })
    .refine((p) => (p.scope === 'counter') === (p.counterId !== undefined), 'Comptoir attendu')
    .refine((p) => new Set(p.formatIds).size === p.formatIds.length, 'Favori en double'),
  /** D46 : table ordinaire ou VIP d'un espace (désactivée, jamais supprimée). */
  'table.save': z.object({
    tableId: anyId,
    areaId: anyId,
    label: z.string().trim().min(1).max(20),
    capacity: z.number().int().min(1).max(100).optional(),
    vip: z.boolean(),
    active: z.boolean(),
  }),
  /** Étape 1.7 (S10) : comptoir, créé avec son étagère ; désactivé, jamais supprimé. */
  'counter.save': z.object({
    counterId: anyId,
    name: z.string().trim().min(1).max(60),
    defaultAreaId: anyId.optional(),
    active: z.boolean(),
    /** Étagère du comptoir (emplacement de stock), identifiant donné à la création. */
    shelfId: anyId.optional(),
  }),
  /** Étape 1.7 (S10) : magasin, ou frigo rattaché à un comptoir. */
  'location.save': z.object({
    locationId: anyId,
    kind: z.enum(['storeroom', 'fridge']),
    counterId: anyId.optional(),
    name: z.string().trim().min(1).max(60),
    active: z.boolean(),
  }),
  /** Étape 1.7 (S21) : produit du catalogue. Unité de stock et volume figés après la création (D52). */
  'product.save': z.object({
    productId: anyId,
    name: z.string().trim().min(1).max(80),
    category: z.string().trim().min(1).max(40),
    /** D73 : sous-catégorie facultative ; null la retire, absente la conserve. */
    subcategory: z.string().trim().min(1).max(40).nullable().optional(),
    stockUnit: z.enum(['bottle', 'can', 'unit']),
    volumeMl: z.number().int().min(1).max(20_000).optional(),
    active: z.boolean(),
    /** D68 : code-barres local (EAN/UPC) ; null le retire, absent le conserve. */
    barcode: barcode.nullable().optional(),
  }),
  /**
   * Étape 1.7 (S21) : format de vente à l'unité (la vente à la dose arrive au Lot 3). Le nombre d'unités
   * sorties est figé après la création (D52) ; on désactive et on crée un nouveau format.
   */
  /** D66/D67 : adoption d'une ou plusieurs fiches de la bibliothèque centrale (sans prix ni stock hérités). */
  'catalog.adopt': z.object({
    items: z
      .array(z.object({ catalogItemId: anyId, productId: id, formatId: id }))
      .min(1)
      .max(100),
  }),
  /**
   * D66/D68 : photo propre à l'établissement. Avec `data` : nouvelle photo (proposée si l'auteur ne gère pas le
   * catalogue) ; sans `data` : acceptation d'une photo proposée ; sans `photo` : retour à l'illustration par défaut.
   */
  'product.photo': z.object({
    productId: anyId,
    photo: z
      .object({
        photoId: id,
        mime: z.literal('image/webp').optional(),
        data: photoData.optional(),
      })
      .optional(),
  }),
  /** D68 : refus motivé d'une photo proposée par un gérant. */
  'product.photo_refuse': z.object({ photoId: anyId, reason: z.string().trim().min(3).max(280) }),
  /** D68 : lier un produit local existant à une fiche centrale (doublon évité, rien n'est recréé). */
  'catalog.link': z.object({ productId: anyId, catalogItemId: anyId }),
  /** D68 : appliquer la mise à jour d'une fiche centrale ; les champs personnalisés sont conservés. */
  'catalog.refresh': z.object({ productId: anyId }),
  /** D68 : proposition volontaire au catalogue central (jamais de prix, de coût, de stock ni de vente). */
  'catalog.propose': z.object({
    proposalId: id,
    name: z.string().trim().min(1).max(80),
    brand: z.string().trim().min(1).max(60).optional(),
    category: z.string().trim().min(1).max(40),
    stockUnit: z.enum(['bottle', 'can', 'unit']),
    volumeMl: z.number().int().min(1).max(20_000).optional(),
    packaging: z.string().trim().min(1).max(60).optional(),
    barcode: barcode.optional(),
    image: photoData.optional(),
    note: z.string().trim().max(280).optional(),
  }),
  'format.save': z.object({
    formatId: anyId,
    productId: anyId,
    label: z.string().trim().min(1).max(80),
    /** Vente à l'unité : unités de stock sorties. Exclusif de doseMl. */
    unitsOut: z.number().int().min(1).max(48).optional(),
    /** 3.4 (S21) : vente à la dose (verre, shot, double, format libre), en ml entiers. */
    doseMl: z.number().int().min(1).max(5000).optional(),
    kind: z.enum(['glass', 'shot', 'double', 'custom']).optional(),
    active: z.boolean(),
    /** S21 : définir une dose relève du patron (gérant principal sur accord). */
    authorization: authorizationSchema.optional(),
  }),
  /** 3.4 (D88) : tolérance de mesure d'une bouteille, versionnée, 0 ml par défaut. */
  'product.pour_tolerance': z.object({
    settingId: id,
    productId: anyId,
    toleranceMl: z.number().int().min(0).max(200),
    authorization: authorizationSchema.optional(),
  }),
  /** 3.4 (S21, D88) : ouverture nommée d'une bouteille (sinon ouverte à la première dose servie). */
  'bottle.open': z.object({ bottleId: id, productId: anyId, locationId: anyId }),
  /** 3.4 : transfert d'une bouteille entamée vers un autre comptoir (contenu non réservé). */
  'bottle.transfer': z.object({ transferId: id, bottleId: anyId, toLocationId: anyId }),
  /** 3.4 : mesure d'une bouteille entamée (clôture, reprise, relève) ; 0 ml = bouteille terminée. */
  'bottle.measure': z.object({
    measureId: id,
    bottleId: anyId,
    measuredMl: z.number().int().nonnegative(),
    note: z.string().trim().max(200).optional(),
  }),
  /** 3.4 : sortie hors vente d'un volume (renversé, cassé, évaporé, consommation interne, offert). */
  'bottle.loss': z.object({
    lossId: id,
    bottleId: anyId,
    ml: z.number().int().min(1).max(5000),
    cause: z.enum(['spilled', 'broken', 'internal', 'offered', 'evaporation']),
    reason: z.string().trim().min(3).max(300),
    /** Interne ou offert : accord nominatif (S22), bénéficiaire dans le motif. */
    authorization: authorizationSchema.optional(),
  }),
  'sale.direct': z.object({
    orderId: id,
    nightId: id,
    counterId: anyId,
    paymentId: id,
    method: z.enum(['cash', 'mobile_money', 'card']),
    lines: z.array(lineInput).min(1).max(50),
    discountAuthorization: authorizationSchema.optional(),
  }),
  'payment.record': z.object({
    paymentId: id,
    tabId: id,
    method: z.enum(['cash', 'mobile_money', 'card', 'bank']),
    amountFg: positiveFg,
    moneyAccountId: anyId.optional(),
    reference: z.string().max(80).optional(),
    allocations: z
      .array(z.object({ lineId: id, amountFg: positiveFg }))
      .min(1)
      .max(100),
  }),
  /** Versement d'une somme due au client par le titulaire de la caisse qui a encaissé (complément D86–D97). */
  'refund.pay': z.object({ payoutId: id, refundDueId: id }),
  'payment.confirm': z.object({ paymentId: id, accept: z.boolean(), reason: reason.optional() }),
  'money.transfer.declare': z.object({
    transferId: id,
    kind: z.enum(['cash_handover', 'safe_deposit']),
    nightId: id,
    fromShiftId: id.optional(),
    toShiftId: id.optional(),
    toMoneyAccountId: anyId.optional(),
    amountFg: positiveFg,
  }),
  'money.transfer.confirm': z.object({
    transferId: id,
    amountReceivedFg: fgAmount.nonnegative(),
    note: z.string().max(500).optional(),
  }),
  'credit.grant': z.object({
    creditId: id,
    tabId: id,
    customerName: z.string().trim().min(1).max(120),
    customerPhone: z.string().max(20).optional(),
    authorization: authorizationSchema,
    dueDate: z.iso.date().optional(),
    allocations: z
      .array(z.object({ lineId: id, amountFg: positiveFg }))
      .min(1)
      .max(100),
  }),
  'expense.record': z.object({
    expenseId: id,
    nightId: id.optional(),
    category: z.string().trim().min(1).max(60),
    description: z.string().trim().min(1).max(300),
    amountFg: positiveFg,
    fromShiftId: id.optional(),
    fromMoneyAccountId: anyId.optional(),
  }),
  'price.set': z.object({
    priceId: id,
    saleFormatId: anyId,
    areaId: anyId.optional(),
    vipSectionId: anyId.optional(),
    priceFg: fgAmount.nonnegative(),
    zeroReason: reason.optional(),
    /** S34 (Pro) : prix programmé à une heure future (prix horaires). Absent : en vigueur dès la saisie. */
    validFrom: instant.optional(),
  }),
  'tx.reverse': z.object({ regularizationId: id, txId: anyId, reason, requestedBy: anyId }),
  // ---- Étape 0.10 : membres, missions, droits, affectations, accords, appareils ----
  'member.role_change': z.object({ memberId: anyId, role: roleName, reason }),
  'member.remove': z.object({ memberId: anyId, reason }),
  'mission.assign': z.object({
    missionId: id,
    memberId: anyId,
    kind: missionKind,
    nightId: id.optional(),
    counterId: anyId.optional(),
    replacesMemberId: anyId.optional(),
    validFrom: instant,
    validTo: instant,
    reason: reason.optional(),
  }),
  'mission.end': z.object({ missionId: anyId, reason }),
  'permission.adjust': z.object({
    adjustmentId: id,
    memberId: anyId,
    permissionKey: z.string().min(3).max(80),
    effect: z.enum(['grant', 'restrict']),
    validFrom: instant,
    validTo: instant.optional(),
    reason,
  }),
  'stock.assign': z.object({
    assignmentId: id,
    memberId: anyId,
    locationId: anyId,
    validFrom: instant,
    validTo: instant.optional(),
    reason: reason.optional(),
  }),
  'stock.assignment_end': z.object({ assignmentId: anyId, reason }),
  /** D37 : affectations par défaut du gérant principal (tous les emplacements actifs, sauf réserves privées). */
  'stock.assign_defaults': z.object({ memberId: anyId, reason: reason.optional() }),
  /**
   * D34/D35 : confirmation personnelle, saisie sur l'appareil du responsable, liée à l'opération EXACTE :
   * son identifiant et l'empreinte de son contenu (`targetHash`, voir contentHash). Valable 15 min au plus.
   */
  'approval.grant': z.object({
    approvalId: id,
    targetOperationId: id,
    targetHash: z.string().regex(/^[0-9a-f]{64}$/),
    permissionKey: z.string().min(3).max(80),
    requesterMemberId: anyId,
    maxAmountFg: positiveFg.optional(),
    validMinutes: z.number().int().min(1).max(15).default(15),
  }),
  /**
   * D34 (parcours complet) : demande d'accord à distance. Le demandeur joint l'enveloppe EXACTE de
   * l'opération à autoriser (non encore envoyée) ; le serveur en calcule l'empreinte et la montre au
   * responsable. Rien n'est appliqué par la demande : l'opération partira seule, une fois l'accord reçu.
   */
  'approval.request': z.object({
    requestId: id,
    approverMemberId: anyId,
    permissionKey: z.string().min(3).max(80),
    target: z.object({
      id,
      clubId: anyId,
      type: z.string().min(3).max(60),
      schemaVersion: z.literal(1),
      deviceId: anyId.optional(),
      deviceSeq: z.number().int().positive().optional(),
      memberId: anyId,
      occurredAt: z.iso.datetime({ offset: true }),
      clockOffsetMs: z.number().int().optional(),
      capturedOffline: z.boolean(),
      source: z.enum(['app', 'qr', 'paper_backup', 'server']),
      payload: z.record(z.string(), z.unknown()),
    }),
    amountFg: fgAmount.nonnegative().optional(),
    note: z.string().trim().max(280).optional(),
  }),
  /** D34 : décision du responsable, depuis SON appareil ; un refus est toujours motivé. */
  'approval.decide': z.discriminatedUnion('decision', [
    z.object({ requestId: anyId, decision: z.literal('granted'), approvalId: id }),
    z.object({ requestId: anyId, decision: z.literal('refused'), reason }),
  ]),
  /** D34 : le demandeur retire sa demande tant qu'elle n'est pas décidée. */
  'approval.cancel': z.object({ requestId: anyId, reason: reason.optional() }),
  'device.revoke': z.object({ deviceId: anyId, reason }),
  // Étape 0.12, puis 1.9 (D41) : consigne de soirée (ancien mémo), simple ou prioritaire.
  'memo.create': z.object({
    memoId: id,
    body: z.string().trim().min(1).max(280),
    nightId: anyId.optional(),
    /** D41 (étape 1.9) : consigne prioritaire, affichée en tête à l'ouverture du service. */
    priority: z.boolean().optional(),
  }),
  'tab.transfer': z.object({
    tabTransferId: id,
    tabId: id,
    toMemberId: anyId.optional(),
    toTableId: anyId.optional(),
    reason,
  }),
} as const;

export type OperationType = keyof typeof PAYLOADS;
export const OPERATION_TYPES = Object.keys(PAYLOADS) as OperationType[];
export type Payload<T extends OperationType> = z.infer<(typeof PAYLOADS)[T]>;

export const envelopeSchema = z.object({
  id,
  clubId: anyId,
  type: z.enum(OPERATION_TYPES as [OperationType, ...OperationType[]]),
  schemaVersion: z.literal(1),
  deviceId: anyId.optional(),
  deviceSeq: z.number().int().positive().optional(),
  memberId: anyId,
  occurredAt: z.iso.datetime({ offset: true }),
  clockOffsetMs: z.number().int().optional(),
  capturedOffline: z.boolean(),
  source: z.enum(['app', 'qr', 'paper_backup', 'server']),
  payload: z.unknown(),
});
export type OperationEnvelope = z.infer<typeof envelopeSchema>;

/**
 * Sérialisation canonique (clés triées, sans espaces) : base de l'empreinte d'idempotence.
 * Les nombres doivent être entiers (montants FG, quantités) : un flottant serait ambigu.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('Nombre non entier dans une opération');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  throw new Error(`Valeur non sérialisable : ${typeof value}`);
}

/** Contenu couvert par l'empreinte : tout ce qui change le sens de l'opération. */
export function hashedContent(env: OperationEnvelope): string {
  return canonicalJson({
    type: env.type,
    schemaVersion: env.schemaVersion,
    memberId: env.memberId,
    deviceId: env.deviceId,
    deviceSeq: env.deviceSeq,
    occurredAt: new Date(env.occurredAt).toISOString(),
    payload: env.payload,
  });
}

/**
 * Empreinte SHA-256 (hexadécimal) du contenu d'une opération, calculée à l'identique sur le téléphone
 * (Web Crypto) et sur le serveur. Sert à lier un accord (D35) à l'opération exacte.
 */
export async function contentHash(env: OperationEnvelope): Promise<string> {
  const bytes = new TextEncoder().encode(hashedContent(env));
  const d = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * D34 : contenu auquel un code d'accord est lié. Le code figure lui-même dans l'opération : on l'efface
 * (champ `code` de chaque accord « code ») avant de calculer l'empreinte, sur le téléphone du responsable
 * comme sur le serveur. Le code ne vaut donc que pour CE contenu exact (identifiant, montant, quantités…).
 */
export function codeBoundEnvelope(env: OperationEnvelope): OperationEnvelope {
  const blank = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(blank);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(o))
        out[k] = o['mode'] === 'code' && k === 'code' ? '' : blank(x);
      return out;
    }
    return v;
  };
  return { ...env, payload: blank(env.payload) };
}

/** Codes de résultat stables, traduits côté interface (jamais de donnée personnelle dans un message). */
/**
 * D76 : saisies régularisables après la clôture définitive. Seuls des faits déjà accomplis (argent reçu, boisson
 * remise ou servie, vente directe, dépense, crédit accordé) ; jamais ce qui ouvrirait un état à suivre sur une soirée
 * verrouillée (commande en attente, caisse, transfert, stock à réceptionner).
 */
export const REGULARIZABLE_TYPES: readonly OperationType[] = [
  'payment.record',
  'payment.confirm',
  'line.deliver',
  'line.serve',
  'sale.direct',
  'expense.record',
  'credit.grant',
  // D76 : régularisé avec sa réception comptée (jamais laissé en transit sur une soirée verrouillée).
  'money.transfer.declare',
];

export const ERROR_CODES = [
  'VALIDATION',
  'IDEMPOTENCY_CONFLICT',
  'DEVICE_SEQ_CONFLICT',
  'RIGHT_DENIED',
  'MEMBER_INACTIVE',
  'NOT_FOUND',
  'NIGHT_NOT_OPERATING',
  'NIGHT_ALREADY_OPERATING',
  'PERIOD_CLOSED',
  'SHIFT_REQUIRED',
  'SHIFT_CLOSED',
  'STOCK_INSUFFICIENT',
  'FUNDS_INSUFFICIENT',
  'LINE_STATE',
  'OVERPAYMENT',
  'ALLOCATION_MISMATCH',
  'PRICE_MISSING',
  'ALREADY_DONE',
  'SAME_PERSON',
  /** D76 : saisie semblable déjà appliquée ; la régularisation demande une confirmation explicite. */
  'POSSIBLE_DUPLICATE',
  'CLOSING_BLOCKED',
  'IMMUTABLE',
  'CLOCK_SKEW',
  /** Droit retiré entre la saisie et la réception : l'heure du téléphone ne suffit pas à le prouver (à vérifier). */
  'RIGHTS_CHANGED',
  'DEVICE_REVOKED',
  'APPROVAL_MISSING',
  /** D34 : demande d'accord dont le délai est dépassé (le demandeur en refait une). */
  'APPROVAL_EXPIRED',
  /** Étape 0.12 : saisie d'une autre personne restée sur cet appareil après la fin de sa session (à vérifier). */
  'CARRIED_BY_OTHER',
  /** Étape 0.12 : signature de l'appareil d'origine absente ou invalide (contenu modifié). */
  'SIGNATURE_INVALID',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
