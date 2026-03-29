/**
 * janus-ledger — TypeScript gRPC client for Janus
 *
 * @example
 * ```typescript
 * import { LedgerClient } from 'janus-ledger';
 *
 * const client = new LedgerClient('localhost:50051');
 *
 * // Create books
 * const cash = await client.createBook({ name: 'Cash', type: 'asset', currency: 'USD' });
 * const revenue = await client.createBook({ name: 'Revenue', type: 'revenue', currency: 'USD' });
 *
 * // Create a journal entry
 * const entry = await client.createJournalEntry({
 *   idempotencyKey: 'sale-001',
 *   bookEntries: [
 *     { book: 'cash', debit: 10000 },
 *     { book: 'revenue', credit: 10000 },
 *   ],
 * });
 *
 * // Check balance
 * const balance = await client.getBalance('cash');
 * console.log(`Cash balance: ${balance.balance}`);
 * ```
 */

import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// --- Types ---

export interface Book {
  id: string;
  name: string;
  type: string;
  currency: string;
  balance: bigint;
  metadata: Record<string, string>;
  createdAt: Date;
  updatedAt: Date;
  entityId?: string;
  entityExternalId?: string;
}

export interface BookEntry {
  id: string;
  bookName: string;
  debit?: bigint;
  credit?: bigint;
  currency: string;
  bookBalance: bigint;
  entityId?: string;
}

export interface JournalEntry {
  id: string;
  idempotencyKey: string;
  effectiveDate: string;
  metadata: Record<string, string>;
  createdAt: Date;
  reversedAt?: Date;
  reversesId?: string;
  bookEntries: BookEntry[];
}

export interface BalanceResult {
  bookId: string;
  bookName: string;
  balance: bigint;
  currency: string;
  asOf: Date;
}

export interface CreateBookParams {
  name: string;
  type: string;
  currency: string;
  entityId?: string;
  metadata?: Record<string, string>;
}

export interface BookEntryInput {
  book: string;
  debit?: number;
  credit?: number;
  metadata?: Record<string, string>;
}

export interface CreateJournalEntryParams {
  idempotencyKey: string;
  effectiveDate?: string;
  bookEntries: BookEntryInput[];
  metadata?: Record<string, string>;
}

// --- Helpers ---

export function money(amount: number | bigint, currency = 'USD'): { amount: bigint; currency: string } {
  return { amount: BigInt(amount), currency };
}

export function fromDecimal(amount: number, currency = 'USD', decimals = 2): { amount: bigint; currency: string } {
  const multiplier = Math.pow(10, decimals);
  return { amount: BigInt(Math.round(amount * multiplier)), currency };
}

export function toDecimal(amount: bigint, decimals = 2): number {
  const divisor = Math.pow(10, decimals);
  return Number(amount) / divisor;
}

// --- Proto mappings ---

export interface LedgerClientConfig {
  host: string;
  port?: number;
  secure?: boolean;
}

function parseTimestamp(ts: any): Date {
  return new Date((ts?.seconds ?? 0) * 1000);
}

function parseOptionalTimestamp(ts: any): Date | undefined {
  if (!ts || (ts.seconds === 0 && ts.nanos === 0)) return undefined;
  return new Date(ts.seconds * 1000);
}

function toTimestamp(date: Date): { seconds: number; nanos: number } {
  return { seconds: Math.floor(date.getTime() / 1000), nanos: 0 };
}

function mapBook(b: any): Book {
  return {
    id: b.id,
    name: b.name,
    type: b.type ?? 'asset',
    currency: b.currency,
    balance: BigInt(b.balance ?? 0),
    metadata: b.metadata ?? {},
    createdAt: parseTimestamp(b.createdAt),
    updatedAt: parseTimestamp(b.updatedAt),
    entityId: b.entityId || undefined,
    entityExternalId: b.entityExternalId || undefined,
  };
}

function mapBookEntry(e: any): BookEntry {
  return {
    id: e.id,
    bookName: e.bookName,
    debit: e.debit ? BigInt(e.debit) : undefined,
    credit: e.credit ? BigInt(e.credit) : undefined,
    currency: e.currency,
    bookBalance: BigInt(e.bookBalance ?? 0),
    entityId: e.entityId || undefined,
  };
}

function mapJournalEntry(j: any): JournalEntry {
  return {
    id: j.id,
    idempotencyKey: j.idempotencyKey,
    effectiveDate: j.effectiveDate,
    metadata: j.metadata ?? {},
    createdAt: parseTimestamp(j.createdAt),
    reversedAt: parseOptionalTimestamp(j.reversedAt),
    reversesId: j.reversesId || undefined,
    bookEntries: (j.bookEntries ?? []).map(mapBookEntry),
  };
}

function mapBalance(b: any): BalanceResult {
  return {
    bookId: b.bookId,
    bookName: b.bookName,
    balance: BigInt(b.balance ?? 0),
    currency: b.currency,
    asOf: parseTimestamp(b.asOf),
  };
}

// --- Client ---

export class LedgerClient {
  private client: any;

  constructor(config: string | LedgerClientConfig) {
    const address = typeof config === 'string'
      ? config
      : `${config.host}:${config.port ?? 50051}`;

    const secure = typeof config === 'object' ? config.secure : false;

    const __dirname = dirname(fileURLToPath(import.meta.url));
    const protoPath = join(__dirname, '../proto/janus.proto');

    const packageDefinition = protoLoader.loadSync(protoPath, {
      keepCase: false,
      longs: String,
      enums: String,
      defaults: true,
      oneofs: true,
    });

    const proto = grpc.loadPackageDefinition(packageDefinition) as any;
    const credentials = secure
      ? grpc.credentials.createSsl()
      : grpc.credentials.createInsecure();

    this.client = new proto.janus.v1.JanusService(address, credentials);
  }

  private call<T>(method: Function, request: any): Promise<T> {
    return new Promise((resolve, reject) => {
      method.call(this.client, request, (err: Error | null, response: T) => {
        if (err) reject(err);
        else resolve(response);
      });
    });
  }

  // --- Books ---

  async createBook(params: CreateBookParams): Promise<Book> {
    const response = await this.call<any>(this.client.createBook, {
      name: params.name,
      type: params.type,
      currency: params.currency,
      entityExternalId: params.entityId,
      metadata: params.metadata ?? {},
    });
    return mapBook(response.book);
  }

  async getBook(codeOrId: string): Promise<Book | null> {
    const response = await this.call<any>(this.client.getBook, { typeOrId: codeOrId });
    return response.book ? mapBook(response.book) : null;
  }

  async listBooks(options?: {
    type?: string;
    limit?: number;
    offset?: number;
  }): Promise<Book[]> {
    const response = await this.call<any>(this.client.listBooks, {
      type: options?.type,
      limit: options?.limit ?? 0,
      offset: options?.offset ?? 0,
    });
    return (response.books ?? []).map(mapBook);
  }

  // --- Journal Entries ---

  async createJournalEntry(params: CreateJournalEntryParams): Promise<JournalEntry> {
    const response = await this.call<any>(this.client.createJournalEntry, {
      idempotencyKey: params.idempotencyKey,
      effectiveDate: params.effectiveDate ?? '',
      bookEntries: params.bookEntries.map(e => ({
        book: e.book,
        debit: e.debit ?? 0,
        credit: e.credit ?? 0,
        metadata: e.metadata ?? {},
      })),
      metadata: params.metadata ?? {},
    });
    return mapJournalEntry(response.journalEntry);
  }

  async reverseJournalEntry(entryId: string, idempotencyKey: string, reason?: string): Promise<JournalEntry> {
    const response = await this.call<any>(this.client.reverseJournalEntry, {
      entryId,
      idempotencyKey,
      reason,
    });
    return mapJournalEntry(response.journalEntry);
  }

  async getJournalEntry(id: string): Promise<JournalEntry | null> {
    const response = await this.call<any>(this.client.getJournalEntry, { id });
    return response.journalEntry ? mapJournalEntry(response.journalEntry) : null;
  }

  async getJournalEntryByKey(idempotencyKey: string): Promise<JournalEntry | null> {
    const response = await this.call<any>(this.client.getJournalEntryByKey, { idempotencyKey });
    return response.journalEntry ? mapJournalEntry(response.journalEntry) : null;
  }

  // --- Balances ---

  async getBalance(book: string, asOf?: Date): Promise<BalanceResult> {
    const response = await this.call<any>(this.client.getBalance, {
      book,
      asOf: asOf ? toTimestamp(asOf) : undefined,
    });
    return mapBalance(response);
  }

  async getBalances(books: string[], asOf?: Date): Promise<BalanceResult[]> {
    const response = await this.call<any>(this.client.getBalances, {
      books,
      asOf: asOf ? toTimestamp(asOf) : undefined,
    });
    return (response.balances ?? []).map(mapBalance);
  }

  close(): void {
    this.client.close();
  }
}
