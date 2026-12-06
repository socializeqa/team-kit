import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chargeSavedCard,
  forgetCard,
  hashAmount,
  hashInput,
  isOpen,
  isTestKey,
  readCharge,
  refund,
  refusalWords,
  savedCardOf,
  startCheckout,
  TAP_URL,
  verifyWebhook,
  type TapCharge,
} from "./tap.js";

afterEach(() => vi.unstubAllGlobals());

const KEY = "sk_test_abc123";
const config = { secretKey: KEY };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const captured: TapCharge = {
  id: "chg_TS05A4120230736x9K22710693",
  object: "charge",
  live_mode: false,
  status: "CAPTURED",
  amount: 1,
  currency: "QAR",
  save_card: true,
  transaction: { created: "1698392202943" },
  reference: { gateway: "mada_pg70983e7a", payment: "4327230736106619650", transaction: "txn_1", order: "ord_1" },
  response: { code: "000", message: "Captured" },
  card: { id: "card_IIGi4523416sFHe27jJ9E589", brand: "VISA", last_four: "0007" },
  customer: { id: "cus_TS07A5420232136o2K52709053" },
  payment_agreement: {
    id: "payment_agreement_23Ah4423436I5R027SS9c330",
    contract: { id: "card_IIGi4523416sFHe27jJ9E589", customer_id: "cus_TS07A5420232136o2K52709053", type: "SAVED_CARD" },
  },
};

function signed(body: object) {
  const raw = JSON.stringify(body);
  const hash = createHmac("sha256", KEY)
    .update(hashInput(body as never))
    .digest("hex");
  return { raw, headers: new Headers({ hashstring: hash, "content-type": "application/json" }) };
}

describe("hashAmount", () => {
  it("rounds to the currency's places, as Tap signs it", () => {
    expect(hashAmount(1, "QAR")).toBe("1.00");
    expect(hashAmount(10.5, "qar")).toBe("10.50");
    expect(hashAmount(3, "KWD")).toBe("3.000");
  });
});

describe("hashInput", () => {
  it("joins the fields in Tap's order, empty where Tap has none", () => {
    expect(hashInput({ ...captured, reference: { payment: "p1" } } as never)).toBe(
      "x_idchg_TS05A4120230736x9K22710693x_amount1.00x_currencyQARx_gateway_referencex_payment_referencep1" +
        "x_statusCAPTUREDx_created1698392202943",
    );
  });

  it("reads a refund's own created time", () => {
    const post = { id: "re_1", object: "refund", amount: 3, currency: "QAR", status: "REFUNDED", created: "17", charge_id: "chg_1" };
    expect(hashInput(post as never)).toContain("x_created17");
  });
});

describe("verifyWebhook", () => {
  it("accepts a post our key signed", () => {
    const { raw, headers } = signed(captured);
    expect(verifyWebhook(raw, headers, KEY)?.id).toBe(captured.id);
  });

  it("refuses a changed amount, another key, or no hash", () => {
    const { raw, headers } = signed(captured);
    expect(verifyWebhook(raw.replace('"amount":1', '"amount":100'), headers, KEY)).toBeNull();
    expect(verifyWebhook(raw, headers, "sk_test_other")).toBeNull();
    expect(verifyWebhook(raw, new Headers(), KEY)).toBeNull();
    expect(verifyWebhook("not json", headers, KEY)).toBeNull();
  });

  it("takes the hash in any case", () => {
    const { raw, headers } = signed(captured);
    headers.set("hashstring", headers.get("hashstring")!.toUpperCase());
    expect(verifyWebhook(raw, headers, KEY)).not.toBeNull();
  });
});

describe("savedCardOf", () => {
  it("reads the three ids a later charge needs", () => {
    expect(savedCardOf(captured)).toEqual({
      customerId: "cus_TS07A5420232136o2K52709053",
      cardId: "card_IIGi4523416sFHe27jJ9E589",
      agreementId: "payment_agreement_23Ah4423436I5R027SS9c330",
      brand: "VISA",
      lastFour: "0007",
    });
  });

  it("keeps nothing from a charge that took no money or saved no card", () => {
    expect(savedCardOf({ ...captured, status: "DECLINED" })).toBeNull();
    expect(savedCardOf({ ...captured, payment_agreement: undefined })).toBeNull();
  });
});

describe("the calls", () => {
  it("opens a hosted card page with 3D Secure", async () => {
    const fetchMock = vi.fn(async () => json({ ...captured, status: "INITIATED", transaction: { created: "1", url: "https://checkout.tap" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await startCheckout(config, {
      amount: 7500,
      currency: "QAR",
      payer: { firstName: "Sam", email: "sam@x.qa", phone: { countryCode: "974", number: "55555555" } },
      saveCard: true,
      reference: { transaction: "INV-1", order: "INV-1", idempotent: "INV-1-a" },
      redirectUrl: "https://socialize.qa/back",
      postUrl: "https://socialize.qa/api/tap/webhook",
    });
    expect(result.ok && result.data.transaction.url).toBe("https://checkout.tap");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${TAP_URL}/charges`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      customer_initiated: true,
      threeDSecure: true,
      save_card: true,
      source: { id: "src_card" },
      reference: { idempotent: "INV-1-a" },
      customer: { phone: { country_code: "974", number: "55555555" } },
    });
  });

  it("charges a saved card with a fresh token and the agreement, no one present", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.endsWith("/tokens") ? json({ id: "tok_1" }) : json(captured)));
    vi.stubGlobal("fetch", fetchMock);
    const result = await chargeSavedCard(config, {
      card: { customerId: "cus_1", cardId: "card_1", agreementId: "payment_agreement_1" },
      amount: 7500,
      currency: "QAR",
      reference: { transaction: "INV-2", order: "INV-2", idempotent: "INV-2-auto-1" },
      postUrl: "https://socialize.qa/api/tap/webhook",
      redirectUrl: "https://socialize.qa",
    });
    expect(result.ok).toBe(true);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(JSON.parse(String(calls[0][1].body))).toEqual({ saved_card: { card_id: "card_1", customer_id: "cus_1" } });
    expect(JSON.parse(String(calls[1][1].body))).toMatchObject({
      customer_initiated: false,
      threeDSecure: false,
      payment_agreement: { id: "payment_agreement_1" },
      source: { id: "tok_1" },
      customer: { id: "cus_1" },
    });
  });

  it("stops before charging when the token is refused", async () => {
    const fetchMock = vi.fn(async () => json({ errors: [{ code: "1108", description: "Invalid card" }] }, 400));
    vi.stubGlobal("fetch", fetchMock);
    const result = await chargeSavedCard(config, {
      card: { customerId: "cus_1", cardId: "card_1", agreementId: "payment_agreement_1" },
      amount: 1,
      currency: "QAR",
      reference: { transaction: "t", order: "o", idempotent: "i" },
      postUrl: "https://x",
      redirectUrl: "https://x",
    });
    expect(result).toEqual({ ok: false, status: 400, code: "1108", error: "Invalid card" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refunds with an idempotent reference", async () => {
    const fetchMock = vi.fn(async () => json({ id: "re_1", status: "REFUNDED" }));
    vi.stubGlobal("fetch", fetchMock);
    await refund(config, { chargeId: "chg_1", amount: 5, currency: "QAR", reason: "requested_by_customer", idempotent: "RF-1" });
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ charge_id: "chg_1", reference: { idempotent: "RF-1" } });
  });

  it("refuses odd ids before calling Tap", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await readCharge(config, "../customers")).ok).toBe(false);
    expect((await forgetCard(config, "cus_1", "card_1/../x")).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes a card and reads Tap's yes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ deleted: true, id: "card_1" })));
    expect(await forgetCard(config, "cus_1", "card_1")).toEqual({ ok: true, data: true });
  });

  it("answers, never throws, when Tap is away or there is no key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    expect(await readCharge(config, "chg_1")).toEqual({ ok: false, error: "Could not reach Tap." });
    expect((await readCharge({ secretKey: "" }, "chg_1")).ok).toBe(false);
  });
});

describe("small readers", () => {
  it("tells the sandbox key, open states and refusals apart", () => {
    expect(isTestKey("sk_test_1")).toBe(true);
    expect(isTestKey("sk_live_1")).toBe(false);
    expect(isOpen("INITIATED")).toBe(true);
    expect(isOpen("CAPTURED")).toBe(false);
    expect(refusalWords({ response: { code: "505", message: "Declined, Insufficient Funds" } })).toBe(
      "The card does not have enough funds.",
    );
  });
});
