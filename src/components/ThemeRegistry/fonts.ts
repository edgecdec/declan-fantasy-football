// Self-hosted rather than next/font/google, so a build never has to reach Google's servers.
import './roboto.css';

/** The faces in roboto.css, and the metric-matched fallback shown until they load. */
export const ROBOTO_FONT_FAMILY = "'Roboto', 'Roboto Fallback'";

/** Nearly every page's text is latin, so this face is fetched before the CSS asks for it. */
export const ROBOTO_LATIN_URL = '/fonts/roboto/roboto-latin-ce62453a.woff2';
