import { jest } from "@jest/globals";
import request from "supertest";
import app from "../app.js";
import { getStripe } from "../stripe.js";
import { bearer } from "./helpers/auth.js";
import * as fx from "./helpers/fixtures.js";

const api = request(app);
const stripe = getStripe();
const realCreate = stripe.checkout.sessions.create;
let member, newcomer, pack;

function signed(event) {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
  return { payload, header };
}

function sendWebhook(event, header) {
  const body = typeof event === "string" ? event : JSON.stringify(event);
  return api.post("/api/payments/webhook").set("Content-Type", "application/json").set("Stripe-Signature", header).send(body);
}

function paidEvent(paymentId, sessionId) {
  return {
    id: `evt_jest_${paymentId}`,
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        payment_status: "paid",
        status: "complete",
        payment_intent: `pi_jest_${paymentId}`,
        customer: null,
        metadata: { paymentId: String(paymentId), kind: "credits", itemId: String(pack.id) },
      },
    },
  };
}

async function startCheckout(student) {
  const res = await api.post("/api/payments/checkout").set(bearer(student)).send({ kind: "credits", itemId: pack.id, amount: 1 });
  expect(res.status).toBe(201);
  const [payment] = await fx.query("SELECT id, status, amount_cents, stripe_checkout_session_id FROM payments WHERE student_id = $1 ORDER BY id DESC LIMIT 1", [student.id]);
  return payment;
}

beforeAll(async () => {
  member = await fx.makeStudent("Jest Student Hana", { credits: 0 });
  newcomer = await fx.makeStudent("Jest Student Ivan", { credits: 0, member: false });
  [pack] = await fx.query("SELECT id, credits, price_cents FROM credit_packages WHERE is_active ORDER BY price_cents LIMIT 1");
  let made = 0;
  stripe.checkout.sessions.create = jest.fn(async () => {
    made += 1;
    return { id: `cs_test_jest_${Date.now()}_${made}`, url: "https://checkout.stripe.com/c/pay/jest" };
  });
});

afterAll(async () => {
  stripe.checkout.sessions.create = realCreate;
  await fx.cleanUp();
});

describe("Starting a payment", () => {
  test("PAY1 checkout refuses a bad choice, an unknown package, and credits without a membership", async () => {
    await api.post("/api/payments/checkout").set(bearer(member)).send({ kind: "free stuff", itemId: 1 }).expect(400);
    await api.post("/api/payments/checkout").set(bearer(member)).send({ kind: "credits", itemId: 2147483000 }).expect(404);
    await api.post("/api/payments/checkout").set(bearer(newcomer)).send({ kind: "credits", itemId: pack.id }).expect(403);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  test("PAY2 checkout saves a pending payment and charges the price from the database", async () => {
    const payment = await startCheckout(member);
    expect(payment.status).toBe("pending");
    expect(payment.amount_cents).toBe(pack.price_cents);
    expect(payment.stripe_checkout_session_id).toMatch(/^cs_test_jest_/);

    const sent = stripe.checkout.sessions.create.mock.calls.at(-1)[0];
    expect(sent.line_items[0].price_data.unit_amount).toBe(pack.price_cents);
    expect(sent.metadata).toEqual({ paymentId: String(payment.id), kind: "credits", itemId: String(pack.id) });
    expect(sent.client_reference_id).toBe(String(member.id));
  });
});

describe("Stripe webhook", () => {
  let payment;

  beforeAll(async () => {
    payment = await startCheckout(member);
  });

  test("PAY3 a webhook with a wrong signature is rejected and changes nothing", async () => {
    const { payload } = signed(paidEvent(payment.id, payment.stripe_checkout_session_id));
    await sendWebhook(payload, "t=1,v1=not-a-real-signature").expect(400);
    const [row] = await fx.query("SELECT status FROM payments WHERE id = $1", [payment.id]);
    expect(row.status).toBe("pending");
    expect(await fx.creditsOf(member.id)).toBe(0);
  });

  test("PAY4 a paid checkout marks the payment paid and adds the credits", async () => {
    const { payload, header } = signed(paidEvent(payment.id, payment.stripe_checkout_session_id));
    await sendWebhook(payload, header).expect(200);
    const [row] = await fx.query("SELECT status FROM payments WHERE id = $1", [payment.id]);
    expect(row.status).toBe("succeeded");
    expect(await fx.creditsOf(member.id)).toBe(pack.credits);
  });

  test("PAY5 the same webhook sent again does not add the credits twice", async () => {
    const { payload, header } = signed(paidEvent(payment.id, payment.stripe_checkout_session_id));
    await sendWebhook(payload, header).expect(200);
    expect(await fx.creditsOf(member.id)).toBe(pack.credits);
  });

  test("PAY6 a declined card marks the payment failed with the reason", async () => {
    const declined = await startCheckout(member);
    const event = {
      id: `evt_jest_declined_${declined.id}`,
      object: "event",
      type: "payment_intent.payment_failed",
      data: { object: { id: `pi_jest_${declined.id}`, object: "payment_intent", metadata: { paymentId: String(declined.id) }, last_payment_error: { message: "Your card was declined." } } },
    };
    const { payload, header } = signed(event);
    await sendWebhook(payload, header).expect(200);
    const [row] = await fx.query("SELECT status, failure_reason FROM payments WHERE id = $1", [declined.id]);
    expect(row).toEqual({ status: "failed", failure_reason: "Your card was declined." });
    expect(await fx.creditsOf(member.id)).toBe(pack.credits);
  });

  test("PAY7 a student cannot look up another student's payment", async () => {
    await api.get(`/api/payments/session/${payment.stripe_checkout_session_id}`).set(bearer(newcomer)).expect(404);
    const mine = await api.get(`/api/payments/session/${payment.stripe_checkout_session_id}`).set(bearer(member)).expect(200);
    expect(mine.body.status).toBe("succeeded");
  });
});
