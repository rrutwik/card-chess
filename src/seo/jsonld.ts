import { SITE_NAME, SITE_URL } from './routes';
import { HOW_TO_PLAY_DESCRIPTION, HOW_TO_PLAY_NAME, TURN_STEPS } from './howto';

type JsonLd = Record<string, unknown>;

const ATTR = 'data-seo-jsonld';

/** Replaces every route-level JSON-LD block with `blocks` (the static ones in index.html are untouched). */
export function setRouteJsonLd(blocks: JsonLd[]): void {
  document.head.querySelectorAll(`script[${ATTR}]`).forEach((el) => el.remove());
  for (const block of blocks) {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.setAttribute(ATTR, '');
    script.textContent = JSON.stringify(block);
    document.head.appendChild(script);
  }
}

export function breadcrumbJsonLd(trail: { name: string; path: string }[]): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${SITE_URL}${item.path === '/' ? '/' : item.path}`,
    })),
  };
}

/** HowTo for the turn steps on /how-to-play, built from the same list the page renders. */
export function howToPlayJsonLd(): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: HOW_TO_PLAY_NAME,
    description: HOW_TO_PLAY_DESCRIPTION,
    step: TURN_STEPS.map((step, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      name: step.name,
      text: step.text,
    })),
  };
}

/** JSON-LD blocks for a given path, or [] when the page has none. */
export function jsonLdForPath(path: string): JsonLd[] {
  if (path === '/how-to-play') {
    return [
      breadcrumbJsonLd([
        { name: SITE_NAME, path: '/' },
        { name: 'How to Play', path: '/how-to-play' },
      ]),
      howToPlayJsonLd(),
    ];
  }
  if (path === '/play') {
    return [
      breadcrumbJsonLd([
        { name: SITE_NAME, path: '/' },
        { name: 'Play', path: '/play' },
      ]),
    ];
  }
  if (path === '/privacy-policy') {
    return [
      breadcrumbJsonLd([
        { name: SITE_NAME, path: '/' },
        { name: 'Privacy Policy', path: '/privacy-policy' },
      ]),
    ];
  }
  return [];
}
