/** Old pages whose address carried a question: open the same thing on the map (layouts/Redirect.astro). */
import { forwardUrl, type Forward } from "../lib/redirects";
import { url } from "../lib/paths";

const kind = document.body.dataset["forward"] as Forward | undefined;
if (kind) location.replace(url(forwardUrl(kind, location.search)));
