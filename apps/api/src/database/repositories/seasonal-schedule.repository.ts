import { ConflictException, NotFoundException } from '@nestjs/common';
import type {
  CreditRepayment,
  CreditSeasonalSchedule,
  CreditSeasonalScheduleStatus
} from '@agric-platform/shared';
import type { DomainEvent } from '../../core/domain-events.service.js';
import type { InMemoryCreditRepaymentRepository } from './credit-suite.repository.js';

/**
 * Seasonal schedule repository port (SeasonSync, migration 055
 * credit.seasonal_schedules). Rows are append-only previews: a re-preview
 * creates a new per-loan version; the only mutation is the guarded status
 * CAS previewed → accepted | superseded. Exactly one accepted schedule per
 * loan is enforced by the partial unique index on PostgreSQL and by the
 * in-memory CAS below.
 */

export interface SeasonalScheduleCriteria {
  loanId?: string;
  status?: CreditSeasonalScheduleStatus;
}

/**
 * Wave AG5 (funds atomicity): input for the atomic accept+calendar-swap.
 * `repayments` are the fully-built replacement installment rows (status
 * 'pending'); `event` is the pre-built outbox event the pg implementation
 * appends inside the same transaction.
 */
export interface AcceptWithRepaymentSwapInput {
  scheduleId: string;
  loanId: string;
  acceptedAt: string;
  repayments: CreditRepayment[];
  event?: DomainEvent;
}

export interface AcceptWithRepaymentSwapResult {
  schedule: CreditSeasonalSchedule;
  repayments: CreditRepayment[];
}

export interface SeasonalScheduleRepository {
  /** True when acceptWithRepaymentSwap persists the outbox event in-tx (pg). */
  readonly transactionalOutbox?: boolean;
  create(record: CreditSeasonalSchedule): Promise<CreditSeasonalSchedule>;
  findById(id: string): Promise<CreditSeasonalSchedule | undefined>;
  /** Throws NotFoundException when the id does not exist. */
  getById(id: string): Promise<CreditSeasonalSchedule>;
  find(criteria: SeasonalScheduleCriteria): Promise<CreditSeasonalSchedule[]>;
  /**
   * Compare-and-set status transition: applies only when the stored status
   * still equals `expected`; throws ConflictException otherwise (a
   * concurrent accept won the race — the caller surfaces 409).
   */
  updateStatusExpected(
    id: string,
    to: CreditSeasonalScheduleStatus,
    expected: CreditSeasonalScheduleStatus,
    extra?: Partial<Pick<CreditSeasonalSchedule, 'acceptedAt'>>
  ): Promise<CreditSeasonalSchedule>;
  /**
   * Wave AG5 (funds atomicity): accept the schedule AND swap the loan's
   * repayment calendar as ONE atomic unit. On PostgreSQL the schedule CAS,
   * the guarded delete of pending installments (a concurrently-recorded
   * payment aborts the whole swap), the replacement inserts and the outbox
   * event commit in a single transaction — a crash can never leave a
   * half-swapped calendar or an accepted schedule on the old calendar, and
   * a payment interleaved mid-swap can never have its paid row deleted.
   * Throws ConflictException when the schedule is no longer 'previewed' or
   * any non-pending repayment exists for the loan at swap time; nothing is
   * mutated in that case.
   */
  acceptWithRepaymentSwap(
    input: AcceptWithRepaymentSwapInput
  ): Promise<AcceptWithRepaymentSwapResult>;
}

export function seasonalScheduleMatcher(
  criteria: SeasonalScheduleCriteria
): (record: CreditSeasonalSchedule) => boolean {
  return (record) =>
    (!criteria.loanId || record.loanId === criteria.loanId) &&
    (!criteria.status || record.status === criteria.status);
}

export class InMemorySeasonalScheduleRepository implements SeasonalScheduleRepository {
  private readonly items = new Map<string, CreditSeasonalSchedule>();

  /**
   * `repayments` is required for acceptWithRepaymentSwap (the atomic
   * accept+calendar-swap needs the repayment store to guard and replace).
   * Wired by the DatabaseModule and service specs.
   */
  constructor(
    seed: readonly CreditSeasonalSchedule[] = [],
    private readonly repayments?: InMemoryCreditRepaymentRepository
  ) {
    for (const record of seed) {
      this.items.set(record.id, structuredClone(record));
    }
  }

  async create(record: CreditSeasonalSchedule): Promise<CreditSeasonalSchedule> {
    if (this.items.has(record.id)) {
      throw new ConflictException(`Seasonal schedule ${record.id} already exists`);
    }
    this.assertSingleAccepted(record);
    this.items.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findById(id: string): Promise<CreditSeasonalSchedule | undefined> {
    const record = this.items.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async getById(id: string): Promise<CreditSeasonalSchedule> {
    const record = await this.findById(id);
    if (!record) {
      throw new NotFoundException(`Seasonal schedule ${id} not found`);
    }
    return record;
  }

  async find(criteria: SeasonalScheduleCriteria): Promise<CreditSeasonalSchedule[]> {
    return [...this.items.values()]
      .filter(seasonalScheduleMatcher(criteria))
      .sort((a, b) => a.version - b.version)
      .map((record) => structuredClone(record));
  }

  async updateStatusExpected(
    id: string,
    to: CreditSeasonalScheduleStatus,
    expected: CreditSeasonalScheduleStatus,
    extra: Partial<Pick<CreditSeasonalSchedule, 'acceptedAt'>> = {}
  ): Promise<CreditSeasonalSchedule> {
    const current = await this.getById(id);
    if (current.status !== expected) {
      throw new ConflictException(
        `Seasonal schedule ${id} is '${current.status}', expected '${expected}'`
      );
    }
    const next: CreditSeasonalSchedule = { ...current, ...extra, status: to };
    this.assertSingleAccepted(next, id);
    this.items.set(id, structuredClone(next));
    return structuredClone(next);
  }

  async acceptWithRepaymentSwap(
    input: AcceptWithRepaymentSwapInput
  ): Promise<AcceptWithRepaymentSwapResult> {
    if (!this.repayments) {
      throw new Error(
        'InMemorySeasonalScheduleRepository: a CreditRepaymentRepository is required for acceptWithRepaymentSwap'
      );
    }
    const schedule = await this.getById(input.scheduleId);
    if (schedule.status !== 'previewed') {
      throw new ConflictException(
        `Seasonal schedule ${input.scheduleId} is '${schedule.status}', expected 'previewed'`
      );
    }
    // Guarded swap: a repayment recorded after the service's read-time
    // check aborts the whole accept — the paid row is never deleted.
    const current = await this.repayments.find({ loanId: input.loanId });
    if (current.some((repayment) => repayment.status !== 'pending')) {
      throw new ConflictException(
        `SEASONAL_REPAYMENTS_RECORDED: loan ${input.loanId} already has recorded payments`
      );
    }
    const next: CreditSeasonalSchedule = {
      ...schedule,
      status: 'accepted',
      acceptedAt: input.acceptedAt
    };
    this.assertSingleAccepted(next, schedule.id);
    this.items.set(schedule.id, structuredClone(next));
    for (const repayment of current) {
      await this.repayments.remove(repayment.id);
    }
    const created: CreditRepayment[] = [];
    for (const repayment of input.repayments) {
      created.push(await this.repayments.create(repayment));
    }
    return { schedule: structuredClone(next), repayments: created };
  }

  private assertSingleAccepted(record: CreditSeasonalSchedule, ignoreId?: string): void {
    if (record.status !== 'accepted') {
      return;
    }
    const clash = [...this.items.values()].find(
      (item) => item.loanId === record.loanId && item.status === 'accepted' && item.id !== ignoreId
    );
    if (clash) {
      throw new ConflictException(
        `Loan ${record.loanId} already has an accepted seasonal schedule (${clash.id})`
      );
    }
  }
}

export function createInMemorySeasonalScheduleRepository(
  seed: readonly CreditSeasonalSchedule[] = [],
  repayments?: InMemoryCreditRepaymentRepository
): InMemorySeasonalScheduleRepository {
  return new InMemorySeasonalScheduleRepository(seed, repayments);
}
