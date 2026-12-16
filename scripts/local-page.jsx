import { renderToStaticMarkup } from 'react-dom/server';
import RootLayout, { metadata, viewport } from '../app/layout';
import Home from '../app/page';

// The wall's browser code owns the DOM after the initial render.
// Start the same module as WallClient without requiring React hydration.
export async function renderPage(searchParams) {
  const page = await Home({ searchParams: Promise.resolve(Object.fromEntries(searchParams)) });
  return '<!doctype html>' + renderToStaticMarkup(
    <RootLayout>
      <meta charSet="utf-8" />
      <meta name="viewport" content={`width=${viewport.width}, initial-scale=${viewport.initialScale}, interactive-widget=${viewport.interactiveWidget}`} />
      <title>{metadata.title}</title>
      <meta name="description" content={metadata.description} />
      <link rel="icon" href={metadata.icons.icon} />
      <link rel="stylesheet" href="/_local.css" precedence="base" />
      {page}
      <script type="module" src="/wall.js" data-wallpress="true" />
    </RootLayout>
  );
}
