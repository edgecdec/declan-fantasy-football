import localFont from 'next/font/local';
// Every other subset, and the fallback face. See the note at the top of the file.
import './roboto.css';

/*
 * Roboto, self-hosted rather than fetched by next/font/google, so a build never has to reach
 * Google's servers.
 *
 * Latin goes through next/font/local because that keeps the preload next/font/google emitted:
 * almost every page is all latin. The four weights are separate faces over the one variable
 * file, as they were, so a weight of 600 still resolves to the 700 face.
 */
const robotoLatin = localFont({
  src: [
    { path: './fonts/roboto-latin-ce62453a.woff2', weight: '300', style: 'normal' },
    { path: './fonts/roboto-latin-ce62453a.woff2', weight: '400', style: 'normal' },
    { path: './fonts/roboto-latin-ce62453a.woff2', weight: '500', style: 'normal' },
    { path: './fonts/roboto-latin-ce62453a.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  // The fallback face is declared in roboto.css with the metrics next/font/google used.
  adjustFontFallback: false,
  declarations: [
    { prop: 'font-stretch', value: '100%' },
    { prop: 'unicode-range', value: 'U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
  ],
});

/**
 * Latin first, then the other subsets (family Roboto in roboto.css), then the metric-matched
 * fallback shown until they load. Each character resolves to the same face as it did when all
 * nine subsets were one family.
 */
export const ROBOTO_FONT_FAMILY = `${robotoLatin.style.fontFamily}, 'Roboto', 'Roboto Fallback'`;
