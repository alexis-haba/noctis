// Établissements fictifs D31 (Le Baobab, Prestige Club, Club Horizon) : données de référence déterministes.
// Volumes de test, pas des limites commerciales. Aucune donnée réelle : numéros fictifs, comptes de démonstration.
import { createHash } from 'node:crypto';

const BASE_MS = Date.UTC(2026, 0, 1);

/** UUIDv7 déterministe : instant fixe + 74 bits dérivés du nom (reproductible d'un seed à l'autre). */
export function detId(name: string): string {
  const h = createHash('sha256').update(name).digest();
  const ts = BigInt(BASE_MS).toString(16).padStart(12, '0');
  const randA = (h.readUInt16BE(0) & 0x0fff).toString(16).padStart(3, '0');
  const randB = ((h.readUInt16BE(2) & 0x3fff) | 0x8000).toString(16).padStart(4, '0');
  const tail = h.subarray(4, 10).toString('hex');
  return `${ts.slice(0, 8)}-${ts.slice(8, 12)}-7${randA}-${randB}-${tail}`;
}

export type Role = 'owner' | 'partner' | 'head_manager' | 'manager' | 'waiter';

export interface FxPerson {
  key: string;
  accountId: string;
  name: string;
  /** Rôle descriptif dans les fixtures (« Gérant principal Le Baobab »), jamais affiché. */
  role: string;
  phone: string;
}

export interface FxProduct {
  key: string;
  id: string;
  formatId: string;
  name: string;
  category: string;
  priceFg: number;
  vipPriceFg: number;
  unitCostFg: number;
  /** Stock initial par comptoir et au magasin (en unités). */
  initialCounter: number;
  initialStoreroom: number;
}

export interface FxClub {
  key: 'baobab' | 'prestige' | 'horizon';
  id: string;
  name: string;
  entryRegime: 'free' | 'paid';
  plan: 'standard' | 'pro';
  members: { id: string; person: FxPerson; role: Role }[];
  owner: string;
  partners: string[];
  headManager: string;
  managers: string[];
  waiters: string[];
  /** Serveur en mission « magasin » permanente (S60). */
  storekeeper: string;
  areas: { id: string; name: string; vip: boolean }[];
  vipSectionId: string;
  tables: { id: string; label: string; areaId: string; vip: boolean }[];
  counters: { id: string; name: string; shelfId: string; holder: string }[];
  storerooms: string[];
  safeId: string;
  mobileMoneyId: string;
  products: FxProduct[];
}

const CATALOG: Omit<FxProduct, 'id' | 'formatId'>[] = [
  {
    key: 'skol',
    name: 'Skol 65 cl',
    category: 'Bière',
    priceFg: 15_000,
    vipPriceFg: 20_000,
    unitCostFg: 8_500,
    initialCounter: 120,
    initialStoreroom: 600,
  },
  {
    key: 'guinness',
    name: 'Guinness 33 cl',
    category: 'Bière',
    priceFg: 20_000,
    vipPriceFg: 25_000,
    unitCostFg: 11_000,
    initialCounter: 96,
    initialStoreroom: 480,
  },
  {
    key: 'coca',
    name: 'Coca-Cola 33 cl',
    category: 'Soft',
    priceFg: 10_000,
    vipPriceFg: 15_000,
    unitCostFg: 4_500,
    initialCounter: 96,
    initialStoreroom: 480,
  },
  {
    key: 'eau',
    name: 'Eau minérale 50 cl',
    category: 'Soft',
    priceFg: 5_000,
    vipPriceFg: 10_000,
    unitCostFg: 2_000,
    initialCounter: 96,
    initialStoreroom: 480,
  },
  {
    key: 'redbull',
    name: 'Red Bull 25 cl',
    category: 'Énergisant',
    priceFg: 25_000,
    vipPriceFg: 30_000,
    unitCostFg: 14_000,
    initialCounter: 72,
    initialStoreroom: 360,
  },
  {
    key: 'malta',
    name: 'Malta Guinness',
    category: 'Soft',
    priceFg: 12_000,
    vipPriceFg: 15_000,
    unitCostFg: 6_000,
    initialCounter: 48,
    initialStoreroom: 240,
  },
  {
    key: 'jwblack',
    name: 'Johnnie Walker Black 70 cl',
    category: 'Spiritueux',
    priceFg: 900_000,
    vipPriceFg: 1_100_000,
    unitCostFg: 520_000,
    initialCounter: 6,
    initialStoreroom: 24,
  },
  {
    key: 'absolut',
    name: 'Absolut Vodka 70 cl',
    category: 'Spiritueux',
    priceFg: 650_000,
    vipPriceFg: 800_000,
    unitCostFg: 360_000,
    initialCounter: 6,
    initialStoreroom: 24,
  },
  {
    key: 'hennessy',
    name: 'Hennessy VS 70 cl',
    category: 'Spiritueux',
    priceFg: 1_200_000,
    vipPriceFg: 1_400_000,
    unitCostFg: 700_000,
    initialCounter: 4,
    initialStoreroom: 18,
  },
  {
    key: 'moet',
    name: 'Moët Impérial 75 cl',
    category: 'Champagne',
    priceFg: 1_500_000,
    vipPriceFg: 1_800_000,
    unitCostFg: 900_000,
    initialCounter: 4,
    initialStoreroom: 18,
  },
  {
    key: 'vin',
    name: 'Vin rouge 75 cl',
    category: 'Vin',
    priceFg: 250_000,
    vipPriceFg: 300_000,
    unitCostFg: 120_000,
    initialCounter: 8,
    initialStoreroom: 36,
  },
  {
    key: 'jus',
    name: 'Jus de fruits 1 L',
    category: 'Soft',
    priceFg: 30_000,
    vipPriceFg: 40_000,
    unitCostFg: 15_000,
    initialCounter: 24,
    initialStoreroom: 120,
  },
];

const SPECS = {
  baobab: {
    name: 'Le Baobab',
    counters: 1,
    waiters: 4,
    tables: 15,
    storerooms: 1,
    entry: 'free',
    plan: 'standard',
    partners: 0,
  },
  prestige: {
    name: 'Prestige Club',
    counters: 3,
    waiters: 15,
    tables: 60,
    storerooms: 1,
    entry: 'paid',
    plan: 'standard',
    partners: 0,
  },
  horizon: {
    name: 'Club Horizon',
    counters: 8,
    waiters: 50,
    tables: 200,
    storerooms: 2,
    entry: 'paid',
    plan: 'pro',
    partners: 2,
  },
} as const;

let phoneSeq = 0;
// Noms fictifs réalistes (prénom + nom guinéens courants), marqués « (fictif) » (D31) : l'interface salue
// par le prénom. Tirage déterministe : couples uniques jusqu'à 600 personnes.
const FIRST = [
  'Mamadou',
  'Fatoumata',
  'Ibrahima',
  'Aïssatou',
  'Alpha',
  'Mariama',
  'Ousmane',
  'Kadiatou',
  'Sékou',
  'Hawa',
  'Abdoulaye',
  'Djénabou',
  'Thierno',
  'Aminata',
  'Lansana',
  'Nènè',
  'Moussa',
  'Fanta',
  'Boubacar',
  'Mabinty',
  'Mohamed',
  'Oumou',
  'Amadou',
  'Saran',
  'Souleymane',
  'Bintou',
  'Kerfala',
  'Mbalia',
  'Facinet',
  'Rouguiatou',
] as const;
const LAST = [
  'Camara',
  'Diallo',
  'Sow',
  'Barry',
  'Sylla',
  'Condé',
  'Soumah',
  'Touré',
  'Keïta',
  'Kouyaté',
  'Bah',
  'Baldé',
  'Cissé',
  'Fofana',
  'Kaba',
  'Bangoura',
  'Konaté',
  'Doumbouya',
  'Traoré',
  'Kourouma',
] as const;
function fictiveName(n: number): string {
  const first = FIRST[n % FIRST.length] ?? 'Mamadou';
  const last = LAST[(n + Math.floor(n / FIRST.length)) % LAST.length] ?? 'Camara';
  return `${first} ${last} (fictif)`;
}

/** `role` décrit la personne dans les fixtures (lisibilité) ; le nom affiché est un nom réaliste. */
function person(key: string, role: string): FxPerson {
  phoneSeq++;
  // Numéros fictifs (plage +224 600 xx xx xx réservée aux tests NOCTIS).
  return {
    key,
    accountId: detId(`account:${key}`),
    name: fictiveName(phoneSeq - 1),
    role,
    phone: `+224600${String(phoneSeq).padStart(6, '0')}`,
  };
}

export interface Fixtures {
  people: FxPerson[];
  clubs: Record<FxClub['key'], FxClub>;
}

export function buildFixtures(): Fixtures {
  phoneSeq = 0;
  const people = new Map<string, FxPerson>();
  const get = (key: string, name: string) => {
    let p = people.get(key);
    if (!p) {
      p = person(key, name);
      people.set(key, p);
    }
    return p;
  };
  // D31 : même patron pour Prestige et Horizon ; un serveur commun au Baobab et au Prestige.
  const owners = {
    baobab: get('owner-baobab', 'Mamadou Baobab (fictif)'),
    prestige: get('owner-multi', 'Aïssatou Multi (fictif)'),
    horizon: get('owner-multi', 'Aïssatou Multi (fictif)'),
  };
  const shared = get('waiter-shared', 'Ibrahima Partagé (fictif)');
  const clubs = {} as Record<FxClub['key'], FxClub>;
  for (const key of ['baobab', 'prestige', 'horizon'] as const) {
    const s = SPECS[key];
    const clubId = detId(`club:${key}`);
    const mid = (k: string) => detId(`member:${key}:${k}`);
    const members: FxClub['members'] = [];
    const add = (p: FxPerson, role: Role) => {
      const id = mid(p.key);
      members.push({ id, person: p, role });
      return id;
    };
    const owner = add(owners[key], 'owner');
    const partners = Array.from({ length: s.partners }, (_, i) =>
      add(get(`partner-${key}-${i + 1}`, `Associé ${i + 1} ${s.name} (fictif)`), 'partner'),
    );
    const headManager = add(
      get(`gp-${key}`, `Gérant principal ${s.name} (fictif)`),
      'head_manager',
    );
    const managers = Array.from({ length: s.counters - 1 }, (_, i) =>
      add(get(`g-${key}-${i + 2}`, `Gérant comptoir ${i + 2} ${s.name} (fictif)`), 'manager'),
    );
    const waiters: string[] = [];
    for (let i = 1; i <= s.waiters; i++) {
      const shareThis = (key === 'baobab' || key === 'prestige') && i === 1;
      waiters.push(
        add(shareThis ? shared : get(`w-${key}-${i}`, `Serveur ${i} ${s.name} (fictif)`), 'waiter'),
      );
    }
    const areas = [
      { id: detId(`area:${key}:salle`), name: 'Salle', vip: false },
      { id: detId(`area:${key}:terrasse`), name: 'Terrasse', vip: false },
      { id: detId(`area:${key}:vip`), name: 'Espace VIP', vip: true },
    ];
    const [salle, terrasse, vipArea] = areas as [
      (typeof areas)[0],
      (typeof areas)[0],
      (typeof areas)[0],
    ];
    const tables = Array.from({ length: s.tables }, (_, i) => {
      // ~15 % des tables en VIP, le reste réparti entre salle et terrasse.
      const vip = i % 7 === 6;
      const area = vip ? vipArea : i % 2 === 0 ? salle : terrasse;
      return { id: detId(`table:${key}:${i + 1}`), label: `T${i + 1}`, areaId: area.id, vip };
    });
    const holders = [headManager, ...managers];
    const counters = Array.from({ length: s.counters }, (_, i) => ({
      id: detId(`counter:${key}:${i + 1}`),
      name: `Bar ${i + 1}`,
      shelfId: detId(`shelf:${key}:${i + 1}`),
      holder: holders[i] ?? headManager,
    }));
    const storerooms = Array.from({ length: s.storerooms }, (_, i) =>
      detId(`storeroom:${key}:${i + 1}`),
    );
    clubs[key] = {
      key,
      id: clubId,
      name: s.name,
      entryRegime: s.entry,
      plan: s.plan,
      members,
      owner,
      partners,
      headManager,
      managers,
      waiters,
      storekeeper: waiters[1] ?? headManager,
      areas,
      vipSectionId: detId(`vip:${key}`),
      tables,
      counters,
      storerooms,
      safeId: detId(`safe:${key}`),
      mobileMoneyId: detId(`momo:${key}`),
      products: CATALOG.map((c) => ({
        ...c,
        id: detId(`product:${key}:${c.key}`),
        formatId: detId(`format:${key}:${c.key}`),
      })),
    };
  }
  return { people: [...people.values()], clubs };
}
