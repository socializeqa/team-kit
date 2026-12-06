/**
 * Tap Payments (tap.company), the card gateway that can keep a card and
 * charge it again every month. From Tap's own pages, read 6 Dec 2026:
 * developers.tap.company (Recurring Payments, Save Card Use Case Scenarios,
 * Webhook, Idempotency, the Charges, Tokens, Refunds and Cards references).
 *
 * The flow a monthly client goes through:
 *   1. `startCheckout` with `saveCard: true`: the client pays once on Tap's
 *      own page, with 3D Secure. Tap keeps the card.
 *   2. The captured charge carries three ids, `savedCardOf` reads them:
 *      the customer, the card and the payment agreement. Keep all three.
 *   3. Every month after, `chargeSavedCard`: a fresh one-use token from the
 *      saved card, then a charge the merchant starts, with no 3D Secure.
 *
 * Saving a card works only once Tap has switched "Save Card" on for the
 * merchant account. Config is passed in; nothing here throws. Server only:
 * the secret key signs every call, and the webhook check uses Node's crypto.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
export const TAP_URL = "https://api.tap.company/v2";
/** Whether a key is Tap's sandbox key: a sandbox charge moves no money. */
export function isTestKey(secretKey) {
    return secretKey.startsWith("sk_test_");
}
/** Still waiting on the payer (3D Secure, the hosted page); anything else is final. */
export function isOpen(status) {
    return status === "INITIATED" || status === "IN_PROGRESS";
}
/**
 * Opens a charge on Tap's hosted page. A good answer is INITIATED with
 * `transaction.url`: send the payer there. The result comes back to
 * `redirectUrl` and `postUrl`; read it with `readCharge`, never trust the
 * redirect alone.
 */
export function startCheckout(config, input) {
    return call(config, "POST", "/charges", {
        amount: input.amount,
        currency: input.currency,
        customer_initiated: true,
        threeDSecure: true,
        save_card: input.saveCard,
        description: input.description,
        metadata: input.metadata,
        reference: input.reference,
        customer: payerBody(input.payer),
        source: { id: input.sourceId ?? "src_card" },
        redirect: { url: input.redirectUrl },
        post: { url: input.postUrl },
    });
}
/** A charge as Tap holds it now. */
export function readCharge(config, chargeId) {
    if (!/^chg_[A-Za-z0-9]+$/.test(chargeId))
        return Promise.resolve({ ok: false, error: "Not a Tap charge id." });
    return call(config, "GET", `/charges/${chargeId}`);
}
/** The saved card a captured charge left behind, or null when it kept none. */
export function savedCardOf(charge) {
    if (charge.status !== "CAPTURED")
        return null;
    const agreement = charge.payment_agreement;
    const customerId = agreement?.contract?.customer_id ?? charge.customer?.id;
    const cardId = agreement?.contract?.id ?? charge.card?.id;
    if (!agreement?.id || !customerId || !cardId)
        return null;
    return {
        customerId,
        cardId,
        agreementId: agreement.id,
        brand: charge.card?.brand ?? charge.card?.scheme ?? null,
        lastFour: charge.card?.last_four ?? null,
    };
}
/**
 * Charges a saved card with no one present (a merchant-initiated charge):
 * a fresh token first (one use, five minutes), then the charge with the
 * payment agreement. Tap answers CAPTURED or a refusal there and then.
 */
export async function chargeSavedCard(config, input) {
    const token = await call(config, "POST", "/tokens", {
        saved_card: { card_id: input.card.cardId, customer_id: input.card.customerId },
    });
    if (!token.ok)
        return token;
    return call(config, "POST", "/charges", {
        amount: input.amount,
        currency: input.currency,
        customer_initiated: false,
        threeDSecure: false,
        save_card: false,
        payment_agreement: { id: input.card.agreementId },
        description: input.description,
        metadata: input.metadata,
        reference: input.reference,
        customer: { id: input.card.customerId },
        source: { id: token.data.id },
        redirect: { url: input.redirectUrl },
        post: { url: input.postUrl },
    });
}
/** Gives money back on a captured charge, all of it or part. */
export function refund(config, input) {
    return call(config, "POST", "/refunds", {
        charge_id: input.chargeId,
        amount: input.amount,
        currency: input.currency,
        reason: input.reason,
        reference: { merchant: input.idempotent, idempotent: input.idempotent },
        metadata: input.metadata,
        post: input.postUrl ? { url: input.postUrl } : undefined,
    });
}
/** Deletes a saved card at Tap, so it can never be charged again. */
export async function forgetCard(config, customerId, cardId) {
    if (!/^cus_\w+$/.test(customerId) || !/^card_\w+$/.test(cardId)) {
        return { ok: false, error: "Not a Tap customer or card id." };
    }
    const answer = await call(config, "DELETE", `/card/${customerId}/${cardId}`);
    if (!answer.ok)
        return answer;
    return answer.data.deleted ? { ok: true, data: true } : { ok: false, error: "Tap did not delete the card." };
}
/** Decimal places Tap rounds each currency to, in the webhook's hash. */
const THREE_PLACES = new Set(["BHD", "KWD", "OMR", "JOD"]);
/** An amount the way Tap writes it into the webhook hash: 1 QAR is "1.00", 1 KWD "1.000". */
export function hashAmount(amount, currency) {
    return amount.toFixed(THREE_PLACES.has(currency.toUpperCase()) ? 3 : 2);
}
/**
 * The string Tap signs for a charge or a refund: x_id, x_amount (rounded to
 * the currency), x_currency, x_gateway_reference, x_payment_reference
 * (empty when Tap has none), x_status and x_created, in that order.
 */
export function hashInput(post) {
    const created = post.object === "charge" ? post.transaction?.created : post.created;
    return [
        `x_id${post.id}`,
        `x_amount${hashAmount(Number(post.amount), post.currency)}`,
        `x_currency${post.currency}`,
        `x_gateway_reference${post.reference?.gateway ?? ""}`,
        `x_payment_reference${post.reference?.payment ?? ""}`,
        `x_status${post.status}`,
        `x_created${created ?? ""}`,
    ].join("");
}
/**
 * Reads a charge or refund Tap's server posted to `postUrl`, or null when
 * its `hashstring` header is not Tap's HMAC-SHA256 of the key fields with
 * our secret key. A good hash proves the sender, not the money: a post can
 * repeat, so land money only through a claim that can happen once, and
 * check the amount against what was asked.
 */
export function verifyWebhook(rawBody, headers, secretKey) {
    const posted = headers.get("hashstring");
    if (!posted || !secretKey)
        return null;
    let body;
    try {
        body = JSON.parse(rawBody);
    }
    catch {
        return null;
    }
    const post = body;
    if (!post ||
        typeof post.id !== "string" ||
        (post.object !== "charge" && post.object !== "refund") ||
        typeof post.status !== "string" ||
        typeof post.currency !== "string" ||
        !Number.isFinite(Number(post.amount))) {
        return null;
    }
    const mine = createHmac("sha256", secretKey).update(hashInput(post)).digest("hex");
    const theirs = posted.trim().toLowerCase();
    if (theirs.length !== mine.length || !timingSafeEqual(Buffer.from(mine), Buffer.from(theirs)))
        return null;
    return post;
}
/** Tap's answer to a refused card, in words a client can act on. */
export function refusalWords(charge) {
    const code = charge.response?.code ?? "";
    if (code === "505")
        return "The card does not have enough funds.";
    if (code === "407")
        return "The card has expired.";
    if (code.startsWith("5"))
        return "The bank declined the card.";
    if (code.startsWith("3"))
        return "The payment was not finished.";
    return charge.response?.message || "The card payment did not go through.";
}
function payerBody(payer) {
    return {
        first_name: payer.firstName,
        last_name: payer.lastName,
        email: payer.email,
        phone: payer.phone ? { country_code: payer.phone.countryCode, number: payer.phone.number } : undefined,
    };
}
async function call(config, method, path, body) {
    if (!config.secretKey)
        return { ok: false, error: "Tap is not set up: no secret key." };
    let response;
    try {
        response = await fetch(`${config.url ?? TAP_URL}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${config.secretKey}`,
                accept: "application/json",
                ...(body ? { "content-type": "application/json" } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(config.timeoutMs ?? 20_000),
        });
    }
    catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        return { ok: false, error: timedOut ? "Tap did not answer in time." : "Could not reach Tap." };
    }
    const text = await response.text().catch(() => "");
    let parsed = null;
    try {
        parsed = text ? JSON.parse(text) : null;
    }
    catch {
        parsed = null;
    }
    const errors = parsed?.errors;
    if (!response.ok || errors?.length) {
        const first = errors?.[0];
        return {
            ok: false,
            status: response.status,
            code: first?.code,
            error: first?.description || `Tap answered ${response.status}.`,
        };
    }
    if (!parsed)
        return { ok: false, status: response.status, error: "Tap answered with nothing readable." };
    return { ok: true, data: parsed };
}
