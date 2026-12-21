// Équipe (maquette 163) : liste paginée côté serveur, utilisable avec des centaines d'employés (recherche par
// nom ou numéro, filtres par rôle, statut et comptoir, tri), tableau sur ordinateur et cartes compactes sur
// téléphone, menu d'actions selon les droits ; fiche de l'employé (rôle, affectations, missions, droits).
// Les écritures passent par le journal d'opérations ; le serveur revérifie chaque droit.
import { DEFAULT_COUNTRY, checkPhone, permissions, toE164, type PhoneValue } from '@noctis/domain';
import {
  ActionMenu,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Icon,
  ListItem,
  ListToolbar,
  Pagination,
  PhoneField,
  Segmented,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
  type MenuAction,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { ApiFailure, errorText } from '../lib/api.ts';
import { ROLE_LABEL, uuidv7 } from '../lib/device.ts';
import { useListState } from '../lib/list-state.ts';
import { go, useRoute } from '../lib/router.tsx';
import { plainName, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { PageHead, PendingStrip } from './service-ui.tsx';

type Status = 'active' | 'invited' | 'left';
interface Row {
  kind: 'member' | 'invitation';
  id: string;
  name: string;
  role: string | null;
  status: Status;
  addedAt: string;
  counters: string[];
}
interface TeamPage {
  total: number;
  page: number;
  size: number;
  rows: Row[];
  counters: { id: string; name: string }[];
}
interface Card {
  viewerRole: string;
  memberId: string;
  name: string;
  phone: string;
  status: Status;
  role: string | null;
  joinedAt: string;
  leftAt: string | null;
  leftReason: string | null;
  assignments: {
    id: string;
    location: string;
    kind: string;
    counter: string | null;
    since: string;
  }[];
  missions: { id: string; kind: string; until: string | null }[];
  adjustments: {
    key: string;
    effect: 'grant' | 'restrict';
    until: string | null;
    reason: string;
  }[];
}

const TEAM_OPS = [
  'member.role_change',
  'member.remove',
  'stock.assign',
  'stock.assignment_end',
  'mission.end',
  'permission.adjust',
] as const;
const STATUS: Record<Status, { label: string; tone: 'confirmed' | 'pending' | 'muted' }> = {
  active: { label: 'Actif', tone: 'confirmed' },
  invited: { label: 'Invitation envoyée', tone: 'pending' },
  left: { label: 'Désactivé', tone: 'muted' },
};
const MISSION: Record<string, string> = {
  opening: 'Ouverture de la soirée',
  provisional_till: 'Caisse provisoire',
  replacement: 'Remplacement',
  ticket_sale: 'Billetterie',
  ticket_control: 'Contrôle des entrées',
  storeroom: 'Magasin',
  payment_validator: 'Validation des paiements',
};
const roleName = (r: string | null) => (r ? (ROLE_LABEL[r] ?? r) : '—');
const StatusDot = ({ s }: { s: Status }) => (
  <span className="nx-status" data-tone={STATUS[s].tone}>
    {STATUS[s].label}
  </span>
);
const dateText = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));
const dateTimeText = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

/**
 * Lecture distante gardée en mémoire locale : hors ligne, la dernière lecture reste affichée avec sa date.
 * Se relit dès qu'une saisie d'équipe est confirmée par le serveur.
 */
function useRemote<T>(path: string | null) {
  const s = useSession();
  const sync = useSync();
  const key = path ? `nx.cache.${path}` : '';
  const [data, setData] = useState<{ value: T; at: string } | null>(() => {
    if (!key) return null;
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null') as { value: T; at: string } | null;
    } catch {
      return null;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const confirmed = sync.items.filter(
    (o) => o.status === 'received' && (TEAM_OPS as readonly string[]).includes(o.type),
  ).length;
  const load = () => {
    if (!path) return;
    setBusy(true);
    void s
      .call<T>(path)
      .then((value) => {
        const d = { value, at: new Date().toISOString() };
        setData(d);
        setError(null);
        try {
          sessionStorage.setItem(key, JSON.stringify(d));
        } catch {
          // Mémoire locale pleine : la lecture reste affichée sans être gardée.
        }
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiFailure && e.offline ? 'offline' : errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    if (key) {
      try {
        setData(
          JSON.parse(sessionStorage.getItem(key) ?? 'null') as { value: T; at: string } | null,
        );
      } catch {
        setData(null);
      }
    }
    if (s.tokens) load();
  }, [path, s.tokens?.accessToken, confirmed]);
  return { data: data?.value ?? null, at: data?.at ?? null, error, busy, reload: load };
}

// ============================================================================ liste
export function TeamScreen() {
  useGuard();
  const [st, set] = useListState({ q: '', role: '', status: '', counter: '', sort: 'name' });
  const qs = new URLSearchParams();
  for (const k of ['q', 'role', 'status', 'counter', 'sort'] as const) if (st[k]) qs.set(k, st[k]);
  qs.set('page', String(st.page));
  qs.set('size', String(st.size));
  const { data, at, error, busy, reload } = useRemote<TeamPage>(`/club/team?${qs.toString()}`);
  const me = useService().snap?.me.role ?? null;
  const dlg = useTeamDialogs(me, reload);
  // Page devenue vide (un employé retiré entre-temps) : retour à la dernière page existante.
  useEffect(() => {
    if (data && data.rows.length === 0 && data.total > 0 && st.page > 1)
      set({ page: Math.ceil(data.total / st.size) });
  }, [data]);

  const actions = (r: Row): MenuAction[] => dlg.actions(r);
  return (
    <AppShell title="Équipe">
      <div className="nx-stack nx-stack--lg">
        <PageHead
          eyebrow="Établissement"
          title="Équipe"
          action={
            <Button icon="plus" onClick={dlg.openInvite}>
              Inviter un employé
            </Button>
          }
        />
        <PendingStrip types={TEAM_OPS} />
        {error && (
          <Banner
            tone={error === 'offline' ? 'offline' : 'error'}
            title={error === 'offline' ? 'Hors ligne' : 'Lecture impossible'}
          >
            {error === 'offline'
              ? at
                ? `Dernière liste lue le ${dateTimeText(at)}. Vos saisies restent sur ce téléphone.`
                : 'La liste s’affiche avec le réseau. Vos saisies restent sur ce téléphone.'
              : error}
          </Banner>
        )}
        <Card>
          <div className="nx-stack">
            <ListToolbar
              search={st.q}
              onSearch={(q) => set({ q })}
              searchLabel="Rechercher par nom ou numéro"
              placeholder="Nom ou numéro"
              activeFilters={[st.role, st.status, st.counter].filter(Boolean).length}
              count={
                data
                  ? count(data.total, 'employé', 'employés', 'Aucun employé ne correspond')
                  : 'Lecture…'
              }
              filters={
                <>
                  <SelectField
                    label="Rôle"
                    value={st.role}
                    onChange={(role) => set({ role })}
                    options={[
                      { value: '', label: 'Tous les rôles' },
                      ...(['waiter', 'manager', 'head_manager', 'partner', 'owner'] as const).map(
                        (r) => ({ value: r, label: roleName(r) }),
                      ),
                    ]}
                  />
                  <SelectField
                    label="Statut"
                    value={st.status}
                    onChange={(status) => set({ status })}
                    options={[
                      { value: '', label: 'Tous les statuts' },
                      { value: 'active', label: 'Actifs' },
                      { value: 'invited', label: 'Invitations envoyées' },
                      { value: 'left', label: 'Désactivés' },
                    ]}
                  />
                  <SelectField
                    label="Comptoir"
                    value={st.counter}
                    onChange={(counter) => set({ counter })}
                    options={[
                      { value: '', label: 'Tous les comptoirs' },
                      ...(data?.counters ?? []).map((c) => ({ value: c.id, label: c.name })),
                    ]}
                  />
                  <SelectField
                    label="Tri"
                    value={st.sort}
                    onChange={(sort) => set({ sort })}
                    options={[
                      { value: 'name', label: 'Ordre alphabétique' },
                      { value: 'added', label: 'Ajout le plus récent' },
                    ]}
                  />
                </>
              }
            />
            {!data ? (
              <div className="nx-stack">
                <Skeleton />
                <Skeleton />
                <Skeleton />
              </div>
            ) : (
              <DataTable
                caption="Employés de l’établissement"
                rows={data.rows}
                rowKey={(r) => r.id}
                busy={busy}
                empty={<EmptyState icon="users" title="Aucun employé ne correspond" />}
                onOpen={(r) => {
                  if (r.kind === 'member') go(`/equipe/fiche?id=${r.id}`);
                }}
                columns={[
                  {
                    key: 'name',
                    header: 'Employé',
                    width: '38%',
                    cell: (r) => (
                      <span className="nx-table__name">
                        <Avatar name={plainName(r.name)} />
                        <span>{plainName(r.name)}</span>
                      </span>
                    ),
                  },
                  { key: 'role', header: 'Rôle', cell: (r) => roleName(r.role) },
                  {
                    key: 'counter',
                    header: 'Comptoir',
                    cell: (r) =>
                      r.counters.length === 0
                        ? '—'
                        : r.counters.length <= 2
                          ? r.counters.join(', ')
                          : `${String(r.counters.length)} comptoirs`,
                  },
                  { key: 'status', header: 'Statut', cell: (r) => <StatusDot s={r.status} /> },
                  {
                    key: 'actions',
                    header: 'Actions',
                    align: 'end',
                    width: '88px',
                    cell: (r) => (
                      <ActionMenu
                        label={`Actions pour ${plainName(r.name)}`}
                        actions={actions(r)}
                      />
                    ),
                  },
                ]}
                card={(r) => ({
                  title: plainName(r.name),
                  subtitle:
                    roleName(r.role) + (r.counters.length ? ` · ${r.counters.join(', ')}` : ''),
                  status: <StatusDot s={r.status} />,
                  actions: (
                    <ActionMenu label={`Actions pour ${plainName(r.name)}`} actions={actions(r)} />
                  ),
                })}
              />
            )}
            {data && (
              <Pagination
                page={st.page}
                size={st.size}
                total={data.total}
                onPage={(page) => set({ page })}
                onSize={(size) => set({ size })}
                noun={['employé', 'employés']}
              />
            )}
          </div>
        </Card>
      </div>
      {dlg.dialogs}
    </AppShell>
  );
}

// ============================================================================ dialogues et actions communs
type InviteRole = 'partner' | 'head_manager' | 'manager' | 'waiter';

function useTeamDialogs(viewer: string | null, onChange: () => void) {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const isOwner = viewer === 'owner' || viewer === 'partner';
  const [invite, setInvite] = useState<{
    name: string;
    phone: PhoneValue;
    role: InviteRole;
  } | null>(null);
  const [touched, setTouched] = useState(false);
  const [reasonDlg, setReasonDlg] = useState<{
    kind: 'assist' | 'remove' | 'role';
    memberId: string;
    name: string;
    role: string;
    currentRole: string | null;
    reason: string;
  } | null>(null);
  const [result, setResult] = useState<{ title: string; link: string; expiresAt: string } | null>(
    null,
  );
  const [conflict, setConflict] = useState<
    | { kind: 'former'; memberId: string; name: string; role: string | null }
    | { kind: 'pending'; invitationId: string }
    | { kind: 'active'; memberId: string }
    | null
  >(null);
  const [reactivate, setReactivate] = useState<{
    memberId: string;
    name: string;
    formerRole: string | null;
    role: InviteRole | '';
    reason: string;
    changePhone: boolean;
    phone: PhoneValue;
  } | null>(null);
  const openReactivate = (memberId: string, name: string, formerRole: string | null) =>
    setReactivate({
      memberId,
      name,
      formerRole,
      role: '',
      reason: '',
      changePhone: false,
      phone: { country: DEFAULT_COUNTRY, national: '' },
    });
  const [busy, setBusy] = useState(false);
  const base = `${location.origin}${location.pathname}`;
  const roles: InviteRole[] = isOwner
    ? ['waiter', 'manager', 'head_manager', ...(viewer === 'owner' ? (['partner'] as const) : [])]
    : ['waiter', 'manager'];

  async function callLink(
    path: string,
    body: unknown,
    title: string,
    route: string,
    onConflict?: (e: ApiFailure) => boolean,
  ) {
    setBusy(true);
    try {
      const r = await s.call<{ token?: string; resetToken?: string; expiresAt: string }>(
        path,
        body,
      );
      setResult({
        title,
        link: `${base}#/${route}?code=${encodeURIComponent(r.token ?? r.resetToken ?? '')}`,
        expiresAt: r.expiresAt,
      });
      onChange();
      return true;
    } catch (e) {
      if (!(e instanceof ApiFailure && e.status === 409 && onConflict?.(e)))
        toast('error', errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function confirmReason() {
    if (!reasonDlg || reasonDlg.reason.trim().length < 3) return;
    const { kind, memberId, name, reason } = reasonDlg;
    if (kind === 'assist') {
      if (
        await callLink(
          `/club/members/${memberId}/recovery`,
          { reason: reason.trim() },
          `Procédure assistée de ${name}`,
          'recuperer',
        )
      )
        setReasonDlg(null);
      return;
    }
    setBusy(true);
    try {
      if (kind === 'remove')
        await svc.capture('member.remove', { memberId, reason: reason.trim() });
      else
        await svc.capture('member.role_change', {
          memberId,
          role: reasonDlg.role as InviteRole,
          reason: reason.trim(),
        });
      toast('pending', kind === 'remove' ? `Désactivation de ${name} envoyée` : 'Rôle envoyé');
      setReasonDlg(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  const canAssist = (role: string | null) =>
    role === 'waiter' || role === 'manager' || (role === 'head_manager' && isOwner);
  const canManage = (role: string | null) => isOwner && role !== 'owner';

  function actions(r: {
    kind: 'member' | 'invitation';
    id: string;
    name: string;
    role: string | null;
    status: Status;
  }): MenuAction[] {
    const name = plainName(r.name);
    if (r.kind === 'invitation')
      return [
        {
          label: 'Renvoyer l’invitation',
          icon: 'send',
          onSelect: () =>
            void callLink(
              `/club/invitations/${r.id}/resend`,
              {},
              `Nouvelle invitation de ${name}`,
              'activer',
            ),
        },
      ];
    const open = (hash = '') => go(`/equipe/fiche?id=${r.id}${hash}`);
    if (r.status === 'left')
      return [
        { label: 'Consulter la fiche', icon: 'user', onSelect: () => open() },
        ...(canManage(r.role)
          ? [
              {
                label: 'Réactiver',
                icon: 'refresh' as const,
                onSelect: () => openReactivate(r.id, name, r.role),
              },
            ]
          : []),
      ];
    const list: MenuAction[] = [
      { label: 'Consulter la fiche', icon: 'user', onSelect: () => open() },
    ];
    if (canManage(r.role)) {
      list.push(
        {
          label: 'Modifier le rôle',
          icon: 'pencil',
          onSelect: () =>
            setReasonDlg({
              kind: 'role',
              memberId: r.id,
              name,
              role: '',
              currentRole: r.role,
              reason: '',
            }),
        },
        { label: 'Gérer les permissions', icon: 'shield', onSelect: () => open('&section=droits') },
      );
    }
    if (isOwner || viewer === 'head_manager')
      list.push({
        label: 'Gérer les affectations',
        icon: 'box',
        onSelect: () => open('&section=affectations'),
      });
    if (canAssist(r.role))
      list.push({
        label: 'Procédure assistée',
        icon: 'key',
        onSelect: () =>
          setReasonDlg({
            kind: 'assist',
            memberId: r.id,
            name,
            role: r.role ?? '',
            currentRole: r.role,
            reason: '',
          }),
      });
    if (canManage(r.role) && r.id !== svc.snap?.me.memberId)
      list.push({
        label: 'Désactiver',
        icon: 'x',
        tone: 'danger',
        onSelect: () =>
          setReasonDlg({
            kind: 'remove',
            memberId: r.id,
            name,
            role: r.role ?? '',
            currentRole: r.role,
            reason: '',
          }),
      });
    return list;
  }

  const phoneOk = invite ? checkPhone(invite.phone) === 'ok' : false;
  const dialogs = (
    <>
      <ConfirmDialog
        open={invite !== null}
        icon="users"
        title="Inviter un employé"
        confirmLabel="Créer l’invitation"
        busy={busy}
        confirmDisabled={!invite?.name.trim()}
        onCancel={() => {
          setInvite(null);
          setConflict(null);
        }}
        onConfirm={() => {
          setTouched(true);
          if (!invite?.name.trim() || !phoneOk) return;
          void callLink(
            '/club/invitations',
            {
              role: invite.role,
              displayName: invite.name.trim(),
              phone: toE164(invite.phone) ?? '',
            },
            `Invitation de ${invite.name.trim()}`,
            'activer',
            (e) => {
              const x = e.extra ?? {};
              if (e.code === 'FORMER_MEMBER')
                setConflict({
                  kind: 'former',
                  memberId: String(x['memberId']),
                  name: plainName(typeof x['name'] === 'string' ? x['name'] : invite.name),
                  role: typeof x['role'] === 'string' ? x['role'] : null,
                });
              else if (e.code === 'INVITATION_PENDING')
                setConflict({ kind: 'pending', invitationId: String(x['invitationId']) });
              else if (e.code === 'ALREADY_MEMBER')
                setConflict({ kind: 'active', memberId: String(x['memberId']) });
              else return false;
              return true;
            },
          ).then((ok) => ok && setInvite(null));
        }}
      >
        {invite && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            {conflict?.kind === 'former' && (
              <Banner tone="pending" title={`${conflict.name} a déjà une fiche désactivée`}>
                Ancien rôle : {roleName(conflict.role)}. Réactivez sa fiche plutôt que d’en créer
                une seconde : son historique est conservé.
                <div style={{ marginTop: 10 }}>
                  <Button
                    size="md"
                    icon="refresh"
                    onClick={() => {
                      setInvite(null);
                      setConflict(null);
                      openReactivate(conflict.memberId, conflict.name, conflict.role);
                    }}
                  >
                    Réactiver sa fiche
                  </Button>
                </div>
              </Banner>
            )}
            {conflict?.kind === 'pending' && (
              <Banner tone="pending" title="Une invitation est déjà en attente pour ce numéro">
                <Button
                  size="md"
                  icon="send"
                  onClick={() => {
                    const id = conflict.invitationId;
                    setInvite(null);
                    setConflict(null);
                    void callLink(
                      `/club/invitations/${id}/resend`,
                      {},
                      'Invitation renvoyée',
                      'activer',
                    );
                  }}
                >
                  Renvoyer l’invitation
                </Button>
              </Banner>
            )}
            {conflict?.kind === 'active' && (
              <Banner tone="info" title="Ce numéro appartient déjà à un membre actif">
                <Button
                  size="md"
                  variant="secondary"
                  icon="user"
                  onClick={() => {
                    const id = conflict.memberId;
                    setInvite(null);
                    setConflict(null);
                    go(`/equipe/fiche?id=${id}`);
                  }}
                >
                  Voir sa fiche
                </Button>
              </Banner>
            )}
            <TextField
              label="Nom complet"
              icon="user"
              value={invite.name}
              onValue={(v) => setInvite({ ...invite, name: v })}
              maxLength={120}
            />
            <PhoneField
              label="Téléphone"
              value={invite.phone}
              onValue={(v) => setInvite({ ...invite, phone: v })}
              error={touched && !phoneOk ? 'Numéro incomplet ou invalide.' : null}
            />
            <Segmented
              label="Rôle"
              value={invite.role}
              onChange={(v) => setInvite({ ...invite, role: v })}
              options={roles.map((r) => ({ value: r, label: roleName(r) }))}
            />
            <p className="nx-field__hint">
              Les droits viennent du rôle. La personne active son compte avec le lien reçu, sur son
              propre téléphone.
            </p>
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={reasonDlg !== null}
        icon={reasonDlg?.kind === 'assist' ? 'key' : reasonDlg?.kind === 'remove' ? 'x' : 'pencil'}
        tone={reasonDlg?.kind === 'remove' ? 'danger' : 'default'}
        title={
          reasonDlg
            ? `${
                reasonDlg.kind === 'assist'
                  ? 'Procédure assistée'
                  : reasonDlg.kind === 'remove'
                    ? 'Désactiver'
                    : 'Modifier le rôle'
              } · ${reasonDlg.name}`
            : ''
        }
        confirmLabel={
          reasonDlg?.kind === 'assist'
            ? 'Créer le lien'
            : reasonDlg?.kind === 'remove'
              ? 'Désactiver'
              : 'Enregistrer'
        }
        busy={busy}
        confirmDisabled={
          !reasonDlg ||
          reasonDlg.reason.trim().length < 3 ||
          (reasonDlg.kind === 'role' &&
            (!reasonDlg.role || reasonDlg.role === reasonDlg.currentRole))
        }
        onCancel={() => setReasonDlg(null)}
        onConfirm={() => void confirmReason()}
      >
        {reasonDlg && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            {reasonDlg.kind === 'assist' && (
              <p className="nx-muted">
                La personne choisit un nouveau mot de passe avec ce lien, en votre présence. Ses
                sessions ouvertes sont fermées. L’opération est tracée à votre nom.
              </p>
            )}
            {reasonDlg.kind === 'remove' && (
              <p className="nx-muted">
                Son accès à l’établissement est retiré ; ses missions et affectations prennent fin.
                Ses saisies en attente sont reçues, jamais perdues. Elle pourra être réactivée par
                une nouvelle invitation.
              </p>
            )}
            {reasonDlg.kind === 'role' && (
              <>
                <p className="nx-muted">
                  Rôle actuel : <strong>{roleName(reasonDlg.currentRole)}</strong>. Choisissez un
                  rôle différent.
                </p>
                <Segmented
                  label="Nouveau rôle"
                  value={reasonDlg.role as InviteRole}
                  onChange={(v) => setReasonDlg({ ...reasonDlg, role: v })}
                  options={roles
                    .filter((r) => r !== reasonDlg.currentRole)
                    .map((r) => ({ value: r, label: roleName(r) }))}
                />
              </>
            )}
            <TextAreaField
              label="Motif"
              value={reasonDlg.reason}
              onValue={(v) => setReasonDlg({ ...reasonDlg, reason: v })}
              maxLength={500}
            />
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={reactivate !== null}
        icon="refresh"
        title={`Réactiver · ${reactivate?.name ?? ''}`}
        confirmLabel="Envoyer l’invitation"
        busy={busy}
        confirmDisabled={
          !reactivate ||
          !reactivate.role ||
          reactivate.reason.trim().length < 3 ||
          (reactivate.changePhone && checkPhone(reactivate.phone) !== 'ok')
        }
        onCancel={() => setReactivate(null)}
        onConfirm={() => {
          if (!reactivate?.role) return;
          void callLink(
            `/club/members/${reactivate.memberId}/reinvite`,
            {
              role: reactivate.role,
              reason: reactivate.reason.trim(),
              ...(reactivate.changePhone ? { phone: toE164(reactivate.phone) ?? '' } : {}),
            },
            `Retour de ${reactivate.name}`,
            'activer',
          ).then((ok) => ok && setReactivate(null));
        }}
      >
        {reactivate && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <p className="nx-muted">
              Sa fiche et tout son historique sont conservés (dettes, avances, écarts, opérations).
              Aucune ancienne permission, mission ou affectation ne revient. Le retour n’est
              effectif qu’après l’acceptation de l’invitation.
            </p>
            <SelectField
              label={`Rôle au retour (ancien rôle : ${roleName(reactivate.formerRole)})`}
              value={reactivate.role}
              onChange={(role) => setReactivate({ ...reactivate, role })}
              options={[
                { value: '', label: 'Choisir le rôle…' },
                ...roles.map((r) => ({ value: r, label: roleName(r) })),
              ]}
            />
            <TextAreaField
              label="Motif"
              value={reactivate.reason}
              onValue={(reason) => setReactivate({ ...reactivate, reason })}
              maxLength={500}
            />
            {isOwner && (
              <Checkbox
                checked={reactivate.changePhone}
                onChange={(changePhone) => setReactivate({ ...reactivate, changePhone })}
                label="Son numéro a changé"
                description="L’invitation part au nouveau numéro ; à l’acceptation, sa fiche y est rattachée. Tracé à votre nom."
              />
            )}
            {reactivate.changePhone && (
              <PhoneField
                label="Nouveau numéro"
                value={reactivate.phone}
                onValue={(phone) => setReactivate({ ...reactivate, phone })}
              />
            )}
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={result !== null}
        icon="send"
        title={result?.title ?? ''}
        confirmLabel="Copier le lien"
        cancelLabel="Fermer"
        onCancel={() => setResult(null)}
        onConfirm={() => {
          if (!result) return;
          void navigator.clipboard
            .writeText(result.link)
            .then(() => toast('confirmed', 'Lien copié'))
            .catch(() => toast('error', 'Copie impossible : sélectionnez le lien'));
        }}
      >
        {result && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <p className="nx-muted">
              Transmettez ce lien à la personne seulement. Valable jusqu’au{' '}
              {dateTimeText(result.expiresAt)}, à usage unique.
            </p>
            <code className="nx-link-box" data-link>
              {result.link}
            </code>
          </div>
        )}
      </ConfirmDialog>
    </>
  );
  return {
    actions,
    dialogs,
    openInvite: () => {
      setTouched(false);
      setInvite({ name: '', phone: { country: DEFAULT_COUNTRY, national: '' }, role: 'waiter' });
    },
  };
}

// ============================================================================ fiche
export function TeamMemberScreen() {
  useGuard();
  const { params } = useRoute();
  const id = params.get('id') ?? '';
  const section = params.get('section');
  const { data: card, error, reload } = useRemote<Card>(id ? `/club/team/${id}` : null);
  const cfg = useRemote<{
    locations: { id: string; name: string; kind: string; active: boolean }[];
  }>('/club/config').data;
  const svc = useService();
  const toast = useToast();
  const dlg = useTeamDialogs(svc.snap?.me.role ?? null, reload);
  const [assign, setAssign] = useState<{ locationId: string; reason: string } | null>(null);
  const [adjust, setAdjust] = useState<{
    key: string;
    effect: 'grant' | 'restrict';
    reason: string;
  } | null>(null);
  const [end, setEnd] = useState<{
    kind: 'assignment' | 'mission';
    id: string;
    label: string;
    reason: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (card && section)
      document.getElementById(`fiche-${section}`)?.scrollIntoView({ block: 'start' });
  }, [card, section]);

  async function capture(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      toast('pending', done);
      return true;
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
      return false;
    } finally {
      setBusy(false);
    }
  }
  const isOwner = card?.viewerRole === 'owner' || card?.viewerRole === 'partner';
  const rows = permissions.MATRIX;
  const domains = [...new Set(rows.map((r) => r.domain))];
  const roleKey = (card?.role === 'partner' ? 'owner' : (card?.role ?? 'waiter')) as
    'owner' | 'head_manager' | 'manager' | 'waiter';
  const cellOf = (key: string) => rows.find((r) => r.key === key)?.roles[roleKey] ?? '';
  const actionOf = (key: string) => rows.find((r) => r.key === key)?.action ?? key;

  return (
    <AppShell title="Fiche employé">
      <div className="nx-stack nx-stack--lg">
        <div>
          <Button variant="ghost" icon="arrowLeft" onClick={() => history.back()}>
            Retour à l’équipe
          </Button>
        </div>
        <PendingStrip types={TEAM_OPS} />
        {error && !card && (
          <Banner tone={error === 'offline' ? 'offline' : 'error'} title="Lecture impossible">
            {error === 'offline' ? 'La fiche s’affiche avec le réseau.' : error}
          </Banner>
        )}
        {!card ? (
          !error && <Skeleton />
        ) : (
          <>
            <header className="nx-row nx-row--wrap" style={{ gap: 16, alignItems: 'center' }}>
              <Avatar name={plainName(card.name)} />
              <div className="nx-stack nx-stack--sm" style={{ flex: '1 1 240px' }}>
                <h1 className="nx-title" style={{ margin: 0 }}>
                  {plainName(card.name)}
                </h1>
                <span className="nx-muted">
                  {roleName(card.role)} · <StatusDot s={card.status} />
                </span>
              </div>
              <ActionMenu
                label={`Actions pour ${plainName(card.name)}`}
                actions={dlg
                  .actions({ kind: 'member', id: card.memberId, ...card })
                  .filter((a) => a.label !== 'Consulter la fiche')}
              />
            </header>
            <div className="nx-split">
              <Card title="Informations">
                <dl className="nx-kv">
                  <dt>Téléphone</dt>
                  <dd>{card.phone}</dd>
                  <dt>Dans l’établissement depuis</dt>
                  <dd>{dateText(card.joinedAt)}</dd>
                  {card.leftAt && (
                    <>
                      <dt>Désactivé le</dt>
                      <dd>
                        {dateText(card.leftAt)}
                        {card.leftReason ? ` · « ${card.leftReason} »` : ''}
                      </dd>
                    </>
                  )}
                </dl>
              </Card>
              <div className="nx-split__detail">
                <Card
                  title={<span id="fiche-affectations">Affectations</span>}
                  action={
                    card.status === 'active' && cfg ? (
                      <Button
                        variant="secondary"
                        icon="plus"
                        onClick={() => setAssign({ locationId: '', reason: '' })}
                      >
                        Affecter
                      </Button>
                    ) : undefined
                  }
                >
                  {card.assignments.length === 0 && card.missions.length === 0 ? (
                    <p className="nx-subtle">Aucune affectation ni mission en cours.</p>
                  ) : (
                    <ul className="nx-list">
                      {card.assignments.map((a) => (
                        <li key={a.id}>
                          <ListItem
                            icon={<Icon name="box" />}
                            title={a.counter ? `${a.counter} · ${a.location}` : a.location}
                            subtitle={`Depuis le ${dateText(a.since)}`}
                            end={
                              <Button
                                variant="ghost"
                                onClick={() =>
                                  setEnd({
                                    kind: 'assignment',
                                    id: a.id,
                                    label: a.location,
                                    reason: '',
                                  })
                                }
                              >
                                Retirer
                              </Button>
                            }
                          />
                        </li>
                      ))}
                      {card.missions.map((m) => (
                        <li key={m.id}>
                          <ListItem
                            icon={<Icon name="clock" />}
                            title={`Mission : ${MISSION[m.kind] ?? m.kind}`}
                            subtitle={
                              m.until ? `Jusqu’au ${dateTimeText(m.until)}` : 'Sans échéance'
                            }
                            end={
                              <Button
                                variant="ghost"
                                onClick={() =>
                                  setEnd({
                                    kind: 'mission',
                                    id: m.id,
                                    label: MISSION[m.kind] ?? m.kind,
                                    reason: '',
                                  })
                                }
                              >
                                Terminer
                              </Button>
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
            </div>
            <Card
              title={<span id="fiche-droits">Droits ajustés</span>}
              action={
                isOwner && card.status === 'active' && card.role !== 'owner' ? (
                  <Button
                    variant="secondary"
                    icon="shield"
                    onClick={() => setAdjust({ key: '', effect: 'grant', reason: '' })}
                  >
                    Ajuster un droit
                  </Button>
                ) : undefined
              }
            >
              {card.adjustments.length === 0 ? (
                <p className="nx-subtle">
                  Aucun ajustement : les droits sont ceux du rôle « {roleName(card.role)} ».
                </p>
              ) : (
                <ul className="nx-list">
                  {card.adjustments.map((a) => (
                    <li key={a.key + a.effect}>
                      <ListItem
                        icon={<Icon name="shield" />}
                        title={actionOf(a.key)}
                        subtitle={`« ${a.reason} »${a.until ? ` · jusqu’au ${dateTimeText(a.until)}` : ''}`}
                        end={
                          <Badge tone={a.effect === 'grant' ? 'confirmed' : 'pending'}>
                            {a.effect === 'grant' ? 'Accordé' : 'Restreint'}
                          </Badge>
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
      </div>
      {dlg.dialogs}
      <ConfirmDialog
        open={assign !== null}
        icon="box"
        title="Affecter à un emplacement"
        confirmLabel="Affecter"
        busy={busy}
        confirmDisabled={!assign?.locationId}
        onCancel={() => setAssign(null)}
        onConfirm={() => {
          if (!card || !assign?.locationId) return;
          void capture(
            () =>
              svc.capture('stock.assign', {
                assignmentId: uuidv7(),
                memberId: card.memberId,
                locationId: assign.locationId,
                validFrom: new Date().toISOString(),
                ...(assign.reason.trim() ? { reason: assign.reason.trim() } : {}),
              }),
            'Affectation envoyée',
          ).then((ok) => ok && setAssign(null));
        }}
      >
        {assign && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <SelectField
              label="Emplacement"
              value={assign.locationId}
              onChange={(locationId) => setAssign({ ...assign, locationId })}
              options={[
                { value: '', label: 'Choisir…' },
                ...(cfg?.locations ?? [])
                  .filter((l) => l.active)
                  .map((l) => ({ value: l.id, label: l.name })),
              ]}
            />
            <TextAreaField
              label="Motif (facultatif)"
              value={assign.reason}
              onValue={(reason) => setAssign({ ...assign, reason })}
              maxLength={500}
            />
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={end !== null}
        icon="x"
        title={
          end
            ? `${end.kind === 'mission' ? 'Terminer la mission' : 'Retirer l’affectation'} · ${end.label}`
            : ''
        }
        confirmLabel="Confirmer"
        busy={busy}
        confirmDisabled={!end || end.reason.trim().length < 3}
        onCancel={() => setEnd(null)}
        onConfirm={() => {
          if (!end) return;
          void capture(
            () =>
              end.kind === 'mission'
                ? svc.capture('mission.end', { missionId: end.id, reason: end.reason.trim() })
                : svc.capture('stock.assignment_end', {
                    assignmentId: end.id,
                    reason: end.reason.trim(),
                  }),
            'Fin envoyée',
          ).then((ok) => ok && setEnd(null));
        }}
      >
        {end && (
          <TextAreaField
            label="Motif"
            value={end.reason}
            onValue={(reason) => setEnd({ ...end, reason })}
            maxLength={500}
          />
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={adjust !== null}
        icon="shield"
        title="Ajuster un droit"
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={!adjust?.key || adjust.reason.trim().length < 3}
        onCancel={() => setAdjust(null)}
        onConfirm={() => {
          if (!card || !adjust?.key) return;
          void capture(
            () =>
              svc.capture('permission.adjust', {
                adjustmentId: uuidv7(),
                memberId: card.memberId,
                permissionKey: adjust.key,
                effect: adjust.effect,
                validFrom: new Date().toISOString(),
                reason: adjust.reason.trim(),
              }),
            'Ajustement envoyé',
          ).then((ok) => ok && setAdjust(null));
        }}
      >
        {adjust && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <div className="nx-select">
              <label className="nx-select__label" htmlFor="nx-adjust-key">
                Droit
              </label>
              <div className="nx-select__box">
                <select
                  id="nx-adjust-key"
                  value={adjust.key}
                  onChange={(e) => setAdjust({ ...adjust, key: e.target.value })}
                >
                  <option value="">Choisir…</option>
                  {domains.map((d) => (
                    <optgroup key={d} label={d}>
                      {rows
                        .filter((r) => r.domain === d)
                        .map((r) => (
                          <option key={r.key} value={r.key}>
                            {r.action}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
                <Icon name="chevronDown" size={18} />
              </div>
            </div>
            {adjust.key && (
              <p className="nx-field__hint">
                Pour le rôle « {roleName(card?.role ?? null)} » : {cellOf(adjust.key) || '—'}. Un
                ajustement ne dépasse jamais le plafond du rôle (D14).
              </p>
            )}
            <Segmented
              label="Effet"
              value={adjust.effect}
              onChange={(effect) => setAdjust({ ...adjust, effect })}
              options={[
                { value: 'grant', label: 'Accorder' },
                { value: 'restrict', label: 'Restreindre' },
              ]}
            />
            <TextAreaField
              label="Motif"
              value={adjust.reason}
              onValue={(reason) => setAdjust({ ...adjust, reason })}
              maxLength={500}
            />
          </div>
        )}
      </ConfirmDialog>
    </AppShell>
  );
}
