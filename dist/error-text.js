/** A caught error in words, whatever was thrown. */
export function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
