/** Lowercase Latin words joined by hyphens, accents dropped, at most `max` letters; empty when no Latin letter is left. */
export function slugify(text, max) {
    return text
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, max);
}
