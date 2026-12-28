/**
 * What the Auditor-General's outcomes are called on this site: one table, so the two sets of words never mix.
 * `plain` is the headline of the council's row, on screen and on paper; `opinion` is the official term, for the
 * council topic and the note under the row; `means` explains it in the topic.
 */
export interface AuditWords {
  plain: string;
  /** None where the accounts never reached the auditor. */
  opinion?: string;
  /** None for accounts not handed in: the topic says so with the year. */
  means?: string;
}

export const AUDIT_WORDS: Record<string, AuditWords> = {
  unqualified: {
    plain: "Reliable, no findings",
    opinion: "unqualified, no findings",
    means:
      "The accounts are reliable, and the auditor found nothing wrong with reporting or following the law.",
  },
  unqualified_emphasis_of_matter: {
    plain: "Reliable, with findings",
    opinion: "unqualified, with findings",
    means:
      "The accounts are reliable, but the auditor found faults in how the council reports its results or follows the law.",
  },
  qualified: {
    plain: "Partly reliable",
    opinion: "qualified",
    means: "Parts of the accounts could not be relied on.",
  },
  adverse: {
    plain: "Not reliable",
    opinion: "adverse",
    means: "The accounts had too many errors to be relied on.",
  },
  disclaimer: {
    plain: "Too little evidence",
    opinion: "disclaimer of opinion",
    means: "The council could not give the auditor enough evidence to judge the accounts.",
  },
  outstanding: {
    plain: "Not handed in on time",
  },
};
