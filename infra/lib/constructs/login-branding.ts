import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CfnManagedLoginBranding } from 'aws-cdk-lib/aws-cognito';
import type { Construct } from 'constructs';
import { REPO_ROOT } from './node-function.js';

/**
 * #54, #111: managed login's look (each client has its own branding, the same for both), in the web app's colours
 * (apps/web/src/styles/tokens.css). Managed login takes `RRGGBBAA` colours and fills in every
 * setting left out with its own default. #910: day and night, as the web app (the night tokens of
 * tokens.css), following the browser's own setting: the page is on Cognito's domain, so it can't
 * see the site's toggle. Fonts can't be changed there.
 */
const ink = '1b1a18ff';
const inkSoft = '2d2b27ff';
const white = 'ffffffff';
const paper = 'faf8f3ff';
const paperDeep = 'f0ece3ff';
const muted = '706d66ff';
const line = '1b1a181f'; // ink at 12%
const lineSoft = '1b1a1814'; // ink at 8%
const lineStrong = '1b1a183d'; // ink at 24%
const green = '2f9e77ff';
const greenInk = '23795bff';
const greenSoft = 'ccebdcff';
const dangerInk = '9c4028ff';
const dangerWash = 'fdf0ebff';
// The page background's soft shapes only (#440: `loginBackgroundSvg`), not settings colours.
const orangeSoft = 'ffd5c6ff';
const blueSoft = 'd9def8ff';

// #910: night, from tokens.css's `[data-mode="night"]`.
const night = {
  paper: '121110ff',
  paperDeep: '1a1916ff',
  ink: 'f3efe6ff',
  inkSoft: 'ddd8cdff',
  surface: '22201dff',
  muted: 'aaa59aff',
  line: 'ffffff1f', // white at 12%
  lineSoft: 'ffffff14', // white at 8%
  lineStrong: 'ffffff3d', // white at 24%
  green: '2f9e77ff',
  greenInk: '74d8acff',
  greenSoft: '1d3a2eff',
  dangerInk: 'ff9f80ff',
  dangerWash: '3e2220ff', // orange-soft at night
  orangeSoft: '3e2220ff',
  blueSoft: '232a4aff',
};

export const LOGIN_BRANDING_SETTINGS = {
  categories: {
    global: {
      colorSchemeMode: 'DYNAMIC',
      pageHeader: { enabled: false },
      pageFooter: { enabled: false },
      spacingDensity: 'REGULAR',
    },
    // No stock password and email pictures: the logo says whose page this is.
    form: { displayGraphics: false, languageSelector: { enabled: false } },
  },
  componentClasses: {
    buttons: { borderRadius: 24.0 },
    input: {
      lightMode: {
        defaults: { backgroundColor: white, borderColor: lineStrong },
        placeholderColor: muted,
      },
      darkMode: {
        defaults: { backgroundColor: night.surface, borderColor: night.lineStrong },
        placeholderColor: night.muted,
      },
      borderRadius: 13.0,
    },
    inputLabel: { lightMode: { textColor: ink }, darkMode: { textColor: night.ink } },
    inputDescription: {
      lightMode: { textColor: muted },
      darkMode: { textColor: night.muted },
    },
    link: {
      lightMode: { defaults: { textColor: greenInk }, hover: { textColor: ink } },
      darkMode: { defaults: { textColor: night.greenInk }, hover: { textColor: night.ink } },
    },
    focusState: { lightMode: { borderColor: green }, darkMode: { borderColor: night.green } },
    divider: {
      lightMode: { borderColor: lineSoft },
      darkMode: { borderColor: night.lineSoft },
    },
    optionControls: {
      lightMode: {
        defaults: { backgroundColor: white, borderColor: lineStrong },
        selected: { backgroundColor: ink, foregroundColor: white },
      },
      darkMode: {
        defaults: { backgroundColor: night.surface, borderColor: night.lineStrong },
        selected: { backgroundColor: night.ink, foregroundColor: night.paper },
      },
    },
    dropDown: {
      lightMode: {
        defaults: { itemBackgroundColor: white },
        hover: { itemBackgroundColor: paperDeep, itemBorderColor: lineStrong, itemTextColor: ink },
        match: { itemBackgroundColor: greenSoft, itemTextColor: ink },
      },
      darkMode: {
        defaults: { itemBackgroundColor: night.surface },
        hover: {
          itemBackgroundColor: night.paperDeep,
          itemBorderColor: night.lineStrong,
          itemTextColor: night.ink,
        },
        match: { itemBackgroundColor: night.greenSoft, itemTextColor: night.ink },
      },
      borderRadius: 13.0,
    },
    statusIndicator: {
      lightMode: {
        success: { backgroundColor: greenSoft, borderColor: greenInk, indicatorColor: greenInk },
        error: { backgroundColor: dangerWash, borderColor: dangerInk, indicatorColor: dangerInk },
      },
      darkMode: {
        success: {
          backgroundColor: night.greenSoft,
          borderColor: night.greenInk,
          indicatorColor: night.greenInk,
        },
        error: {
          backgroundColor: night.dangerWash,
          borderColor: night.dangerInk,
          indicatorColor: night.dangerInk,
        },
      },
    },
  },
  components: {
    // #440: the landing hero's soft shapes behind the form (`loginBackgroundSvg`). Phones show
    // the form full-screen, so only wider screens see them.
    pageBackground: {
      lightMode: { color: paper },
      darkMode: { color: night.paper },
      image: { enabled: true },
    },
    pageText: {
      lightMode: { headingColor: ink, bodyColor: inkSoft, descriptionColor: muted },
      darkMode: {
        headingColor: night.ink,
        bodyColor: night.inkSoft,
        descriptionColor: night.muted,
      },
    },
    form: {
      lightMode: { backgroundColor: white, borderColor: line },
      darkMode: { backgroundColor: night.surface, borderColor: night.line },
      borderRadius: 21.0,
      backgroundImage: { enabled: false },
      logo: { enabled: true, location: 'CENTER', position: 'TOP', formInclusion: 'IN' },
    },
    primaryButton: {
      lightMode: {
        defaults: { backgroundColor: ink, textColor: white },
        hover: { backgroundColor: inkSoft, textColor: white },
        active: { backgroundColor: inkSoft, textColor: white },
        disabled: { backgroundColor: paperDeep, borderColor: paperDeep },
      },
      darkMode: {
        defaults: { backgroundColor: night.ink, textColor: night.paper },
        hover: { backgroundColor: night.inkSoft, textColor: night.paper },
        active: { backgroundColor: night.inkSoft, textColor: night.paper },
        disabled: { backgroundColor: night.paperDeep, borderColor: night.paperDeep },
      },
    },
    secondaryButton: {
      lightMode: {
        defaults: { backgroundColor: white, borderColor: lineStrong, textColor: ink },
        hover: { backgroundColor: paperDeep, borderColor: lineStrong, textColor: ink },
        active: { backgroundColor: paperDeep, borderColor: ink, textColor: ink },
      },
      darkMode: {
        defaults: {
          backgroundColor: night.surface,
          borderColor: night.lineStrong,
          textColor: night.ink,
        },
        hover: {
          backgroundColor: night.paperDeep,
          borderColor: night.lineStrong,
          textColor: night.ink,
        },
        active: { backgroundColor: night.paperDeep, borderColor: night.ink, textColor: night.ink },
      },
    },
    alert: {
      lightMode: { error: { backgroundColor: dangerWash, borderColor: dangerInk } },
      darkMode: { error: { backgroundColor: night.dangerWash, borderColor: night.dangerInk } },
      borderRadius: 13.0,
    },
    favicon: { enabledTypes: ['SVG'] },
  },
};

/** The web app's mark, as the form's logo and the tab's icon; #910 at night, its light version (JD in cream). */
const MARK = join(REPO_ROOT, 'apps/web/public/jobdeputy-mark.svg');
const MARK_NIGHT = join(REPO_ROOT, 'apps/web/public/jobdeputy-mark-light.svg');

/**
 * Managed login checks uploaded SVGs and refuses `role` and `aria-*` on the root `<svg>` and
 * filter effects such as `feDropShadow` ("not allowed"). It shows the logo as a plain image, so
 * the copy for it drops those and the mark's two faint shadows; the artwork is unchanged.
 */
export function brandingSvg(svg: string): string {
  return svg
    .replace(/<svg\b[^>]*>/, (root) => root.replace(/\s+(?:role|aria-[a-z]+)="[^"]*"/g, ''))
    .replace(/\s+data-[a-z-]+="[^"]*"/g, '')
    .replace(/<filter\b[\s\S]*?<\/filter>\s*/g, '')
    .replace(/\s+filter="[^"]*"/g, '');
}

/** A soft shape: the colour, fading out from the middle (managed login refuses filters, so no blur). */
function softShape(id: string, colour: string): string {
  return (
    `<radialGradient id="${id}"><stop offset="0" stop-color="#${colour}" stop-opacity=".9"/>` +
    `<stop offset=".6" stop-color="#${colour}" stop-opacity=".55"/>` +
    `<stop offset="1" stop-color="#${colour}" stop-opacity="0"/></radialGradient>`
  );
}

/**
 * #440: the page background, the landing hero's soft shapes on paper (tokens.css: orange-soft top
 * right, green-soft bottom right, blue-soft bottom left). It covers the page, cropped to fit.
 */
export function loginBackgroundSvg(mode: 'day' | 'night' = 'day'): string {
  const hex = (colour: string) => colour.slice(0, 6);
  const c =
    mode === 'night'
      ? {
          orange: night.orangeSoft,
          green: night.greenSoft,
          blue: night.blueSoft,
          paper: night.paper,
        }
      : { orange: orangeSoft, green: greenSoft, blue: blueSoft, paper };
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">' +
    `<defs>${softShape('o', hex(c.orange))}${softShape('g', hex(c.green))}${softShape('b', hex(c.blue))}</defs>` +
    `<rect width="1600" height="1000" fill="#${hex(c.paper)}"/>` +
    '<circle cx="1390" cy="150" r="420" fill="url(#o)"/>' +
    '<circle cx="1250" cy="980" r="380" fill="url(#g)"/>' +
    '<circle cx="180" cy="900" r="420" fill="url(#b)"/>' +
    '</svg>'
  );
}

/** The favicon must be square: pads the shorter side of the `viewBox`, keeping the art centred. */
export function squareSvg(svg: string): string {
  const box = /viewBox="([^"]+)"/.exec(svg);
  const numbers =
    box?.[1]
      ?.trim()
      .split(/[\s,]+/)
      .map(Number) ?? [];
  if (!box || numbers.length !== 4 || numbers.some((n) => !Number.isFinite(n))) {
    throw new Error('The mark needs a viewBox of four numbers to square its favicon');
  }
  const [minX, minY, width, height] = numbers as [number, number, number, number];
  const side = Math.max(width, height);
  const square = `${minX - (side - width) / 2} ${minY - (side - height) / 2} ${side} ${side}`;
  return svg.replace(box[0], `viewBox="${square}"`);
}

export function loginBranding(
  scope: Construct,
  id: string,
  props: { userPoolId: string; clientId: string },
): CfnManagedLoginBranding {
  const mark = brandingSvg(readFileSync(MARK, 'utf8'));
  const markNight = brandingSvg(readFileSync(MARK_NIGHT, 'utf8'));
  const asset = (category: string, svg: string, colorMode: 'LIGHT' | 'DARK' = 'LIGHT') => ({
    category,
    colorMode,
    extension: 'SVG',
    bytes: Buffer.from(svg).toString('base64'),
  });
  return new CfnManagedLoginBranding(scope, id, {
    userPoolId: props.userPoolId,
    clientId: props.clientId,
    useCognitoProvidedValues: false,
    settings: LOGIN_BRANDING_SETTINGS,
    assets: [
      asset('FORM_LOGO', mark),
      asset('FAVICON_SVG', squareSvg(mark)),
      asset('PAGE_BACKGROUND', loginBackgroundSvg()),
      asset('FORM_LOGO', markNight, 'DARK'),
      asset('FAVICON_SVG', squareSvg(mark), 'DARK'),
      asset('PAGE_BACKGROUND', loginBackgroundSvg('night'), 'DARK'),
    ],
  });
}
