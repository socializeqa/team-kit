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
export interface TapConfig {
    /** `sk_test_…` or `sk_live_…`: the key alone decides sandbox or live. */
    secretKey: string;
    /** Tap's API; the live one unless a test points elsewhere. */
    url?: string;
    timeoutMs?: number;
}
export declare const TAP_URL = "https://api.tap.company/v2";
/** Whether a key is Tap's sandbox key: a sandbox charge moves no money. */
export declare function isTestKey(secretKey: string): boolean;
/** A charge's states, as Tap names them. Only CAPTURED took money. */
export type ChargeStatus = "INITIATED" | "IN_PROGRESS" | "ABANDONED" | "CANCELLED" | "FAILED" | "DECLINED" | "RESTRICTED" | "CAPTURED" | "VOID" | "TIMEDOUT" | "UNKNOWN";
/** Still waiting on the payer (3D Secure, the hosted page); anything else is final. */
export declare function isOpen(status: string): boolean;
export interface TapCharge {
    id: string;
    object: "charge";
    live_mode: boolean;
    status: ChargeStatus;
    amount: number;
    currency: string;
    customer_initiated?: boolean;
    save_card?: boolean;
    description?: string;
    metadata?: Record<string, string>;
    transaction: {
        created: string;
        url?: string;
    };
    reference?: {
        transaction?: string;
        order?: string;
        gateway?: string;
        payment?: string;
        track?: string;
    };
    response?: {
        code: string;
        message: string;
    };
    card?: {
        id?: string;
        first_six?: string;
        last_four?: string;
        brand?: string;
        scheme?: string;
    };
    customer?: {
        id?: string;
    };
    source?: {
        id?: string;
        payment_method?: string;
        payment_type?: string;
    };
    payment_agreement?: {
        id: string;
        contract?: {
            id: string;
            customer_id: string;
            type?: string;
        };
    };
}
export interface TapRefund {
    id: string;
    object: "refund";
    live_mode: boolean;
    charge_id: string;
    amount: number;
    currency: string;
    status: string;
    created: string;
    reference?: {
        gateway?: string;
        payment?: string;
    };
    response?: {
        code: string;
        message: string;
    };
}
export type TapResult<T> = {
    ok: true;
    data: T;
} | {
    ok: false;
    error: string;
    code?: string;
    status?: number;
};
/** The person paying. Tap needs a phone number to save a card. */
export interface Payer {
    firstName: string;
    lastName?: string;
    email: string;
    /** Country code without the plus, and the number without it. */
    phone?: {
        countryCode: string;
        number: string;
    };
}
/**
 * Our names for one payment, kept by Tap and sent back on every answer.
 * `idempotent` makes a repeat within 24 hours return the first answer
 * instead of charging again: one value per thing being paid for.
 */
export interface Reference {
    transaction: string;
    order: string;
    idempotent: string;
}
export interface CheckoutInput {
    amount: number;
    currency: string;
    payer: Payer;
    /** Keep the card for later charges (needs the payer's phone and their yes). */
    saveCard: boolean;
    reference: Reference;
    /** Where the payer comes back to; Tap adds `?tap_id=<charge id>`. */
    redirectUrl: string;
    /** Tap's server posts the result here too (the webhook). Never localhost. */
    postUrl: string;
    description?: string;
    /** Up to Tap's own limits; strings only. */
    metadata?: Record<string, string>;
    /** `src_card` (cards only, the default) or `src_all` (every method the account has). */
    sourceId?: string;
}
/**
 * Opens a charge on Tap's hosted page. A good answer is INITIATED with
 * `transaction.url`: send the payer there. The result comes back to
 * `redirectUrl` and `postUrl`; read it with `readCharge`, never trust the
 * redirect alone.
 */
export declare function startCheckout(config: TapConfig, input: CheckoutInput): Promise<TapResult<TapCharge>>;
/** A charge as Tap holds it now. */
export declare function readCharge(config: TapConfig, chargeId: string): Promise<TapResult<TapCharge>>;
/** The three ids a later charge needs, kept from the first payment. */
export interface SavedCard {
    customerId: string;
    cardId: string;
    agreementId: string;
    brand: string | null;
    lastFour: string | null;
}
/** The saved card a captured charge left behind, or null when it kept none. */
export declare function savedCardOf(charge: TapCharge): SavedCard | null;
export interface SavedChargeInput {
    card: Pick<SavedCard, "customerId" | "cardId" | "agreementId">;
    amount: number;
    currency: string;
    reference: Reference;
    postUrl: string;
    /** Tap asks for one on every charge, though no one is sent to it. */
    redirectUrl: string;
    description?: string;
    metadata?: Record<string, string>;
}
/**
 * Charges a saved card with no one present (a merchant-initiated charge):
 * a fresh token first (one use, five minutes), then the charge with the
 * payment agreement. Tap answers CAPTURED or a refusal there and then.
 */
export declare function chargeSavedCard(config: TapConfig, input: SavedChargeInput): Promise<TapResult<TapCharge>>;
export interface RefundInput {
    chargeId: string;
    amount: number;
    currency: string;
    reason: "duplicate" | "fraudulent" | "requested_by_customer";
    /** One value per refund: a repeat within 24 hours refunds nothing more. */
    idempotent: string;
    postUrl?: string;
    metadata?: Record<string, string>;
}
/** Gives money back on a captured charge, all of it or part. */
export declare function refund(config: TapConfig, input: RefundInput): Promise<TapResult<TapRefund>>;
/** Deletes a saved card at Tap, so it can never be charged again. */
export declare function forgetCard(config: TapConfig, customerId: string, cardId: string): Promise<TapResult<true>>;
/** An amount the way Tap writes it into the webhook hash: 1 QAR is "1.00", 1 KWD "1.000". */
export declare function hashAmount(amount: number, currency: string): string;
/** What a webhook posted, once its hash proved it came from Tap. */
export type TapPost = (TapCharge | TapRefund) & {
    object: "charge" | "refund";
};
/**
 * The string Tap signs for a charge or a refund: x_id, x_amount (rounded to
 * the currency), x_currency, x_gateway_reference, x_payment_reference
 * (empty when Tap has none), x_status and x_created, in that order.
 */
export declare function hashInput(post: TapPost): string;
/**
 * Reads a charge or refund Tap's server posted to `postUrl`, or null when
 * its `hashstring` header is not Tap's HMAC-SHA256 of the key fields with
 * our secret key. A good hash proves the sender, not the money: a post can
 * repeat, so land money only through a claim that can happen once, and
 * check the amount against what was asked.
 */
export declare function verifyWebhook(rawBody: string, headers: Headers, secretKey: string): TapPost | null;
/** Tap's answer to a refused card, in words a client can act on. */
export declare function refusalWords(charge: Pick<TapCharge, "response">): string;
