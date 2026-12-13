import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { openDatabase } from "@lumo/multi-tenant-db";
import type { AdminDatabase, BillingRecord, WalletRecord } from "@lumo/multi-tenant-db";
import { calculateModelPrice } from "@lumo/multi-tenant-models";
import { modelPriceSchema, modelRouteSchema } from "@lumo/multi-tenant-models/config";
import type { ModelRoute } from "@lumo/multi-tenant-models/config";
import { billingCreditSchema, billingCurrencySchema, billingTokenUsageSchema, billingUsageSchema } from "./config";
import type { BillingChargeReceipt, BillingCredit, BillingReleaseMetadata, BillingSettlement, BillingSnapshot, BillingTransactionDetails, BillingTransactionUsage, BillingUsage } from "./config";

export { billingCreditSchema, billingCurrencySchema, billingUsageSchema } from "./config";
export type { BillingChargeReceipt, BillingCredit, BillingCurrency, BillingReleaseMetadata, BillingSettlement, BillingSnapshot, BillingTransaction, BillingUsage, BillingWallet } from "./config";

const safeMicrosSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const timeSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const walletSchema = z.object({
  userId: z.uuid(), currency: billingCurrencySchema, balanceMicros: safeMicrosSchema, reservedMicros: safeMicrosSchema,
}).refine(wallet => wallet.reservedMicros <= wallet.balanceMicros);
const recordSchema = z.object({
  requestId: z.uuid(), userId: z.uuid(), currency: billingCurrencySchema,
  kind: z.enum(["credit", "model"]), status: z.enum(["reserved", "settled", "released"]),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/), reservedMicros: safeMicrosSchema, amountMicros: safeMicrosSchema,
  details: z.record(z.string(), z.unknown()), usage: z.record(z.string(), z.unknown()).nullable(),
  createdAt: timeSchema, updatedAt: timeSchema,
}).refine(record => record.kind === "credit"
  ? record.status === "settled" && record.reservedMicros === 0 && record.amountMicros > 0
  : record.status === "settled" ? record.amountMicros <= record.reservedMicros : record.amountMicros === 0);
const chargeDetailsSchema = z.strictObject({
  routeId: z.uuid(), label: z.string().trim().min(1).max(128), type: z.enum(["text", "image", "video", "audio"]),
  revision: z.number().int().min(1).max(2147483647), salePrice: modelPriceSchema, costPrice: modelPriceSchema.nullable(),
});
const reserveSchema = z.strictObject({
  userId: z.uuid(), requestId: z.uuid(), requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  route: modelRouteSchema, revision: z.number().int().min(1).max(2147483647), maximumUsage: billingUsageSchema,
  recoverExisting: z.boolean().optional(),
});
const releaseMetadataSchema = z.strictObject({
  actorId: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(1).max(256),
});

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

function micros(value: string) {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value)) fail("计费金额无效", 400);
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole!) * 1000000n + BigInt(fraction.padEnd(6, "0"));
}

function safeMicros(value: bigint) {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) fail("计费金额超出可处理范围", 400);
  return Number(value);
}

function amount(value: number | bigint) {
  const units = typeof value === "bigint" ? value : BigInt(value);
  const fraction = (units % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${units / 1000000n}.${fraction}` : (units / 1000000n).toString();
}

function storedRecord(record: BillingRecord) {
  const parsed = recordSchema.safeParse(record);
  if (!parsed.success) fail("计费记录无效，请联系管理员", 503);
  return parsed.data;
}

function storedWallet(wallet: WalletRecord) {
  const parsed = walletSchema.safeParse(wallet);
  if (!parsed.success) fail("余额记录无效，请联系管理员", 503);
  return parsed.data;
}

function settlement(record: BillingRecord): BillingSettlement {
  if (record.status === "reserved") fail("计费记录尚未结算", 409);
  return { amount: amount(record.amountMicros), currency: record.currency, capped: record.usage?.capped === true, status: record.status };
}

export function createBilling(dataDirectory: string) {
  let database: Promise<AdminDatabase | undefined> | undefined;
  async function getDatabase() {
    if (database) return database;
    const opening = openDatabase(dataDirectory, false);
    database = opening;
    try {
      const current = await opening;
      if (!current && database === opening) database = undefined;
      return current;
    } catch (error) {
      if (database === opening) database = undefined;
      throw error;
    }
  }
  async function requireDatabase() {
    const db = await getDatabase();
    if (!db) fail("计费数据源尚未初始化，请联系管理员", 503);
    return db;
  }
  async function initialize() {
    const db = await requireDatabase();
    if (!await db.getAdmin()) fail("请先设置超级管理员账号", 409);
    await db.initialize();
    await db.initializeBilling();
    return db;
  }
  async function read(userId: string, page?: number): Promise<BillingSnapshot> {
    z.uuid().parse(userId);
    const pageSize = 20;
    const db = await getDatabase();
    const wallets = db ? (await db.getWallets(userId)).map(storedWallet) : [];
    const records = db ? (await db.listBillingRecords(userId, pageSize + 1,
      ((page ?? 1) - 1) * pageSize)).map(storedRecord) : [];
    if (wallets.some(wallet => wallet.userId !== userId) || records.some(record => record.userId !== userId)) {
      fail("计费记录归属不一致，请联系管理员", 503);
    }
    return {
      wallets: (["CNY", "USD"] as const).map(currency => {
        const wallet = wallets.find(item => item.currency === currency);
        const balance = BigInt(wallet?.balanceMicros ?? 0);
        const reserved = BigInt(wallet?.reservedMicros ?? 0);
        return { currency, balance: amount(balance), reserved: amount(reserved), available: amount(balance - reserved) };
      }),
      ...(page === undefined ? {} : { hasMore: records.length > pageSize }),
      transactions: records.slice(0, pageSize).map(record => {
        // task-62：账单展开明细只读取已有记录，白名单透出详情/用量（不透出 costPrice 等平台侧字段）。
        const rawDetails = record.details && typeof record.details === "object" ? record.details as Record<string, unknown> : {};
        const rawUsage = record.usage && typeof record.usage === "object" ? record.usage as Record<string, unknown> : {};
        const numberField = (source: Record<string, unknown>, key: string) => typeof source[key] === "number" ? source[key] as number : undefined;
        const salePrice = rawDetails.salePrice && typeof rawDetails.salePrice === "object" && !Array.isArray(rawDetails.salePrice)
          ? rawDetails.salePrice as Record<string, unknown> : undefined;
        const usage: Record<string, unknown> = {
          ...(numberField(rawUsage, "input") !== undefined ? { input: numberField(rawUsage, "input") } : {}),
          ...(numberField(rawUsage, "output") !== undefined ? { output: numberField(rawUsage, "output") } : {}),
          ...(numberField(rawUsage, "cacheRead") !== undefined ? { cacheRead: numberField(rawUsage, "cacheRead") } : {}),
          ...(numberField(rawUsage, "cacheWrite") !== undefined ? { cacheWrite: numberField(rawUsage, "cacheWrite") } : {}),
          ...(numberField(rawUsage, "requests") !== undefined ? { requests: numberField(rawUsage, "requests") } : {}),
          ...(numberField(rawUsage, "seconds") !== undefined ? { seconds: numberField(rawUsage, "seconds") } : {}),
          ...(typeof rawUsage.capped === "boolean" ? { capped: rawUsage.capped } : {}),
          ...(typeof rawUsage.calculatedAmount === "string" ? { calculatedAmount: rawUsage.calculatedAmount } : {}),
        };
        const details: Record<string, unknown> = {
          ...(typeof rawDetails.routeId === "string" ? { routeId: rawDetails.routeId } : {}),
          ...(typeof rawDetails.label === "string" ? { label: rawDetails.label.slice(0, 128) } : {}),
          ...(typeof rawDetails.type === "string" ? { type: rawDetails.type } : {}),
          ...(typeof rawDetails.revision === "number" ? { revision: rawDetails.revision } : {}),
          ...(salePrice ? { salePrice } : {}),
          ...(typeof rawUsage.resolution === "string" ? { resolution: rawUsage.resolution.slice(0, 32) } : {}),
          ...(typeof rawUsage.ratio === "string" ? { ratio: rawUsage.ratio.slice(0, 32) } : {}),
          ...(numberField(rawUsage, "imageCount") !== undefined ? { imageCount: numberField(rawUsage, "imageCount") } : {}),
        };
        return {
          id: record.requestId, kind: record.kind, status: record.status,
          amount: amount(record.status === "reserved" ? record.reservedMicros : record.amountMicros),
          currency: record.currency, createdAt: record.createdAt,
          label: typeof rawDetails.label === "string" ? rawDetails.label.slice(0, 128) : "",
          note: typeof rawDetails.note === "string" ? rawDetails.note.slice(0, 256)
            : typeof rawUsage.releaseReason === "string" ? rawUsage.releaseReason.slice(0, 256) : "",
          ...(Object.keys(usage).length ? { usage: usage as BillingTransactionUsage } : {}),
          ...(Object.keys(details).length ? { details: details as unknown as BillingTransactionDetails } : {}),
        };
      }),
    };
  }
  async function ownedRecord(db: AdminDatabase, requestId: string, userId: string) {
    z.uuid().parse(requestId);
    z.uuid().parse(userId);
    const raw = await db.getBillingRecord(requestId);
    if (!raw) fail("计费记录不存在", 404);
    const record = storedRecord(raw);
    if (record.userId !== userId || record.kind !== "model") fail("无权操作此计费记录", 403);
    return record;
  }
  return {
    async initialize() { await initialize(); },
    read,
    async getCharge(requestId: string, userId: string): Promise<BillingChargeReceipt> {
      const record = await ownedRecord(await requireDatabase(), requestId, userId);
      return {
        status: record.status, currency: record.currency,
        amount: amount(record.status === "reserved" ? record.reservedMicros : record.amountMicros),
      };
    },
    async issueCard(value: string) {
      const input = billingCreditSchema.parse({ userId: randomUUID(), requestId: randomUUID(), currency: "CNY", amount: value });
      const amountMicros = safeMicros(micros(input.amount));
      const db = await initialize();
      const code = randomBytes(16).toString("hex");
      await db.createRechargeCard({ codeHash: createHash("sha256").update(code).digest("hex"), requestId: input.requestId, amountMicros });
      return { code, amount: amount(amountMicros), currency: "CNY" as const };
    },
    async redeemCard(userId: string, code: string) {
      z.uuid().parse(userId);
      const db = await initialize();
      const codeHash = createHash("sha256").update(code.trim().toLowerCase()).digest("hex");
      const card = await db.getRechargeCard(codeHash);
      if (!card) fail("充值卡密无效", 404);
      const user = await db.getUserById(userId);
      if (!user || user.disabled) fail("账号不可用", 403);
      // ACT: 固定卡片流水 ID，钱包增加与唯一凭证记录由现有 creditWallet 事务原子提交。
      const requestHash = createHash("sha256").update(`rechargeCard:${card.requestId}`).digest("hex");
      const result = await db.creditWallet({ requestId: card.requestId, userId, currency: "CNY", amountMicros: card.amountMicros,
        requestHash, details: { label: "卡密充值" }, createdAt: Date.now() });
      if (result === "duplicate") {
        const previous = await db.getBillingRecord(card.requestId);
        if (!previous || previous.kind !== "credit" || previous.userId !== userId || previous.requestHash !== requestHash) fail("充值卡密已兑换", 409);
      }
      return read(userId);
    },
    async credit(input: BillingCredit): Promise<BillingSnapshot> {
      const value = billingCreditSchema.parse(input);
      const db = await initialize();
      if (!await db.getUserById(value.userId)) fail("账号不存在", 404);
      const amountMicros = safeMicros(micros(value.amount));
      const note = value.note ?? "";
      const requestHash = createHash("sha256").update(JSON.stringify({
        kind: "credit", userId: value.userId, currency: value.currency, amountMicros, note,
      })).digest("hex");
      const result = await db.creditWallet({
        requestId: value.requestId, userId: value.userId, currency: value.currency, amountMicros,
        requestHash, details: { note }, createdAt: Date.now(),
      });
      if (result === "duplicate") {
        const previous = await db.getBillingRecord(value.requestId);
        if (!previous || previous.kind !== "credit" || previous.userId !== value.userId || previous.requestHash !== requestHash) {
          fail("请求标识已被其他操作使用", 409);
        }
        storedRecord(previous);
      }
      return read(value.userId);
    },
    async reserve(input: { userId: string; requestId: string; requestHash: string; route: ModelRoute; revision: number; maximumUsage: BillingUsage; recoverExisting?: boolean }) {
      const value = reserveSchema.parse(input);
      if (!value.route.enabled) fail("模型路由已停用", 403);
      const quote = calculateModelPrice(value.route.salePrice, value.maximumUsage);
      if (!quote) fail("无法确定本次请求的计费用量", 400);
      const reservedMicros = safeMicros(micros(quote.amount));
      const db = await requireDatabase();
      const user = await db.getUserById(value.userId);
      if (!user) fail("账号不存在", 404);
      if (user.disabled) fail("账号已禁用", 403);
      const details = {
        routeId: value.route.id, label: value.route.label, type: value.route.type, revision: value.revision,
        salePrice: value.route.salePrice, costPrice: value.route.costPrice,
      };
      const result = await db.reserveWallet({
        requestId: value.requestId, userId: value.userId, currency: quote.currency, reservedMicros,
        requestHash: value.requestHash, details, createdAt: Date.now(),
      });
      if (result === "insufficient") fail("余额不足，请联系管理员充值", 402);
      if (result === "duplicate") {
        const previous = await db.getBillingRecord(value.requestId);
        if (!previous || previous.kind !== "model" || previous.userId !== value.userId || previous.requestHash !== value.requestHash) {
          fail("请求标识已被其他操作使用", 409);
        }
        storedRecord(previous);
        if (value.recoverExisting && previous.status === "reserved") {
          const previousDetails = chargeDetailsSchema.safeParse(previous.details);
          if (!previousDetails.success || previousDetails.data.routeId !== value.route.id || previousDetails.data.revision !== value.revision
            || previous.currency !== quote.currency || previous.reservedMicros !== reservedMicros
            || JSON.stringify(previousDetails.data.salePrice) !== JSON.stringify(value.route.salePrice)
            || JSON.stringify(previousDetails.data.costPrice) !== JSON.stringify(value.route.costPrice)) {
            fail("计费请求与原预占记录不一致", 409);
          }
          return { id: previous.requestId, amount: amount(previous.reservedMicros), currency: previous.currency, reused: true };
        }
        fail("请求已处理，请勿重复提交", 409);
      }
      return { id: value.requestId, amount: quote.amount, currency: quote.currency, reused: false };
    },
    async settle(requestId: string, userId: string, usage: BillingUsage): Promise<BillingSettlement> {
      const db = await requireDatabase();
      let record = await ownedRecord(db, requestId, userId);
      if (record.status !== "reserved") return settlement(record);
      const details = chargeDetailsSchema.safeParse(record.details);
      if (!details.success || details.data.salePrice.currency !== record.currency) fail("计费记录无效，请联系管理员", 503);
      const counts = billingUsageSchema.parse(usage);
      const quote = calculateModelPrice(details.data.salePrice, counts);
      if (!quote) fail("无法确定本次请求的实际计费用量", 400);
      const actual = micros(quote.amount);
      const held = BigInt(record.reservedMicros);
      const capped = actual > held;
      const charged = capped ? held : actual;
      const cost = details.data.costPrice ? calculateModelPrice(details.data.costPrice, counts) : null;
      const recordedUsage: Record<string, unknown> = {
        ...counts, capped, calculatedAmount: quote.amount,
        costAmount: cost?.amount ?? null, costCurrency: cost?.currency ?? null,
      };
      if (await db.settleWallet(requestId, userId, safeMicros(charged), recordedUsage, Date.now())) {
        return { amount: amount(charged), currency: record.currency, capped, status: "settled" };
      }
      record = await ownedRecord(db, requestId, userId);
      if (record.status === "reserved") fail("计费状态发生冲突，请联系管理员", 409);
      return settlement(record);
    },
    async release(requestId: string, userId: string, metadata?: BillingReleaseMetadata) {
      const audit = metadata === undefined ? undefined : releaseMetadataSchema.parse(metadata);
      const db = await requireDatabase();
      const record = await ownedRecord(db, requestId, userId);
      if (record.status !== "reserved") return;
      if (await db.releaseWallet(requestId, userId, Date.now(), audit
        ? { releasedBy: audit.actorId, releaseReason: audit.reason } : undefined)) return;
      if ((await ownedRecord(db, requestId, userId)).status === "reserved") fail("计费状态发生冲突，请联系管理员", 409);
    },
  };
}
