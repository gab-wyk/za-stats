/** A WhatsApp share link for a page: wa.me with only the page's own address and a fixed line of text. */
export function whatsappHref(title: string, pageUrl: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${title}: ${pageUrl}`)}`;
}
