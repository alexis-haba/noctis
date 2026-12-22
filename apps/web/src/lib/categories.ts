// D73 : catégories et sous-catégories facultatives dans les filtres et recherches. Une seule rangée de
// filtres : les sous-catégories d'une catégorie n'apparaissent qu'une fois celle-ci choisie, juste après
// elle. Calcul local et immédiat, sans appel réseau : la prise de commande n'est jamais ralentie.

export interface Categorized {
  category: string;
  subcategory?: string | null | undefined;
}

const SEP = ' / ';
/** Valeur d'un filtre : « Vins » ou « Vins / Vermouth ». */
export const subKey = (category: string, sub: string) => `${category}${SEP}${sub}`;

export function inCategory(i: Categorized, selected: string): boolean {
  if (selected === 'all') return true;
  if (i.category === selected) return true;
  return !!i.subcategory && subKey(i.category, i.subcategory) === selected;
}

/** Texte cherché : la sous-catégorie compte comme la catégorie. */
export const categoryText = (i: Categorized) =>
  `${i.category} ${i.subcategory ?? ''}`.toLowerCase();

/** Libellé affiché : « Vins · Vermouth ». */
export const categoryLabel = (i: Categorized) =>
  i.subcategory ? `${i.category} · ${i.subcategory}` : i.category;

/**
 * Puces d'une rangée : les catégories présentes, et les sous-catégories de la catégorie choisie insérées
 * juste après elle.
 */
export function categoryChips(
  items: readonly Categorized[],
  selected: string,
  categories: readonly string[],
) {
  const open = selected.includes(SEP) ? selected.slice(0, selected.indexOf(SEP)) : selected;
  return categories.flatMap((c) => {
    const own = items.filter((i) => i.category === c);
    const chip = { value: c, label: c, count: own.length };
    if (c !== open) return [chip];
    const subs = [...new Set(own.map((i) => i.subcategory).filter((x): x is string => !!x))].sort(
      (a, b) => a.localeCompare(b, 'fr'),
    );
    return [
      chip,
      ...subs.map((sub) => ({
        value: subKey(c, sub),
        label: `› ${sub}`,
        count: own.filter((i) => i.subcategory === sub).length,
      })),
    ];
  });
}
