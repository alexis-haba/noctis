// D101 : répertoire des fournisseurs (recherche, filtres, pagination, désactivation sans perte d'historique) et
// fiche : livraisons, factures (non payée, partielle, payée, en litige, annulée), paiements. La dette ne bouge que
// par une écriture nommée : facture, paiement, régularisation motivée. Écrans liste + détail sur grand écran.
import {
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  ConfirmDialog,
  DataTable,
  ListToolbar,
  Pagination,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@noctis/ui';
import { INVOICE_STATUS_LABELS, SUPPLIER_DOC_LABELS, type InvoiceStatus } from '@noctis/domain';
import { useEffect, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { PageHead, ViewBanner } from './service-ui.tsx';

interface Caps {
  manage: boolean;
  costs: boolean;
  record: boolean;
  pay: boolean;
  regularize: boolean;
}
interface Supplier {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  address: string | null;
  email: string | null;
  paymentMethods: string[];
  paymentTerms: string | null;
  notes: string | null;
  occasional: boolean;
  active: boolean;
  lastDeliveryAt: string | null;
  deliveries: number;
  debtFg: number | null;
}
interface Invoice {
  id: string;
  supplierId: string;
  supplierName: string;
  receiptId: string | null;
  docKind: string;
  reference: string | null;
  issuedOn: string | null;
  amountFg: number;
  paidFg: number;
  adjustmentsFg: number;
  dueFg: number;
  status: InvoiceStatus;
  at: string;
  attachments: number;
}
interface ListView {
  caps: Caps;
  total: number;
  page: number;
  size: number;
  suppliers: Supplier[];
  openInvoices: Invoice[];
  moneyAccounts: { id: string; kind: string; label: string }[];
  debtFg: number | null;
}
interface Detail {
  caps: Caps;
  supplier: Supplier;
  receipts: {
    id: string;
    at: string;
    reference: string | null;
    documentKind: string | null;
    valueFg: number | null;
    lines: number;
    attachments: number;
  }[];
  invoices: Invoice[];
  payments: {
    id: string;
    invoiceId: string | null;
    amountFg: number;
    paidOn: string;
    by: string;
    sources: { kind: string; amountFg: number }[];
    note: string | null;
  }[];
}

const STATUS_TONE: Record<InvoiceStatus, 'confirmed' | 'pending' | 'error' | 'neutral'> = {
  unpaid: 'pending',
  partial: 'pending',
  paid: 'confirmed',
  disputed: 'error',
  cancelled: 'neutral',
};
const METHODS: Record<string, string> = {
  cash: 'Espèces',
  mobile_money: 'Mobile Money',
  bank: 'Banque',
  credit: 'Crédit',
};
const SOURCES: Record<string, string> = {
  safe: 'Coffre',
  mobile: 'Mobile Money',
  bank: 'Banque',
  owner_funds: 'Fonds du patron',
};
const num = (v: string) => Number(v.replace(/\D/g, '') || '0');
const fmt = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');
const PHONE = /^\+[1-9]\d{6,14}$/;

type Method = 'cash' | 'mobile_money' | 'bank' | 'credit';
const isMethod = (m: string): m is Method => m in METHODS;
type Form = {
  name: string;
  contactName: string;
  phone: string;
  address: string;
  email: string;
  paymentTerms: string;
  notes: string;
  methods: Method[];
  active: boolean;
};
const emptyForm: Form = {
  name: '',
  contactName: '',
  phone: '',
  address: '',
  email: '',
  paymentTerms: '',
  notes: '',
  methods: [],
  active: true,
};

function SupplierForm(props: {
  initial: Form;
  busy: boolean;
  onSave: (f: Form) => void;
  onCancel?: () => void;
}) {
  const [f, setF] = useState(props.initial);
  const phone = f.phone.replace(/\s/g, '');
  const phoneBad = phone !== '' && !PHONE.test(phone);
  return (
    <div className="nx-stack" data-supplier-form>
      <TextField
        label="Nom ou raison sociale"
        value={f.name}
        onValue={(v) => setF({ ...f, name: v })}
      />
      <TextField
        label="Nom du contact"
        value={f.contactName}
        onValue={(v) => setF({ ...f, contactName: v })}
      />
      <TextField
        label="Téléphone avec indicatif"
        inputMode="tel"
        value={f.phone}
        onValue={(v) => setF({ ...f, phone: v })}
        placeholder="+224 6XX XX XX XX"
        error={phoneBad ? 'Numéro international attendu (+224…)' : undefined}
      />
      <TextField label="Adresse" value={f.address} onValue={(v) => setF({ ...f, address: v })} />
      <TextField
        label="E-mail"
        inputMode="email"
        value={f.email}
        onValue={(v) => setF({ ...f, email: v })}
      />
      <Chips
        label="Moyens de paiement"
        value={f.methods[0] ?? ''}
        onChange={(m) =>
          isMethod(m) &&
          setF({
            ...f,
            methods: f.methods.includes(m) ? f.methods.filter((x) => x !== m) : [...f.methods, m],
          })
        }
        items={Object.entries(METHODS).map(([value, label]) => ({
          value,
          label: isMethod(value) && f.methods.includes(value) ? `✓ ${label}` : label,
        }))}
      />
      <TextField
        label="Conditions de paiement"
        value={f.paymentTerms}
        onValue={(v) => setF({ ...f, paymentTerms: v })}
        placeholder="Ex. à 15 jours"
      />
      <TextAreaField label="Notes" value={f.notes} onValue={(v) => setF({ ...f, notes: v })} />
      <div className="nx-actions">
        <Button
          icon="check"
          busy={props.busy}
          disabled={!f.name.trim() || phoneBad}
          onClick={() => props.onSave(f)}
        >
          Enregistrer
        </Button>
        {props.onCancel && (
          <Button variant="ghost" onClick={props.onCancel}>
            Annuler
          </Button>
        )}
      </div>
    </div>
  );
}

const formOf = (s: Supplier): Form => ({
  name: s.name,
  contactName: s.contactName ?? '',
  phone: s.phone ?? '',
  address: s.address ?? '',
  email: s.email ?? '',
  paymentTerms: s.paymentTerms ?? '',
  notes: s.notes ?? '',
  methods: s.paymentMethods.filter(isMethod),
  active: s.active,
});

function SupplierDetail(props: { id: string; list: ListView; onChanged: () => void }) {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payFor, setPayFor] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [source, setSource] = useState('owner_funds');
  const [event, setEvent] = useState<{
    inv: Invoice;
    kind: 'dispute' | 'resolve' | 'adjust' | 'cancel';
  } | null>(null);
  const [reason, setReason] = useState('');
  const [adjust, setAdjust] = useState(0);
  const [invoice, setInvoice] = useState<{
    receiptId: string;
    amount: number;
    reference: string;
  } | null>(null);
  const load = () =>
    s
      .call<Detail>(`/club/suppliers/${props.id}`)
      .then(setD)
      .catch((e: unknown) => toast('error', e instanceof Error ? e.message : 'Lecture impossible'));
  useEffect(() => {
    void load();
  }, [props.id, svc.snap]);
  if (!d) return <Skeleton />;
  const sup = d.supplier;

  async function run(type: Parameters<typeof svc.capture>[0], payload: unknown, done: string) {
    setBusy(true);
    try {
      await svc.capture(type, payload as never);
      toast('pending', `${done} · en attente de confirmation du serveur`);
      window.setTimeout(() => {
        void load();
        props.onChanged();
      }, 600);
      return true;
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
      return false;
    } finally {
      setBusy(false);
    }
  }
  const save = (f: Form, active = f.active) =>
    void run(
      'supplier.save',
      {
        supplierId: sup.id,
        name: f.name.trim(),
        ...(f.contactName.trim() ? { contactName: f.contactName.trim() } : {}),
        ...(f.phone.trim() ? { phone: f.phone.replace(/\s/g, '') } : {}),
        ...(f.address.trim() ? { address: f.address.trim() } : {}),
        ...(f.email.trim() ? { email: f.email.trim() } : {}),
        paymentMethods: f.methods,
        ...(f.paymentTerms.trim() ? { paymentTerms: f.paymentTerms.trim() } : {}),
        ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
        occasional: sup.occasional,
        active,
      },
      'Fiche envoyée',
    ).then(() => setEdit(false));
  const source0 = props.list.moneyAccounts.find((m) => m.id === source);
  const noInvoice = d.receipts.filter((r) => !d.invoices.some((i) => i.receiptId === r.id));

  return (
    <div className="nx-stack" data-supplier-detail>
      <Card title={sup.name} accent>
        <div className="nx-stack">
          {!sup.active && <Badge tone="neutral">Désactivé · historique conservé</Badge>}
          {edit ? (
            <SupplierForm
              initial={formOf(sup)}
              busy={busy}
              onSave={save}
              onCancel={() => setEdit(false)}
            />
          ) : (
            <>
              <dl className="nx-facts">
                <div>
                  <dt>Contact</dt>
                  <dd>{sup.contactName ?? '—'}</dd>
                </div>
                <div>
                  <dt>Téléphone</dt>
                  <dd>{sup.phone ?? '—'}</dd>
                </div>
                <div>
                  <dt>Adresse</dt>
                  <dd>{sup.address ?? '—'}</dd>
                </div>
                <div>
                  <dt>E-mail</dt>
                  <dd>{sup.email ?? '—'}</dd>
                </div>
                <div>
                  <dt>Paiement</dt>
                  <dd>
                    {sup.paymentMethods.map((m) => METHODS[m] ?? m).join(', ') || '—'}
                    {sup.paymentTerms ? ` · ${sup.paymentTerms}` : ''}
                  </dd>
                </div>
                {sup.debtFg !== null && (
                  <div>
                    <dt>Dette en cours</dt>
                    <dd>{fgText(sup.debtFg)}</dd>
                  </div>
                )}
              </dl>
              {sup.notes && <p className="nx-subtle">{sup.notes}</p>}
              {d.caps.manage && (
                <div className="nx-actions">
                  <Button variant="secondary" icon="pencil" onClick={() => setEdit(true)}>
                    Modifier la fiche
                  </Button>
                  <Button variant="ghost" onClick={() => save(formOf(sup), !sup.active)}>
                    {sup.active ? 'Désactiver' : 'Réactiver'}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </Card>
      {d.caps.costs && (
        <Card title={`Factures · ${String(d.invoices.length)}`}>
          <div className="nx-stack" data-supplier-invoices>
            {d.invoices.length === 0 && <p className="nx-subtle">Aucune facture.</p>}
            {d.invoices.map((i) => (
              <div key={i.id} className="nx-variance" data-invoice={i.status}>
                <div className="nx-variance__head">
                  <span className="nx-orow__title">
                    {i.docKind in SUPPLIER_DOC_LABELS
                      ? SUPPLIER_DOC_LABELS[i.docKind as keyof typeof SUPPLIER_DOC_LABELS]
                      : i.docKind}
                    {i.reference ? ` · ${i.reference}` : ''}
                  </span>
                  <Badge tone={STATUS_TONE[i.status]}>{INVOICE_STATUS_LABELS[i.status]}</Badge>
                </div>
                <p className="nx-subtle">
                  {fgText(i.amountFg)}
                  {i.adjustmentsFg ? ` · régularisé ${fgText(i.adjustmentsFg)}` : ''} · payé{' '}
                  {fgText(i.paidFg)} · reste <strong>{fgText(Math.max(0, i.dueFg))}</strong>
                  {i.attachments
                    ? ` · ${count(i.attachments, 'justificatif', 'justificatifs')}`
                    : ''}
                </p>
                <div className="nx-actions">
                  {d.caps.pay &&
                    i.dueFg > 0 &&
                    i.status !== 'cancelled' &&
                    i.status !== 'disputed' && (
                      <Button
                        icon="coins"
                        onClick={() => {
                          setPayFor(i);
                          setPayAmount(i.dueFg);
                        }}
                      >
                        Payer
                      </Button>
                    )}
                  {d.caps.regularize && i.status !== 'cancelled' && (
                    <>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          setEvent({
                            inv: i,
                            kind: i.status === 'disputed' ? 'resolve' : 'dispute',
                          })
                        }
                      >
                        {i.status === 'disputed' ? 'Lever le litige' : 'Mettre en litige'}
                      </Button>
                      <Button variant="ghost" onClick={() => setEvent({ inv: i, kind: 'adjust' })}>
                        Régulariser
                      </Button>
                      {i.paidFg === 0 && (
                        <Button
                          variant="ghost"
                          onClick={() => setEvent({ inv: i, kind: 'cancel' })}
                        >
                          Annuler
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card title={`Livraisons · ${String(d.receipts.length)}`}>
        <ul className="nx-list" data-supplier-receipts>
          {d.receipts.length === 0 && <li className="nx-subtle">Aucune livraison.</li>}
          {d.receipts.map((r) => (
            <li key={r.id} className="nx-row">
              <span>
                {timeText(r.at)} · {r.reference ?? 'sans référence'} ·{' '}
                {count(r.lines, 'ligne', 'lignes')}
                {r.attachments ? ` · ${count(r.attachments, 'justificatif', 'justificatifs')}` : ''}
              </span>
              <span>
                {r.valueFg !== null ? fgText(r.valueFg) : ''}
                {d.caps.record && noInvoice.some((x) => x.id === r.id) && (
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setInvoice({ receiptId: r.id, amount: r.valueFg ?? 0, reference: '' })
                    }
                  >
                    Ajouter la facture
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {d.payments.length > 0 && (
        <Card title={`Paiements · ${String(d.payments.length)}`}>
          <ul className="nx-list">
            {d.payments.map((p) => (
              <li key={p.id} className="nx-row">
                <span>
                  {p.paidOn} · {p.by} ·{' '}
                  {p.sources.map((x) => SOURCES[x.kind] ?? x.kind).join(' + ')}
                </span>
                <strong>{fgText(p.amountFg)}</strong>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ConfirmDialog
        open={payFor !== null}
        title="Payer le fournisseur"
        confirmLabel={`Payer ${fgText(payAmount)}`}
        busy={busy}
        confirmDisabled={payAmount <= 0 || payAmount > (payFor?.dueFg ?? 0)}
        onConfirm={() =>
          payFor &&
          void run(
            'supplier.pay',
            {
              paymentId: uuidv7(),
              supplierId: sup.id,
              invoiceId: payFor.id,
              sources: [
                source0
                  ? {
                      kind: source0.kind === 'mobile_money' ? 'mobile' : source0.kind,
                      moneyAccountId: source0.id,
                      amountFg: payAmount,
                    }
                  : { kind: 'owner_funds', amountFg: payAmount },
              ],
            },
            'Paiement envoyé',
          ).then(() => setPayFor(null))
        }
        onCancel={() => setPayFor(null)}
      >
        <div className="nx-stack">
          <p className="nx-subtle">
            Reste dû : {fgText(payFor?.dueFg ?? 0)}. Le paiement réduit la dette, jamais le stock.
          </p>
          <TextField
            label="Montant (FG)"
            inputMode="numeric"
            value={fmt(payAmount)}
            onValue={(v) => setPayAmount(num(v))}
          />
          <SelectField
            label="Provenance"
            value={source}
            onChange={setSource}
            options={[
              ...props.list.moneyAccounts.map((m) => ({ value: m.id, label: m.label })),
              { value: 'owner_funds', label: 'Fonds du patron' },
            ]}
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={event !== null}
        title={
          event?.kind === 'dispute'
            ? 'Mettre la facture en litige'
            : event?.kind === 'resolve'
              ? 'Lever le litige'
              : event?.kind === 'cancel'
                ? 'Annuler la facture'
                : 'Régulariser la facture'
        }
        confirmLabel="Confirmer"
        tone={event?.kind === 'cancel' ? 'danger' : 'default'}
        busy={busy}
        confirmDisabled={reason.trim().length < 3 || (event?.kind === 'adjust' && adjust === 0)}
        onConfirm={() =>
          event &&
          void run(
            'supplier.invoice_event',
            {
              eventId: uuidv7(),
              invoiceId: event.inv.id,
              kind: event.kind,
              ...(event.kind === 'adjust' ? { amountFg: -adjust } : {}),
              reason: reason.trim(),
            },
            'Décision envoyée',
          ).then(() => {
            setEvent(null);
            setReason('');
            setAdjust(0);
          })
        }
        onCancel={() => setEvent(null)}
      >
        <div className="nx-stack">
          {event?.kind === 'adjust' && (
            <TextField
              label="Avoir ou réduction accordée (FG)"
              inputMode="numeric"
              value={fmt(adjust)}
              onValue={(v) => setAdjust(num(v))}
              hint="Sur justificatif ou décision du fournisseur : la dette diminue d’autant."
            />
          )}
          <TextAreaField label="Motif" value={reason} onValue={setReason} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={invoice !== null}
        title="Ajouter la facture de la livraison"
        confirmLabel="Enregistrer la facture"
        busy={busy}
        confirmDisabled={(invoice?.amount ?? 0) <= 0}
        onConfirm={() =>
          invoice &&
          void run(
            'supplier.invoice',
            {
              invoiceId: uuidv7(),
              supplierId: sup.id,
              receiptId: invoice.receiptId,
              docKind: 'invoice',
              ...(invoice.reference.trim() ? { reference: invoice.reference.trim() } : {}),
              amountFg: invoice.amount,
            },
            'Facture envoyée',
          ).then(() => setInvoice(null))
        }
        onCancel={() => setInvoice(null)}
      >
        {invoice && (
          <div className="nx-stack">
            <p className="nx-subtle">
              La facture crée la dette ; le stock, déjà entré, ne change pas.
            </p>
            <TextField
              label="Référence"
              value={invoice.reference}
              onValue={(v) => setInvoice({ ...invoice, reference: v })}
            />
            <TextField
              label="Montant facturé (FG)"
              inputMode="numeric"
              value={fmt(invoice.amount)}
              onValue={(v) => setInvoice({ ...invoice, amount: num(v) })}
            />
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

function Suppliers() {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [view, setView] = useState<ListView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () =>
    s
      .call<ListView>(
        `/club/suppliers?status=${status}&page=${String(page)}&size=${String(size)}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`,
      )
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  useEffect(() => {
    void load();
  }, [q, status, page, size, svc.snap]);
  if (error && !view)
    return (
      <Banner tone="error" title="Lecture impossible">
        {error}
      </Banner>
    );
  if (!view) return <Skeleton />;
  async function create(f: Form) {
    setBusy(true);
    try {
      const id = uuidv7();
      await svc.capture('supplier.save', {
        supplierId: id,
        name: f.name.trim(),
        ...(f.contactName.trim() ? { contactName: f.contactName.trim() } : {}),
        ...(f.phone.trim() ? { phone: f.phone.replace(/\s/g, '') } : {}),
        ...(f.address.trim() ? { address: f.address.trim() } : {}),
        ...(f.email.trim() ? { email: f.email.trim() } : {}),
        paymentMethods: f.methods,
        ...(f.paymentTerms.trim() ? { paymentTerms: f.paymentTerms.trim() } : {}),
        ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
        active: true,
      });
      toast('pending', 'Fournisseur envoyé · en attente de confirmation du serveur');
      setCreating(false);
      window.setTimeout(() => void load(), 600);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow="Achats"
        title="Fournisseurs"
        sub="Répertoire de l’établissement : livraisons, factures et dettes. Un fournisseur n’a pas de compte NOCTIS."
      />
      {view.debtFg !== null && view.openInvoices.length > 0 && (
        <Banner tone="pending" title={`Dettes fournisseurs : ${fgText(view.debtFg)}`}>
          {count(view.openInvoices.length, 'facture ouverte', 'factures ouvertes')} (non payées,
          partielles ou en litige).
        </Banner>
      )}
      <div className="nx-ops-split">
        <Card title="Répertoire">
          <div className="nx-stack" data-suppliers>
            <ListToolbar
              search={q}
              onSearch={(v) => {
                setQ(v);
                setPage(1);
              }}
              searchLabel="Rechercher un fournisseur"
              placeholder="Nom ou téléphone"
              count={count(view.total, 'fournisseur', 'fournisseurs')}
              filters={
                <Chips
                  label="Statut"
                  value={status}
                  onChange={(v) => {
                    setStatus(v);
                    setPage(1);
                  }}
                  items={[
                    { value: 'active', label: 'Actifs' },
                    { value: 'inactive', label: 'Désactivés' },
                    { value: 'all', label: 'Tous' },
                  ]}
                />
              }
              action={
                view.caps.manage ? (
                  <Button icon="plus" onClick={() => setCreating(true)}>
                    Nouveau fournisseur
                  </Button>
                ) : undefined
              }
            />
            {creating && (
              <SupplierForm
                initial={emptyForm}
                busy={busy}
                onSave={(f) => void create(f)}
                onCancel={() => setCreating(false)}
              />
            )}
            <DataTable
              caption="Fournisseurs"
              rows={view.suppliers}
              rowKey={(r) => r.id}
              onOpen={(r) => setOpen(r.id)}
              columns={[
                { key: 'name', header: 'Fournisseur', cell: (r) => r.name },
                { key: 'contact', header: 'Contact', cell: (r) => r.contactName ?? r.phone ?? '—' },
                {
                  key: 'last',
                  header: 'Dernière livraison',
                  cell: (r) => (r.lastDeliveryAt ? timeText(r.lastDeliveryAt) : '—'),
                },
                ...(view.caps.costs
                  ? [
                      {
                        key: 'debt',
                        header: 'Dette',
                        align: 'end' as const,
                        cell: (r: Supplier) => (r.debtFg ? fgText(r.debtFg) : '—'),
                      },
                    ]
                  : []),
              ]}
              card={(r) => ({
                title: r.name,
                subtitle: `${r.phone ?? r.contactName ?? ''} · ${count(r.deliveries, 'livraison', 'livraisons')}`,
                status: r.debtFg ? <Badge tone="pending">{fgText(r.debtFg)}</Badge> : undefined,
              })}
              empty={<p className="nx-subtle">Aucun fournisseur.</p>}
            />
            <Pagination
              page={view.page}
              size={view.size}
              total={view.total}
              onPage={setPage}
              onSize={(v) => {
                setSize(v);
                setPage(1);
              }}
              noun={['fournisseur', 'fournisseurs']}
            />
          </div>
        </Card>
        {open ? (
          <SupplierDetail key={open} id={open} list={view} onChanged={() => void load()} />
        ) : (
          <Card title="Fiche">
            <p className="nx-subtle">
              Choisissez un fournisseur pour voir sa fiche et son historique.
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}

export function SuppliersScreen() {
  useGuard();
  return (
    <AppShell title="Fournisseurs">
      <ViewBanner />
      <Suppliers />
    </AppShell>
  );
}
