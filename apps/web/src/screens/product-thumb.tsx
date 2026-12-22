// D66 : vignette de produit — photo du club, sinon illustration de la bibliothèque, sinon vignette
// typographique (initiales, teinte par catégorie). Aucune image de marque inventée.
import type { CSSProperties } from 'react';
import { usePhoto, type PhotoSource } from '../lib/photo.ts';

export function ProductThumb({
  name,
  category,
  photo,
  small,
}: {
  name: string;
  category: string;
  photo?: PhotoSource | null | undefined;
  /** Vignette carrée de 44 px (listes) ; sinon tuile de la vente directe. */
  small?: boolean;
}) {
  const url = usePhoto(photo);
  const initials = name
    .split(/\s+/)
    .filter((w) => /^[A-Za-zÀ-ÿ]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  let h = 0;
  for (const c of category) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span
      className={small ? 'nx-ptile nx-ptile--sm' : 'nx-ptile'}
      style={{ '--nx-hue': String(h) } as CSSProperties}
      aria-hidden
      data-photo={url ? 'image' : 'initiales'}
    >
      {url ? <img src={url} alt="" draggable={false} /> : initials}
    </span>
  );
}
