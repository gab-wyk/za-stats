/**
 * Agent branding in the browser (lib/agent.ts): read and write the agent's details in localStorage, and
 * write the locked "Prepared by ..." line into every [data-agent-line] on the page with textContent.
 * No network: this file makes no request of any kind.
 */
import { AGENT_KEY, agentProblem, agentWho, cleanAgent, storedAgent, type Agent } from "../lib/agent";

/**
 * The stored details, cleaned. Whatever is stored and would not print as stored (refused by the screen, or
 * not parseable) is removed from this browser at once, and cleaned details are written back cleaned, so the
 * code keeps the promise "nothing refused is kept" for details stored earlier or by another version too.
 */
export function loadAgent(): Agent | null {
  try {
    const raw = localStorage.getItem(AGENT_KEY);
    if (raw === null) return null;
    const a = storedAgent(raw);
    if (!a) localStorage.removeItem(AGENT_KEY);
    else if (JSON.stringify(a) !== raw) localStorage.setItem(AGENT_KEY, JSON.stringify(a));
    return a;
  } catch {
    return null;
  }
}

function saveAgent(raw: Record<keyof Agent, string | undefined>): Agent | null {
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
  const current = loadAgent();
  // Details saved earlier on this browser (a shared office computer) are shown open, never printed unseen.
  if (panel && current) panel.setAttribute("open", "");
  if (panel && current) {
    for (const k of ["name", "agency", "phone"] as const) {
      const f = field(k);
      if (f) f.value = current[k];
    }
  }
  applyAgent(current);
  after();
  if (!panel) return;
  const error = panel.querySelector<HTMLElement>("[data-agent-error]");
  const update = () => {
    const raw = { name: field("name")?.value, agency: field("agency")?.value, phone: field("phone")?.value };
    const problem = agentProblem(raw);
    if (error) {
      error.textContent = problem ?? "";
      error.hidden = !problem;
    }
    // A refused name or agency prints nothing, and nothing refused is kept.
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
