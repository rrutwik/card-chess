import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { HomePage } from './pages/HomePage';
import { HowToPlayPage } from './pages/HowToPlayPage';
import { PlayPage } from './pages/PlayPage';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage';
import { jsonLdForPath } from './seo/jsonld';
import { NOT_FOUND_SEO, ROUTE_SEO, SITE_URL } from './seo/routes';

export interface PrerenderedPage {
  path: string;
  url: string;
  title: string;
  description: string;
  indexable: boolean;
  canonical: boolean;
  lastmod: string;
  changefreq: string;
  priority: string;
  html: string;
  schemas: Record<string, unknown>[];
}

export function listRoutes(): string[] {
  return Object.entries(ROUTE_SEO)
    .filter(([, cfg]) => cfg.indexable)
    .map(([route]) => route);
}

function renderWithProviders(path: string, element: React.ReactElement): string {
  return renderToString(
    <ThemeProvider>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export function render(path: string): PrerenderedPage {
  const seo = ROUTE_SEO[path];
  if (!seo || !seo.indexable) {
    throw new Error(`prerender: unsupported or non-indexable route ${path}`);
  }

  let element: React.ReactElement;
  switch (path) {
    case '/':
      element = <HomePage />;
      break;
    case '/how-to-play':
      element = <HowToPlayPage />;
      break;
    case '/play':
      element = <PlayPage />;
      break;
    case '/privacy-policy':
      element = <PrivacyPolicyPage />;
      break;
    default:
      throw new Error(`prerender: no component mapped for ${path}`);
  }

  return {
    path,
    url: `${SITE_URL}${path === '/' ? '/' : path}`,
    title: seo.title,
    description: seo.description,
    indexable: seo.indexable,
    canonical: seo.canonical,
    lastmod: seo.lastmod || '2026-12-03',
    changefreq: seo.changefreq || 'monthly',
    priority: seo.priority || '0.5',
    html: renderWithProviders(path, element),
    schemas: jsonLdForPath(path),
  };
}

export function renderNotFound(): PrerenderedPage {
  return {
    path: '/404',
    url: `${SITE_URL}/404`,
    title: NOT_FOUND_SEO.title,
    description: NOT_FOUND_SEO.description,
    indexable: false,
    canonical: false,
    lastmod: '2026-12-03',
    changefreq: 'yearly',
    priority: '0.0',
    // Empty on purpose. Cloudflare Pages serves this file (with a 404 status) for every URL that has
    // no prerendered page, including real app routes such as /game/:id, /games and /history. The app
    // boots from this shell and renders the right screen, so putting "page not found" markup here
    // would flash on those routes. Google only needs the 404 status plus noindex.
    html: '',
    schemas: [],
  };
}
