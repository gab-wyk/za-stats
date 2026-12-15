/**
 * Agent branding in the browser (lib/agent.ts): read and write the agent's details in localStorage, and
 * write the locked "Prepared by ..." line into every [data-agent-line] on the page with textContent.
 * No network: this file makes no request of any kind.
 */
import { AGENT_KEY, agentProblem, agentWho, cleanAgent, storedAgent, type Agent } from "../lib/agent";

/** What this browser holds: the details that print, or the stored details the screen now refuses, and why. */
export interface StoredState {
  agent: Agent | null;
  /** Stored details that are kept but not printed, because the screen refuses them (agentProblem). */
  refused: { name: string; agency: string; phone: string; why: string } | null;
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * The stored details. Nothing stored is ever deleted here (Red Team round 3, S1): details the screen now
 * refuses (saved under an older, stricter or looser screen) stay in storage, are not printed, and the panel
 * says so (`refused`). Acceptable details are written back cleaned. Unreadable values are ignored.
 */
export function readStored(): StoredState {
  try {
    const raw = localStorage.getItem(AGENT_KEY);
    if (raw === null) return { agent: null, refused: null };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { agent: null, refused: null };
    }
    const why = agentProblem(parsed);
    if (why && parsed && typeof parsed === "object") {
      const r = parsed as Record<string, unknown>;
      return {
        agent: null,
        refused: { name: text(r.name), agency: text(r.agency), phone: text(r.phone), why },
      };
    }
    const a = storedAgent(raw);
    if (a && JSON.stringify(a) !== raw) localStorage.setItem(AGENT_KEY, JSON.stringify(a));
    return { agent: a, refused: null };
  } catch {
    return { agent: null, refused: null };
  }
}

/** The stored details that print, or null. Never removes anything (readStored). */
export function loadAgent(): Agent | null {
  return readStored().agent;
}

/**
 * Typed details: saved when they print; removed when the name is emptied (Clear). Refused typing is neither
 * saved nor allowed to delete what was saved before.
 */
function saveAgent(raw: Record<keyof Agent, string | undefined>): Agent | null {
  if (agentProblem(raw)) return null;
  const a = cleanAgent(raw);
  try {
    if (a) localStorage.setItem(AGENT_KEY, JSON.stringify(a));
    else localStorage.removeItem(AGENT_KEY);
  } catch {
    // Storage blocked (private mode): the line still shows for this visit.
  }
  return a;
}

/**
 * Show or hide the agent's box on every sheet. Only the agent's own words are written (with textContent, in
 * quotes, under the "Agent's details (unverified)" label); za-stats' line is fixed in the page's HTML.
 */
export function applyAgent(a: Agent | null, root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-agent-line]")) {
    const text = el.querySelector<HTMLElement>("[data-agent-text]");
    if (text) text.textContent = a ? agentWho(a) : "";
    el.hidden = !a || !text;
  }
  document.documentElement.toggleAttribute("data-branded", Boolean(a));
}

/**
 * The branding panel (components/AgentPanel.astro): three inputs, no form, no names, so nothing can be
 * submitted. `after` runs once the sheets change (the report re-fits its pages).
 */
export function initAgentPanel(after: () => void = () => {}): void {
  const panel = document.querySelector<HTMLElement>("[data-agent-panel]");
  const field = (k: keyof Agent) => panel?.querySelector<HTMLInputElement>(`[data-agent-field="${k}"]`);
  const { agent: current, refused } = readStored();
  const shown = current ?? refused;
  // Details saved earlier on this browser (a shared office computer) are shown open, never printed unseen.
  if (panel && shown) {
    panel.setAttribute("open", "");
    for (const k of ["name", "agency", "phone"] as const) {
      const f = field(k);
      if (f) f.value = shown[k];
    }
  }
  applyAgent(current);
  after();
  if (!panel) return;
  const error = panel.querySelector<HTMLElement>("[data-agent-error]");
  // Saved details the screen now refuses: kept, not printed, and the agent is told why (never a silent loss).
  if (error && refused) {
    error.textContent = `Your saved details are still kept in this browser, but are not printed: ${refused.why} Edit them below, or press Clear to remove them.`;
    error.hidden = false;
  }
  const update = () => {
    const raw = { name: field("name")?.value, agency: field("agency")?.value, phone: field("phone")?.value };
    const problem = agentProblem(raw);
    if (error) {
      error.textContent = problem ?? "";
      error.hidden = !problem;
    }
    // A refused name or agency prints nothing and is not saved; what was saved before stays.
    applyAgent(saveAgent(raw));
    after();
  };
  panel.addEventListener("input", update);
  panel.querySelector<HTMLButtonElement>("[data-agent-clear]")?.addEventListener("click", () => {
    for (const k of ["name", "agency", "phone"] as const) {
      const f = field(k);
      if (f) f.value = "";
    }
    update();
  });
}
