/**
 * Payment setup: how users can pay you. Edited in the admin panel ("Payment setup"),
 * read by the chat apps to show payment instructions.
 */
import { z } from "zod";
import type { ModelMenu, ModelTier } from "./index.ts";

/** 11-digit Bangladeshi mobile number, e.g. 01712345678. */
export const BD_MOBILE_LOCAL = /^01[3-9]\d{8}$/;

const text = (max: number) => z.string().trim().max(max);
const mobile = z.union([z.literal(""), z.string().trim().regex(BD_MOBILE_LOCAL, "Use an 11-digit number like 01712345678.")]);

export const MfsMethodSchema = z.object({
  enabled: z.boolean(),
  /** Personal: users "Send Money". Merchant: users "Make Payment". */
  accountType: z.enum(["PERSONAL", "MERCHANT"]),
  number: mobile,
  instructions: text(1000),
});

export const BankMethodSchema = z.object({
  enabled: z.boolean(),
  bankName: text(100),
  accountName: text(100),
  accountNumber: text(40),
  branch: text(100),
  routingNumber: text(20),
  instructions: text(1000),
});

export const QrMethodSchema = z.object({
  enabled: z.boolean(),
  merchantName: text(100),
  /** PNG/JPEG/WebP as a data URL, kept small (~300 KB). */
  qrImage: z.union([
    z.literal(""),
    z
      .string()
      .max(400_000)
      .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Upload a PNG, JPG or WebP image."),
  ]),
  instructions: text(1000),
});

export const SslcommerzSchema = z.object({
  enabled: z.boolean(),
  storeId: text(100),
  sandbox: z.boolean(),
});

export const PaymentSettingsSchema = z
  .object({
    bkash: MfsMethodSchema,
    nagad: MfsMethodSchema,
    rocket: MfsMethodSchema,
    bank: BankMethodSchema,
    banglaQr: QrMethodSchema,
    sslcommerz: SslcommerzSchema,
    general: z.object({
      /** Shown above the payment options, e.g. "Approval takes up to 2 hours (9am–11pm)." */
      notice: text(1000),
      /** WhatsApp number, phone or email for payment problems. */
      supportContact: text(200),
      requireSenderNumber: z.boolean(),
    }),
  })
  .superRefine((s, ctx) => {
    const need = (ok: boolean, path: string[], message: string) => !ok && ctx.addIssue({ code: "custom", path, message });
    for (const id of ["bkash", "nagad", "rocket"] as const) {
      need(!s[id].enabled || s[id].number !== "", [id, "number"], `Add the ${METHOD_LABEL[id]} number before turning it on.`);
    }
    need(
      !s.bank.enabled || Boolean(s.bank.bankName && s.bank.accountName && s.bank.accountNumber),
      ["bank"],
      "Fill in bank name, account name and account number before turning bank transfer on.",
    );
    need(!s.banglaQr.enabled || s.banglaQr.qrImage !== "", ["banglaQr", "qrImage"], "Upload your QR image before turning Bangla QR on.");
  });

export type PaymentSettings = z.infer<typeof PaymentSettingsSchema>;
export type ManualMethodId = "bkash" | "nagad" | "rocket" | "bank" | "banglaQr";

export const METHOD_LABEL: Record<ManualMethodId | "sslcommerz", string> = {
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
  bank: "Bank transfer",
  banglaQr: "Bangla QR",
  sslcommerz: "SSLCommerz",
};

/** Maps a setup method to the PaymentMethod stored on each payment. */
export const METHOD_ENUM = {
  bkash: "BKASH",
  nagad: "NAGAD",
  rocket: "ROCKET",
  bank: "BANK",
  banglaQr: "BANGLA_QR",
} as const satisfies Record<ManualMethodId, string>;

/** Default steps for a mobile wallet. Personal accounts receive "Send Money"; merchant accounts "Make Payment". */
export function defaultMfsInstructions(id: "bkash" | "nagad" | "rocket", accountType: "PERSONAL" | "MERCHANT"): string {
  const action = accountType === "MERCHANT" ? "Make Payment" : "Send Money";
  return `1. Open ${METHOD_LABEL[id]} and choose "${action}".\n2. Enter the number above and the exact amount.\n3. In Reference, write your account email.\n4. Copy the Transaction ID (TrxID) from the confirmation and paste it here.`;
}

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  bkash: { enabled: false, accountType: "PERSONAL", number: "", instructions: defaultMfsInstructions("bkash", "PERSONAL") },
  nagad: { enabled: false, accountType: "PERSONAL", number: "", instructions: defaultMfsInstructions("nagad", "PERSONAL") },
  rocket: { enabled: false, accountType: "PERSONAL", number: "", instructions: defaultMfsInstructions("rocket", "PERSONAL") },
  bank: {
    enabled: false,
    bankName: "",
    accountName: "",
    accountNumber: "",
    branch: "",
    routingNumber: "",
    instructions: "1. Transfer the exact amount (bank app, internet banking or deposit slip).\n2. Paste the transaction reference number here.",
  },
  banglaQr: {
    enabled: false,
    merchantName: "",
    qrImage: "",
    instructions: "1. Open any bank or MFS app that supports Bangla QR and scan this code.\n2. Pay the exact amount.\n3. Paste the transaction ID here.",
  },
  sslcommerz: { enabled: false, storeId: "", sandbox: true },
  general: { notice: "Payments are checked by hand. Your plan starts as soon as we approve it.", supportContact: "", requireSenderNumber: true },
};

/** What the apps receive: only enabled methods, no secrets. */
export interface PublicPaymentMethod {
  id: ManualMethodId;
  method: (typeof METHOD_ENUM)[ManualMethodId];
  name: string;
  instructions: string;
  /** MFS */
  accountType?: "PERSONAL" | "MERCHANT";
  number?: string;
  /** Bank */
  bank?: { bankName: string; accountName: string; accountNumber: string; branch: string; routingNumber: string };
  /** Bangla QR */
  qr?: { merchantName: string; image: string };
}

export interface PublicPlan {
  id: string;
  name: string;
  description: string | null;
  priceBdt: number;
  durationDays: number;
  /** Weighted tokens per week, and per 5 hours (weekly ÷ 33.6: spread evenly over the week). */
  weeklyTokens: number;
  fiveHourTokens: number;
  /** How many times the Free plan's weekly allowance this is ("10× the usage of Free"); null without a Free plan. */
  usageVsFree: number | null;
  /** The Code effort is included (every plan has the Code workspace). */
  coding: boolean;
  /** Images and files can be attached. */
  attachments: boolean;
  /** The models this plan unlocks, so the app can group them the way the model picker does. */
  models: Array<{ name: string; menu: ModelMenu; tier: ModelTier }>;
}

export interface BillingOptions {
  plans: PublicPlan[];
  methods: PublicPaymentMethod[];
  notice: string;
  supportContact: string;
  requireSenderNumber: boolean;
}

export function publicMethods(s: PaymentSettings): PublicPaymentMethod[] {
  const out: PublicPaymentMethod[] = [];
  for (const id of ["bkash", "nagad", "rocket"] as const) {
    const m = s[id];
    if (m.enabled && m.number)
      out.push({ id, method: METHOD_ENUM[id], name: METHOD_LABEL[id], instructions: m.instructions, accountType: m.accountType, number: m.number });
  }
  if (s.bank.enabled) {
    const { enabled: _e, instructions, ...bank } = s.bank;
    out.push({ id: "bank", method: "BANK", name: METHOD_LABEL.bank, instructions, bank });
  }
  if (s.banglaQr.enabled && s.banglaQr.qrImage) {
    out.push({
      id: "banglaQr",
      method: "BANGLA_QR",
      name: METHOD_LABEL.banglaQr,
      instructions: s.banglaQr.instructions,
      qr: { merchantName: s.banglaQr.merchantName, image: s.banglaQr.qrImage },
    });
  }
  return out;
}

export const SubmitPaymentSchema = z.object({
  planId: z.string().min(1),
  method: z.enum(["BKASH", "NAGAD", "ROCKET", "BANK", "BANGLA_QR"]),
  transactionId: z
    .string()
    .trim()
    .min(6, "The transaction ID looks too short.")
    .max(40)
    .regex(/^[A-Za-z0-9-]+$/, "Use only the letters and numbers from the transaction ID.")
    .transform((v) => v.toUpperCase()),
  senderNumber: z.union([z.literal(""), z.string().trim().regex(BD_MOBILE_LOCAL, "Use the 11-digit number you paid from, like 01712345678.")]).optional(),
});
export type SubmitPayment = z.infer<typeof SubmitPaymentSchema>;

export interface MyPayment {
  id: string;
  createdAt: string;
  planName: string | null;
  method: string;
  amountBdt: number;
  transactionId: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "REFUNDED";
  note: string | null;
}
