/**
 * Who is responsible for the personal information the site collects (POPIA s18), and what each email list
 * is for, in one place: the privacy page, every sign-up form and the release checks read from here, so a
 * form can never promise something the privacy page does not say. Pure; unit-tested.
 */

export interface ResponsibleParty {
  /** The person or organisation responsible for the information (POPIA's "responsible party"). */
  name: string;
  /** A postal or email address where they can be reached. */
  contact: string;
}

type Env = Record<string, string | undefined>;

/** From PUBLIC_RESPONSIBLE_PARTY and PUBLIC_RESPONSIBLE_CONTACT; null unless both are set. */
export function responsibleParty(env: Env): ResponsibleParty | null {
  const name = env.PUBLIC_RESPONSIBLE_PARTY?.trim();
  const contact = env.PUBLIC_RESPONSIBLE_CONTACT?.trim();
  return name && contact ? { name, contact } : null;
}

/** Where sign-ups go: a form endpoint (PUBLIC_SIGNUP_URL) or an inbox (PUBLIC_SIGNUP_EMAIL); null when neither is set. */
export type SignupTarget = { kind: "form"; url: string } | { kind: "email"; address: string };

/**
 * The sign-up target for a build. With neither variable set the site collects no personal information at
 * all: no sign-up box is rendered anywhere, and no placeholder address is ever printed.
 */
export function signupTarget(env: Env): SignupTarget | null {
  const url = env.PUBLIC_SIGNUP_URL?.trim();
  if (url) return { kind: "form", url };
  const address = env.PUBLIC_SIGNUP_EMAIL?.trim();
  if (address && !/\.invalid$/i.test(address)) return { kind: "email", address };
  return null;
}

/**
 * The party for a build. A build that collects email addresses (a sign-up target is set) fails without a
 * named responsible party: POPIA s18 needs the name and address at collection. A build that collects
 * nothing needs no party and never fails here, so truth fixes can ship before the owner names one.
 */
export function requireResponsibleParty(env: Env): ResponsibleParty | null {
  const p = responsibleParty(env);
  if (!p && signupTarget(env))
    throw new Error(
      "A sign-up target (PUBLIC_SIGNUP_URL or PUBLIC_SIGNUP_EMAIL) is set but PUBLIC_RESPONSIBLE_PARTY or PUBLIC_RESPONSIBLE_CONTACT is not: the privacy page must name the responsible party (POPIA s18) before any address is collected.",
    );
  return p;
}

export type ListKey = "alerts";

/** What each list is for, word for word on the form and the privacy page. */
export const SIGNUP_LISTS: Record<
  ListKey,
  { name: string; purpose: string; forArea: (area: string, region: string) => string }
> = {
  alerts: {
    name: "Quarterly area figures",
    purpose:
      "One email each quarter, when SAPS publishes new crime figures: what changed in your city or province, with the line for the area you signed up from. Nothing else.",
    forArea: (area, region) =>
      `One email each quarter, when SAPS publishes new crime figures: what changed in ${region}, with ${area}'s line in it. Nothing else.`,
  },
};
